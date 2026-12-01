import type { Chapter } from '../../types';

export function TocPanel({ chapters, current, onSelect }: { chapters: Chapter[]; current: number; onSelect: (i: number) => void }) {
  return (
    <nav aria-label="Table of contents">
      <h2 className="eyebrow mb-3 px-2">Contents</h2>
      <ol className="flex flex-col gap-0.5">
        {chapters.map((c, i) => (
          <li key={i}>
            <button
              onClick={() => onSelect(i)}
              aria-current={i === current ? 'true' : undefined}
              className={`flex w-full gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] leading-snug ${i === current ? 'bg-surface font-semibold text-primary shadow-sm' : 'text-ink hover:bg-surface/60'}`}
            >
              <span className="w-5 shrink-0 tabular-nums text-muted">{i + 1}</span>
              <span className="line-clamp-2">{c.title}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
