const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const h = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('couchbox', {
  state: () => ipcRenderer.invoke('state'),
  audio: action => ipcRenderer.invoke('audio', action),
  guide: action => ipcRenderer.invoke('guide:action', action),
  queue: (action, id) => ipcRenderer.invoke('queue', action, id),
  updates: action => ipcRenderer.invoke('updates', action),
  onUpdate: on('update'),
  onBatchEnded: on('batch-ended'),
  downloads: () => ipcRenderer.invoke('downloads'),
  rescan: () => ipcRenderer.invoke('rescan'),
  fetchAllMetadata: (force) => ipcRenderer.invoke('meta:fetchAll', force),
  fetchMetadata: (id) => ipcRenderer.invoke('meta:fetch', id),
  saveConfig: (patch) => ipcRenderer.invoke('config:save', patch),
  saveGameSettings: (id, s) => ipcRenderer.invoke('game:settings', id, s),
  launch: (id) => ipcRenderer.invoke('game:launch', id),
  suspendGame: (id) => ipcRenderer.invoke('game:suspend', id),
  resumeGame: (id) => ipcRenderer.invoke('game:resume', id),
  closeGame: (id) => ipcRenderer.invoke('game:close', id),
  displayModes: () => ipcRenderer.invoke('display:modes'),
  power: (action) => ipcRenderer.invoke('power', action),
  createProfile: (name) => ipcRenderer.invoke('profiles:create', name),
  updateProfile: (id, patch) => ipcRenderer.invoke('profiles:update', id, patch),
  removeProfile: (id) => ipcRenderer.invoke('profiles:remove', id),
  switchProfile: (id, closeGames) => ipcRenderer.invoke('profiles:switch', id, closeGames),
  syncNas: () => ipcRenderer.invoke('nas:sync'),
  onState: on('state'),
  onDisplays: on('displays'),
  onCover: on('cover'),
  onNas: on('nas'),
  onPads: on('pads'),
  onSessions: on('sessions'),
  onHome: on('home'),
  onGuide: on('guide'),
  onGameStarted: on('game-started'),
  onGameEnded: on('game-ended'),
  onMetaProgress: on('meta-progress'),
  onToast: on('toast'),
});
