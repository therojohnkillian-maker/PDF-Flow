import { useEffect, useState } from 'react';
import type { BookMeta } from '../../types';
import { Cover } from './Cover';
import { ProgressBar } from './ProgressBar';

/**
 * Progress that never stalls: it jumps to each reported step, then creeps toward `ceiling`
 * (the next step) while that step's work, which can't be measured, is running.
 */
export function useCreep(value: number, ceiling: number) {
  const [v, setV] = useState(value);
  useEffect(() => setV((cur) => Math.max(cur, value)), [value]);
  useEffect(() => {
    const t = setInterval(() => setV((cur) => (cur < ceiling ? cur + (ceiling - cur) * 0.07 : cur)), 200);
    return () => clearInterval(t);
  }, [ceiling]);
  return Math.min(v, 1);
}

interface Props {
  /** Shown with its cover once known. */
  book?: Pick<BookMeta, 'id' | 'title' | 'author' | 'coverUrl'> | null;
  title?: string;
  label: string;
  value: number;
  ceiling?: number;
  compact?: boolean;
}

/** Centred progress for opening a book or preparing PDF pages. */
export function LoadingPanel({ book, title, label, value, ceiling, compact = false }: Props) {
  const shown = useCreep(value, ceiling ?? Math.min(0.97, value + 0.25));
  const pct = Math.round(shown * 100);
  return (
    <div className="grid h-full place-items-center p-6" role="status" aria-live="polite" data-loading-panel>
      <div className={`flex w-full flex-col items-center text-center ${compact ? 'max-w-[260px] gap-3' : 'max-w-[300px] gap-4'}`}>
        {!compact &&
          (book ? (
            <Cover book={book} className="w-[112px]" size="sm" />
          ) : (
            <div className="skeleton aspect-[2/3] w-[112px] rounded-[4px_8px_8px_4px]" aria-hidden />
          ))}
        {(book || title) && (
          <div className="min-w-0">
            <div className="line-clamp-2 font-serif text-[17px] font-medium text-ink">{book?.title ?? title}</div>
            {book?.author && <div className="mt-0.5 truncate text-[12.5px] text-muted">{book.author}</div>}
          </div>
        )}
        <div className="w-full">
          <ProgressBar value={shown} className="h-[4px]" label={label} />
          <div className="mt-2 flex justify-between gap-3 text-[12px] text-muted">
            <span className="truncate">{label}</span>
            <span className="tabular-nums">{pct}%</span>
          </div>
        </div>
      </div>
    </div>
  );
}
