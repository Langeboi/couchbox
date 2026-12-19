const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ArtworkQueue, SteamMonitor } = require('../electron/downloads.cjs');
const { createUpdates } = require('../electron/updates.cjs');
const { scanLibrary } = require('../electron/scanner.cjs');
const { steamApps } = require('../electron/stores.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const games = ['alpha', 'beta', 'gamma'].map(id => ({ id, name: id }));

test('artwork prioritization and pause take effect at game boundaries', async () => {
  const queue = new ArtworkQueue(games);
  const seen = [];
  const done = queue.run(g => seen.push(g.id), (g, n) => { if (n === 1) queue.control('toggle'); });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.entries()[0].phase, 'Paused');
  assert.deepEqual(seen, ['alpha']);
  queue.control('next', 'art-gamma');
  queue.control('toggle');
  assert.equal((await done).count, 3);
  assert.deepEqual(seen, ['alpha', 'gamma', 'beta']);
  assert.deepEqual(queue.entries(), []);
});

test('cancelling paused artwork releases the waiting task', async () => {
  const queue = new ArtworkQueue(games);
  queue.control('toggle');
  const result = queue.run(() => assert.fail('Unexpected lookup'), () => {});
  queue.control('cancel');
  assert.deepEqual(await result, { ok: true, count: 0, cancelled: true });
  assert.deepEqual(queue.entries(), []);
});

test('installer checks stable releases, stages once and waits for idle confirmation', async () => {
  const client = new EventEmitter();
  let checked = 0, installed = 0, busy = true;
  client.checkForUpdates = async () => {
    checked++;
    client.emit('update-available', { version: '1.0.0' });
    return { downloadPromise: Promise.resolve() };
  };
  client.quitAndInstall = () => installed++;
  const updates = createUpdates(client, () => busy, () => {});
  assert.equal(client.autoInstallOnAppQuit, false);
  assert.equal(client.allowPrerelease, false);
  await Promise.all([updates('check'), updates('check')]);
  assert.equal(checked, 1);
  client.emit('download-progress', { percent: 43.9 });
  assert.equal((await updates('status')).percent, 43);
  client.emit('update-downloaded', { version: '1.0.0' });
  await assert.rejects(updates('install'), /Finish games/);
  assert.equal(installed, 0);
  busy = false;
  await updates('install');
  assert.equal(installed, 1);
});

test('updater handles missing releases, offline retries and development builds', async () => {
  assert.equal(createUpdates(null)('check').phase, 'unavailable');
  const client = new EventEmitter();
  client.checkForUpdates = async () => { throw Error('404'); };
  const updates = createUpdates(client, () => false, () => {});
  assert.match((await updates('check')).message, /GitHub/);
  client.checkForUpdates = async () => client.emit('update-not-available');
  assert.equal((await updates('check')).phase, 'current');
});

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cb-tv-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('ROM sidecars supply independent logos and widescreen art', async t => {
  const romRoot = await temp(t);
  const dir = path.join(romRoot, 'ps2');
  await fs.mkdir(dir);
  for (const ext of ['iso', 'logo.png', 'hero.webp']) await fs.writeFile(path.join(dir, 'Night.' + ext), '');
  const [game] = scanLibrary({ romRoot });
  assert.equal(game.localLogo, path.join(dir, 'Night.logo.png'));
  assert.equal(game.localHero, path.join(dir, 'Night.hero.webp'));
  assert.equal(game.localArt, null);
});

test('Steam cache discovery and completion require positive evidence, even after reconnect', async t => {
  const root = await temp(t);
  const file = path.join(root, 'steamapps', 'appmanifest_13.acf');
  const cache = path.join(root, 'appcache', 'librarycache');
  await fs.mkdir(path.join(root, 'steamapps', 'common', 'Orbit'), { recursive: true });
  await fs.mkdir(path.join(cache, '13', 'logo'), { recursive: true });
  await fs.writeFile(path.join(cache, '13', 'logo', 'en.png'), '');
  await fs.writeFile(path.join(cache, '13_library_hero.jpg'), '');
  const write = flags => fs.writeFile(file, '"appid" "13" "name" "Orbit" "installdir" "Orbit" "StateFlags" "' + flags + '"');
  const monitor = new SteamMonitor();
  const poll = async () => monitor.observe(await steamApps(root, true, monitor.pending));
  await write(1048576);
  assert.deepEqual(await poll(), []);
  await fs.unlink(file);
  assert.deepEqual(await poll(), []);
  await write(131072);
  assert.deepEqual(await poll(), []);
  await write(4);
  assert.equal((await poll())[0].id, 'steam-13');
  assert.deepEqual(await poll(), []);
  const [game] = await steamApps(root);
  assert.equal(game.localLogo, path.join(cache, '13', 'logo', 'en.png'));
  assert.equal(game.localHero, path.join(cache, '13_library_hero.jpg'));
});

test('background art requests double resolution first and caches the fallback when unavailable', async () => {
  const { Metadata } = require('../electron/metadata.cjs');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'couchbox-art-'));
  try {
    const meta = new Metadata(dir, { data: {}, save() {} });
    meta.query = async () => [{ id: 1, name: 'Ridge', artworks: [{ image_id: 'backdrop' }] }];
    const sizes = [];
    meta.download = async (url, file) => {
      sizes.push(url.split('/').at(-2));
      return sizes.length === 1 ? null : path.basename(file);
    };
    const game = { id: 'rom', name: 'Ridge' };
    const credentials = { clientId: 'test', clientSecret: 'test' };
    assert.equal((await meta.fetch(game, 1, credentials)).hero, 'rom-hero.jpg');
    await meta.fetch(game, 1, credentials);
    assert.deepEqual(sizes, ['t_1080p_2x', 't_1080p']);
    await meta.fetch(game, 1, credentials, true);
    assert.equal(sizes.length, 3);
    assert.equal(sizes.at(-1), 't_1080p_2x');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
