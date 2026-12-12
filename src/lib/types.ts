export interface GameMeta {
  found: boolean;
  title?: string;
  description?: string;
  rating?: number | null;
  ratingCount?: number;
  year?: number | null;
  genres?: string[];
  modes?: string[];
  developer?: string | null;
}

export interface DisplayMode { width: number; height: number; hz: number }

export interface GameSettings {
  scale?: number;
  displayMode?: DisplayMode | null;
  extraArgs?: string;
  emulator?: string;
  favorite?: boolean;
  resumeFromSave?: boolean;
}

export interface Game {
  id: string;
  system: string;
  name: string;
  title: string;
  file: string;
  addedAt?: number;
  meta: GameMeta | null;
  cover: string | null;
  hero: string | null;
  playtime: { seconds: number; lastPlayed: number | null; sessions: number };
  settings: GameSettings;
  /** PC store games (Steam, Epic, EA app, Rockstar). */
  pc?: boolean;
  store?: 'steam' | 'epic' | 'ea' | 'rockstar';
  storeId?: string | null;
  installDir?: string;
}

export interface SystemInfo { id: string; name: string; color: string; emulator: string; folder: string; installed: boolean; pc?: boolean }
export interface EmulatorInfo { id: string; name: string; path: string | null; notes: string | null; supportsScale: boolean; savesOnClose: boolean }
export interface XPad { slot: number; connected: boolean; battery: string; level: string }

export interface Session { gameId: string; state: 'running' | 'suspended' | 'closing'; startedAt: number; suspendedAt: number | null; playedMs: number; emulator: string; pc?: boolean; waiting?: boolean }

export interface Profile { id: string; name: string; color: string; createdAt: number }
export interface NasStatus { state: 'off' | 'syncing' | 'ok' | 'offline'; lastSync: number | null; error: string | null; pushed: number; pulled: number }
export interface SaveStatus { id: string; name: string; supported: boolean; note?: string; dirs: { name: string; path: string; state: 'linked' | 'shared' | 'missing' | 'error' }[] }

export interface Config {
  emulatorRoot: string;
  romRoot: string;
  emulators: Record<string, { path?: string; args?: string[] }>;
  systems: Record<string, { folder?: string; emulator?: string; core?: string }>;
  retroarchCores: string;
  igdb: { clientId: string; clientSecret: string };
  startOnLogin: boolean;
  quitComboMs: number;
  quickResume: boolean;
  quickResumeSlots: number;
  separateSaves: boolean;
  askProfileOnStart: boolean;
  nas: { enabled: boolean; path: string };
  pcStores: Record<string, boolean>;
  gameSettings: Record<string, GameSettings>;
}

export interface AppState {
  config: Config;
  systems: SystemInfo[];
  emulators: EmulatorInfo[];
  games: Game[];
  sessions: Session[];
  profiles: Profile[];
  activeProfile: string;
  nas: NasStatus;
  saves: SaveStatus[] | null;
  pads: XPad[];
  platform: string;
  version: string;
}

type Off = () => void;

export interface CouchboxApi {
  state(): Promise<AppState>;
  rescan(): Promise<AppState>;
  fetchAllMetadata(force?: boolean): Promise<{ ok: boolean; error?: string; count?: number }>;
  fetchMetadata(id: string): Promise<Game | null>;
  saveConfig(patch: Partial<Config>): Promise<AppState>;
  saveGameSettings(id: string, s: Partial<GameSettings>): Promise<Game | null>;
  launch(id: string): Promise<{ ok: boolean; error?: string }>;
  suspendGame(id: string): Promise<boolean>;
  resumeGame(id: string): Promise<unknown>;
  closeGame(id: string): Promise<void>;
  displayModes(): Promise<DisplayMode[]>;
  peekCover(id: string): Promise<void>;
  power(action: 'sleep' | 'restart' | 'shutdown' | 'desktop'): Promise<void>;
  createProfile(name: string): Promise<{ profile: Profile; state: AppState }>;
  updateProfile(id: string, patch: Partial<Profile>): Promise<AppState>;
  removeProfile(id: string): Promise<AppState>;
  switchProfile(id: string, closeGames?: boolean): Promise<{ ok: boolean; needsClose?: number; state?: AppState }>;
  syncNas(): Promise<NasStatus>;
  onState(cb: (s: AppState) => void): Off;
  onCover(cb: (c: { phase: 'starting' | 'resuming' | 'closing' | 'ready' | 'peek' | 'done'; gameId: string; pc?: boolean }) => void): Off;
  onNas(cb: (s: NasStatus) => void): Off;
  onPads(cb: (p: XPad[]) => void): Off;
  onSessions(cb: (s: Session[]) => void): Off;
  onHome(cb: (p: unknown) => void): Off;
  onGuide(cb: (p: unknown) => void): Off;
  onGameStarted(cb: (p: { gameId: string; startedAt: number }) => void): Off;
  onGameEnded(cb: (p: { gameId: string; seconds: number; error: string | null; game: Game }) => void): Off;
  onMetaProgress(cb: (p: { done: number; total: number; game: Game }) => void): Off;
  onToast(cb: (p: { kind: string; text: string }) => void): Off;
}

declare global {
  interface Window { couchbox?: CouchboxApi }
}
