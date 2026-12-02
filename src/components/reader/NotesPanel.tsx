import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { Note } from '../../types';
import { colorVar } from '../common/colors';
import { relativeDate } from '../../utils/format';

export function NotesPanel({ notes, onOpen, onEdit, onDelete, onNew }: { notes: Note[]; onOpen: (n: Note) => void; onEdit: (n: Note) => void; onDelete: (n: Note) => void; onNew: () => void }) {
  const sorted = [...notes].sort((a, b) => a.chapter - b.chapter || a.block - b.block || a.sentence - b.sentence);
  return (
    <div className="flex flex-col gap-4">
      <button className="btn-soft self-start" onClick={onNew}>
        <Plus size={15} /> Note at current position
      </button>
      {!sorted.length && <p className="text-sm leading-relaxed text-muted">No notes in this book yet. Select some text and choose Note, or add one at your current position.</p>}
      <ul className="-mx-2 flex flex-col gap-1">
        {sorted.map((n) => (
          <li key={n.id} className="group rounded-lg hover:bg-bg">
            <button className="w-full px-3 pb-1 pt-2.5 text-left" onClick={() => onOpen(n)}>
              <span className="block text-[11px] font-medium text-muted">
                {n.chapterTitle} · {relativeDate(n.updatedAt)}
              </span>
              {n.quote && (
                <span className="mt-1.5 line-clamp-2 block border-l-[3px] pl-2 font-serif text-[13px] italic leading-snug text-ink/80" style={{ borderColor: colorVar(n.color) }}>
                  {n.quote}
                </span>
              )}
              <span className="mt-1.5 line-clamp-4 block whitespace-pre-line text-[13.5px] leading-snug">{n.text}</span>
            </button>
            <div className="flex justify-end gap-1 px-2 pb-1.5">
              <button className="btn-icon h-7 w-7 text-muted" aria-label="Edit note" onClick={() => onEdit(n)}>
                <Pencil size={13} />
              </button>
              <button className="btn-icon h-7 w-7 text-muted" aria-label="Delete note" onClick={() => onDelete(n)}>
                <Trash2 size={13} />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
