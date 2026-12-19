// Download in the background. Restart only on explicit request while idle.
function createUpdates(client, busy, send) {
  let status = client ? { phase: 'idle' } : { phase: 'unavailable' };
  const set = next => {
    status = next;
    send('update', status);
    if (next.phase === 'ready') send('toast', { text: 'Couchbox update ready · Restart from Settings' });
    return status;
  };
  if (!client) return () => status;
  client.autoDownload = true;
  client.autoInstallOnAppQuit = false;
  client.allowPrerelease = false;
  client.allowDowngrade = false;
  const fail = err => set({ phase: 'failed', message: /404|no published|no releases/i.test(String(err))
    ? 'No compatible GitHub release found' : 'Update failed · Check connection and retry' });
  client.on('error', fail);
  client.on('update-available', info => set({ phase: 'downloading', version: info.version, percent: 0 }));
  client.on('download-progress', info => set({ ...status, percent: Math.floor(info.percent) }));
  client.on('update-not-available', () => set({ phase: 'current' }));
  client.on('update-downloaded', info => set({ phase: 'ready', version: info.version }));
  return async action => {
    if (action === 'install' && status.phase === 'ready') {
      if (busy()) throw Error('Finish games, downloads and save sync before restarting.');
      set({ phase: 'installing' });
      client.quitAndInstall(false, true);
    }
    if (action === 'check' && ['idle', 'current', 'failed'].includes(status.phase)) {
      set({ phase: 'checking' });
      try {
        const result = await client.checkForUpdates();
        result?.downloadPromise?.catch(fail);
        if (!result && status.phase === 'checking') set({ phase: 'unavailable' });
      } catch (e) { fail(e); }
    }
    return status;
  };
}

module.exports = { createUpdates };
