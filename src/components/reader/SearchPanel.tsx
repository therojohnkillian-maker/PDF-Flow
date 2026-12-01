import { Search } from 'lucide-react';
import type { BookContent, Loc } from '../../types';
import { useMemo } from 'react';

export interface SearchHit extends Loc {
  page?: number;
  before: string;
  match: string;
  after: string;
  chapterTitle: string;
}

export function searchBook(content: BookContent, query: string, limit = 400): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  content.chapters.forEach((ch, c) =>
    ch.blocks.forEach((b, bi) =>
      b.sentences.forEach((s, si) => {
        if (hits.length >= limit) return;
        const idx = s.toLowerCase().indexOf(q);
        if (idx >= 0) hits.push({ chapter: c, block: bi, sentence: si, page: b.page, chapterTitle: ch.title, before: s.slice(Math.max(0, idx - 50), idx), match: s.slice(idx, idx + q.length), after: s.slice(idx + q.length, idx + q.length + 70) });
      }),
    ),
  );
  return hits;
}

export function SearchPanel({ content, query, setQuery, onSelect, isPdfOriginal }: { content: BookContent; query: string; setQuery: (q: string) => void; onSelect: (h: SearchHit) => void; isPdfOriginal: boolean }) {
  const hits = useMemo(() => searchBook(content, query), [content, query]);
  return (
    <div className="flex h-full flex-col gap-3">
      <label className="flex items-center gap-2.5 rounded-full border border-line bg-bg px-4 py-2 text-sm focus-within:border-primary/50">
        <Search size={16} className="text-muted" aria-hidden />
        <span className="sr-only">Search in this book</span>
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search in this book" className="w-full bg-transparent outline-none placeholder:text-muted" />
      </label>
      {query.trim().length >= 2 && (
        <p className="px-1 text-xs text-muted" aria-live="polite">
          {hits.length === 0 ? 'No matches.' : `${hits.length}${hits.length >= 400 ? '+' : ''} ${hits.length === 1 ? 'match' : 'matches'}`}
        </p>
      )}
      <ul className="-mx-2 flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-thin">
        {hits.map((h, i) => (
          <li key={i}>
            <button className="w-full rounded-lg px-3 py-2.5 text-left hover:bg-bg" onClick={() => onSelect(h)}>
              <span className="mb-1 block text-[11px] font-medium text-muted">
                {isPdfOriginal && h.page !== undefined ? `Page ${h.page + 1}` : h.chapterTitle}
              </span>
              <span className="font-serif text-[13.5px] leading-snug">
                …{h.before}
                <mark className="rounded-sm bg-[rgb(var(--search-hl))] px-0.5 text-ink">{h.match}</mark>
                {h.after}…
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
