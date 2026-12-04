import { BookOpen, ChevronDown, Moon, Redo2, SkipBack, SkipForward, Undo2, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { BookContent, BookMeta } from '../types';
import { storage } from '../services/storage/db';
import { player } from '../services/player/PlayerService';
import { useKokoro, usePlayer } from '../hooks/useStores';
import { useSettings } from '../hooks/useSettings';
import { Cover } from '../components/common/Cover';
import { PlayButton, statusLine } from '../components/audio/MiniPlayer';
import { Scrubber } from '../components/audio/Scrubber';
import { SpeedControl } from '../components/audio/SpeedControl';
import { SleepTimerControl, useSleepRemaining } from '../components/audio/SleepTimer';
import { EngineStatus } from '../components/settings/VoicePicker';
import { useActiveNeural } from '../components/settings/NeuralVoices';
import { Popover } from '../components/audio/Popover';
import { LoadingPanel } from '../components/common/LoadingPanel';
import { useLoadingTask } from '../services/loading';
import { VoiceSwitcher } from '../components/audio/VoiceSwitcher';
import { formatClock } from '../utils/format';

export default function ListenPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const p = usePlayer();
  const k = useKokoro();
  const { settings, update } = useSettings();
  const n = useActiveNeural(settings.engine);
  const sleepLeft = useSleepRemaining();
  const [meta, setMeta] = useState<BookMeta | null>(null);
  const [content, setContent] = useState<BookContent | null>(null);
  const [missing, setMissing] = useState(false);
  const activeRow = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<BookMeta | null>(null);
  const [opening, setOpening] = useState({ value: 0.05, ceiling: 0.2, label: 'Finding your book' });
  const ready = !!meta && !!content && p.book?.id === id;
  useLoadingTask('open-listen', !missing && !ready, opening.value);

  useEffect(() => {
    let alive = true;
    (async () => {
      const m = await storage.getBook(id);
      if (!alive) return;
      if (!m || !m.hasText) return setMissing(true);
      setPreview(m);
      setOpening({ value: 0.2, ceiling: 0.75, label: 'Loading text' });
      const [c, pos] = await Promise.all([storage.getContent(id), storage.getPosition(id)]);
      if (!alive) return;
      if (!c) return setMissing(true);
      setOpening({ value: 0.8, ceiling: 0.97, label: 'Preparing the player' });
      setMeta(m);
      setContent(c);
      if (player.getState().book?.id !== id) {
        // A summary may be playing; opening a book's player switches back to the book.
        await player.load(m, c, pos ?? { chapter: 0, block: 0, sentence: 0 }, { offset: pos?.audioOffset });
      }
      storage.updateBook(id, { lastOpenedAt: Date.now(), lastMode: 'listen' });
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    document.querySelector('[data-now-speaking]')?.scrollTo({ top: 0 });
  }, [p.unitIndex, p.chapter]);

  useEffect(() => {
    // Scroll only the chapter list. scrollIntoView would also scroll the page itself.
    const row = activeRow.current;
    const list = row?.parentElement?.closest<HTMLElement>('[data-chapter-list]');
    if (!row || !list) return;
    const top = row.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }, [p.chapter, content]);

  if (missing)
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="mb-4 text-muted">This book can't be narrated. It may have been deleted, or it has no text layer.</p>
          <Link to="/library" className="btn-primary">
            Back to library
          </Link>
        </div>
      </div>
    );
  if (!meta || !content || p.book?.id !== id) return <LoadingPanel book={preview} label={opening.label} value={opening.value} ceiling={opening.ceiling} />;

  const sentenceText = content.chapters[p.chapter]?.blocks[p.block]?.sentences[p.sentence] ?? '';
  const chapterEst = (i: number) => content.chapters[i].blocks.reduce((n, b) => n + b.sentences.join(' ').length, 0) / 14.5 / p.speed;

  return (
    <div className="mx-auto grid min-h-full max-w-[1180px] lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="flex flex-col items-center bg-gradient-to-b from-surface to-bg px-6 pb-10 pt-4 text-center lg:border-r lg:border-line lg:px-11 lg:pt-11" aria-label="Now playing">
        <div className="mb-2 flex w-full items-center justify-between lg:hidden">
          <button className="btn-icon" aria-label="Close player" onClick={() => navigate(-1)}>
            <ChevronDown size={22} />
          </button>
          <div className="text-xs text-muted">
            Now playing
            <b className="block text-[13px] font-semibold text-ink">{p.chapterTitle}</b>
          </div>
          <Link to={`/read/${id}`} className="btn-icon" aria-label="Open in reader">
            <BookOpen size={19} />
          </Link>
        </div>
        <Cover book={meta} size="lg" className="mt-2 w-[190px] sm:w-[220px]" />
        <h1 className="mt-7 font-serif text-[24px] font-medium leading-tight text-primary sm:text-[28px]">{meta.title}</h1>
        <p className="mt-1.5 text-sm text-muted">
          {meta.author} · {p.engine === 'kokoro' ? 'Narrated with Kokoro' : p.engine === 'piper' ? 'Narrated with Piper' : p.engine === 'kitten' ? 'Narrated with Kitten' : p.engine === 'webspeech' ? 'Browser voice' : 'Narration'}
        </p>
        <span className="mt-4 hidden max-w-full truncate rounded-full border border-line bg-surface px-3.5 py-1.5 text-[13px] lg:inline-block">
          {/^(chapter|part|book|section)\b/i.test(p.chapterTitle) ? p.chapterTitle : `Chapter ${p.chapter + 1} · ${p.chapterTitle}`}
        </span>
        <p className={`mt-3 min-h-[1.2em] text-xs ${p.status === 'error' ? 'text-danger' : 'text-muted'}`} aria-live="polite">
          {statusLine(p, k, n)}
        </p>

        <Scrubber className="mt-6 w-full max-w-[440px]" />
        <div className="mt-5 flex items-center gap-2 sm:gap-4">
          <button className="btn-icon h-12 w-12" aria-label="Previous paragraph" onClick={() => player.prevParagraph()}>
            <SkipBack size={24} />
          </button>
          <button className="btn-icon h-12 w-12" aria-label="Back 10 seconds" onClick={() => player.skip(-10)}>
            <Undo2 size={24} />
          </button>
          <PlayButton size={68} />
          <button className="btn-icon h-12 w-12" aria-label="Forward 10 seconds" onClick={() => player.skip(10)}>
            <Redo2 size={24} />
          </button>
          <button className="btn-icon h-12 w-12" aria-label="Next paragraph" onClick={() => player.nextParagraph()}>
            <SkipForward size={24} />
          </button>
        </div>
        <div className="mt-2 flex gap-3 text-xs text-muted">
          <button className="hover:text-primary" onClick={() => player.prevSentence()}>
            ‹ Previous sentence
          </button>
          <span aria-hidden>·</span>
          <button className="hover:text-primary" onClick={() => player.nextSentence()}>
            Next sentence ›
          </button>
        </div>

        <div className="mt-7 w-full max-w-[440px] text-left">
          <SpeedControl speed={settings.speed} onChange={(s) => update({ speed: s })} />
        </div>

        <div className="mt-6 flex w-full max-w-[440px] flex-wrap items-center justify-center gap-2">
          <VoiceSwitcher variant="button" align="left" />
          <Popover
            label="Sleep timer"
            align="left"
            trigger={() => (
              <button className="btn-ghost">
                <Moon size={15} /> {sleepLeft !== null ? `${sleepLeft} min left` : 'Sleep timer'}
              </button>
            )}
          >
            <SleepTimerControl />
          </Popover>
          <Popover
            label="Volume"
            trigger={() => (
              <button className="btn-ghost">
                <Volume2 size={15} /> {Math.round(settings.volume * 100)}%
              </button>
            )}
          >
            <label htmlFor="vol2" className="mb-2 block text-xs text-muted">
              Volume
            </label>
            <input id="vol2" type="range" className="range" min={0} max={1} step={0.05} value={settings.volume} onChange={(e) => update({ volume: Number(e.target.value) })} />
          </Popover>
          <Link to={`/read/${id}`} className="btn-ghost">
            <BookOpen size={15} /> Open in reader
          </Link>
          <label className="flex items-center gap-2 px-2 text-xs text-muted">
            <input type="checkbox" checked={settings.continuousPlayback} onChange={(e) => update({ continuousPlayback: e.target.checked })} className="accent-[rgb(var(--primary))]" />
            Continue to next chapter
          </label>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-6 px-5 py-8 lg:px-8" aria-label="Narration details">
        <EngineStatus />
        <div>
          <h2 className="mb-3 font-serif text-xl font-medium text-primary">Now speaking</h2>
          <div data-now-speaking className="h-[11.5rem] overflow-y-auto rounded-r-xl2 border-l-[3px] border-primary bg-surface px-5 py-4 font-serif text-base leading-relaxed scrollbar-thin">
            <small className="mb-2 block font-sans text-[11px] uppercase tracking-[0.12em] text-muted">
              Sentence {p.unitIndex + 1} of {p.unitCount} · Chapter {p.chapter + 1}
            </small>
            <span className="rounded bg-[rgb(var(--narration))] px-0.5 [box-decoration-break:clone]">{sentenceText}</span>
          </div>
        </div>
        <div className="min-h-0">
          <h2 className="mb-3 font-serif text-xl font-medium text-primary">Chapters</h2>
          <div data-chapter-list className="relative max-h-[420px] overflow-y-auto rounded-xl2 border border-line bg-surface scrollbar-thin">
            {content.chapters.map((c, i) => (
              <button
                key={i}
                ref={i === p.chapter ? activeRow : undefined}
                onClick={() => player.goToChapter(i)}
                aria-current={i === p.chapter ? 'true' : undefined}
                className={`grid w-full grid-cols-[28px_1fr_auto] items-center gap-3 border-b border-line px-4 py-3 text-left text-[13.5px] last:border-b-0 ${i === p.chapter ? 'bg-accent/45 font-semibold text-primary' : 'hover:bg-bg'}`}
              >
                <span className="tabular-nums text-muted">{i + 1}</span>
                <span className="truncate">{c.title}</span>
                <span className="text-xs tabular-nums text-muted">{formatClock(chapterEst(i))}</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">Chapter lengths are estimates at {p.speed}×. Audio is generated a few sentences ahead while you listen.</p>
        </div>
      </section>
    </div>
  );
}
