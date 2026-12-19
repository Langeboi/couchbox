const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { scanStores, steamApps, launchUrl } = require('../electron/stores.cjs');
const { PcSession } = require('../electron/pc-session.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'couchbox-'));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  const steam = path.join(root, 'Steam');
  const epic = path.join(root, 'Manifests');
  const second = path.join(root, 'Extra SSD');
  const folder = path.join(second, 'steamapps', 'common', 'Test Game');
  const apps = path.join(steam, 'steamapps');
  for (const dir of [apps, folder, epic]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(apps, 'libraryfolders.vdf'), '"libraryfolders" { "1" { "path" ' + JSON.stringify(second) + ' } }');
  const manifest = (id, flags, bytes = '', base = second) => fs.writeFile(path.join(base, 'steamapps', 'appmanifest_' + id + '.acf'),
    '"AppState" { "appid" "' + id + '" "name" "Test Game" "installdir" "Test Game" "StateFlags" "' + flags + '" ' + bytes + ' }');
  return { steam, epic, folder, manifest, ea: [] };
}

test('multiple Steam libraries, incomplete games, duplicate Epic records, EA offer IDs and malformed manifests', async t => {
  const f = await fixture(t);
  await f.manifest(12, 4);
  await f.manifest(13, 1048576);
  await f.manifest(14, 4, '', f.steam); // missing install folder
  await f.manifest(228980, 4);
  const item = { DisplayName: 'Mystery', AppName: 'abc-123', InstallLocation: f.folder, LaunchExecutable: 'launch.exe' };
  const write = (name, data) => fs.writeFile(path.join(f.epic, name + '.item'), data);
  await write('a', JSON.stringify(item));
  await write('b', JSON.stringify(item));
  await write('partial', JSON.stringify({ ...item, AppName: 'xyz', bIsIncompleteInstall: true }));
  await write('broken', '!!');
  f.ea.push({ name: 'Racing', folder: f.folder, offerId: 'Origin.OFR:123' });
  const games = await scanStores(f);
  assert.deepEqual(games.map(g => g.id), ['steam-12', 'epic-abc-123', 'ea-Origin.OFR~123']);
  assert.deepEqual(games.map(launchUrl), [
    'steam://rungameid/12',
    'com.epicgames.launcher://apps/abc-123?action=launch&silent=true',
    'origin2://game/launch?offerIds=Origin.OFR%3A123',
  ]);
});

test('rejects arbitrary URLs and injected launch parameters', () => {
  for (const system of ['steam', 'epic', 'ea', 'file']) {
    for (const appId of ['file:///x', 'abc?x=1', '123&arg=2', '1\n2', '']) {
      assert.throws(() => launchUrl({ system, appId }));
    }
  }
});

test('Steam reports byte progress independently of playability and clears completed transfers', async t => {
  const f = await fixture(t);
  const bytes = '"BytesToDownload" "1000" "BytesDownloaded" "245"';
  await f.manifest(12, 1048576 + 256, bytes);
  await f.manifest(13, 4, bytes);
  assert.deepEqual(await steamApps(f.steam, true), [{ id: 'steam-12', name: 'Test Game', phase: 'Downloading', total: 1000, done: 245 }]);
  await f.manifest(12, 512 + 256);
  const [paused] = await steamApps(f.steam, true);
  assert.equal(paused.phase, 'Paused');
  assert.equal(paused.done, null);
  await f.manifest(12, 4, bytes);
  assert.deepEqual(await steamApps(f.steam, true), []);
});

function harness(open = async () => {}) {
  const events = [];
  const observer = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), exitCode: null, kill: () => events.push('stop') });
  const pc = new PcSession({ helpersDir: '.', open, watch: () => observer,
    onCover: c => events.push(c.phase), onExit: e => events.push(e.error || 'exit') });
  return { pc, events, observer, game: { system: 'steam', appId: '1', id: 'steam-1', file: 'example' } };
}

test('one hand-off, one return and no duplicate launches', async () => {
  const { pc, events, observer, game } = harness();
  await pc.launch(game, 'profile');
  await assert.rejects(pc.launch(game, 'profile'));
  observer.stdout.emit('data', 'playing\n');
  observer.exitCode = 0;
  observer.emit('close');
  observer.emit('error');
  assert.deepEqual(events, ['starting', 'ready', 'exit']);
  assert.equal(pc.current, null);
});

test('returning Home early cancels stale callbacks and only stops the observer', async () => {
  const { pc, events, observer, game } = harness();
  await pc.launch(game, 'profile');
  pc.finish(pc.current);
  observer.stdout.emit('data', 'playing\n');
  observer.emit('close');
  assert.deepEqual(events, ['starting', 'stop', 'exit']);
});

