import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { HighlightColor } from '../../types';
import { ColorSwatches, colorVar } from '../common/colors';

export interface NoteDraft {
  id?: string;
  quote: string;
  text: string;
  color: HighlightColor;
  chapterTitle: string;
}

/** Modal editor for creating or editing a note on a passage. */
export function NoteEditor({ draft, onSave, onDelete, onClose }: { draft: NoteDraft | null; onSave: (d: NoteDraft) => void; onDelete?: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [color, setColor] = useState<HighlightColor>('yellow');
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!draft) return;
    setText(draft.text);
    setColor(draft.color);
    setTimeout(() => area.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, onClose]);

  if (!draft) return null;
  const save = () => onSave({ ...draft, text: text.trim(), color });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="note-title"
        className="card safe-bottom flex max-h-[90vh] w-full max-w-lg flex-col gap-4 rounded-b-none p-5 shadow-soft sm:rounded-b-xl2 sm:p-6"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="note-title" className="text-base font-semibold">
            {draft.id ? 'Edit note' : 'New note'}
          </h2>
          <span className="truncate text-xs text-muted">{draft.chapterTitle}</span>
        </div>
        {draft.quote && (
          <blockquote className="max-h-32 overflow-y-auto rounded-r-lg border-l-[3px] py-1 pl-3 font-serif text-[14.5px] italic leading-relaxed text-ink/85 scrollbar-thin" style={{ borderColor: colorVar(color) }}>
            {draft.quote}
          </blockquote>
        )}
        <label htmlFor="note-text" className="sr-only">
          Note
        </label>
        <textarea
          id="note-text"
          ref={area}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && save()}
          rows={5}
          placeholder="Write your thoughts about this passage…"
          className="w-full resize-y rounded-xl border border-line bg-bg px-4 py-3 text-[15px] leading-relaxed outline-none placeholder:text-muted focus:border-primary/50"
        />
        <div className="flex items-center justify-between gap-3">
          <ColorSwatches value={color} onPick={setColor} size={24} label="Note colour" />
          <span className="hidden text-[11px] text-muted sm:inline">Ctrl + Enter to save</span>
        </div>
        <div className="flex items-center justify-between gap-2 pt-1">
          {draft.id && onDelete ? (
            <button type="button" className="btn text-danger hover:bg-danger/5" onClick={() => onDelete(draft.id!)}>
              <Trash2 size={15} /> Delete
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={!text.trim()}>
              Save note
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
