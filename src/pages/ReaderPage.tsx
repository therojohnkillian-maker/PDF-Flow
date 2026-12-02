import { ArrowLeft, Bookmark as BookmarkIcon, BookmarkCheck, ChevronLeft, ChevronRight, Headphones, List, Search, Type, X, ScanText, FileText, StickyNote, MoreHorizontal, Sparkles, Bookmark as BookmarksIcon } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { BookContent, BookMeta, Bookmark, HighlightColor, Loc, Note } from '../types';
import { storage } from '../services/storage/db';
import { player } from '../services/player/PlayerService';
import { useSettings } from '../hooks/useSettings';
import { useBookmarks, useMediaQuery, useNotes, usePlayer } from '../hooks/useStores';
import { ReadingView, type NoteMarks } from '../components/reader/ReadingView';
import { NotesPanel } from '../components/reader/NotesPanel';
import { NoteEditor, type NoteDraft } from '../components/reader/NoteEditor';
import { Popover } from '../components/audio/Popover';
import { TocPanel } from '../components/reader/TocPanel';
import { TypographyControls } from '../components/reader/TypographyPanel';
import { SearchPanel, type SearchHit } from '../components/reader/SearchPanel';
import { BookmarksPanel } from '../components/reader/BookmarksPanel';
import { PdfViewer } from '../components/pdf/PdfViewer';
import { LoadingPanel } from '../components/common/LoadingPanel';
import { useLoadingTask } from '../services/loading';
import { locKey, uid } from '../utils/format';
import { useToast } from '../components/common/Toast';

type Panel = null | 'toc' | 'type' | 'search' | 'marks' | 'notes';
type ViewMode = 'reading' | 'original';
interface GotoState {
  goto?: Loc & { pdfPage?: number };
  search?: string;
}
interface Hl {
  id: string;
  color: HighlightColor;
}
interface EditorState {
  draft: NoteDraft;
  keys: string[];
}
const LAST_COLOR_KEY = 'pageflow:lastColor';
function readLastColor(): HighlightColor {
  try {
    return (localStorage.getItem(LAST_COLOR_KEY) as HighlightColor) || 'yellow';
  } catch {
    return 'yellow';
  }
}

function progressOf(content: BookContent, loc: Loc) {
  let before = 0;
  let total = 0;
  content.chapters.forEach((c, ci) =>
    c.blocks.forEach((b, bi) => {
      total += b.sentences.length;
      if (ci < loc.chapter || (ci === loc.chapter && bi < loc.block)) before += b.sentences.length;
    }),
  );
  return total ? before / total : 0;
}

function SidePanel({ title, onClose, children, side }: { title: string; onClose: () => void; children: ReactNode; side: 'left' | 'right' }) {
  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={onClose} aria-hidden />
      <aside
        aria-label={title}
        className={`fixed inset-x-0 bottom-0 z-40 flex max-h-[78vh] flex-col rounded-t-3xl border-t border-line bg-surface p-5 shadow-soft lg:static lg:z-auto lg:max-h-none lg:w-[330px] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:shadow-none ${side === 'left' ? 'lg:order-first lg:w-[260px] lg:border-r lg:bg-sidebar' : 'lg:border-l'}`}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line lg:hidden" />
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button className="btn-icon h-8 w-8" aria-label={`Close ${title}`} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain scrollbar-thin">{children}</div>
      </aside>
    </>
  );
}

