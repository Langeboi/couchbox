const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { launchPlan, steamArguments } = require('../electron/smart-launch.cjs');
const { launchUrl } = require('../electron/stores.cjs');
const { PcSession } = require('../electron/pc-session.cjs');

const game = { system: 'steam', appId: '1091500', id: 'steam-1091500', file: 'C:\\Games\\Test Game' };
const url = (g, settings = {}) => launchPlan(g, settings, launchUrl(g)).url;

test('known flags are Steam-specific, optional and never duplicated', () => {
  assert.equal(url(game), 'steam://run/1091500//--launcher-skip/');
  assert.equal(url(game, { launcherMode: 'show' }), 'steam://rungameid/1091500');
  assert.equal(url({ ...game, appId: '292030' }), 'steam://run/292030//--launcher-skip/');
  assert.equal(url({ ...game, appId: '1086940' }), 'steam://run/1086940//--skip-launcher/');
  assert.equal(url(game, { steamArgs: '--launcher-skip -width  2560' }), 'steam://run/1091500//--launcher-skip%20-width%202560/');
  assert.equal(url({ ...game, appId: '20' }), 'steam://rungameid/20');
  for (const system of ['ea', 'epic']) {
    const other = { ...game, system };
    assert.equal(url(other, { steamArgs: '-windowed' }), launchUrl(other));
  }
});

test('reject non-flag commands, delimiters, encoded arguments and oversized input', () => {
  for (const args of ['%command%', 'file.exe', '-a\nb', '-a?b', '-a;run', '-a&b', '--a%2fb', '-foo/bar', '-a|b', '-x\\foo', null, [], '-'.repeat(201)]) {
    assert.throws(() => steamArguments(args));
  }
  assert.equal(steamArguments('  -Language=en   +fps_max 120  '), '-Language=en +fps_max 120');
  assert.throws(() => url({ ...game, appId: '12?arg' }, { steamArgs: '-ok' }));
});

function harness(t) {
  const events = [], commands = [], exits = [];
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { writable: true, write: data => commands.push(data) }),
    exitCode: null, kill: () => { child.exitCode = 1; },
  });
  const result = { events, commands, exits, child, line: data => child.stdout.emit('data', Buffer.from(data)) };
  result.pc = new PcSession({
    helpersDir: '.', open: async u => { result.url = u; },
    target: id => { result.screen = id; return 'at:-1920,1080'; },
    onCover: c => events.push(c.phase), onExit: e => exits.push(e), onHome: () => events.push('home'),
    watch: (cmd, args) => { result.args = args; return child; },
  });
  t.after(() => result.pc.finish(result.pc.current));
  return result;
}

test('the helper gets the per-game display, mouse and fullscreen choices without a command line from the renderer', async t => {
  const h = harness(t);
  await h.pc.launch(game, 'profile', { launcherMode: 'show', launcherMouse: false, pcDisplay: 7, borderless: true, steamArgs: '-width 2560' });
  assert.equal(h.screen, 7);
  assert.deepEqual(h.args.slice(-6), [game.file, 'steam', 'at:-1920,1080', '1', '0', '1']);
  assert.equal(h.url, 'steam://run/1091500//-width%202560/');
});

test('fragmented and batched stages restore cover and exclude launcher time', async t => {
  const h = harness(t);
  await h.pc.launch(game);
  h.line('laun');
  assert.deepEqual(h.events, ['starting']);
  h.line('cher\r\nlauncher\nloading\n');
  assert.equal(h.pc.current.startedAt, undefined);
  assert.deepEqual(h.events, ['starting', 'ready', 'starting']);
  h.line('playing\r\nplaying\r\n');
  assert.ok(h.pc.current.startedAt);
  assert.deepEqual(h.events, ['starting', 'ready', 'starting', 'ready']);
  h.child.emit('close');
  assert.equal(h.exits.length, 1);
  assert.equal(h.exits[0].error, null);
});

test('Guide correction resets a mistaken play timer and Home leaves the game untouched', async t => {
  const h = harness(t);
  await h.pc.launch(game);
  h.line('playing\n');
  for (const command of ['pause', 'assist', 'not-a-command', 'resume']) h.pc.command(command);
  assert.deepEqual(h.commands, ['pause\n', 'assist\n', 'resume\n']);
  h.line('launcher\nhome\nplaying\n');
  h.child.emit('close');
  assert.equal(h.exits.length, 1);
  assert.equal(h.exits[0].playedMs, 0);
  assert.equal(h.events.at(-1), 'home');
  assert.equal(h.pc.current, null);
});
