import { Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLibrary } from '../hooks/useStores';
import { storage } from '../services/storage/db';
import { SUMMARY_VERSION } from '../services/summary/summarize';
import { Cover } from '../components/common/Cover';
import { FormatTag } from '../components/library/BookCard';
import type { BookSummary } from '../types';

export default function SummariesPage() {
  const books = useLibrary();
  const [cached, setCached] = useState<Map<string, BookSummary>>(new Map());

  useEffect(() => {
    if (!books) return;
    Promise.all(books.map((b) => storage.getSummary(b.id))).then((list) => setCached(new Map(list.filter((s): s is BookSummary => !!s && s.version === SUMMARY_VERSION).map((s) => [s.bookId, s]))));
  }, [books]);

  const sorted = [...(books ?? [])].sort((a, b) => (b.lastOpenedAt ?? b.addedAt) - (a.lastOpenedAt ?? a.addedAt));

  return (
    <div className="mx-auto max-w-[900px] px-5 py-8 md:px-10 md:py-10">
      <h1 className="mb-2 font-serif text-[30px] font-medium text-primary md:text-[34px]">Summaries</h1>
      <p className="mb-7 max-w-[60ch] text-sm leading-relaxed text-muted">Key points, key topics and a chapter-by-chapter summary of every book, generated on this device. Open one to read it or listen to it.</p>
      {sorted.length === 0 ? (
        <div className="card flex flex-col items-center gap-3 p-10 text-center">
          <Sparkles className="text-secondary" size={28} aria-hidden />
          <p className="max-w-sm text-sm leading-relaxed text-muted">Import a book and its summary will be available here.</p>
          <Link to="/library" className="btn-soft mt-1">
            Go to your library
          </Link>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {sorted.map((b) => {
            const s = cached.get(b.id);
            return (
              <li key={b.id}>
                <div className="card flex gap-4 p-4">
                  <Cover book={b} size="sm" className="w-[64px]" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex items-start gap-2">
                      <h2 className="line-clamp-2 flex-1 font-serif text-base font-semibold leading-snug">{b.title}</h2>
                      <FormatTag format={b.format} />
                    </div>
                    <p className="mt-0.5 truncate text-[13px] text-muted">{b.author}</p>
                    {b.hasText ? (
                      s ? (
                        <p className="mt-2 line-clamp-2 font-serif text-[13.5px] italic leading-snug text-ink/80">{s.keyPoints[0]?.text}</p>
                      ) : (
                        <p className="mt-2 text-[12.5px] text-muted">The summary is generated the first time you open it. This takes a few seconds.</p>
                      )
                    ) : (
                      <p className="mt-2 text-[12.5px] text-muted">No text layer (scanned PDF), so this book can't be summarised yet.</p>
                    )}
                    {b.hasText && (
                      <Link to={`/summary/${b.id}`} className="btn-primary mt-3 self-start" aria-label={`Open summary of ${b.title}`}>
                        <Sparkles size={14} /> {s ? 'Open summary' : 'Generate summary'}
                      </Link>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
