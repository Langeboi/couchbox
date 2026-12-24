import { useEffect, useRef, useState } from 'react';
import qr from 'qrcode-generator';
import { api } from '../lib/api';
import type { AppState, Config, Game, GameSettings, Session } from '../lib/types';
import { preset, profiles, interrupted, previews } from '../lib/console';
import { clickable } from '../lib/mouse';
import { useLayer } from '../lib/useLayer';
import { Hint, usePads } from '../components/common';
import { Keyboard } from '../components/Keyboard';

type Row = { recoveryId?: string; art?: string; label: string; value?: string; hint?: string; run: () => unknown };
type Props = {
  state: AppState;
  game?: Game;
  guide: boolean;
  close: () => void;
  update: (s: AppState) => void;
  play: (g: Game) => void;
};
let pairing: { url: string; until: number } | undefined;
function code(url: string) {
  const q = qr(0, 'M');
  q.addData(url);
  q.make();
  return q.createDataURL(7, 28);
}
function cycle<T>(options: T[], value: T) {
  return options[(options.indexOf(value) + 1) % options.length];
}

export function ConsoleCenter({ state, game, guide, close, update, play }: Props) {
  const [index, focus] = useState(0),
    [message, say] = useState(''),
    [busy, setBusy] = useState(false);
  const [draft, edit] = useState<string | null>(null);
  const [qrImage, image] = useState(() => (pairing && pairing.until > Date.now() ? code(pairing.url) : ''));
  const [memory, read] = useState<{ available: number | null; sessions: Session[] }>({
    available: null,
    sessions: state.sessions,
  });
  const list = useRef<HTMLDivElement>(null);
  const pads = usePads();
  const cfg = state.config;
  const save = async (patch: Partial<Config>) => update(await api.saveConfig(patch));
  const change = async (g: Game, patch: Partial<GameSettings>) => {
    const next = await api.saveGameSettings(g.id, patch);
    if (next) update({ ...state, games: state.games.map((x) => (x.id === g.id ? next : x)) });
  };
  useEffect(() => {
    let alive = true;
    const poll = () =>
      api
        .pressure()
        .then((x) => {
          if (alive) read(x);
        })
        .catch(() => {});
    poll();
    const t = setInterval(() => {
      poll();
      if (pairing && pairing.until < Date.now()) {
        pairing = undefined;
        image('');
      }
    }, 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const rows: Row[] = [];
  const reserve = cfg.reserveMb ?? 2048;
  const free = memory.available;
  if (game) {
    const s = game.settings;
    const report = localStorage.getItem('bench:' + game.id);
    rows.push(
      {
        label: 'Performance',
        value: s.performance || 'Custom',
        hint: 'Cycles output and supported internal scales for the next launch. Custom keeps current values.',
        run: async () =>
          change(game, preset(state, game, await api.displayModes(), cycle(profiles, s.performance || 'Custom'))),
      },
      {
        label: 'Benchmark',
        value: cfg.overlay.style === 'off' ? 'Enable readings' : 'Sampling during play',
        hint: report || 'Play with the performance overlay enabled for at least 10 samples.',
        run: () => save({ overlay: { ...cfg.overlay, style: cfg.overlay.style === 'off' ? 'bar' : 'off' } }),
      },
      {
        label: 'Pin in Quick Resume',
        value: s.pinned ? 'Pinned' : 'Off',
        hint: 'Pinned sessions stay in RAM until closed or Windows restarts.',
        run: () => change(game, { pinned: !s.pinned }),
      },
      {
        label: 'Guide buttons',
        value: (s.swapButtons ?? cfg.swapButtons) ? 'Swapped' : 'Standard',
        hint: 'Swap confirm and back in the Couchbox Guide for this game.',
        run: () => change(game, { swapButtons: !(s.swapButtons ?? cfg.swapButtons) }),
      },
    );
    if (['switch', 'switch2', 'ps2', 'wiiu', 'ps3'].includes(game.system)) {
      rows.push({
        label: game.system === 'ps3' ? 'Open RPCS3 for game patches' : 'Open emulator settings',
        value: 'Windows',
        hint:
          game.system === 'ps3'
            ? 'Use Manage → Game Patches to download, validate and enable patches.'
            : 'Set controllers, graphics and packs in the emulator. Close it before playing.',
        run: async () => say(await api.mods(game.id, 'configure')),
      });
    }
    if (['switch', 'switch2', 'ps2', 'wiiu'].includes(game.system)) {
      const mod = (action: string) => async () => say(await api.mods(game.id, action));
      const ps = game.system === 'ps2',
        wii = game.system === 'wiiu';
      rows.push(
        {
          label: ps ? 'PS2 serial' : 'Title ID',
          value: s.titleId || 'Enter from emulator',
          hint: ps ? 'Example SLUS-12345' : 'Enter the exact 16-digit base game ID before installing.',
          run: () => edit(s.titleId || ''),
        },
        {
          label: 'Detect ID from game',
          hint: 'Check the suggested ID before saving it.',
          run: async () => edit(await api.mods(game.id, 'detect')),
        },
        {
          label: 'Open mod inbox',
          value: 'Windows folder',
          hint: 'Use trusted files only. Close this emulator first.',
          run: mod('inbox'),
        },
        {
          label: 'Install local ZIP',
          value: 'Back up current pack',
          hint: ps
            ? 'PNG or DDS texture replacements'
            : wii
              ? 'Graphic pack with matching rules.txt'
              : 'One romfs/ data pack for this title',
          run: mod('install'),
        },
      );
      if (wii)
        rows.push({
          label: 'Get Cemu graphic packs',
          value: 'Community #991',
          hint: 'Download matching packs. Choose presets in Cemu.',
          run: mod('download'),
        });
      rows.push(
        { label: 'Enable or disable pack', hint: 'Only affects the pack installed by Couchbox.', run: mod('toggle') },
        { label: 'Restore previous pack', run: mod('rollback') },
      );
    }
  } else {
    const pinned = (id: string) => Number(!!state.games.find((g) => g.id === id)?.settings.pinned);
    const sessions = [...memory.sessions].sort((a, b) => pinned(b.gameId) - pinned(a.gameId));
    for (const id of interrupted(state.activeProfile)) {
      const g = state.games.find((x) => x.id === id);
      if (!g || sessions.some((s) => s.gameId === id)) continue;
      rows.push({
        recoveryId: id,
        label: g.title,
        art: g.cover || undefined,
        value: 'Interrupted',
        hint: 'Reopen from available saves. Unsaved RAM was lost. Press X to dismiss.',
        run: () => {
          if (!guide) {
            close();
            play(g);
          }
        },
      });
    }
    for (const s of sessions) {
      const g = state.games.find((x) => x.id === s.gameId);
      if (!g) continue;
      rows.push({
        art: previews.get(g.id) || g.cover || undefined,
        label: (g.settings.pinned ? '★ ' : '') + g.title,
        value: s.memoryMb ? s.memoryMb + ' MiB' : s.state,
        hint: guide ? 'Return Home to switch games' : 'Resume this session',
        run: () => {
          if (!guide) {
            close();
            play(g);
          }
        },
      });
    }
    rows.push(
      {
        label: 'RAM reserve',
        value: reserve ? reserve + ' MiB' : 'Off',
        hint: 'Block additional launches below this much available memory.',
        run: () => save({ reserveMb: cycle([0, 1024, 2048, 4096, 8192], reserve) }),
      },
      {
        label: 'Resume after sleep',
        value: cfg.wakeResume ? 'On' : 'Off',
        hint: 'Resume the last suspended game after Couchbox sleep or hibernation.',
        run: () => save({ wakeResume: !cfg.wakeResume }),
      },
      {
        label: 'Menu stick threshold',
        value: Math.round((cfg.deadZone ?? 0.55) * 100) + '%',
        run: () => save({ deadZone: cycle([0.35, 0.45, 0.55, 0.65, 0.75], cfg.deadZone ?? 0.55) }),
      },
      {
        label: 'Menu buttons',
        value: cfg.swapButtons ? 'Swapped' : 'Standard',
        hint: 'Swap confirm and back on controllers.',
        run: () => save({ swapButtons: !cfg.swapButtons }),
      },
      {
        label: 'Menu controller',
        value: cfg.leader == null || cfg.leader < 0 ? 'All' : 'Pad ' + (cfg.leader + 1),
        hint: 'All controllers work when the chosen pad disconnects.',
        run: () => save({ leader: cycle([-1, ...pads.map((p) => p.index)], cfg.leader ?? -1) }),
      },
      { label: 'Bluetooth pairing', value: 'Windows', run: () => api.bluetooth() },
      {
        label: qrImage ? 'Disconnect phone' : 'Pair phone',
        value: qrImage ? 'Stop session' : 'Show QR',
        hint: 'Trusted private Wi-Fi only. Read-only HTTP dashboard expires after one hour.',
        run: async () => {
          const url = await api.pair(!qrImage);
          pairing = url ? { url, until: Date.now() + 3600000 } : undefined;
          image(url ? code(url) : '');
          if (!url && !qrImage) say('Requires the Windows app');
        },
      },
    );
  }
  const i = Math.min(index, rows.length - 1);
  const selected = rows[i];
  useEffect(() => {
    list.current?.children[i]?.scrollIntoView({ block: 'nearest' });
  }, [i]);
  async function run(fn: () => unknown) {
    if (busy) return;
    setBusy(true);
    say('');
    try {
      await fn();
    } catch (e) {
      say(String(e));
    } finally {
      setBusy(false);
    }
  }
  useLayer((a) => {
    if (a === 'back' || a === 'menu') close();
    if (a === 'down' || a === 'up') {
      focus(Math.max(0, Math.min(rows.length - 1, i + (a === 'down' ? 1 : -1))));
      say('');
    }
    if (a === 'options' && selected.value === 'Interrupted') {
      const id = selected.recoveryId;
      localStorage.setItem(
        'sessions:' + state.activeProfile,
        JSON.stringify(interrupted(state.activeProfile).filter((x) => x !== id)),
      );
      say('Dismissed');
    }
    if (a === 'confirm') void run(selected.run);
  }, draft === null);
  return (
    <section className="overlay center-panel">
      <article>
        <small>
          {game ? game.system.toUpperCase() : 'COUCHBOX'}　/　{game ? 'GAME CONTROLS' : 'CONSOLE CENTER'}
        </small>
        <h1>{game?.title || 'Quick Resume'}</h1>
        <p className={free != null && free < reserve ? 'warn' : 'muted'}>
          {free == null ? '' : (free < reserve ? 'Low memory · ' : '') + free + ' MiB available　'}
          {memory.sessions.length} sessions · {cfg.quickResumeSlots || 3} slots
        </p>
        <div className="center-list" ref={list}>
          {rows.map((r, n) => (
            <div
              key={n}
              {...clickable(() => {
                focus(n);
                say('');
              })}
              className={'menu-item ' + (i === n ? 'focused' : '')}
            >
              <span>{r.label}</span>
              <span>{r.value}</span>
            </div>
          ))}
        </div>
        <p aria-live="polite">{busy ? 'Working…' : message || selected.hint || ' '}</p>
        <footer className="hints inline">
          <Hint btn="a" label="Select" />
          <Hint btn="b" label="Back" />
        </footer>
      </article>
      {qrImage && !game ? (
        <aside>
          <img src={qrImage} alt="Scan to pair" />
          <p>Scan on your home Wi-Fi</p>
        </aside>
      ) : selected.art || game?.cover ? (
        <aside>
          <img src={selected.art || game?.cover || undefined} alt="" />
        </aside>
      ) : null}
      {draft !== null && game && (
        <Keyboard
          value={draft}
          placeholder="Title ID or serial"
          doneLabel="Save"
          onChange={(v) => edit(v.slice(0, 16))}
          onCancel={() => edit(null)}
          onClose={() => {
            edit(null);
            void run(() => change(game, { titleId: draft.trim().toUpperCase() }));
          }}
        />
      )}
    </section>
  );
}
