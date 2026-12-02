/** Determinate progress, or an indeterminate sweep when `value` is null. */
export function ProgressBar({ value, className = '', label }: { value: number | null; className?: string; label?: string }) {
  if (value === null) {
    return (
      <div className={`h-[5px] overflow-hidden rounded-full bg-line ${className}`} role="progressbar" aria-label={label} aria-busy="true">
        <div className="bar-indeterminate h-full rounded-full bg-primary" />
      </div>
    );
  }
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className={`h-[5px] overflow-hidden rounded-full bg-line ${className}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}
