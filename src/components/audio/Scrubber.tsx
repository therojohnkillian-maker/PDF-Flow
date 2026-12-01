import { useRef } from 'react';
import { player } from '../../services/player/PlayerService';
import { usePlayer } from '../../hooks/useStores';
import { formatClock } from '../../utils/format';

export function Scrubber({ className = '', compact = false }: { className?: string; compact?: boolean }) {
  const p = usePlayer();
  const ref = useRef<HTMLDivElement>(null);
  const frac = p.total ? Math.min(1, p.elapsed / p.total) : 0;
  const seek = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (r) player.seekFraction((clientX - r.left) / r.width);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') player.skip(-10);
    if (e.key === 'ArrowRight') player.skip(10);
  };
  return (
    <div className={`flex items-center gap-3 text-xs tabular-nums text-muted ${className}`}>
      {!compact && <span className="w-12 text-right">{formatClock(p.elapsed / p.speed)}</span>}
      <div
        ref={ref}
        role="slider"
        tabIndex={0}
        aria-label="Chapter position"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(frac * 100)}
        aria-valuetext={`${formatClock(p.elapsed / p.speed)} of ${formatClock(p.total / p.speed)}`}
        onKeyDown={onKey}
        onClick={(e) => seek(e.clientX)}
        className="group relative h-4 flex-1 cursor-pointer"
      >
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line" />
        <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-primary" style={{ width: `${frac * 100}%` }} />
        <div className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-[3px] ring-surface" style={{ left: `${frac * 100}%` }} />
      </div>
      {!compact && <span className="w-12">-{formatClock(Math.max(0, p.total - p.elapsed) / p.speed)}</span>}
    </div>
  );
}
