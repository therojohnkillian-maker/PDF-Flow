import { useEffect, useRef, useState } from 'react';
import { splitSentences } from '../utils/text';
import { KokoroEngine, PIPER_VOICES, PiperEngine, type Clip, type Engine, type EngineId, type LoadInfo } from './engines';

// Original text, written for this test. The same sentences (split by PageFlow's own splitter) go to both engines.
const SHORT = `The ferry left the harbour a little after seven, while the town was still waking. Mira stood at the rail and watched the lighthouse shrink to a white pencil mark. She had packed one bag, a notebook and her grandmother's compass, which had not pointed north in years. Somewhere behind her a radio played an old song about rain. By the time the coffee cart opened, the island she had grown up on was gone from sight.`;
const FULL = `${SHORT} The crossing took most of the morning. Gulls followed the wake for an hour and then gave up, one by one, as if they had remembered other business. A man in a yellow coat read the same newspaper page again and again without turning it. Two children counted the containers stacked on a passing ship and argued about whether the blue ones counted twice. Mira opened her notebook and wrote the date at the top of a clean page. Then she wrote nothing for a long time. She was thinking about the letter, folded into quarters in her coat pocket, and about the address written on it in careful, slanted capitals. Her grandmother had kept it in a biscuit tin for forty years. Nobody in the family had known it was there until the house was sold. The address was for a bookshop in a city Mira had only seen on maps. She did not know whether the shop still existed, or whether anyone there would remember a girl who had written to them in the spring of a year that now seemed impossibly far away. Still, she had bought the ticket. When the coast finally appeared, it came up grey and then green, with a line of hills behind it like folded paper. The ferry slowed, the engines changed their note, and people began to gather their things. Mira closed the notebook, put the compass in her pocket next to the letter, and went to stand by the ramp.`;

const STORE = 'pageflow-bench:results'; // bench-only key; never PageFlow's own

interface Row { text: string; clip?: Clip; readyAt?: number }
interface Result {
  key: string;
  engine: EngineId;
  label: string;
  length: 'short' | 'full';
  at: number;
  device: string;
  load: LoadInfo;
  sentences: number;
  audioS: number;
  firstMs: number;
  speed: number;
  steadySpeed: number;
  modelSpeed?: number;
  pauses: number;
  waitS: number;
  error?: string;
  done: boolean;
  /** Saved before loading starts; still set if the page closed mid-run (on iPhone, often out of memory). */
  inProgress?: boolean;
  /** Where a run stopped without finishing: how long it waited and the last step shown. */
  unfinished?: { stage: 'load' | 'sentence'; sentence: number; waitedS: number; lastStep: string };
}

function loadResults(): Result[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) || '[]') as Result[];
  } catch {
    return [];
  }
}
function saveResult(r: Result) {
  try {
    const all = loadResults().filter((x) => x.key !== r.key);
    localStorage.setItem(STORE, JSON.stringify([r, ...all].slice(0, 20)));
  } catch {
    /* storage full or blocked: results stay on screen */
  }
}

/** Listening simulated from the measured times: playback starts when sentence 1 is ready. */
function simulate(rows: Row[]) {
  let playEnd = 0;
  let pauses = 0;
  let wait = 0;
  rows.forEach((r, i) => {
    if (!r.clip || r.readyAt === undefined) return;
    const ready = r.readyAt / 1000;
    if (i === 0) playEnd = ready;
    else if (ready > playEnd) {
      const gap = ready - playEnd;
      if (gap > 0.25) pauses++;
      wait += gap;
      playEnd = ready;
    }
    playEnd += r.clip.seconds;
  });
  return { pauses, waitS: wait };
}