test('failed protocol and missing game windows restore the dashboard', async () => {
  const failed = harness(async () => { throw Error('missing client'); });
  await failed.pc.launch(failed.game, 'profile');
  assert.deepEqual(failed.events, ['starting', 'missing client']);
  const { pc, events, observer, game } = harness();
  await pc.launch(game, 'profile');
  observer.exitCode = 0;
  observer.emit('close');
  assert.match(events.at(-1), /No game window/);
  assert.equal(pc.current, null);
});

test('slow protocol completion after Home never starts a window observer', async () => {
  let complete;
  const { pc, events, game } = harness(() => new Promise(resolve => { complete = resolve; }));
  const starting = pc.launch(game, 'profile');
  pc.finish(pc.current);
  complete();
  await starting;
  assert.equal(pc.current, null);
  assert.deepEqual(events, ['starting', 'exit']);
});

test('returning Home during emulator startup cannot hide Couchbox again', { skip: process.platform === 'win32' }, async t => {
  const { Launcher } = require('../electron/launcher.cjs');
  const phases = [];
  const launcher = new Launcher({ helpersDir: '.', dataDir: '.', onCover: c => phases.push(c.phase), onChange() {}, onExit() {} });
  const config = { emulators: { dolphin: { path: process.execPath, args: ['-e', 'setTimeout(() => {}, 8000)'] } } };
  const game = { id: 'rom', system: 'gc', file: 'sample.iso' };
  await launcher.launch(config, game);
  t.after(() => launcher.close(game.id));
  await launcher.suspend(game.id);
  await new Promise(resolve => setTimeout(resolve, 1650));
  assert.deepEqual(phases, ['starting']);
  await launcher.resume(game.id);
  assert.deepEqual(phases, ['starting', 'resuming', 'ready']);
});

test('EA games found by installerdata.xml and Rockstar games through their bootstrapper', async t => {
  const f = await fixture(t);
  await f.manifest(12, 4);
  const root = path.dirname(f.steam);
  const eaGame = path.join(root, 'EA Games', 'Mass Effect');
  const eaKnown = path.join(root, 'EA Games', 'Known');
  const notEa = path.join(root, 'EA Games', 'Empty');
  for (const dir of [path.join(eaGame, '__Installer'), path.join(eaKnown, '__Installer'), notEa]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(eaGame, '__Installer', 'installerdata.xml'),
    '<DiPManifest><gameTitles><gameTitle locale="en_US">Mass Effect™ Legendary Edition</gameTitle></gameTitles>' +
    '<contentIDs><contentID>Origin.OFR.50.0004174</contentID><contentID>1018910</contentID></contentIDs></DiPManifest>');
  await fs.writeFile(path.join(eaKnown, '__Installer', 'installerdata.xml'), '<contentIDs><contentID>999</contentID></contentIDs>');
  const rdr = path.join(root, 'Rockstar', 'Red Dead Redemption 2');
  const noBoot = path.join(root, 'Rockstar', 'Unknown Title');
  for (const dir of [rdr, noBoot]) await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(rdr, 'PlayRDR2.exe'), '');
  f.ea.push({ name: 'Known', folder: eaKnown, offerId: 'Origin.OFR:1' });
  f.eaFolders = [eaGame, eaKnown, notEa, 'relative\\path'];
  f.rockstar = [
    { name: 'Red Dead Redemption 2', folder: rdr },
    { name: 'Unknown Title', folder: noBoot },
    { name: 'Grand Theft Auto V', folder: f.folder }, // also owned on Steam
  ];
  const games = await scanStores(f);
  assert.deepEqual(games.map(g => [g.id, g.name]), [
    ['steam-12', 'Test Game'],
    ['ea-Origin.OFR~1', 'Known'],
    ['ea-Origin.OFR.50.0004174', 'Mass Effect Legendary Edition'],
    ['rockstar-Red-Dead-Redemption-2', 'Red Dead Redemption 2'],
  ]);
  assert.equal(launchUrl(games[2]), 'origin2://game/launch?offerIds=Origin.OFR.50.0004174');
  assert.equal(launchUrl(games[3]), require('node:url').pathToFileURL(path.join(rdr, 'PlayRDR2.exe')).href);
});

test('Rockstar links only open a known bootstrapper inside the scanned folder', async t => {
  const f = await fixture(t);
  await fs.writeFile(path.join(f.folder, 'evil.exe'), '');
  assert.throws(() => launchUrl({ system: 'rockstar', appId: 'GTA', file: f.folder }));
  assert.throws(() => launchUrl({ system: 'rockstar', appId: 'GTA', file: 'relative' }));
  assert.throws(() => launchUrl({ system: 'rockstar', appId: '../x', file: f.folder }));
});
