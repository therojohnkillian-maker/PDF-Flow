import { useEffect, useRef, useState } from 'react';
import { useLoadingState } from '../../services/loading';

/**
 * A thin bar along the top edge while something is loading. It waits 150 ms before appearing (so quick loads
 * don't flash), creeps forward when the work has no measurable progress, then completes and fades out.
 */
export function TopLoadingBar() {
  const { active, value } = useLoadingState();
  const [shown, setShown] = useState(false);
  const [width, setWidth] = useState(0);
  const [fading, setFading] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (active) {
      setFading(false);
      if (!shown) timers.current.push(setTimeout(() => setShown(true), 150));
      return;
    }
    if (shown) {
      setWidth(100);
      timers.current.push(setTimeout(() => setFading(true), 250));
      timers.current.push(
        setTimeout(() => {
          setShown(false);
          setFading(false);
          setWidth(0);
        }, 650),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active || !shown) return;
    if (value !== null) {
      setWidth((w) => Math.max(w, 8 + value * 88));
      return;
    }
    setWidth((w) => Math.max(w, 12));
    const t = setInterval(() => setWidth((w) => w + (90 - w) * 0.08), 300);
    return () => clearInterval(t);
  }, [active, shown, value]);

  if (!shown) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-[3px]"
      style={{ opacity: fading ? 0 : 1, transition: 'opacity 400ms ease' }}
      role="progressbar"
      aria-label="Loading"
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      data-top-loading
    >
      <div className="h-full rounded-r-full bg-primary shadow-[0_0_8px_rgb(var(--primary)/0.5)]" style={{ width: `${width}%`, transition: 'width 300ms ease-out' }} />
    </div>
  );
}
