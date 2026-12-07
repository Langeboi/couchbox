import type { Game, SystemInfo } from './types';

export type SortKey = 'name' | 'recent' | 'playtime' | 'rating' | 'year' | 'added' | 'system';

export const SORTS: { id: SortKey; label: string }[] = [
  { id: 'name', label: 'Name (A to Z)' },
  { id: 'recent', label: 'Recently played' },
  { id: 'playtime', label: 'Most played' },
  { id: 'rating', label: 'Highest rated' },
  { id: 'year', label: 'Release year (newest)' },
  { id: 'added', label: 'Recently added' },
  { id: 'system', label: 'System' },
];

const byName = (a: Game, b: Game) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });

export function sortGames(games: Game[], key: SortKey, systems: SystemInfo[]): Game[] {
  const g = [...games];
  const order = new Map(systems.map((s, i) => [s.id, i]));
  const desc = (f: (x: Game) => number) => (a: Game, b: Game) => f(b) - f(a) || byName(a, b);
  switch (key) {
    case 'recent': return g.sort(desc((x) => x.playtime.lastPlayed || 0));
    case 'playtime': return g.sort(desc((x) => x.playtime.seconds));
    case 'rating': return g.sort(desc((x) => x.meta?.rating ?? -1));
    case 'year': return g.sort(desc((x) => x.meta?.year ?? 0));
    case 'added': return g.sort(desc((x) => x.addedAt || 0));
    case 'system': return g.sort((a, b) => (order.get(a.system) ?? 99) - (order.get(b.system) ?? 99) || byName(a, b));
    default: return g.sort(byName);
  }
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Every word of the query must appear in the title, system, genre or developer. */
export function searchGames(games: Game[], query: string, systems: SystemInfo[]): Game[] {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return games;
  const sysName = new Map(systems.map((s) => [s.id, s.name]));
  return games.filter((g) => {
    const hay = norm([g.title, g.name, sysName.get(g.system) || '', g.system, ...(g.meta?.genres || []), g.meta?.developer || ''].join(' '));
    return words.every((w) => hay.includes(w));
  });
}

/** First letter used for A to Z jumping. */
export const letterOf = (g: Game) => {
  const c = g.title.trim()[0]?.toUpperCase() || '#';
  return /[A-Z]/.test(c) ? c : '#';
};
