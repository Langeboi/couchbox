// Runs the built app on Windows with a throwaway data folder and a stand-in
// emulator, and uses it through the page like a person would:
//   node test/smoke.mjs path\to\Couchbox.exe [path\to\stand-in-game.exe]
// With the stand-in game (an example in crates/couchbox-perf) it also checks the
// performance overlay, which needs an administrator or Performance Log Users.
// Run it as a normal user. As an administrator WebView2 ignores the variable
// that opens the debugging port; ci.yml shows the policy to set instead.
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const exe = path.resolve(process.argv[2]);
const drawing = process.argv[3] && path.resolve(process.argv[3]);
const out = path.resolve('smoke');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'couchbox-smoke-'));
const data = path.join(root, 'data');
const roms = path.join(root, 'roms');
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(data);
fs.mkdirSync(path.join(roms, 'gc'), { recursive: true });
fs.writeFileSync(path.join(roms, 'gc', 'Lumen (Europe).iso'), '');

// A PC port made of two programs, both the stand-in game, in a build folder.
const ports = path.join(root, 'ports');
const port = path.join(ports, 'project', 'out', 'release');
if (drawing) {
  fs.mkdirSync(path.join(port, 'disk', 'saves'), { recursive: true });
  for (const name of ['SmokeWalk.exe', 'SmokeDrive.exe']) fs.copyFileSync(drawing, path.join(port, name));
  fs.writeFileSync(path.join(port, 'disk', 'saves', 'slot'), 'first player');
  fs.writeFileSync(path.join(port, 'couchbox.json'), JSON.stringify({
    id: 'smoke', name: 'Smoke Port', exe: 'SmokeWalk.exe', programs: ['SmokeDrive.exe'], saves: ['disk/saves'] }));
}

// A full screen window that closes when asked, like an emulator in batch mode.
const emulator = path.join(root, 'emulator.ps1');
fs.writeFileSync(emulator, `Add-Type -AssemblyName System.Windows.Forms
$f = New-Object Windows.Forms.Form
$f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.BackColor = 'DarkGreen'
$f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
[Windows.Forms.Application]::Run($f)`);
fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({
  romRoot: roms, portRoot: ports, bootAnimation: false, autoUpdate: false, startOnLogin: false,
  emulators: { dolphin: drawing ? { path: drawing, args: [] } : {
    path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    args: ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', emulator, '{rom}'],
  } },
}));

const started = Date.now();
const app = spawn(exe, [], {
  stdio: 'inherit',
  env: { ...process.env, COUCHBOX_DATA: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' },
});
const exited = new Promise(resolve => app.once('exit', resolve));
const step = text => console.log(`${String(Date.now() - started).padStart(6)} ms  ${text}`);
const until = async (what, check, ms = 30000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const value = await check().catch(() => null);
    if (value) return value;
    await new Promise(r => setTimeout(r, 100));
  }
  throw Error(`Timed out: ${what}`);
};
const screenshot = name => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height
[Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${path.join(out, name)}.png')`]);

/** Title of the window in front. */
const foreground = () => execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Name W -Namespace N -MemberDefinition '
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);'
$s = New-Object Text.StringBuilder 200; [void][N.W]::GetWindowText([N.W]::GetForegroundWindow(), $s, 200); "$s"`]).toString().trim();

/** Colors on screen, measured from the top left corner of the overlay. */
const pixels = points => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height
[Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $m = [Math]::Round($b.Width * 0.02)
$c = foreach ($p in '${points.map(p => p.join()).join(' ')}'.Split(' ')) { $x, $y = $p.Split(','); $q = $i.GetPixel($m + $x, $m + $y); "[$($q.R),$($q.G),$($q.B)]" }
"[$($c -join ',')]"`]).toString());

