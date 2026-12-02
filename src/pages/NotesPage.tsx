import { Highlighter, Pencil, Search, StickyNote, Trash2 } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useHighlights, useLibrary, useNotes } from '../hooks/useStores';
import { storage } from '../services/storage/db';
import { Cover } from '../components/common/Cover';
import { COLOR_LABELS, colorVar } from '../components/common/colors';
import { NoteEditor, type NoteDraft } from '../components/reader/NoteEditor';
import { ConfirmDialog } from '../components/common/Dialog';
import { useToast } from '../components/common/Toast';
import { relativeDate } from '../utils/format';
import { HIGHLIGHT_COLORS, type BookMeta, type Highlight, type HighlightColor, type Loc, type Note } from '../types';

type Tab = 'notes' | 'highlights';

interface Passage extends Loc {
  ids: string[];
  bookId: string;
  color: HighlightColor;
  text: string;
  createdAt: number;
}

/** Merge consecutive highlighted sentences of the same colour into one passage. */
function toPassages(items: Highlight[]): Passage[] {
  const sorted = [...items].sort((a, b) => a.bookId.localeCompare(b.bookId) || a.chapter - b.chapter || a.block - b.block || a.sentence - b.sentence);
  const out: Passage[] = [];
  for (const h of sorted) {
    const color = h.color ?? 'yellow';
    const last = out[out.length - 1];
    if (last && last.bookId === h.bookId && last.chapter === h.chapter && last.block === h.block && last.color === color && last.sentence + last.ids.length === h.sentence) {
      last.ids.push(h.id);
      last.text += ` ${h.excerpt}`;
      last.createdAt = Math.max(last.createdAt, h.createdAt);
    } else out.push({ ids: [h.id], bookId: h.bookId, chapter: h.chapter, block: h.block, sentence: h.sentence, color, text: h.excerpt, createdAt: h.createdAt });
  }
  return out;
}

function BookHeading({ book, count, noun }: { book: BookMeta; count: number; noun: string }) {
  return (
    <div className="mb-3 flex items-center gap-3">
      <Cover book={book} size="xs" className="w-8" />
      <div className="min-w-0">
        <h2 className="truncate font-serif text-[17px] font-semibold">{book.title}</h2>
        <p className="text-xs text-muted">
          {count} {noun}
          {count === 1 ? '' : 's'}
        </p>
      </div>
    </div>
  );
}

