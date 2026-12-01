import { Bookmark as BookmarkIcon, Trash2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useMemo } from 'react';
import { useBookmarks, useLibrary } from '../hooks/useStores';
import { storage } from '../services/storage/db';
import { Cover } from '../components/common/Cover';
import { relativeDate } from '../utils/format';

export default function BookmarksPage() {
  const bookmarks = useBookmarks();
  const books = useLibrary();
  const navigate = useNavigate();
  const groups = useMemo(() => {
    const byBook = new Map<string, typeof bookmarks>();
    bookmarks.forEach((b) => byBook.set(b.bookId, [...(byBook.get(b.bookId) ?? []), b]));
    return [...byBook.entries()].map(([bookId, items]) => ({ book: books?.find((x) => x.id === bookId), items: items.sort((a, b) => a.chapter - b.chapter || a.block - b.block) })).filter((g) => g.book);
  }, [bookmarks, books]);

  return (
    <div className="mx-auto max-w-[900px] px-5 py-8 md:px-10 md:py-10">
      <h1 className="mb-6 font-serif text-[30px] font-medium text-primary md:text-[34px]">Bookmarks</h1>
      {groups.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 p-10 text-center">
          <BookmarkIcon className="text-secondary" size={28} aria-hidden />
          <p className="max-w-sm text-sm leading-relaxed text-muted">Bookmarks you add while reading appear here, grouped by book.</p>
          <Link to="/library" className="btn-soft mt-1">
            Open a book
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {groups.map(({ book, items }) => (
            <section key={book!.id} aria-labelledby={`bm-${book!.id}`}>
              <div className="mb-3 flex items-center gap-3">
                <Cover book={book!} size="xs" className="w-8" />
                <div>
                  <h2 id={`bm-${book!.id}`} className="font-serif text-[17px] font-semibold">
                    {book!.title}
                  </h2>
                  <p className="text-xs text-muted">
                    {items.length} {items.length === 1 ? 'bookmark' : 'bookmarks'}
                  </p>
                </div>
              </div>
              <ul className="card divide-y divide-line">
                {items.map((b) => (
                  <li key={b.id} className="flex items-start gap-2">
                    <button className="min-w-0 flex-1 px-4 py-3.5 text-left hover:bg-bg/60" onClick={() => navigate(`/read/${b.bookId}`, { state: { goto: { chapter: b.chapter, block: b.block, sentence: b.sentence, pdfPage: b.pdfPage } } })}>
                      <span className="block text-[11.5px] font-medium text-muted">
                        {b.chapterTitle}
                        {b.pdfPage !== undefined ? ` · Page ${b.pdfPage + 1}` : ''} · {relativeDate(b.createdAt)}
                      </span>
                      <span className="mt-1 line-clamp-2 block font-serif text-[14.5px] leading-snug">{b.excerpt}</span>
                    </button>
                    <button className="btn-icon mr-2 mt-3 text-muted" aria-label="Delete bookmark" onClick={() => storage.deleteBookmark(b.id)}>
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