function summarise(rows: Row[]) {
  const done = rows.filter((r) => r.clip);
  const audioS = done.reduce((s, r) => s + r.clip!.seconds, 0);
  const workS = done.reduce((s, r) => s + r.clip!.totalMs / 1000, 0);
  const rest = done.slice(1);
  const restAudio = rest.reduce((s, r) => s + r.clip!.seconds, 0);
  const restWork = rest.reduce((s, r) => s + r.clip!.totalMs / 1000, 0);
  const modelWork = done.every((r) => r.clip!.modelMs !== undefined) ? done.reduce((s, r) => s + r.clip!.modelMs! / 1000, 0) : undefined;
  return {
    sentences: done.length,
    audioS,
    firstMs: done[0]?.clip?.totalMs ?? 0,
    speed: workS ? audioS / workS : 0,
    steadySpeed: restWork ? restAudio / restWork : workS ? audioS / workS : 0,
    modelSpeed: modelWork ? audioS / modelWork : undefined,
    ...simulate(rows),
  };
}

function deviceName() {
  const ua = navigator.userAgent;
  const ios = /OS (\d+)_(\d+)/.exec(ua);
  if (/iPhone/.test(ua)) return `iPhone · iOS ${ios ? `${ios[1]}.${ios[2]}` : '?'}${(navigator as unknown as { standalone?: boolean }).standalone ? ' · home-screen app' : ' · Safari'}`;
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  return /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Computer';
}

function verdict(r: Result, runningKey?: string | null) {
  if (r.key === runningKey) return { text: 'Running…', tone: 'text-muted' };
  if (r.inProgress) return r.key === runningKey ? { text: 'Running…', tone: 'text-muted' } : { text: 'Page closed before it finished', tone: 'text-danger' };
  if (r.unfinished && r.sentences === 0)
    return { text: `Didn't finish ${r.unfinished.stage === 'load' ? 'loading' : 'the first sentence'} in ${Math.round(r.unfinished.waitedS)} s`, tone: 'text-danger' };
  if (!r.done) return { text: 'Not finished', tone: 'text-muted' };
  if (r.steadySpeed >= 1.15 && r.pauses <= 1) return { text: 'Keeps up: no pauses', tone: 'text-primary' };
  if (r.steadySpeed >= 0.9) return { text: 'Nearly keeps up: occasional pauses', tone: 'text-ink' };
  return { text: 'Too slow: pauses between sentences', tone: 'text-danger' };
}

const fmt = (n: number, d = 1) => n.toFixed(d);

function summaryText(results: Result[]) {
  const lines = [`PageFlow voice speed test · ${new Date().toLocaleString()} · ${deviceName()} · PageFlow ${__APP_VERSION__}`];
  for (const r of results) {
    if (r.inProgress || (r.unfinished && r.sentences === 0)) {
      const u = r.unfinished;
      lines.push(
        `- ${r.label} (${r.length}): ${verdict(r).text}.${r.inProgress ? ' The page closed or reloaded during the run (on iPhone this can mean it ran out of memory).' : ''}${u ? ` Waited ${fmt(u.waitedS)} s${u.stage === 'sentence' ? ` for sentence ${u.sentence}` : ' for the model to load'}. Last step: ${u.lastStep || 'none'}.` : ''}${r.load.loadMs ? ` Load ${fmt(r.load.loadMs / 1000)} s${r.load.fromStorage ? ' (saved copy)' : ' (download)'}.` : ''}${r.error && r.error !== 'Stopped.' ? ` Error: ${r.error}` : ''}`,
      );
      continue;
    }
    lines.push(
      `- ${r.label} (${r.length}): ${verdict(r).text}. ${r.load.backend}. Load ${fmt(r.load.loadMs / 1000)} s${r.load.fromStorage ? ' (saved copy)' : ' (download)'}${r.load.savedNow === false && !r.load.fromStorage && r.engine === 'piper' ? ', not saved for next time' : ''}. First sentence ${fmt(r.firstMs / 1000)} s. Speed ${fmt(r.speed, 2)}× real time (after the first ${fmt(r.steadySpeed, 2)}×${r.modelSpeed ? `, model only ${fmt(r.modelSpeed, 2)}×` : ''}). Simulated listen: ${r.pauses} pauses, ${fmt(r.waitS)} s waiting over ${fmt(r.audioS)} s of speech. ${r.sentences} sentences.${r.error ? ` Error: ${r.error}` : ''}`,
    );
  }
  return lines.join('\n');
}

