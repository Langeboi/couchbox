// Temporary: installs 0.6.0, measures it, installs this version over it, checks
// what is left and measures again.
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const { APPDATA, LOCALAPPDATA } = process.env;
const data = path.join(APPDATA, 'Couchbox');
const find = (dir, re) => path.join(dir, fs.readdirSync(dir).find(f => re.test(f)));
const oldSetup = find('old/release', /^Couchbox-Setup.*\.exe$/);
const newSetup = find('src-tauri/target/release/bundle/nsis', /\.exe$/);
const ps = script => execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
const note = text => { console.log(text); console.log(`::notice title=compare::${text}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const size = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).reduce((n, e) => n + fs.statSync(path.join(e.parentPath, e.name)).size, 0);
const mb = n => (n / 1048576).toFixed(1);
let failed = false;
const check = (what, ok) => { note(`${ok ? 'ok' : 'FAILED'}: ${what}`); failed ||= !ok; };

const tree = pid => JSON.parse(ps(`$all = Get-CimInstance Win32_Process; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + ($all | ? { $ids -contains $_.ParentProcessId } | % ProcessId) | Select -Unique) } while ($ids.Count -ne $n)
$perf = Get-CimInstance Win32_PerfRawData_PerfProc_Process | ? { $ids -contains $_.IDProcess }
@{ count = $ids.Count; private = ($perf | Measure WorkingSetPrivate -Sum).Sum; cpu = ($all | ? { $ids -contains $_.ProcessId } | % { $_.KernelModeTime + $_.UserModeTime } | Measure -Sum).Sum } | ConvertTo-Json`));

async function run(exe, port, electron) {
  const t0 = performance.now();
  const app = spawn(exe, electron ? [`--remote-debugging-port=${port}`] : [], { stdio: 'ignore', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` } });
  let browser;
  while (!browser) {
    if (performance.now() - t0 > 60000) throw Error(`${exe} never opened its page`);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => sleep(20));
  }
  let page;
  while (!(page = browser.contexts()[0]?.pages().find(p => !/devtools/.test(p.url())))) await sleep(20);
  await page.waitForSelector('.app', { timeout: 60000 });
  const ready = performance.now() - t0;
  // When the first picture was painted, by the page's own clock: independent of how fast this script attached.
  const painted = await page.waitForFunction(() => { const p = performance.getEntriesByName('first-contentful-paint')[0]; return p && performance.timeOrigin + p.startTime; }).then(h => h.jsonValue());
  const start = performance.timeOrigin + t0;
  const parts = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { origin: performance.timeOrigin, response: n.responseEnd, loaded: n.domContentLoadedEventEnd }; });
  console.log(`parts: page begins ${Math.round(parts.origin - start)}, html ${Math.round(parts.response)}, loaded ${Math.round(parts.loaded)}, painted ${Math.round(painted - parts.origin)}`);
  return { app, browser, page, ready, painted: painted - start };
}
const stop = async r => { await r.browser.close().catch(() => {}); try { execFileSync('taskkill', ['/PID', String(r.app.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} await sleep(1500); };

async function measure(name, exe, port, electron) {
  const painted = [];
  for (let i = 0; i < 6; i++) {
    const r = await run(exe, port, electron);
    painted.push(Math.round(r.painted));
    if (i === 5) {
      await sleep(12000);
      const a = tree(r.app.pid), t = Date.now();
      await sleep(15000);
      const b = tree(r.app.pid), secs = (Date.now() - t) / 1000;
      note(`${name}: ${b.count} processes, ${mb(b.private)} MB private memory, ${((b.cpu - a.cpu) / 1e7 / secs * 100).toFixed(1)}% of one core idle on Home`);
      fs.mkdirSync('compare', { recursive: true });
      await r.page.screenshot({ path: `compare/${name}.png` });
    }
    await stop(r);
  }
  const warm = painted.slice(1).sort((x, y) => x - y);
  note(`${name}: first picture after ${warm[2]} ms (median of 5; first run ${painted[0]} ms; all ${painted.join(', ')})`);
}

fs.mkdirSync('C:/ROMs/gc', { recursive: true });
for (let i = 0; i < 200; i++) fs.writeFileSync(`C:/ROMs/gc/Game ${i} (Europe).iso`, '');
fs.mkdirSync(data, { recursive: true });
fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ romRoot: 'C:\\ROMs', bootAnimation: false, autoUpdate: false, startOnLogin: true }));

note(`installer: old ${mb(fs.statSync(oldSetup).size)} MB, new ${mb(fs.statSync(newSetup).size)} MB`);
execFileSync(path.resolve(oldSetup), ['/S', '/currentuser']);
const oldDir = path.join(LOCALAPPDATA, 'Programs', 'Couchbox');
await measure('0.6.0', path.join(oldDir, 'Couchbox.exe'), 9334, true);
note(`installed: old ${mb(size(oldDir))} MB`);
const library = JSON.parse(fs.readFileSync(path.join(data, 'library.json'), 'utf8'));
const runBefore = ps(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').PSObject.Properties | ? { $_.Value -match 'Couchbox' } | % { $_.Name + ' = ' + $_.Value }`);

execFileSync(path.resolve(newSetup), ['/S']);
const newDir = path.join(LOCALAPPDATA, 'Couchbox');
check('new version installed', fs.existsSync(path.join(newDir, 'Couchbox.exe')));
check('old version removed', !fs.existsSync(path.join(oldDir, 'Couchbox.exe')));
check('settings kept', fs.existsSync(path.join(data, 'config.json')));
const apps = ps(`Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* | ? { $_.DisplayName -match 'Couchbox' } | % { $_.DisplayName + ' ' + $_.DisplayVersion }`);
check(`one entry in Installed apps (${apps.replace(/\r?\n/g, '; ')})`, apps.split(/\r?\n/).length === 1);
const links = ps(`$w = New-Object -ComObject WScript.Shell; Get-ChildItem "$env:APPDATA\\Microsoft\\Windows\\Start Menu", ([Environment]::GetFolderPath('Desktop')) -Recurse -Filter *Couchbox*.lnk | % { $_.Name + ' -> ' + $w.CreateShortcut($_.FullName).TargetPath }`);
check(`shortcuts point at the new version (${links.replace(/\r?\n/g, '; ')})`, links && links.split(/\r?\n/).every(l => l.toLowerCase().endsWith(path.join(newDir, 'Couchbox.exe').toLowerCase())));
await measure('0.7.0', path.join(newDir, 'Couchbox.exe'), 9333, false);
note(`installed: new ${mb(size(newDir))} MB`);
const after = JSON.parse(fs.readFileSync(path.join(data, 'library.json'), 'utf8'));
const ids = l => (l.games ?? l).map(g => g.id).sort().join();
check(`same ${(after.games ?? after).length} games with the same ids`, ids(after) === ids(library));
const runAfter = ps(`(Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').PSObject.Properties | ? { $_.Value -match 'Couchbox' } | % { $_.Name + ' = ' + $_.Value }`);
note(`start at sign-in before: ${runBefore.replace(/\r?\n/g, '; ')} | after: ${runAfter.replace(/\r?\n/g, '; ')}`);
check('starts once at sign-in, from the new place', runAfter.split(/\r?\n/).length === 1 && runAfter.toLowerCase().includes(newDir.toLowerCase()));
process.exit(failed ? 1 : 0);