try {
  const browser = await until('web view', () => chromium.connectOverCDP('http://127.0.0.1:9333'));
  const page = await until('page', async () => browser.contexts()[0].pages()[0]);
  page.on('console', m => step(`page: ${m.text()}`));
  page.on('pageerror', e => { step(`page error: ${e.message}`); process.exitCode = 1; });
  await page.waitForSelector('.app');
  step('Home is up');
  const call = (method, ...args) => page.evaluate(([method, args]) => window.__TAURI_INTERNALS__.invoke('call', { method, args }), [method, args]);
  const session = async () => (await call('state')).sessions[0];

  const state = await until('library scan', async () => { const s = await call('state'); return s.games.length && s; });
  assert.equal(state.games[0].title, 'Lumen');
  assert.ok(state.displays[0].width >= 640);
  await until('the window to fill the screen', () => page.evaluate(() => innerWidth >= screen.width && innerHeight >= screen.height));
  await until('keyboard focus', () => page.evaluate(() => document.hasFocus()));
  screenshot('1-home');

  // Button prompts follow the last used device. The runner has no controller, so pretend one.
  const prompt = () => page.$eval('.hints .btn-x', e => e.textContent);
  const pad = (id, pressed) => page.evaluate(([id, pressed]) => {
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: pressed && i === 10, value: 0 }));
    navigator.getGamepads = () => [{ index: 0, id, buttons, axes: [0, 0, 0, 0], timestamp: performance.now() }];
    return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  }, [id, pressed]);
  for (const [id, button] of [['Xbox (045e)', 'X'], ['DualSense (054c)', '□'], ['Xbox (045e)', 'X']]) {
    await page.keyboard.press('Shift');
    assert.equal(await prompt(), 'O');
    await pad(id, true);
    assert.equal(await prompt(), button);
    await page.keyboard.press('Shift');
    assert.equal(await prompt(), 'O', 'a held button does not take the prompts back');
    await pad(id, false);
  }
  await page.evaluate(() => { delete navigator.getGamepads; });
  step('button prompts follow the device');

  await page.click('.icon-btn[title="Settings"]');
  await page.locator('.setting', { hasText: 'Boot animation' }).click();
  await until('a click to change the setting', async () => (await call('state')).config.bootAnimation === true);
  await page.click('.page-title', { button: 'right' });
  await page.waitForSelector('.settings-page', { state: 'detached' });
  await page.click('.hints .btn-y');
  await page.click('.side-panel .btn-b');
  await page.waitForSelector('.side-panel', { state: 'detached' });
  step('the mouse works the menus');

  await page.click('.poster.current');
  await until('game start', async () => (await session())?.state === 'running');
  await until('loading screen to step aside', async () => !await page.$('.launch-splash'));
  step('the game is on screen');
  await new Promise(r => setTimeout(r, 1000));
  screenshot('2-game');

  await call('guide', 'toggle');
  assert.equal((await session()).state, 'suspended');
  await new Promise(r => setTimeout(r, 500));
  screenshot('3-guide');
  step('the Guide froze the game');
  await call('guide', 'back');
  assert.equal((await session()).state, 'running');
  step('and back in the game');

  if (drawing) {
    const { overlay } = (await call('state')).config;
    assert.equal(overlay.style, 'off');
    const pages = () => browser.contexts()[0].pages();
    assert.equal(pages().length, 1, 'no overlay window until it is turned on');
    for (const style of ['bar', 'detailed', 'fps']) {
      await call('saveConfig', { overlay: { ...overlay, style, position: style === 'fps' ? 'bottomRight' : 'topLeft' } });
      const panel = await until(`${style} overlay`, async () => {
        const found = pages().find(p => p.url().endsWith('?overlay'));
        return await found?.$(`.perf-${style}`) && found;
      });
      const fps = await until('a frame rate', async () => {
        const n = parseInt(await panel.evaluate(() => document.querySelector('.perf b').textContent));
        return n > 20 && n < 80 && n;
      });
      await new Promise(r => setTimeout(r, 1200));
      const front = foreground();
      assert.equal(front, 'Stand-in game', 'the game keeps the focus');
      screenshot(`4-overlay-${style}`);
      if (style !== 'fps') {
        // The panel is on screen at its corner, and the game shows right up to its rounded edge.
        const [edge, panelAt, beside] = pixels([[0, 0], [30, 4], [-6, 20]]);
        const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
        assert.ok(far(panelAt, beside) > 20, `the panel is visible: ${panelAt} on ${beside}`);
        assert.ok(far(edge, beside) < 20, `the rest is see-through: ${edge} on ${beside}`);
      }
      step(`${style} overlay: ${fps} FPS`);
    }
    await call('guide', 'toggle');
    await page.waitForSelector('.guide');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    // The page still has the settings from before this test: off, and one step down is FPS only.
    await page.waitForSelector('.guide-icons .focused[aria-label="Performance overlay"]');
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.perf-preview .perf-fps');
    assert.equal((await call('state')).config.overlay.style, 'fps');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.perf-setup');
    await new Promise(r => setTimeout(r, 500));
    screenshot('5-overlay-setup');
    await call('guide', 'back');
    await call('saveConfig', { overlay });
    await until('the overlay window to go away', async () => pages().length === 1);
    step('and the overlay is off again');
  }

  await new Promise(r => setTimeout(r, 10500));
  await call('closeGame', state.games[0].id);
  const after = await call('state');
  assert.equal(after.sessions.length, 0);
  assert.equal(after.games[0].playtime.sessions, 1);
  assert.ok(after.games[0].playtime.seconds >= 10);
  step(`closed, ${after.games[0].playtime.seconds} s of play time recorded`);

  const { state: two } = await call('createProfile', 'Guest');
  const guest = two.profiles.at(-1).id;
  const switched = await call('switchProfile', guest);
  assert.equal(switched.state.games[0].playtime.sessions, 0);

  if (drawing) {
    const id = 'port-smoke';
    const saves = path.join(port, 'disk', 'saves');
    const stored = profile => path.join(data, 'profiles', profile, 'saves', id, 'disk-saves', 'slot');
    const copies = name => execFileSync('tasklist', ['/NH', '/FI', `IMAGENAME eq ${name}`]).toString().split(name).length - 1;
    const time = async () => (await call('state')).games.find(g => g.id === id).playtime;
    const playing = () => until('the port to be in front', async () => foreground() === 'Stand-in game' && !await page.$('.launch-splash'));
    assert.equal(fs.readFileSync(stored(two.activeProfile), 'utf8'), 'first player', 'the first profile keeps the existing save');
    assert.equal((await call('launch', id)).ok, true);
    await playing();
    screenshot('6-port');
    assert.deepEqual(fs.readdirSync(saves), [], 'the guest starts without saves');
    fs.writeFileSync(path.join(saves, 'slot'), 'guest');
    assert.equal(fs.readFileSync(stored(guest), 'utf8'), 'guest');
    step('the port runs with its own saves for this profile');

    await call('guide', 'toggle');
    await call('guide', 'home');
    await until('Home', async () => foreground() === 'Couchbox');
    await assert.rejects(call('switchProfile', two.activeProfile), /Quit Smoke Port first/);
    assert.equal((await call('launch', id)).ok, true);
    await playing();
    assert.equal(copies('SmokeWalk.exe'), 1, 'going back does not start a second copy');
    step('left it running and went back to it');

    const before = (await time()).sessions;
    await new Promise(r => setTimeout(r, 6000));
    const second = spawn(path.join(port, 'SmokeDrive.exe'), [], { detached: true, stdio: 'ignore' });
    await until('the second program', async () => copies('SmokeDrive.exe') === 1);
    await new Promise(r => setTimeout(r, 1500));
    execFileSync('taskkill', ['/F', '/IM', 'SmokeWalk.exe']);
    await new Promise(r => setTimeout(r, 8000));
    assert.equal((await time()).sessions, before, 'still the same session');
    second.kill();
    const total = await until('the play time', async () => { const t = await time(); return t.sessions > before && t; });
    assert.equal(total.sessions, before + 1);
    assert.ok(total.seconds >= 14, `${total.seconds} s`);
    await until('Home', async () => foreground() === 'Couchbox');
    step(`one session across both programs, ${total.seconds} s`);

    assert.equal((await call('switchProfile', two.activeProfile)).ok, true);
    assert.equal(fs.readFileSync(path.join(saves, 'slot'), 'utf8'), 'first player');
    assert.equal((await call('switchProfile', guest)).ok, true);
    step('saves followed the profile');
  }

  await call('power', 'desktop').catch(() => {});
  assert.equal(await Promise.race([exited, new Promise(r => setTimeout(r, 10000, 'still running'))]), 0);
  const saved = file => JSON.parse(fs.readFileSync(path.join(data, file), 'utf8'));
  assert.equal(saved('active-profile.json').active, guest);
  assert.equal(saved(`profiles/${two.activeProfile}/profile.json`).playtime[state.games[0].id].sessions, 1);
  step('quit cleanly, everything saved');
} catch (e) {
  console.error(e);
  try { screenshot('failed'); } catch {}
  process.exitCode = 1;
} finally {
  const log = path.join(data, 'couchbox.log');
  if (fs.existsSync(log)) console.log(fs.readFileSync(log, 'utf8'));
  app.kill();
  setTimeout(() => process.exit(), 500);
}
