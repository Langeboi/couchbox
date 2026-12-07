// Soft UI sounds generated with WebAudio, so there are no audio assets to ship.
let ctx: AudioContext | null = null;

function tone(freq: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  try {
    ctx ??= new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + dur);
  } catch {
    /* audio not available */
  }
}

export const sound = {
  move: () => tone(880, 0.05, 0.025),
  confirm: () => { tone(660, 0.08, 0.05); setTimeout(() => tone(990, 0.12, 0.04), 60); },
  back: () => tone(440, 0.09, 0.04),
  launch: () => { tone(523, 0.15, 0.05); setTimeout(() => tone(784, 0.25, 0.05), 120); },
};
