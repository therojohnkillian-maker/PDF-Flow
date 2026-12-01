import { Link } from 'react-router-dom';
import { useLibrary } from '../hooks/useStores';
import { Cover } from '../components/common/Cover';
import { ProgressBar } from '../components/common/ProgressBar';
import { FormatTag } from '../components/library/BookCard';
import { relativeDate } from '../utils/format';

export function RecentPage() {
  const books = (useLibrary() ?? []).filter((b) => b.lastOpenedAt).sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
  return (
    <div className="mx-auto max-w-[900px] px-5 py-8 md:px-10 md:py-10">
      <h1 className="mb-6 font-serif text-[30px] font-medium text-primary md:text-[34px]">Recent</h1>
      {books.length === 0 ? (
        <div className="card p-8 text-center text-sm text-muted">
          Books you open will appear here. <Link to="/library" className="font-semibold text-primary underline-offset-2 hover:underline">Go to your library</Link>
        </div>
      ) : (
        <ul className="card divide-y divide-line">
          {books.map((b) => (
            <li key={b.id}>
              <Link to={b.lastMode === 'listen' && b.hasText ? `/listen/${b.id}` : `/read/${b.id}`} className="flex items-center gap-4 px-4 py-3.5 hover:bg-bg/60">
                <Cover book={b} size="xs" className="w-11" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-serif text-[15px] font-semibold">{b.title}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                    <span className="truncate">{b.author}</span>
                    <FormatTag format={b.format} />
                  </div>
                  <ProgressBar value={b.progress} className="mt-2 h-[3px] max-w-[260px]" label="Progress" />
                </div>
                <div className="shrink-0 text-right text-xs text-muted">
                  <div>{relativeDate(b.lastOpenedAt)}</div>
                  <div className="mt-1">{Math.round(b.progress * 100)}%</div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
