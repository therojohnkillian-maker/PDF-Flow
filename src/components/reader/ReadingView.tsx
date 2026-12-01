import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Headphones, Highlighter, Eraser } from 'lucide-react';
import type { Chapter, Settings } from '../../types';
import { FONT_STACKS } from '../../hooks/useSettings';
import { escapeRegExp } from '../../utils/text';
import { locKey } from '../../utils/format';

interface Props {
  chapter: Chapter;
  chapterIndex: number;
  settings: Settings;
  highlights: Set<string>;
  bookmarkedBlocks: Set<number>;
  query: string;
  onHighlight: (keys: string[], remove: boolean) => void;
  onReadFrom: (key: string) => void;
  canNarrate: boolean;
}

function renderText(text: string, re: RegExp | null) {
  if (!re) return text;
  const parts = text.split(re);
  return parts.map((part, i) => (i % 2 === 1 ? <mark key={i} className="q">{part}</mark> : part));
}

const ChapterBody = memo(function ChapterBody({ chapter, chapterIndex, highlights, bookmarkedBlocks, query }: Pick<Props, 'chapter' | 'chapterIndex' | 'highlights' | 'bookmarkedBlocks' | 'query'>) {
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
              return (
                <span key={si} data-k={k} className={`s${highlights.has(k) ? ' hl' : ''}`}>
                  {renderText(s, re)}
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
export function ReadingView({ chapter, chapterIndex, settings, highlights, bookmarkedBlocks, query, onHighlight, onReadFrom, canNarrate }: Props) {
  const ref = useRef<HTMLElement>(null);
  const [sel, setSel] = useState<{ keys: string[]; x: number; y: number; allHighlighted: boolean } | null>(null);

  useEffect(() => {
    const onSelChange = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !ref.current) {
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
      const rect = range.getBoundingClientRect();
      setSel({ keys, x: rect.left + rect.width / 2, y: rect.top, allHighlighted: keys.every((k) => highlights.has(k)) });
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

  return (
    <>
      <article ref={ref} className="reading mx-auto text-ink" style={style} aria-label={`Chapter: ${chapter.title}`}>
        <ChapterBody chapter={chapter} chapterIndex={chapterIndex} highlights={highlights} bookmarkedBlocks={bookmarkedBlocks} query={query} />
      </article>
      {sel && (
        <div
          role="toolbar"
          aria-label="Selection actions"
          className="fixed z-40 flex -translate-x-1/2 -translate-y-full gap-1 rounded-full border border-line bg-surface p-1 font-sans shadow-soft"
          style={{ left: Math.min(Math.max(sel.x, 120), window.innerWidth - 120), top: Math.max(sel.y - 10, 70) }}
          onPointerDown={(e) => e.preventDefault()}
        >
          <button
            className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium hover:bg-bg"
            onClick={() => {
              onHighlight(sel.keys, sel.allHighlighted);
              clear();
            }}
          >
            {sel.allHighlighted ? <Eraser size={14} /> : <Highlighter size={14} />}
            {sel.allHighlighted ? 'Remove highlight' : 'Highlight'}
          </button>
          {canNarrate && (
            <button
              className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-medium hover:bg-bg"
              onClick={() => {
                onReadFrom(sel.keys[0]);
                clear();
              }}
            >
              <Headphones size={14} /> Read aloud from here
            </button>
          )}
        </div>
      )}
    </>
  );
}
