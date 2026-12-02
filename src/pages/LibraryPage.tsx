import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLibrary } from '../hooks/useStores';
import { BookTile } from '../components/library/BookCard';
import { ImportZone } from '../components/library/ImportZone';
import { PendingBookTile, usePendingTiles } from '../components/library/ImportProgress';
import type { BookMeta } from '../types';

type Sort = 'recent' | 'added' | 'title' | 'author';
const SORTS: { id: Sort; label: string; fn: (a: BookMeta, b: BookMeta) => number }[] = [
  { id: 'recent', label: 'Recently opened', fn: (a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || b.addedAt - a.addedAt },
  { id: 'added', label: 'Recently added', fn: (a, b) => b.addedAt - a.addedAt },
  { id: 'title', label: 'Title', fn: (a, b) => a.title.localeCompare(b.title) },
  { id: 'author', label: 'Author', fn: (a, b) => a.author.localeCompare(b.author) },
];

export function LibraryPage() {
  const books = useLibrary();
  const pending = usePendingTiles();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [format, setFormat] = useState<'all' | 'pdf' | 'epub'>('all');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (books ?? [])
      .filter((b) => (format === 'all' || b.format === format) && (!needle || b.title.toLowerCase().includes(needle) || b.author.toLowerCase().includes(needle)))
      .sort(SORTS.find((s) => s.id === sort)!.fn);
  }, [books, q, sort, format]);

  return (
    <div className="mx-auto max-w-[1180px] px-5 py-8 md:px-10 md:py-10">
      <h1 className="mb-6 font-serif text-[30px] font-medium text-primary md:text-[34px]">My Library</h1>
      {books && books.length > 0 && (
        <div className="mb-7 flex flex-wrap items-center gap-3">
          <label className="flex min-w-[220px] max-w-[420px] flex-1 items-center gap-2.5 rounded-full border border-line bg-surface px-4 py-2 text-sm text-muted focus-within:border-primary/50">
            <Search size={16} aria-hidden />
            <span className="sr-only">Search your library</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles and authors" className="w-full bg-transparent text-ink outline-none placeholder:text-muted" />
          </label>
          <div className="seg" role="radiogroup" aria-label="Format">
            {(['all', 'pdf', 'epub'] as const).map((f) => (
              <button key={f} role="radio" aria-checked={format === f} onClick={() => setFormat(f)}>
                {f === 'all' ? 'All' : f.toUpperCase()}
              </button>
            ))}
          </div>
          <label className="ml-auto flex items-center gap-2 text-[13px] text-muted">
            Sort
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-ink">
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {books && books.length > 0 && list.length === 0 && <p className="mb-10 text-sm text-muted">No books match “{q}”.</p>}
      {(list.length > 0 || pending.length > 0) && (
        <div className="mb-12 grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {pending.map((j) => (
            <PendingBookTile key={j.id} job={j} />
          ))}
          {list.map((b) => (
            <BookTile key={b.id} book={b} />
          ))}
        </div>
      )}
      <ImportZone large={books?.length === 0 && pending.length === 0} />
    </div>
  );
}
