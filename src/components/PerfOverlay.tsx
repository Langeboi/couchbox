import type { OverlayItem, OverlaySettings, Reading } from '../lib/types';

export const STYLES = [
  { id: 'off', name: 'Off' }, { id: 'bar', name: 'Bar' }, { id: 'detailed', name: 'Detailed' }, { id: 'fps', name: 'FPS only' },
] as const;

const percent = (n?: number | null) => n == null ? null : Math.round(n) + '';
const gigabytes = (n?: number | null) => n == null ? null : (n / 1024 ** 3).toFixed(1);
const fps = (r?: Reading | null) => r?.frames ? Math.round(r.frames.fps) + '' : '–';

/** What the bar can show, in order. A reading this PC doesn't have is left out. */
export const ITEMS: { id: OverlayItem; name: string; label: string; unit: string; value(r?: Reading | null): string | null }[] = [
  { id: 'fps', name: 'FPS', label: 'FPS', unit: '', value: fps },
  { id: 'frame', name: 'Frame time', label: 'Frame', unit: 'ms', value: r => r?.frames ? r.frames.frameMs.toFixed(1) : '–' },
  { id: 'gpu', name: 'GPU load', label: 'GPU', unit: '%', value: r => percent(r?.gpu) },
  { id: 'gpuTemp', name: 'GPU temperature', label: 'GPU', unit: '°C', value: r => percent(r?.gpuTempC) },
  { id: 'cpu', name: 'CPU load', label: 'CPU', unit: '%', value: r => percent(r?.cpu) },
  { id: 'vram', name: 'VRAM', label: 'VRAM', unit: 'GB', value: r => gigabytes(r?.vramUsed) },
  { id: 'ram', name: 'RAM', label: 'RAM', unit: 'GB', value: r => gigabytes(r?.ramUsed) },
  { id: 'clock', name: 'Clock', label: '', unit: '', value: () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
];

/** Frame times around the usual one, so a stutter stands out as a spike. */
function Graph({ history, usual }: { history: number[]; usual: number }) {
  const y = (ms: number) => 58 - Math.max(-0.5, Math.min(1.5, ms / usual - 1)) * 34;
  const points = history.map((ms, i) => `${(i * 400 / Math.max(1, history.length - 1)).toFixed(1)},${y(ms).toFixed(1)}`).join(' ');
  return <svg className="perf-graph" viewBox="0 0 400 80" preserveAspectRatio="none" aria-hidden>
    <polyline points={points} vectorEffect="non-scaling-stroke" />
  </svg>;
}

function Meter({ label, value, share }: { label: string; value: string | null; share: number }) {
  if (value == null) return null;
  return <div className="perf-meter"><i>{label}</i><em><s style={{ width: Math.min(100, share) + '%' }} /></em><b>{value}</b></div>;
}

export function PerfOverlay({ settings, reading: r }: { settings: OverlaySettings; reading?: Reading | null }) {
  if (settings.style === 'fps') return <div className="perf perf-fps"><b>{fps(r)}</b><i>FPS</i></div>;
  if (settings.style === 'detailed') {
    const of = (used?: number | null, total?: number | null) => used && total ? used / total * 100 : 0;
    const gb = (n?: number | null) => n == null ? null : gigabytes(n) + ' GB';
    const load = (n?: number | null) => n == null ? null : percent(n) + '%';
    return <div className="perf perf-detailed">
      <div className="perf-top"><b>{fps(r)}</b><i>FPS</i></div>
      <div className="perf-head"><i>Frame time</i><b>{r?.frames ? r.frames.frameMs.toFixed(1) + ' ms' : '–'}</b></div>
      <Graph history={r?.frames?.history || []} usual={r?.frames?.frameMs || 1} />
      <Meter label="GPU" value={load(r?.gpu)} share={r?.gpu || 0} />
      <Meter label="CPU" value={load(r?.cpu)} share={r?.cpu || 0} />
      <Meter label="VRAM" value={gb(r?.vramUsed)} share={of(r?.vramUsed, r?.vramTotal)} />
      <Meter label="RAM" value={gb(r?.ramUsed)} share={of(r?.ramUsed, r?.ramTotal)} />
    </div>;
  }
  if (settings.style !== 'bar') return null;
  return <div className="perf perf-bar">
    {ITEMS.filter(i => settings.show.includes(i.id)).map(i => {
      const value = i.value(r);
      return value != null && <span key={i.id}>{i.label && <i>{i.label}</i>}<b>{value}</b>{i.unit && <u>{i.unit}</u>}</span>;
    })}
  </div>;
}