export default function NotesPage() {
  const books = useLibrary();
  const notes = useNotes();
  const highlights = useHighlights();
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('notes');
  const [q, setQ] = useState('');
  const [colorFilter, setColorFilter] = useState<HighlightColor | 'all'>('all');
  const [editing, setEditing] = useState<Note | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Note | null>(null);

  const bookById = useMemo(() => new Map((books ?? []).map((b) => [b.id, b])), [books]);
  const needle = q.trim().toLowerCase();

  const noteGroups = useMemo(() => {
    const filtered = notes.filter((n) => bookById.has(n.bookId) && (colorFilter === 'all' || n.color === colorFilter) && (!needle || n.text.toLowerCase().includes(needle) || n.quote.toLowerCase().includes(needle) || bookById.get(n.bookId)!.title.toLowerCase().includes(needle)));
    const groups = new Map<string, Note[]>();
    filtered.forEach((n) => groups.set(n.bookId, [...(groups.get(n.bookId) ?? []), n]));
    return [...groups.entries()].map(([bookId, items]) => ({ book: bookById.get(bookId)!, items: items.sort((a, b) => a.chapter - b.chapter || a.block - b.block || a.sentence - b.sentence) })).sort((a, b) => Math.max(...b.items.map((n) => n.updatedAt)) - Math.max(...a.items.map((n) => n.updatedAt)));
  }, [notes, bookById, needle, colorFilter]);

  const passageGroups = useMemo(() => {
    const passages = toPassages(highlights.filter((h) => bookById.has(h.bookId))).filter((p) => (colorFilter === 'all' || p.color === colorFilter) && (!needle || p.text.toLowerCase().includes(needle) || bookById.get(p.bookId)!.title.toLowerCase().includes(needle)));
    const groups = new Map<string, Passage[]>();
    passages.forEach((p) => groups.set(p.bookId, [...(groups.get(p.bookId) ?? []), p]));
    return [...groups.entries()].map(([bookId, items]) => ({ book: bookById.get(bookId)!, items }));
  }, [highlights, bookById, needle, colorFilter]);

  const open = (bookId: string, loc: Loc & { pdfPage?: number }) => navigate(`/read/${bookId}`, { state: { goto: { chapter: loc.chapter, block: loc.block, sentence: loc.sentence, pdfPage: loc.pdfPage } } });
  const closeEditor = useCallback(() => setEditing(null), []);
  const saveEdit = async (d: NoteDraft) => {
    if (!editing) return;
    await storage.putNote({ ...editing, text: d.text, color: d.color, updatedAt: Date.now() });
    setEditing(null);
    toast('Note updated.', 'success');
  };

  const noteCount = notes.filter((n) => bookById.has(n.bookId)).length;
  const hlCount = toPassages(highlights.filter((h) => bookById.has(h.bookId))).length;
  const empty = tab === 'notes' ? noteGroups.length === 0 : passageGroups.length === 0;

  return (
    <div className="mx-auto max-w-[900px] px-5 py-8 md:px-10 md:py-10">
      <h1 className="mb-6 font-serif text-[30px] font-medium text-primary md:text-[34px]">Notes</h1>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="seg" role="tablist" aria-label="Show">
          <button role="tab" aria-selected={tab === 'notes'} aria-checked={tab === 'notes'} onClick={() => setTab('notes')}>
            Notes · {noteCount}
          </button>
          <button role="tab" aria-selected={tab === 'highlights'} aria-checked={tab === 'highlights'} onClick={() => setTab('highlights')}>
            Highlights · {hlCount}
          </button>
        </div>
        <label className="flex min-w-[200px] flex-1 items-center gap-2.5 rounded-full border border-line bg-surface px-4 py-2 text-sm text-muted focus-within:border-primary/50">
          <Search size={16} aria-hidden />
          <span className="sr-only">Search notes</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'notes' ? 'Search notes' : 'Search highlights'} className="w-full bg-transparent text-ink outline-none placeholder:text-muted" />
        </label>
        <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Filter by colour">
          <button role="radio" aria-checked={colorFilter === 'all'} className="chip" onClick={() => setColorFilter('all')}>
            All
          </button>
          {HIGHLIGHT_COLORS.map((c) => (
            <button key={c} role="radio" aria-checked={colorFilter === c} aria-label={`Only ${COLOR_LABELS[c]}`} title={COLOR_LABELS[c]} onClick={() => setColorFilter(colorFilter === c ? 'all' : c)} className={`h-7 w-7 rounded-full border ${colorFilter === c ? 'border-primary ring-2 ring-primary/30' : 'border-ink/15'}`} style={{ background: colorVar(c) }} />
          ))}
        </div>
      </div>

      {empty ? (
        <div className="card flex flex-col items-center gap-3 p-10 text-center">
          {tab === 'notes' ? <StickyNote className="text-secondary" size={28} aria-hidden /> : <Highlighter className="text-secondary" size={28} aria-hidden />}
          <p className="max-w-sm text-sm leading-relaxed text-muted">
            {needle || colorFilter !== 'all'
              ? 'Nothing matches these filters.'
              : tab === 'notes'
                ? 'Select text while reading and choose Note to write about a passage. Your notes from every book are collected here.'
                : 'Select text while reading and pick a colour to highlight it. Highlights from every book are collected here.'}
          </p>
          {!needle && colorFilter === 'all' && (
            <Link to="/library" className="btn-soft mt-1">
              Open a book
            </Link>
          )}
        </div>
      ) : tab === 'notes' ? (
        <div className="flex flex-col gap-8">
          {noteGroups.map(({ book, items }) => (
            <section key={book.id}>
              <BookHeading book={book} count={items.length} noun="note" />
              <ul className="card divide-y divide-line">
                {items.map((n) => (
                  <li key={n.id} className="flex items-start gap-1">
                    <button className="min-w-0 flex-1 px-4 py-4 text-left hover:bg-bg/60" onClick={() => open(n.bookId, n)}>
                      <span className="block text-[11.5px] font-medium text-muted">
                        {n.chapterTitle}
                        {book.format === 'pdf' && n.pdfPage !== undefined ? ` · Page ${n.pdfPage + 1}` : ''} · {relativeDate(n.updatedAt)}
                      </span>
                      {n.quote && (
                        <span className="mt-2 line-clamp-3 block border-l-[3px] pl-3 font-serif text-[14px] italic leading-snug text-ink/80" style={{ borderColor: colorVar(n.color) }}>
                          {n.quote}
                        </span>
                      )}
                      <span className="mt-2 block whitespace-pre-line text-[14.5px] leading-relaxed">{n.text}</span>
                    </button>
                    <div className="flex flex-col gap-1 py-3 pr-2">
                      <button className="btn-icon h-8 w-8 text-muted" aria-label="Edit note" onClick={() => setEditing(n)}>
                        <Pencil size={14} />
                      </button>
                      <button className="btn-icon h-8 w-8 text-muted" aria-label="Delete note" onClick={() => setConfirmDelete(n)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {passageGroups.map(({ book, items }) => (
            <section key={book.id}>
              <BookHeading book={book} count={items.length} noun="highlight" />
              <ul className="card divide-y divide-line">
                {items.map((p) => (
                  <li key={p.ids[0]} className="flex items-start gap-1">
                    <button className="min-w-0 flex-1 px-4 py-3.5 text-left hover:bg-bg/60" onClick={() => open(p.bookId, p)}>
                      <span className="block text-[11.5px] font-medium text-muted">
                        {COLOR_LABELS[p.color]} · {relativeDate(p.createdAt)}
                      </span>
                      <span className="mt-1.5 block font-serif text-[14.5px] leading-relaxed">
                        <span className="rounded px-0.5 [box-decoration-break:clone]" style={{ background: colorVar(p.color) }}>
                          {p.text}
                        </span>
                      </span>
                    </button>
                    <button className="btn-icon mr-2 mt-3 h-8 w-8 text-muted" aria-label="Remove highlight" onClick={() => storage.deleteHighlights(p.ids)}>
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <NoteEditor draft={editing ? { id: editing.id, quote: editing.quote, text: editing.text, color: editing.color, chapterTitle: editing.chapterTitle } : null} onSave={saveEdit} onDelete={(nid) => { setEditing(null); setConfirmDelete(notes.find((n) => n.id === nid) ?? null); }} onClose={closeEditor} />
      <ConfirmDialog
        open={!!confirmDelete}
        danger
        title="Delete this note?"
        confirmLabel="Delete note"
        onClose={() => setConfirmDelete(null)}
        onConfirm={async () => {
          if (confirmDelete) await storage.deleteNote(confirmDelete.id);
          setConfirmDelete(null);
          toast('Note deleted.');
        }}
      >
        The note will be removed from this device. The book text is not affected.
      </ConfirmDialog>
    </div>
  );
}
