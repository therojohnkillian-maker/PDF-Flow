import { ArrowLeft, BookOpen, ChevronDown, Copy, Headphones, Pause, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { BookMeta, BookSummary, Loc } from '../types';
import { storage } from '../services/storage/db';
import { getSummary, summaryAsContent } from '../services/summary/client';
import { player } from '../services/player/PlayerService';
import { usePlayer } from '../hooks/useStores';
import { Cover } from '../components/common/Cover';
import { ProgressBar } from '../components/common/ProgressBar';
import { Spinner } from '../components/audio/icons';
import { useToast } from '../components/common/Toast';
import { formatClock } from '../utils/format';

function minutes(n: number) {
  const m = Math.max(1, Math.round(n));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

export default function SummaryPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const p = usePlayer();
  const [meta, setMeta] = useState<BookMeta | null>(null);
  const [summary, setSummary] = useState<BookSummary | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    setSummary(null);
    setError(null);
    (async () => {
      const m = await storage.getBook(id);
      if (!alive) return;
      if (!m) return setError('This book is no longer on this device.');
      setMeta(m);
      if (!m.hasText) return setError('This PDF has no text layer (it looks scanned), so it cannot be summarised yet.');
      try {
        const s = await getSummary(id, (f) => alive && setProgress(f));
        if (alive) setSummary(s);
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  const summaryId = `summary:${id}`;
  const narrating = p.book?.id === summaryId;
  const active = narrating && (p.status === 'playing' || p.status === 'preparing');
  const currentKey = narrating ? `${p.chapter}:${p.block}:${p.sentence}` : '';
  const chaptersWithText = useMemo(() => summary?.chapters.filter((c) => c.sentences.length) ?? [], [summary]);

  // Keep the spoken sentence in view.
  useEffect(() => {
    if (!active || !currentKey) return;
    rootRef.current?.querySelector(`[data-sk="${currentKey}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [currentKey, active]);

  const goTo = (loc: Loc) => navigate(`/read/${id}`, { state: { goto: { chapter: loc.chapter, block: loc.block, sentence: loc.sentence } } });

  const listen = () => {
    if (!summary || !meta) return;
    if (narrating && p.status !== 'idle' && p.status !== 'error') return player.toggle();
    void player.load({ ...meta, id: summaryId, title: `${meta.title} — Summary` }, summaryAsContent(summary), { chapter: 0, block: 0, sentence: 0 }, { autoplay: true });
  };

  const copy = async () => {
    if (!summary || !meta) return;
    const md = [
      `# ${meta.title}: summary`,
      meta.author ? `_${meta.author}_` : '',
      '',
      `Key topics: ${summary.keyTopics.map((t) => t.term).join(', ')}`,
      '',
      '## Key points',
      ...summary.keyPoints.map((k) => `- ${k.text}`),
      '',
      '## Chapter by chapter',
      ...chaptersWithText.flatMap((c) => [`### ${c.title}`, c.sentences.map((s) => s.text).join(' '), '']),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      toast('Summary copied to the clipboard.', 'success');
    } catch {
      toast('Your browser blocked clipboard access.', 'error');
    }
  };

  const spoken = (key: string) => (currentKey === key ? 'rounded bg-[rgb(var(--narration))] [box-decoration-break:clone]' : '');

  if (error)
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="mb-4 max-w-sm text-muted">{error}</p>
          <Link to="/summaries" className="btn-primary">
            Back to summaries
          </Link>
        </div>
      </div>
    );

  if (!meta || !summary)
    return (
      <div className="grid h-full place-items-center p-8" role="status">
        <div className="flex w-full max-w-xs flex-col items-center gap-3 text-center text-sm text-muted">
          <span className="flex items-center gap-2">
            <Spinner /> {meta ? `Summarising “${meta.title}”…` : 'Opening summary…'}
          </span>
          {meta && <ProgressBar value={progress} className="w-full" label="Summary progress" />}
        </div>
      </div>
    );

  const readMin = summary.wordCount / 230;
  const listenMin = summary.wordCount / 155;

  return (
    <div ref={rootRef} className="mx-auto max-w-[900px] px-5 py-8 md:px-10 md:py-10">
      <Link to="/summaries" className="mb-6 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-primary">
        <ArrowLeft size={15} /> All summaries
      </Link>

      <header className="mb-9 flex flex-col gap-6 sm:flex-row sm:items-end">
        <Cover book={meta} size="md" className="w-[110px]" />
        <div className="min-w-0 flex-1">
          <div className="eyebrow mb-2 flex items-center gap-1.5">
            <Sparkles size={13} aria-hidden /> Summary
          </div>
          <h1 className="font-serif text-[28px] font-medium leading-tight text-primary md:text-[34px]">{meta.title}</h1>
          <p className="mt-1.5 text-sm text-muted">{meta.author}</p>
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted">
            <div>
              <dd className="font-semibold tabular-nums text-ink">{summary.chapters.length}</dd>
              <dt>{meta.format === 'pdf' ? 'Parts' : 'Chapters'}</dt>
            </div>
            <div>
              <dd className="font-semibold tabular-nums text-ink">{summary.wordCount.toLocaleString()}</dd>
              <dt>Words</dt>
            </div>
            <div>
              <dd className="font-semibold tabular-nums text-ink">{minutes(readMin)}</dd>
              <dt>To read</dt>
            </div>
            <div>
              <dd className="font-semibold tabular-nums text-ink">{minutes(listenMin)}</dd>
              <dt>To listen at 1×</dt>
            </div>
          </dl>
        </div>
      </header>

      <div className="mb-3 flex flex-wrap gap-2">
        <button className="btn-primary" onClick={listen}>
          {active ? <Pause size={15} /> : <Headphones size={15} />} {active ? 'Pause' : narrating ? 'Resume summary' : 'Listen to summary'}
        </button>
        <Link to={`/read/${id}`} className="btn-ghost">
          <BookOpen size={15} /> Read the book
        </Link>
        <button className="btn-ghost" onClick={copy}>
          <Copy size={15} /> Copy summary
        </button>
      </div>
      <p className="mb-10 text-xs leading-relaxed text-muted">Generated on this device from the book's own sentences: PageFlow picks the passages that best represent each chapter and the whole book. Nothing is sent online. Select any point to open it in the book.</p>

      {summary.keyTopics.length > 0 && (
        <section className="mb-10" aria-labelledby="h-topics">
          <h2 id="h-topics" className="mb-3 font-serif text-[22px] font-medium text-primary">
            Key topics
          </h2>
          <div className="flex flex-wrap gap-2">
            {summary.keyTopics.map((t) => (
              <button key={t.term} className="chip flex items-center gap-1.5 py-1.5 text-[13px]" title={`Search the book for “${t.term}”`} onClick={() => navigate(`/read/${id}`, { state: { search: t.term } })}>
                {t.term} <span className="text-[11px] text-muted">{t.count}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="mb-10" aria-labelledby="h-points">
        <h2 id="h-points" className="mb-3 font-serif text-[22px] font-medium text-primary">
          Key points
        </h2>
        <ol className="card divide-y divide-line">
          {summary.keyPoints.map((k, i) => (
            <li key={i}>
              <button data-sk={`0:${i + 1}:0`} className="flex w-full gap-4 px-4 py-4 text-left hover:bg-bg/60 sm:px-5" onClick={() => goTo(k)}>
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold tabular-nums text-primary">{i + 1}</span>
                <span className="min-w-0">
                  <span className={`block font-serif text-[15.5px] leading-relaxed ${spoken(`0:${i + 1}:0`)}`}>{k.text}</span>
                  <span className="mt-1.5 block text-[11.5px] text-muted">{summary.chapters[k.chapter]?.title}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="h-chapters">
        <h2 id="h-chapters" className="mb-3 font-serif text-[22px] font-medium text-primary">
          {meta.format === 'pdf' ? 'Part by part' : 'Chapter by chapter'}
        </h2>
        <div className="flex flex-col gap-3">
          {chaptersWithText.map((c, idx) => (
            <details key={c.chapter} className="card group overflow-hidden" open={chaptersWithText.length <= 8 || idx < 3 || (narrating && p.chapter === idx + 1)}>
              <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 sm:px-5 [&::-webkit-details-marker]:hidden">
                <span className="w-6 shrink-0 text-[13px] tabular-nums text-muted">{c.chapter + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif text-[16px] font-semibold">{c.title}</span>
                  <span className="block text-[11.5px] text-muted">
                    {c.wordCount.toLocaleString()} words · {formatClock((c.wordCount / 155) * 60)} listening
                  </span>
                </span>
                <ChevronDown size={17} className="shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <div className="border-t border-line px-4 pb-4 pt-3.5 sm:px-5 sm:pl-14">
                <p className="font-serif text-[15.5px] leading-[1.75]">
                  {c.sentences.map((s, si) => (
                    <span key={si}>
                      <button data-sk={`${idx + 1}:1:${si}`} className={`text-left hover:text-primary hover:underline hover:decoration-line hover:underline-offset-4 ${spoken(`${idx + 1}:1:${si}`)}`} onClick={() => goTo(s)}>
                        {s.text}
                      </button>{' '}
                    </span>
                  ))}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {c.keyTerms.map((t) => (
                    <span key={t} className="rounded-full bg-bg px-2.5 py-0.5 text-[11.5px] text-muted">
                      {t}
                    </span>
                  ))}
                  <button className="ml-auto text-[12.5px] font-semibold text-primary hover:underline" onClick={() => goTo({ chapter: c.chapter, block: 0, sentence: 0 })}>
                    Read this {meta.format === 'pdf' ? 'part' : 'chapter'} →
                  </button>
                </div>
              </div>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
