import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Small anchored panel that closes on outside click or Escape. */
export function Popover({ trigger, children, align = 'right', side = 'top', label }: { trigger: (open: boolean) => ReactNode; children: ReactNode; align?: 'left' | 'right'; side?: 'top' | 'bottom'; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <div onClick={() => setOpen((o) => !o)}>{trigger(open)}</div>
      {open && (
        <div role="dialog" aria-label={label} className={`card absolute z-40 w-[300px] max-w-[calc(100vw-24px)] p-4 shadow-soft ${align === 'right' ? 'right-0' : 'left-0'} ${side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'}`}>
          {children}
        </div>
      )}
    </div>
  );
}