export default function ReaderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { settings } = useSettings();
  const p = usePlayer();
  const wide = useMediaQuery('(min-width: 1024px)');

  const [meta, setMeta] = useState<BookMeta | null>(null);
  const [content, setContent] = useState<BookContent | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  // Opening progress: the book's details arrive first (cover, title), then its text.
  const [preview, setPreview] = useState<BookMeta | null>(null);
  const [opening, setOpening] = useState({ value: 0.04, ceiling: 0.15, label: 'Finding your book' });
  const [missing, setMissing] = useState(false);
  const [chapter, setChapter] = useState(0);
  const [viewMode, setViewMode] = useState<ViewMode>('reading');
  const [pdfPage, setPdfPage] = useState(0);
  const [pdfGoTo, setPdfGoTo] = useState<{ page: number; n: number }>();
  const [panel, setPanel] = useState<Panel>(null);
  const [query, setQuery] = useState('');
  const [highlights, setHighlights] = useState<Map<string, Hl>>(new Map());
  const bookmarks = useBookmarks(id);
  const notes = useNotes(id);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [lastColor, setLastColor] = useState<HighlightColor>(readLastColor);
  const closeEditor = useCallback(() => setEditor(null), []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollTarget = useRef<{ key: string; smooth?: boolean } | null>(null);
  const topLoc = useRef<Loc>({ chapter: 0, block: 0, sentence: 0 });
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const followSig = useRef('');
  const [topPct, setTopPct] = useState(0);

  const narratingThis = p.book?.id === id && (p.status === 'playing' || p.status === 'preparing');

  useLoadingTask('open-book', !missing && (!meta || !content), opening.value);

  // ---------- Load ----------
  useEffect(() => {
    let alive = true;
    (async () => {
      setOpening({ value: 0.04, ceiling: 0.15, label: 'Finding your book' });
      const m = await storage.getBook(id);
      if (!alive) return;
      if (!m) return setMissing(true);
      setPreview(m);
      const size = m.pageCount ? `${m.pageCount} pages` : m.chapterCount ? `${m.chapterCount} chapters` : '';
      setOpening({ value: 0.18, ceiling: 0.8, label: size ? `Loading text · ${size}` : 'Loading text' });
      const [c, pos, hl] = await Promise.all([storage.getContent(id), storage.getPosition(id), storage.listHighlights(id)]);
      if (!alive) return;
      if (!c) return setMissing(true);
      setOpening({ value: 0.85, ceiling: 0.97, label: 'Restoring your place' });
      setMeta(m);
      setContent(c);
      setHighlights(new Map(hl.map((h) => [locKey(h.chapter, h.block, h.sentence), { id: h.id, color: h.color ?? 'yellow' }])));
      const goto = (location.state as GotoState | null)?.goto;
      const search = (location.state as GotoState | null)?.search;
      if (search && m.hasText) {
        setQuery(search);
        setPanel('search');
      }
      const start: Loc & { pdfPage?: number } = goto ?? pos ?? { chapter: 0, block: 0, sentence: 0 };
      const mode: ViewMode = !m.hasText || m.format === 'pdf' && pos?.viewMode === 'original' && !goto ? 'original' : 'reading';
      setViewMode(mode);
      setPdfPage(start.pdfPage ?? c.chapters[start.chapter]?.blocks[start.block]?.page ?? 0);
      if (c.chapters.length) {
        const ch = Math.min(start.chapter, c.chapters.length - 1);
        setChapter(ch);
        topLoc.current = { chapter: ch, block: start.block, sentence: start.sentence };
        scrollTarget.current = { key: locKey(ch, start.block, start.sentence) };
      }
      if (m.format === 'pdf') storage.getFile(id).then((b) => alive && setBlob(b ?? null));
      storage.updateBook(id, { lastOpenedAt: Date.now() });
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // ---------- Position saving ----------
  const savePosition = useCallback(
    (loc: Loc, extra: { pdfPage?: number; viewMode?: ViewMode } = {}) => {
      if (!content || !meta) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(async () => {
        const prev = await storage.getPosition(id);
        const page = extra.pdfPage ?? content.chapters[loc.chapter]?.blocks[loc.block]?.page;
        await storage.savePosition({ ...(prev ?? {}), bookId: id, ...loc, pdfPage: page, viewMode: extra.viewMode ?? viewMode, updatedAt: Date.now() });
        const progress = meta.hasText ? progressOf(content, loc) : meta.pageCount ? (page ?? 0) / Math.max(1, meta.pageCount - 1) : 0;
        await storage.updateBook(id, { progress, lastOpenedAt: Date.now(), lastMode: 'read' });
      }, 700);
    },
    [content, meta, id, viewMode],
  );

  const readTopSentence = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const spans = el.querySelectorAll<HTMLElement>('[data-k]');
    // Binary search for the first sentence whose bottom is below the top edge of the reading area.
    let lo = 0;
    let hi = spans.length - 1;
    let found = -1;
    const top = r.top + 72;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (spans[mid].getBoundingClientRect().bottom >= top) {
        found = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    if (found < 0) return;
    const [c, b, s] = spans[found].dataset.k!.split(':').map(Number);
    topLoc.current = { chapter: c, block: b, sentence: s };
    if (content) setTopPct(Math.round(progressOf(content, topLoc.current) * 100));
    if (!narratingThis) savePosition(topLoc.current);
  }, [savePosition, narratingThis, content]);

  // Restore scroll after a chapter renders.
  useLayoutEffect(() => {
    const t = scrollTarget.current;
    const el = scrollRef.current;
    if (!t || !el || viewMode !== 'reading') return;
    const target = el.querySelector<HTMLElement>(`[data-k="${t.key}"]`);
    if (target) {
      scrollTarget.current = null;
      const block = target.closest('[data-b]') as HTMLElement | null;
      const anchor = t.key.endsWith(':0') && block ? block : target;
      const y = anchor.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 90;
      el.scrollTo({ top: Math.max(0, y), behavior: t.smooth ? 'smooth' : 'auto' });
    } else if (t.key.startsWith(`${chapter}:`)) {
      scrollTarget.current = null;
      el.scrollTop = 0;
    }
  });

  const goToLoc = useCallback(
    (loc: Loc, smooth = false) => {
      if (!content) return;
      const ch = Math.min(Math.max(0, loc.chapter), content.chapters.length - 1);
      scrollTarget.current = { key: locKey(ch, loc.block, loc.sentence), smooth };
      topLoc.current = { ...loc, chapter: ch };
      setChapter(ch);
      if (ch === chapter) {
        // Same chapter: layout effect may not re-run without a state change.
        requestAnimationFrame(() => {
          const el = scrollRef.current;
          const target = el?.querySelector<HTMLElement>(`[data-k="${scrollTarget.current?.key}"]`);
          if (el && target && scrollTarget.current) {
            const y = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 90;
            el.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
            scrollTarget.current = null;
          }
        });
      }
      savePosition(loc);
    },
    [content, chapter, savePosition],
  );

  const goToChapter = (i: number) => {
    goToLoc({ chapter: i, block: 0, sentence: 0 });
    if (!wide) setPanel(null);
  };

  // ---------- Narration sync: follow the spoken sentence ----------
  useEffect(() => {
    if (p.book?.id !== id || !content) return;
    const key = locKey(p.chapter, p.block, p.sentence);
    const active = p.status === 'playing' || p.status === 'preparing';
    // Follow narration into a new chapter, but let the reader browse other chapters while it plays.
    const sig = `${p.chapter}|${active}`;
    const shouldFollow = active && p.chapter !== chapter && followSig.current !== sig;
    followSig.current = sig;
    if (shouldFollow) {
      scrollTarget.current = { key, smooth: false };
      setChapter(p.chapter);
      return;
    }
    const root = scrollRef.current;
    if (!root) return;
    root.querySelectorAll('.s.now').forEach((el) => el.classList.remove('now'));
    if (p.status === 'idle') return;
    const el = root.querySelector<HTMLElement>(`[data-k="${key}"]`);
    if (!el) return;
    el.classList.add('now');
    if (settings.autoScroll && (p.status === 'playing' || p.status === 'preparing')) {
      const r = el.getBoundingClientRect();
      const box = root.getBoundingClientRect();
      if (r.top < box.top + 70 || r.bottom > box.bottom - 60) {
        const y = r.top - box.top + root.scrollTop - box.height * 0.3;
        root.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      }
    }
    if (viewMode === 'original') {
      const page = content.chapters[p.chapter]?.blocks[p.block]?.page;
      if (page !== undefined && page !== pdfPage && (p.status === 'playing' || p.status === 'preparing')) setPdfGoTo({ page, n: Date.now() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.book?.id, p.chapter, p.block, p.sentence, p.status, chapter, content, viewMode]);

  // ---------- Actions ----------
  const startNarration = (loc: Loc = topLoc.current) => {
    if (!meta || !content) return;
    if (!meta.hasText) {
      toast('This PDF has no text layer, so it cannot be read aloud. OCR support is planned for a future version.', 'error');
      return;
    }
    if (p.book?.id === id && p.status !== 'idle' && p.status !== 'error' && loc === topLoc.current) {
      player.toggle();
      return;
    }
    void player.load(meta, content, loc, { autoplay: true });
  };

  const rememberColor = (c: HighlightColor) => {
    setLastColor(c);
    try {
      localStorage.setItem(LAST_COLOR_KEY, c);
    } catch {
      /* ignore */
    }
  };

  /** Apply a colour to the selected sentences, or remove their highlight when color is null. */
  const applyHighlight = async (keys: string[], color: HighlightColor | null) => {
    if (!content) return;
    const next = new Map(highlights);
    if (color === null) {
      const ids = keys.map((k) => next.get(k)?.id).filter(Boolean) as string[];
      keys.forEach((k) => next.delete(k));
      setHighlights(next);
      await storage.deleteHighlights(ids);
      return;
    }
    rememberColor(color);
    const items = keys.map((k) => {
      const [c, b, s] = k.split(':').map(Number);
      const hid = next.get(k)?.id ?? uid();
      next.set(k, { id: hid, color });
      return { id: hid, bookId: id, chapter: c, block: b, sentence: s, color, excerpt: content.chapters[c].blocks[b].sentences[s], createdAt: Date.now() };
    });
    setHighlights(next);
    await storage.putHighlights(items);
  };

  // ---------- Notes ----------
  const chapterTitleOf = (c: number) => content?.chapters[c]?.title ?? '';
  const openNewNote = (keys: string[], quote?: string) => {
    if (!content || !keys.length) return;
    const [c, b, s] = keys[0].split(':').map(Number);
    const text = quote || keys.map((k) => {
      const [kc, kb, ks] = k.split(':').map(Number);
      return content.chapters[kc]?.blocks[kb]?.sentences[ks] ?? '';
    }).join(' ') || content.chapters[c]?.blocks[b]?.sentences[s] || '';
    setEditor({ keys, draft: { quote: text.length > 600 ? `${text.slice(0, 599)}…` : text, text: '', color: lastColor, chapterTitle: chapterTitleOf(c) } });
  };
  const editNote = (n: Note) => setEditor({ keys: n.keys, draft: { id: n.id, quote: n.quote, text: n.text, color: n.color, chapterTitle: n.chapterTitle } });
  const openNoteById = (noteId: string) => {
    const n = notes.find((x) => x.id === noteId);
    if (n) editNote(n);
  };
  const saveNote = async (d: NoteDraft) => {
    if (!editor || !content) return;
    rememberColor(d.color);
    const existing = d.id ? notes.find((n) => n.id === d.id) : undefined;
    const [c, b, s] = editor.keys[0].split(':').map(Number);
    const note: Note = existing
      ? { ...existing, text: d.text, color: d.color, updatedAt: Date.now() }
      : {
          id: uid(),
          bookId: id,
          chapter: c,
          block: b,
          sentence: s,
          keys: editor.keys,
          quote: d.quote,
          text: d.text,
          color: d.color,
          chapterTitle: chapterTitleOf(c),
          pdfPage: content.chapters[c]?.blocks[b]?.page,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
    await storage.putNote(note);
    setEditor(null);
    toast(existing ? 'Note updated.' : 'Note saved.', 'success');
  };
  const deleteNote = async (noteId: string) => {
    await storage.deleteNote(noteId);
    setEditor(null);
    toast('Note deleted.');
  };

  const currentBookmark = useMemo(() => {
    if (viewMode === 'original') return bookmarks.find((b) => b.pdfPage === pdfPage);
    return bookmarks.find((b) => b.chapter === topLoc.current.chapter && b.block === topLoc.current.block);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookmarks, viewMode, pdfPage, chapter, topLoc.current.block]);

  const toggleBookmark = async () => {
    if (!content || !meta) return;
    if (currentBookmark) {
      await storage.deleteBookmark(currentBookmark.id);
      toast('Bookmark removed.');
      return;
    }
    let loc = topLoc.current;
    if (viewMode === 'original' && meta.hasText) {
      // Map the visible page to the first block on it.
      outer: for (let c = 0; c < content.chapters.length; c++)
        for (let b = 0; b < content.chapters[c].blocks.length; b++)
          if ((content.chapters[c].blocks[b].page ?? 0) >= pdfPage) {
            loc = { chapter: c, block: b, sentence: 0 };
            break outer;
          }
    }
    const ch = content.chapters[loc.chapter];
    const bm: Bookmark = {
      id: uid(),
      bookId: id,
      ...loc,
      pdfPage: meta.format === 'pdf' ? (viewMode === 'original' ? pdfPage : ch?.blocks[loc.block]?.page) : undefined,
      chapterTitle: ch?.title ?? `Page ${pdfPage + 1}`,
      excerpt: ch?.blocks[loc.block]?.sentences.slice(0, 2).join(' ') || `Page ${pdfPage + 1}`,
      createdAt: Date.now(),
    };
    await storage.putBookmark(bm);
    toast('Bookmark saved.', 'success');
  };

  const openBookmark = (b: Bookmark) => {
    if (viewMode === 'original' && b.pdfPage !== undefined) setPdfGoTo({ page: b.pdfPage, n: Date.now() });
    else goToLoc(b, true);
    if (!wide) setPanel(null);
  };

  const openHit = (h: SearchHit) => {
    if (viewMode === 'original' && h.page !== undefined) setPdfGoTo({ page: h.page, n: Date.now() });
    else goToLoc(h, true);
    if (!wide) setPanel(null);
  };

  const switchMode = (mode: ViewMode) => {
    if (!content || mode === viewMode) return;
    if (mode === 'original') {
      const page = content.chapters[topLoc.current.chapter]?.blocks[topLoc.current.block]?.page ?? pdfPage;
      setPdfPage(page);
      setPdfGoTo({ page, n: Date.now() });
    } else {
      // First block that starts on or after the visible page.
      let loc: Loc | null = null;
      outer: for (let c = 0; c < content.chapters.length; c++)
        for (let b = 0; b < content.chapters[c].blocks.length; b++)
          if ((content.chapters[c].blocks[b].page ?? 0) >= pdfPage) {
            loc = { chapter: c, block: b, sentence: 0 };
            break outer;
          }
      if (loc) {
        scrollTarget.current = { key: locKey(loc.chapter, loc.block, 0) };
        topLoc.current = loc;
        setChapter(loc.chapter);
      }
    }
    setViewMode(mode);
    savePosition(topLoc.current, { viewMode: mode, pdfPage: mode === 'original' ? pdfPage : undefined });
  };

  const onPdfPage = useCallback(
    (page: number) => {
      setPdfPage(page);
      if (!content) return;
      const loc = topLoc.current;
      savePosition(loc, { pdfPage: page, viewMode: 'original' });
    },
    [content, savePosition],
  );

  // Keyboard shortcuts for reading mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      if (e.key === 'Escape') setPanel(null);
      if (viewMode !== 'reading' || !content) return;
      if (e.key === 'ArrowRight' && e.altKey) goToChapter(Math.min(chapter + 1, content.chapters.length - 1));
      if (e.key === 'ArrowLeft' && e.altKey) goToChapter(Math.max(chapter - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const highlightColors = useMemo(() => new Map([...highlights].map(([k, v]) => [k, v.color])), [highlights]);
  const noteMarks = useMemo<NoteMarks>(() => {
    const covered = new Map<string, HighlightColor>();
    const ends = new Map<string, string>();
    for (const n of notes) {
      if (n.chapter !== chapter && !n.keys.some((k) => k.startsWith(`${chapter}:`))) continue;
      n.keys.forEach((k) => covered.set(k, n.color));
      const last = n.keys[n.keys.length - 1];
      if (last) ends.set(last, n.id);
    }
    return { covered, ends };
  }, [notes, chapter]);
  const bookmarkedBlocks = useMemo(() => new Set(bookmarks.filter((b) => b.chapter === chapter).map((b) => b.block)), [bookmarks, chapter]);

  // ---------- Render ----------
  if (missing)
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="mb-4 text-muted">This book is no longer on this device.</p>
          <Link to="/library" className="btn-primary">
            Back to library
          </Link>
        </div>
      </div>
    );
  if (!meta || !content) return <LoadingPanel book={preview} label={opening.label} value={opening.value} ceiling={opening.ceiling} />;

  const ch = content.chapters[chapter];
  const isPdf = meta.format === 'pdf';
  const togglePanel = (name: Panel) => setPanel((cur) => (cur === name ? null : name));

  return (
    <div className="flex h-full flex-col bg-bg">
      {/* Toolbar */}
      <header className="safe-top flex items-center gap-1 border-b border-line bg-surface px-2 py-2 sm:gap-2 sm:px-4">
        <button className="btn-icon" aria-label="Back to library" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
          <ArrowLeft size={19} />
        </button>
        {meta.hasText && (
          <button className="btn-icon" aria-label="Contents" aria-pressed={panel === 'toc'} onClick={() => togglePanel('toc')}>
            <List size={19} />
          </button>
        )}
        <div className="mx-1 min-w-0 flex-1 text-center sm:text-left">
          <div className="truncate font-serif text-[14px] font-semibold text-primary sm:text-[15px]">{meta.title}</div>
          <div className="truncate text-[11.5px] text-muted">{viewMode === 'original' ? `Original PDF · Page ${pdfPage + 1} of ${meta.pageCount}` : `${ch?.title ?? ''} · ${Math.max(topPct, Math.round(progressOf(content, { chapter, block: 0, sentence: 0 }) * 100))}%`}</div>
        </div>
        {isPdf && meta.hasText && (
          <div className="seg hidden sm:inline-flex" role="radiogroup" aria-label="View mode">
            <button role="radio" aria-checked={viewMode === 'reading'} onClick={() => switchMode('reading')}>
              Reading
            </button>
            <button role="radio" aria-checked={viewMode === 'original'} onClick={() => switchMode('original')}>
              Original PDF
            </button>
          </div>
        )}
        {isPdf && meta.hasText && (
          <button className="btn-icon sm:hidden" aria-label={viewMode === 'reading' ? 'Show original PDF' : 'Show reading mode'} onClick={() => switchMode(viewMode === 'reading' ? 'original' : 'reading')}>
            {viewMode === 'reading' ? <FileText size={18} /> : <ScanText size={18} />}
          </button>
        )}
        {meta.hasText && (
          <button className="btn-icon hidden sm:inline-grid" aria-label="Search in book" aria-pressed={panel === 'search'} onClick={() => togglePanel('search')}>
            <Search size={18} />
          </button>
        )}
        {meta.hasText && (
          <button className="btn-icon hidden sm:inline-grid" aria-label="Notes in this book" aria-pressed={panel === 'notes'} onClick={() => togglePanel('notes')}>
            <StickyNote size={18} />
          </button>
        )}
        <button className="btn-icon" aria-label={currentBookmark ? 'Remove bookmark' : 'Add bookmark'} onClick={toggleBookmark} onContextMenu={(e) => (e.preventDefault(), togglePanel('marks'))}>
          {currentBookmark ? <BookmarkCheck size={18} className="text-primary" fill="currentColor" fillOpacity={0.15} /> : <BookmarkIcon size={18} />}
        </button>
        <button className="btn-icon hidden sm:inline-grid" aria-label="Bookmarks in this book" aria-pressed={panel === 'marks'} onClick={() => togglePanel('marks')}>
          <span className="text-xs font-semibold tabular-nums">{bookmarks.length}</span>
        </button>
        {meta.hasText && (
          <Link to={`/summary/${id}`} className="btn-icon hidden sm:inline-grid" aria-label="Book summary" title="Summary">
            <Sparkles size={18} />
          </Link>
        )}
        {viewMode === 'reading' && (
          <button className="btn-icon" aria-label="Text and theme settings" aria-pressed={panel === 'type'} onClick={() => togglePanel('type')}>
            <Type size={18} />
          </button>
        )}
        {meta.hasText && (
          <button className="btn-primary ml-1 hidden md:inline-flex" onClick={() => startNarration()}>
            <Headphones size={15} /> {narratingThis ? 'Pause' : 'Listen'}
          </button>
        )}
        {meta.hasText && (
          <button className="btn-icon md:hidden" aria-label={narratingThis ? 'Pause narration' : 'Listen'} onClick={() => startNarration()}>
            <Headphones size={18} />
          </button>
        )}
        {meta.hasText && (
          <div className="sm:hidden">
            <Popover
              label="More reader tools"
              side="bottom"
              trigger={() => (
                <button className="btn-icon" aria-label="More reader tools">
                  <MoreHorizontal size={19} />
                </button>
              )}
            >
              <div className="-m-2 flex flex-col text-sm">
                {(
                  [
                    ['search', 'Search', Search],
                    ['notes', `Notes (${notes.length})`, StickyNote],
                    ['marks', `Bookmarks (${bookmarks.length})`, BookmarksIcon],
                  ] as const
                ).map(([name, label, Icon]) => (
                  <button key={name} className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-bg" onClick={() => setPanel(name)}>
                    <Icon size={16} /> {label}
                  </button>
                ))}
                <Link to={`/summary/${id}`} className="flex items-center gap-3 rounded-lg px-3 py-2.5 hover:bg-bg">
                  <Sparkles size={16} /> Summary
                </Link>
              </div>
            </Popover>
          </div>
        )}
      </header>

      {!meta.hasText && (
        <div className="border-b border-line bg-accent/30 px-4 py-2.5 text-[13px] leading-snug" role="note">
          <b className="font-semibold">No text found in this PDF.</b> It looks like a scanned document, so Reading mode, search and narration are unavailable. You can still read the original pages. OCR support is planned as a future extension.
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {panel === 'toc' && (
          <SidePanel title="Contents" side="left" onClose={() => setPanel(null)}>
            <TocPanel chapters={content.chapters} current={chapter} onSelect={goToChapter} />
          </SidePanel>
        )}

        <div className="min-w-0 flex-1">
          {viewMode === 'original' && isPdf ? (
            blob ? (
              <PdfViewer blob={blob} initialPage={pdfPage} goTo={pdfGoTo} query={panel === 'search' ? query : ''} onPageChange={onPdfPage} />
            ) : (
              <LoadingPanel compact label="Loading the original PDF" value={0.05} ceiling={0.3} />
            )
          ) : (
            <div ref={scrollRef} onScroll={readTopSentence} className="relative h-full overflow-y-auto overscroll-y-contain scrollbar-thin" tabIndex={-1}>
              <div className="py-10 sm:py-14" style={{ paddingLeft: Math.min(settings.margins, 24) + 'px', paddingRight: Math.min(settings.margins, 24) + 'px' }}>
                <div className="mx-auto rounded-md border border-line bg-surface shadow-[0_22px_40px_-30px_rgb(24_60_50/0.35)]" style={{ maxWidth: `calc(${settings.contentWidth}ch + ${settings.margins * 2}px)`, padding: `clamp(28px, 6vw, 56px) clamp(18px, 5vw, ${settings.margins}px)`, fontSize: settings.fontSize }}>
                  <div className="mx-auto mb-2 font-sans text-[12px] font-semibold uppercase tracking-[0.18em] text-muted" style={{ maxWidth: `${settings.contentWidth}ch` }}>
                    {isPdf ? `Part ${chapter + 1} of ${content.chapters.length}` : `Chapter ${chapter + 1} of ${content.chapters.length}`}
                  </div>
                  {ch && <ReadingView chapter={ch} chapterIndex={chapter} settings={settings} highlights={highlightColors} notes={noteMarks} bookmarkedBlocks={bookmarkedBlocks} query={panel === 'search' ? query : ''} onHighlight={applyHighlight} onNote={openNewNote} onOpenNote={openNoteById} onReadFrom={(k) => {
                    const [c, b, s] = k.split(':').map(Number);
                    startNarration({ chapter: c, block: b, sentence: s });
                  }} canNarrate={meta.hasText} />}
                </div>
                <nav className="mx-auto mt-6 flex items-center justify-between gap-3 font-sans" style={{ maxWidth: `calc(${settings.contentWidth}ch + ${settings.margins * 2}px)` }} aria-label="Chapter navigation">
                  <button className="btn-ghost" disabled={chapter === 0} onClick={() => goToChapter(chapter - 1)}>
                    <ChevronLeft size={15} /> Previous
                  </button>
                  <span className="truncate text-xs text-muted">{ch?.title}</span>
                  <button className="btn-ghost" disabled={chapter >= content.chapters.length - 1} onClick={() => goToChapter(chapter + 1)}>
                    Next <ChevronRight size={15} />
                  </button>
                </nav>
              </div>
            </div>
          )}
        </div>

        {panel === 'type' && (
          <SidePanel title="Reading preferences" side="right" onClose={() => setPanel(null)}>
            <TypographyControls />
          </SidePanel>
        )}
        {panel === 'search' && (
          <SidePanel title="Search" side="right" onClose={() => setPanel(null)}>
            <SearchPanel content={content} query={query} setQuery={setQuery} onSelect={openHit} isPdfOriginal={viewMode === 'original'} />
          </SidePanel>
        )}
        {panel === 'marks' && (
          <SidePanel title="Bookmarks" side="right" onClose={() => setPanel(null)}>
            <BookmarksPanel items={bookmarks} onSelect={openBookmark} />
          </SidePanel>
        )}
        {panel === 'notes' && (
          <SidePanel title="Notes" side="right" onClose={() => setPanel(null)}>
            <NotesPanel
              notes={notes}
              onOpen={(n) => {
                if (viewMode === 'original' && n.pdfPage !== undefined) setPdfGoTo({ page: n.pdfPage, n: Date.now() });
                else goToLoc(n, true);
                if (!wide) setPanel(null);
              }}
              onEdit={editNote}
              onDelete={(n) => deleteNote(n.id)}
              onNew={() => {
                // Attach to body text, not a heading.
                const { chapter: c, block: b0, sentence: s0 } = topLoc.current;
                const blocks = content.chapters[c]?.blocks ?? [];
                let b = b0;
                while (b < blocks.length - 1 && blocks[b].type.startsWith('h')) b++;
                openNewNote([locKey(c, b, b === b0 ? s0 : 0)]);
              }}
            />
          </SidePanel>
        )}
      </div>
      <NoteEditor draft={editor?.draft ?? null} onSave={saveNote} onDelete={deleteNote} onClose={closeEditor} />
    </div>
  );
}