export function BenchApp() {
  const [engine, setEngine] = useState<EngineId>('piper');
  const [voice, setVoice] = useState<string>(PIPER_VOICES[0].id);
  const [length, setLength] = useState<'short' | 'full'>('short');
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState('');
  const [prog, setProg] = useState<{ loaded: number; total: number } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [results, setResults] = useState<Result[]>(loadResults);
  const [copied, setCopied] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const eng = useRef<Engine | null>(null);
  const stopFlag = useRef(false);
  /** "Sentence 2 of 5" while generating, so engine log lines don't replace it. */
  const sentenceLabel = useRef('');
  const clips = useRef(new Map<string, string[]>());
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [runningKey, setRunningKey] = useState<string | null>(null);

  useEffect(() => {
    if (!running) return;
    const t0 = Date.now();
    const t = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);

  const label = engine === 'kokoro' ? 'Kokoro · Heart' : `Piper · ${PIPER_VOICES.find((v) => v.id === voice)?.label.split(' · ')[0]}`;

  const run = async () => {
    const sentences = splitSentences(length === 'short' ? SHORT : FULL);
    const key = `${engine}:${engine === 'piper' ? voice : 'af_heart'}:${length}`;
    stopFlag.current = false;
    setRunning(true);
    setElapsed(0);
    setProg(null);
    setStep('Starting…');
    const live: Row[] = sentences.map((text) => ({ text }));
    setRows([...live]);
    const e: Engine = engine === 'kokoro' ? new KokoroEngine() : new PiperEngine(voice);
    eng.current = e;
    let load: LoadInfo | undefined;
    const runStart = performance.now();
    let sentenceStart = runStart;
    let current = 0;
    let lastStep = '';
    const empty = { sentences: 0, audioS: 0, firstMs: 0, speed: 0, steadySpeed: 0, pauses: 0, waitS: 0 };
    const base = { key, engine, label, length, device: deviceName() };
    // Saved before anything loads, so a page that iOS closes mid-run still leaves a record.
    saveResult({ ...base, at: Date.now(), load: { loadMs: 0, fromStorage: false, backend: label }, ...empty, done: false, inProgress: true });
    setResults(loadResults());
    setRunningKey(key);
    const record = (error?: string, done = false, unfinished?: Result['unfinished']) => {
      const s = load ? summarise(live) : empty;
      const r: Result = { ...base, at: Date.now(), load: load ?? { loadMs: 0, fromStorage: false, backend: label }, ...s, error, done, unfinished };
      saveResult(r);
      setResults(loadResults());
    };
    try {
      sentenceLabel.current = '';
      load = await e.load(
        (st) => {
          lastStep = st;
          setStep(sentenceLabel.current ? `${sentenceLabel.current} · ${st}` : st);
        },
        (loaded, total) => setProg({ loaded, total }),
      );
      setProg(null);
      const genStart = performance.now();
      for (let i = 0; i < live.length; i++) {
        if (stopFlag.current) break;
        sentenceLabel.current = `Sentence ${i + 1} of ${live.length}`;
        setStep(sentenceLabel.current);
        current = i + 1;
        sentenceStart = performance.now();
        const clip = await e.generate(live[i].text);
        live[i] = { ...live[i], clip, readyAt: performance.now() - genStart };
        setRows([...live]);
        record(undefined, false);
      }
      sentenceLabel.current = '';
      clips.current.set(key, live.filter((r) => r.clip).map((r) => r.clip!.url));
      record(undefined, !stopFlag.current);
      setStep(stopFlag.current ? 'Stopped' : 'Done');
    } catch (err) {
      sentenceLabel.current = '';
      const m = (err as Error).message;
      // Keep how long it waited and where it was, so a run that never finishes still says something.
      const unfinished: Result['unfinished'] = load
        ? { stage: 'sentence', sentence: current, waitedS: (performance.now() - sentenceStart) / 1000, lastStep }
        : { stage: 'load', sentence: 0, waitedS: (performance.now() - runStart) / 1000, lastStep };
      record(m, false, unfinished);
      setStep(m === 'Stopped.' ? 'Stopped' : `Error: ${m}`);
    } finally {
      e.dispose(); // free the model before anything else runs
      eng.current = null;
      setRunning(false);
      setRunningKey(null);
    }
  };

  const stop = () => {
    stopFlag.current = true;
    eng.current?.dispose();
  };

  const play = (key: string) => {
    const urls = clips.current.get(key);
    if (!urls?.length) return;
    if (playing === key) {
      audio.current?.pause();
      setPlaying(null);
      return;
    }
    const el = (audio.current = audio.current ?? new Audio());
    let i = 0;
    const next = () => {
      if (i >= urls.length) return setPlaying(null);
      el.src = urls[i++];
      void el.play().catch(() => setPlaying(null));
    };
    el.onended = next;
    setPlaying(key);
    next();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(results));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const s = summarise(rows);
  const pct = prog && prog.total ? Math.round((prog.loaded / prog.total) * 100) : null;

  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-5 pb-16 pt-[max(1.5rem,env(safe-area-inset-top))] text-ink">
      <header className="flex flex-col gap-2">
        <a href="./" className="text-[13px] text-muted">‹ Back to PageFlow</a>
        <h1 className="font-serif text-2xl">Voice speed test</h1>
        <p className="text-[13px] leading-relaxed text-muted">
          Measures how fast each voice engine makes speech on this device, and whether narration would keep up without pauses. Run one engine at a time. Keep the screen on and stay on this page while it runs.
        </p>
      </header>

      <section className="flex flex-col gap-4 rounded-xl2 border border-line bg-surface p-4" aria-label="Test settings">
        <div className="seg self-start" role="radiogroup" aria-label="Engine">
          {(['piper', 'kokoro'] as const).map((id) => (
            <button key={id} role="radio" aria-checked={engine === id} disabled={running} onClick={() => setEngine(id)}>
              {id === 'piper' ? 'Piper' : 'Kokoro'}
            </button>
          ))}
        </div>
        {engine === 'piper' ? (
          <label className="flex flex-col gap-1 text-[13px]">
            <span className="font-medium">Piper voice (63 MB download, once)</span>
            <select value={voice} disabled={running} onChange={(e) => setVoice(e.target.value)} className="rounded-full border border-line bg-bg px-3 py-2">
              {PIPER_VOICES.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
          </label>
        ) : (
          <p className="text-[13px] text-muted">Kokoro-82M with the Heart voice, loaded the same way PageFlow loads it on this device (uses PageFlow's saved copy if you've loaded Kokoro before).</p>
        )}
        <div className="seg self-start" role="radiogroup" aria-label="Length">
          {(['short', 'full'] as const).map((l) => (
            <button key={l} role="radio" aria-checked={length === l} disabled={running} onClick={() => setLength(l)}>
              {l === 'short' ? 'Short (5 sentences)' : 'Full page (about 25)'}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          {running ? (
            <button className="btn-soft" onClick={stop}>Stop</button>
          ) : (
            <button className="btn-primary" onClick={() => void run()} data-bench-run>Run {engine === 'piper' ? 'Piper' : 'Kokoro'} test</button>
          )}
          {(running || step) && (
            <span className="text-[13px] text-muted" data-bench-step>
              {step}
              {pct !== null ? ` · ${pct}%` : ''}
              {running ? ` · ${elapsed} s` : ''}
            </span>
          )}
        </div>
      </section>

      {rows.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="This run">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted">This run</h2>
          <div className="overflow-hidden rounded-xl2 border border-line bg-surface text-[13px]">
            {rows.map((r, i) => (
              <div key={i} className="flex items-start gap-3 border-b border-line px-3 py-2 last:border-0" data-bench-row>
                <span className="w-5 shrink-0 tabular-nums text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{r.text}</span>
                <span className="shrink-0 tabular-nums text-muted">
                  {r.clip ? `${fmt(r.clip.seconds)} s in ${fmt(r.clip.totalMs / 1000)} s · ${fmt(r.clip.seconds / (r.clip.totalMs / 1000), 2)}×` : '…'}
                </span>
              </div>
            ))}
          </div>
          {s.sentences > 0 && (
            <p className="text-[13px] text-muted">
              So far: {fmt(s.speed, 2)}× real time{s.sentences > 1 ? ` (${fmt(s.steadySpeed, 2)}× after the first sentence)` : ''}. Simulated listen: {s.pauses} pauses, {fmt(s.waitS)} s waiting.
            </p>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3" aria-label="Results">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted">Results on this device</h2>
          {results.length > 0 && (
            <button className="btn-soft" onClick={() => void copy()} data-bench-copy>{copied ? 'Copied' : 'Copy results'}</button>
          )}
        </div>
        {results.length === 0 && <p className="text-[13px] text-muted">No results yet. Run Piper, then Kokoro, and compare.</p>}
        {results.map((r) => {
          const v = verdict(r, runningKey);
          const measured = r.sentences > 0;
          return (
            <article key={r.key} className="flex flex-col gap-1.5 rounded-xl2 border border-line bg-surface p-4 text-[13px]" data-bench-result={r.engine}>
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="font-semibold">{r.label} · {r.length === 'short' ? 'short' : 'full page'}</h3>
                <span className={`shrink-0 font-semibold ${v.tone}`}>{v.text}</span>
              </div>
              <p className="text-muted">{r.load.backend}</p>
              {r.unfinished && (
                <p className="text-muted" data-bench-unfinished>
                  Stopped after waiting {fmt(r.unfinished.waitedS)} s {r.unfinished.stage === 'load' ? 'for the model to load' : `for sentence ${r.unfinished.sentence}`}
                  {r.unfinished.lastStep ? ` · last step: ${r.unfinished.lastStep}` : ''}.
                </p>
              )}
              {r.inProgress && r.key !== runningKey && (
                <p className="text-muted">The page closed or reloaded during this run. On iPhone that can mean it ran out of memory.</p>
              )}
              {measured && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                <dt className="text-muted">Speed</dt>
                <dd className="tabular-nums" data-bench-speed>{fmt(r.speed, 2)}× real time</dd>
                <dt className="text-muted">After the first sentence</dt>
                <dd className="tabular-nums">{fmt(r.steadySpeed, 2)}×</dd>
                {r.modelSpeed !== undefined && (
                  <>
                    <dt className="text-muted">Model only</dt>
                    <dd className="tabular-nums">{fmt(r.modelSpeed, 2)}×</dd>
                  </>
                )}
                <dt className="text-muted">First sentence</dt>
                <dd className="tabular-nums">{fmt(r.firstMs / 1000)} s</dd>
                <dt className="text-muted">Load</dt>
                <dd className="tabular-nums">{fmt(r.load.loadMs / 1000)} s {r.load.fromStorage ? '(saved copy)' : '(download)'}</dd>
                <dt className="text-muted">Simulated listen</dt>
                <dd className="tabular-nums">{r.pauses} pauses · {fmt(r.waitS)} s waiting</dd>
              </dl>
              )}
              {r.engine === 'piper' && !r.load.fromStorage && r.load.savedNow === false && r.done && (
                <p className="text-muted">This browser didn't save the voice, so it will download again next time.</p>
              )}
              {r.error && r.error !== 'Stopped.' && <p className="text-danger">Error: {r.error}</p>}
              {clips.current.has(r.key) && (
                <button className="btn-soft self-start" onClick={() => play(r.key)}>{playing === r.key ? 'Stop' : 'Listen to this run'}</button>
              )}
            </article>
          );
        })}
        {results.length > 0 && (
          <pre className="whitespace-pre-wrap rounded-xl border border-line bg-bg p-3 text-[11px] leading-relaxed text-muted" data-bench-summary>{summaryText(results)}</pre>
        )}
      </section>
    </main>
  );
}
