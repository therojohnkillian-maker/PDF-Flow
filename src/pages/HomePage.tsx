import { Link } from 'react-router-dom';
import { useMemo } from 'react';
import { useLibrary } from '../hooks/useStores';
import { useSettings } from '../hooks/useSettings';
import { ImportZone } from '../components/library/ImportZone';
import { BookTile, ContinueCard } from '../components/library/BookCard';
import { PendingBookTile, usePendingTiles } from '../components/library/ImportProgress';
import { greeting } from '../utils/format';

export function HomePage() {
  const books = useLibrary();
  const pending = usePendingTiles();
  const { settings } = useSettings();
  const inProgress = useMemo(() => (books ?? []).filter((b) => b.lastOpenedAt && b.progress < 0.995).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, 3), [books]);
  const recentAdds = useMemo(() => [...(books ?? [])].sort((a, b) => b.addedAt - a.addedAt).slice(0, 10), [books]);
  const finished = (books ?? []).filter((b) => b.progress >= 0.995).length;
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="mx-auto max-w-[1180px] px-5 py-8 md:px-10 md:py-10">
      <header className="mb-9 flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="eyebrow mb-2.5">{today}</div>
          <h1 className="font-serif text-[30px] font-medium leading-[1.12] text-primary md:text-[38px]">
            {greeting()}
            {settings.userName ? `, ${settings.userName}` : ''}.
            <br />
            {inProgress.length ? 'Pick up where you left off.' : 'What will you read today?'}
          </h1>
          <p className="mt-2.5 text-[15px] text-muted">
            {books === null ? 'Opening your library…' : books.length === 0 ? 'Import a PDF or EPUB to begin.' : `${books.length} ${books.length === 1 ? 'book' : 'books'} on this device, ${inProgress.length} in progress.`}
          </p>
        </div>
        {books && books.length > 0 && (
          <dl className="hidden gap-7 text-[13px] text-muted sm:flex">
            <div>
              <dd className="font-serif text-[26px] font-medium tabular-nums text-ink">{inProgress.length}</dd>
              <dt>Reading</dt>
            </div>
            <div>
              <dd className="font-serif text-[26px] font-medium tabular-nums text-ink">{books.length}</dd>
              <dt>In library</dt>
            </div>
            <div>
              <dd className="font-serif text-[26px] font-medium tabular-nums text-ink">{finished}</dd>
              <dt>Finished</dt>
            </div>
          </dl>
        )}
      </header>

      {inProgress.length > 0 && (
        <section className="mb-10" aria-labelledby="h-continue">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 id="h-continue" className="font-serif text-[22px] font-medium text-primary">
              Continue reading
            </h2>
            <Link to="/recent" className="text-[13px] text-muted hover:text-primary">
              View all
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {inProgress.map((b) => (
              <ContinueCard key={b.id} book={b} />
            ))}
          </div>
        </section>
      )}

      {((books && books.length > 0) || pending.length > 0) && (
        <section className="mb-10" aria-labelledby="h-lib">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 id="h-lib" className="font-serif text-[22px] font-medium text-primary">
              My Library
            </h2>
            <Link to="/library" className="text-[13px] text-muted hover:text-primary">
              See all {books?.length ?? 0}
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-7 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {pending.map((j) => (
              <PendingBookTile key={j.id} job={j} />
            ))}
            {recentAdds.map((b) => (
              <BookTile key={b.id} book={b} />
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="h-import">
        {books && books.length > 0 && (
          <h2 id="h-import" className="mb-4 font-serif text-[22px] font-medium text-primary">
            Import documents
          </h2>
        )}
        <ImportZone large={books?.length === 0 && pending.length === 0} />
      </section>
    </div>
  );
}
