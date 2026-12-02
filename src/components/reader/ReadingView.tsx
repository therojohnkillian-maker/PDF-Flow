import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Headphones, Eraser, StickyNote } from 'lucide-react';
import type { Chapter, HighlightColor, Settings } from '../../types';
import { FONT_STACKS } from '../../hooks/useSettings';
import { escapeRegExp } from '../../utils/text';
import { locKey } from '../../utils/format';
import { ColorSwatches } from '../common/colors';

export interface NoteMarks {
  /** Sentence key → colour of the note covering it. */
  covered: Map<string, HighlightColor>;
  /** Last sentence key of each note → note id (where the pin is drawn). */
  ends: Map<string, string>;
}

interface Props {
  chapter: Chapter;
  chapterIndex: number;
  settings: Settings;
  highlights: Map<string, HighlightColor>;
  notes: NoteMarks;
  bookmarkedBlocks: Set<number>;
  query: string;
  onHighlight: (keys: string[], color: HighlightColor | null) => void;
  onNote: (keys: string[], quote: string) => void;
  onOpenNote: (id: string) => void;
  onReadFrom: (key: string) => void;
  canNarrate: boolean;
}

function renderText(text: string, re: RegExp | null) {
  if (!re) return text;
  const parts = text.split(re);
  return parts.map((part, i) => (i % 2 === 1 ? <mark key={i} className="q">{part}</mark> : part));
}

const ChapterBody = memo(function ChapterBody({ chapter, chapterIndex, highlights, notes, bookmarkedBlocks, query, onOpenNote }: Pick<Props, 'chapter' | 'chapterIndex' | 'highlights' | 'notes' | 'bookmarkedBlocks' | 'query' | 'onOpenNote'>) {
  const re = useMemo(() => (query.trim().length >= 2 ? new RegExp(`(${escapeRegExp(query.trim())})`, 'gi') : null), [query]);
  return (
    <>
      {chapter.blocks.map((block, bi) => {
        const Tag = (block.type === 'quote' ? 'blockquote' : block.type === 'li' ? 'p' : block.type) as 'p';
        return (
          <Tag key={bi} data-b={bi} className={[block.type === 'li' ? 'li' : '', bookmarkedBlocks.has(bi) ? 'bm-flag relative' : ''].join(' ').trim() || undefined}>
            {bookmarkedBlocks.has(bi) && <span aria-label="Bookmarked" className="absolute -left-5 top-[0.35em] h-3 w-2 rounded-b-sm bg-primary" />}
            {block.sentences.map((s, si) => {
              const k = locKey(chapterIndex, bi, si);
              const hl = highlights.get(k);
              const noteColor = notes.covered.get(k);
              const pin = notes.ends.get(k);
              return (
                <span key={si} data-k={k} className={`s${hl ? ` hl-${hl}` : ''}${noteColor ? ' noted' : ''}`} style={noteColor ? ({ '--note-c': `var(--hl-${noteColor})` } as CSSProperties) : undefined}>
                  {renderText(s, re)}
                  {pin && (
                    <button type="button" className="note-pin" style={{ '--note-c': `var(--hl-${noteColor ?? 'yellow'})` } as CSSProperties} aria-label="Open note" onClick={() => onOpenNote(pin)}>
                      <StickyNote size={11} strokeWidth={2.2} aria-hidden />
                    </button>
                  )}
                  {si < block.sentences.length - 1 ? ' ' : ''}
                </span>
              );
            })}
          </Tag>
        );
      })}
    </>
  );
});

/** Reflowable chapter text. Sentence spans carry `data-k="chapter:block:sentence"` for sync. */
export function ReadingView({ chapter, chapterIndex, settings, highlights, notes, bookmarkedBlocks, query, onHighlight, onNote, onOpenNote, onReadFrom, canNarrate }: Props) {
  const ref = useRef<HTMLElement>(null);
  const [sel, setSel] = useState<{ keys: string[]; text: string; x: number; y: number; color: HighlightColor | null; anyHighlighted: boolean } | null>(null);

  useEffect(() => {
    const onSelChange = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !ref.current || !s.rangeCount) {
        setSel(null);
        return;
      }
      const range = s.getRangeAt(0);
      if (!ref.current.contains(range.commonAncestorContainer)) {
        setSel(null);
        return;
      }
      const spans = Array.from(ref.current.querySelectorAll<HTMLElement>('[data-k]')).filter((el) => range.intersectsNode(el));
      if (!spans.length) return setSel(null);
      const keys = spans.map((el) => el.dataset.k!);
      const colors = new Set(keys.map((k) => highlights.get(k) ?? null));
      const rect = range.getBoundingClientRect();
      setSel({
        keys,
        text: s.toString().trim(),
        x: rect.left + rect.width / 2,
        y: rect.top,
        color: colors.size === 1 ? [...colors][0] : null,
        anyHighlighted: keys.some((k) => highlights.has(k)),
      });
    };
    document.addEventListener('selectionchange', onSelChange);
    return () => document.removeEventListener('selectionchange', onSelChange);
  }, [highlights]);

  const style = {
    '--read-font': FONT_STACKS[settings.fontFamily],
    '--read-size': `${settings.fontSize}px`,
    '--read-lh': settings.lineHeight,
    '--read-para': `${settings.paragraphSpacing}em`,
    '--read-width': `${settings.contentWidth}ch`,
    '--read-align': settings.align,
  } as CSSProperties;

  const clear = () => {
    window.getSelection()?.removeAllRanges();
    setSel(null);
  };

  const btn = 'flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12.5px] font-medium hover:bg-bg';

  return (
    <>
      <article ref={ref} className="reading mx-auto text-ink" style={style} aria-label={`Chapter: ${chapter.title}`}>
        <ChapterBody chapter={chapter} chapterIndex={chapterIndex} highlights={highlights} notes={notes} bookmarkedBlocks={bookmarkedBlocks} query={query} onOpenNote={onOpenNote} />
      </article>
      {sel && (
        <div
          role="toolbar"
          aria-label="Selection actions"
          className="fixed z-40 flex -translate-x-1/2 -translate-y-full items-center gap-1 rounded-full border border-line bg-surface py-1 pl-2 pr-1 font-sans shadow-soft"
          style={{ left: Math.min(Math.max(sel.x, 185), window.innerWidth - 185), top: Math.max(sel.y - 10, 70) }}
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest('button')) e.preventDefault();
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <ColorSwatches
            value={sel.color}
            size={24}
            label="Highlight"
            onPick={(c) => {
              onHighlight(sel.keys, c);
              clear();
            }}
          />
          {sel.anyHighlighted && (
            <button
              className="btn-icon h-8 w-8"
              aria-label="Remove highlight"
              title="Remove highlight"
              onClick={() => {
                onHighlight(sel.keys, null);
                clear();
              }}
            >
              <Eraser size={15} />
            </button>
          )}
          <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
          <button
            className={btn}
            onClick={() => {
              onNote(sel.keys, sel.text);
              clear();
            }}
          >
            <StickyNote size={14} /> Note
          </button>
          {canNarrate && (
            <button
              className={btn}
              aria-label="Read aloud from here"
              onClick={() => {
                onReadFrom(sel.keys[0]);
                clear();
              }}
            >
              <Headphones size={14} /> Listen
            </button>
          )}
        </div>
      )}
    </>
  );
}
