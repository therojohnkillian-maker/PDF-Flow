import { SPEEDS } from '../../types';

export function SpeedControl({ speed, onChange }: { speed: number; onChange: (s: number) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between text-xs text-muted">
        <label htmlFor="speed-slider">Playback speed</label>
        <b className="text-sm tabular-nums text-primary">{speed.toFixed(2).replace(/0$/, '')}×</b>
      </div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Speed presets">
        {SPEEDS.map((s) => (
          <button key={s} role="radio" aria-checked={Math.abs(speed - s) < 0.001} className="chip" onClick={() => onChange(s)}>
            {s.toFixed(s % 1 === 0 ? 1 : 2).replace(/(\.\d)0$/, '$1')}×
          </button>
        ))}
      </div>
      <input id="speed-slider" type="range" className="range" min={0.5} max={3} step={0.05} value={speed} onChange={(e) => onChange(Number(e.target.value))} aria-valuetext={`${speed} times`} />
    </div>
  );
}
