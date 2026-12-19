const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');

function createAudio(dir) {
  let worker;
  function stop() {
    worker?.kill();
    worker = null;
  }
  function command(action) {
    if (!['get', 'up', 'down', 'mute', 'prev', 'next'].includes(action) || process.platform !== 'win32') return null;
    if (!worker) {
      const proc = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'audio.ps1')],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      worker = proc;
      proc.pending = [];
      const finish = () => {
        if (worker === proc) worker = null;
        for (const resolve of proc.pending.splice(0)) resolve(null);
      };
      proc.on('error', finish);
      proc.stdin.on('error', finish);
      proc.on('close', finish);
      createInterface({ input: proc.stdout }).on('line', line => {
        let state = null;
        try { state = JSON.parse(line); } catch {}
        proc.pending.shift()?.(state);
      });
    }
    const proc = worker;
    return new Promise(resolve => {
      const timer = setTimeout(() => { proc.kill(); resolve(null); }, 8000);
      proc.pending.push(result => { clearTimeout(timer); resolve(result); });
      proc.stdin.write(action + '\n');
    });
  }
  return { command, stop };
}
module.exports = { createAudio };
