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

export interface DisplayInfo extends DisplayMode { id: number; name: string; primary: boolean }
export interface DisplayState { activeDisplay: number; displays: DisplayInfo[] }

export interface GameSettings {
  performance?: string;
  pinned?: boolean;
  titleId?: string;
  swapButtons?: boolean;
  launcherMode?: 'auto' | 'show';
  launcherMouse?: boolean;
  steamArgs?: string;
  pcDisplay?: 'couchbox' | number | null;
  borderless?: boolean;
  displayModes?: Record<number, DisplayMode | null>;
  scale?: number;
  rpcs3Scale?: number;
  displayMode?: DisplayMode | null;
  extraArgs?: string;
  emulator?: string;
  favorite?: boolean;
  resumeFromSave?: boolean;
}

/** Game is the library game it belongs to. A first install isn't in the library, so it brings its own art. */
export interface Transfer {
  id: string; game: string; name: string; phase: string; done: number | null; total: number | null;
  cover: string | null; hero: string | null; logo: string | null;
}

export interface Game {
  logo?: string | null;
  pc?: boolean;
  launcherSkip?: string;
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
}

export interface SystemInfo { id: string; name: string; color: string; emulator: string; folder: string; installed: boolean }
export interface EmulatorInfo { id: string; name: string; path: string | null; notes: string | null; supportsScale: boolean; savesOnClose: boolean }
export interface XPad { slot: number; connected: boolean; battery: string; level: string }

export interface Session { memoryMb?: number; gameId: string; state: 'running' | 'suspended' | 'closing'; startedAt: number; suspendedAt: number | null; playedMs: number; emulator: string }

export interface Profile { id: string; name: string; color: string; createdAt: number }
export interface NasStatus { state: 'off' | 'syncing' | 'ok' | 'offline'; lastSync: number | null; error: string | null; pushed: number; pulled: number }
export interface SaveStatus { id: string; name: string; supported: boolean; note?: string; dirs: { name: string; path: string; state: 'linked' | 'shared' | 'missing' | 'error' }[] }

export type OverlayItem = 'fps' | 'frame' | 'gpu' | 'gpuTemp' | 'cpu' | 'vram' | 'ram' | 'clock';
export interface OverlaySettings {
  style: 'off' | 'bar' | 'detailed' | 'fps';
  position: 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';
  size: 'small' | 'medium' | 'large';
  show: OverlayItem[];
}
/** One performance reading. Anything this PC can't report is null. */
export interface Reading {
  timing: 'ready' | 'needsPermission' | 'signOut' | 'failed';
  frames: { fps: number; frameMs: number; history: number[] } | null;
  cpu: number | null;
  gpu: number | null;
  gpuTempC: number | null;
  vramUsed: number | null;
  vramTotal: number | null;
  ramUsed: number | null;
  ramTotal: number | null;
}
/** Screen is the width in pixels of the screen the game is on. */
export interface OverlayView { settings: OverlaySettings; screen: number; reading: Reading | null }

export interface Config {
  reserveMb?: number;
  deadZone?: number;
  swapButtons?: boolean;
  leader?: number;
  wakeResume?: boolean;
  displayId?: number | null;
  overlay: OverlaySettings;
  autoUpdate?: boolean;
  bootAnimation?: boolean;
  steamRoot?: string;
  autoMetadata?: boolean;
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
  gameSettings: Record<string, GameSettings>;
}

export interface AppState extends DisplayState {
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

export interface AudioState { index: number; names: string[]; volume: number; muted: boolean }
export interface GuideState { gameId?: string; pc: boolean; stage?: 'starting' | 'loading' | 'launcher' | 'playing' }
export interface UpdateState {
  phase: 'idle' | 'unavailable' | 'checking' | 'downloading' | 'ready' | 'installing' | 'failed' | 'current';
  version?: string; percent?: number; message?: string;
}

export interface CouchboxApi {
  onPreview(cb:(data:{id:string;pixels:number[]})=>void):Off;
  onRemote(cb:(data:{key:string;text:string})=>void):Off;
  pair(start:boolean):Promise<string|null>;
  bluetooth():Promise<void>;
  mods(id:string, action:string):Promise<string>;
  pressure():Promise<{available:number|null;sessions:Session[]}>;
  audio(action: 'get' | 'up' | 'down' | 'mute' | 'next' | 'prev'): Promise<AudioState | null>;
  guide(action: 'toggle' | 'home' | 'close' | 'back' | 'assist' | 'play'): Promise<void>;
  queue(action: 'toggle' | 'cancel' | 'next' | 'steam', id?: string): Promise<void>;
  updates(action: 'status' | 'check' | 'install'): Promise<UpdateState>;
  onUpdate(cb: (s: UpdateState) => void): Off;
  onBatchEnded(cb: () => void): Off;
  state(): Promise<AppState>;
  downloads(): Promise<Transfer[]>;
  rescan(): Promise<AppState>;
  fetchAllMetadata(force?: boolean): Promise<{ ok: boolean; error?: string; count?: number; cancelled?: boolean }>;
  fetchMetadata(id: string): Promise<Game | null>;
  saveConfig(patch: Partial<Config>): Promise<AppState>;
  saveGameSettings(id: string, s: Partial<GameSettings>): Promise<Game | null>;
  launch(id: string): Promise<{ ok: boolean; error?: string }>;
  suspendGame(id: string): Promise<boolean>;
  resumeGame(id: string): Promise<unknown>;
  closeGame(id: string): Promise<void>;
  displayModes(): Promise<DisplayMode[]>;
  power(action: 'hibernate' | 'sleep' | 'restart' | 'shutdown' | 'desktop'): Promise<void>;
  createProfile(name: string): Promise<{ profile: Profile; state: AppState }>;
  updateProfile(id: string, patch: Partial<Profile>): Promise<AppState>;
  removeProfile(id: string): Promise<AppState>;
  switchProfile(id: string, closeGames?: boolean): Promise<{ ok: boolean; needsClose?: number; state?: AppState }>;
  syncNas(): Promise<NasStatus>;
  overlayView(): Promise<OverlayView>;
  overlaySize(width: number, height: number): Promise<void>;
  allowFrameTiming(): Promise<boolean>;
  onOverlay(cb: (v: OverlayView) => void): Off;
  onDisplays(cb: (s: DisplayState) => void): Off;
  onState(cb: (s: AppState) => void): Off;
  onCover(cb: (c: { phase: 'starting' | 'resuming' | 'closing' | 'ready' | 'done'; gameId: string }) => void): Off;
  onNas(cb: (s: NasStatus) => void): Off;
  onPads(cb: (p: XPad[]) => void): Off;
  onSessions(cb: (s: Session[]) => void): Off;
  onHome(cb: (p: unknown) => void): Off;
  onGuide(cb: (p: GuideState | null) => void): Off;
  onGameStarted(cb: (p: { gameId: string; startedAt: number }) => void): Off;
  onGameEnded(cb: (p: { gameId: string; seconds: number; error: string | null; game: Game }) => void): Off;
  onMetaProgress(cb: (p: { done: number; total: number; game: Game }) => void): Off;
  onToast(cb: (p: { kind: string; text: string }) => void): Off;
}
