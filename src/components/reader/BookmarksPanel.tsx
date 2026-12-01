import { Trash2 } from 'lucide-react';
import type { Bookmark } from '../../types';
import { storage } from '../../services/storage/db';
import { relativeDate } from '../../utils/format';

export function BookmarksPanel({ items, onSelect }: { items: Bookmark[]; onSelect: (b: Bookmark) => void }) {
  if (!items.length) return <p className="text-sm leading-relaxed text-muted">No bookmarks in this book yet. Use the bookmark button in the toolbar to save your place.</p>;
  return (
    <ul className="-mx-2 flex flex-col">
      {items.map((b) => (
        <li key={b.id} className="group flex items-start gap-1 rounded-lg hover:bg-bg">
          <button className="min-w-0 flex-1 px-3 py-2.5 text-left" onClick={() => onSelect(b)}>
            <span className="block text-[11px] font-medium text-muted">
              {b.chapterTitle}
              {b.pdfPage !== undefined ? ` · Page ${b.pdfPage + 1}` : ''} · {relativeDate(b.createdAt)}
            </span>
            <span className="mt-1 line-clamp-3 block font-serif text-[13.5px] leading-snug">{b.excerpt}</span>
          </button>
          <button className="btn-icon mt-1.5 h-8 w-8 text-muted opacity-60 hover:opacity-100" aria-label="Delete bookmark" onClick={() => storage.deleteBookmark(b.id)}>
            <Trash2 size={15} />
          </button>
        </li>
      ))}
    </ul>
  );
}
