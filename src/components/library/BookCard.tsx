import { BookOpen, Headphones, MoreHorizontal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { BookMeta } from '../../types';
import { Cover } from '../common/Cover';
import { ProgressBar } from '../common/ProgressBar';
import { ConfirmDialog } from '../common/Dialog';
import { storage } from '../../services/storage/db';
import { player } from '../../services/player/PlayerService';
import { relativeDate } from '../../utils/format';
import { Popover } from '../audio/Popover';

export function FormatTag({ format }: { format: BookMeta['format'] }) {
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${format === 'epub' ? 'bg-accent text-primary' : 'bg-line text-ink'}`}>{format.toUpperCase()}</span>;
}

function useDelete(book: BookMeta) {
  const [confirm, setConfirm] = useState(false);
  const dialog = (
    <ConfirmDialog
      open={confirm}
      title={`Delete “${book.title}”?`}
      confirmLabel="Delete book"
      danger
      onClose={() => setConfirm(false)}
      onConfirm={async () => {
        if (player.getState().book?.id === book.id) player.close();
        await storage.deleteBook(book.id);
        setConfirm(false);
      }}
    >
      This removes the book, its bookmarks, highlights and reading position from this device.
    </ConfirmDialog>
  );
  return { open: () => setConfirm(true), dialog };
}

export function BookTile({ book }: { book: BookMeta }) {
  const navigate = useNavigate();
  const del = useDelete(book);
  return (
    <div className="group flex min-w-0 flex-col gap-2.5">
      <Link to={`/read/${book.id}`} className="block rounded-lg transition-transform group-hover:-translate-y-0.5" aria-label={`Read ${book.title}`}>
        <Cover book={book} className="w-full" />
      </Link>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h4 className="line-clamp-2 font-serif text-sm font-semibold leading-snug">{book.title}</h4>
          <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted">
            <span className="truncate">{book.author}</span> <FormatTag format={book.format} />
          </p>
          {book.progress > 0 && <ProgressBar value={book.progress} className="mt-2 h-[3px]" label="Progress" />}
        </div>
        <Popover
          label={`Actions for ${book.title}`}
          side="bottom"
          trigger={() => (
            <button className="btn-icon h-8 w-8 text-muted" aria-label={`More actions for ${book.title}`}>
              <MoreHorizontal size={16} />
            </button>
          )}
        >
          <div className="-m-2 flex flex-col text-sm">
            <button className="flex items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-bg" onClick={() => navigate(`/read/${book.id}`)}>
              <BookOpen size={16} /> Read
            </button>
            {book.hasText && (
              <button className="flex items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-bg" onClick={() => navigate(`/listen/${book.id}`)}>
                <Headphones size={16} /> Listen
              </button>
            )}
            <button className="flex items-center gap-3 rounded-lg px-3 py-2 text-left text-danger hover:bg-bg" onClick={del.open}>
              <Trash2 size={16} /> Delete from device
            </button>
          </div>
        </Popover>
      </div>
      {del.dialog}
    </div>
  );
}

export function ContinueCard({ book }: { book: BookMeta }) {
  const listening = book.lastMode === 'listen' && book.hasText;
  const chapterInfo = book.format === 'pdf' && book.pageCount ? `${book.pageCount} pages` : `${book.chapterCount} chapters`;
  return (
    <article className="card flex gap-4 p-4">
      <Link to={`/read/${book.id}`} tabIndex={-1} aria-hidden>
        <Cover book={book} size="sm" className="w-[84px]" />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col">
        <h3 className="line-clamp-2 font-serif text-base font-semibold leading-snug">{book.title}</h3>
        <div className="mt-1 truncate text-[13px] text-muted">{book.author}</div>
        <ProgressBar value={book.progress} className="my-3" label={`${Math.round(book.progress * 100)}% read`} />
        <div className="flex justify-between gap-2 text-xs text-muted">
          <span>
            {Math.round(book.progress * 100)}% · {chapterInfo}
          </span>
          <span>{relativeDate(book.lastOpenedAt)}</span>
        </div>
        <Link to={listening ? `/listen/${book.id}` : `/read/${book.id}`} className="btn-primary mt-3 self-start">
          {listening ? 'Continue listening' : 'Continue reading'} →
        </Link>
      </div>
    </article>
  );
}
