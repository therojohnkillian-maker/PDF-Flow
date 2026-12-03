/**
 * Settings and voice-switcher UI for the downloadable Piper and Kitten engines.
 * Kokoro and browser voices keep their own UI in VoicePicker.
 */
import { Check, Download, Play, Square } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useSettings } from '../../hooks/useSettings';
import { usePlayer } from '../../hooks/useStores';
import { ENGINE_INFO, KITTEN_VOICES, PIPER_VOICES, neural, type NeuralId, type NeuralVoice } from '../../services/tts/neuralClient';
import { keepOnly } from '../../services/tts/engines';
import { player } from '../../services/player/PlayerService';
import { ProgressBar } from '../common/ProgressBar';
import { Spinner } from '../audio/icons';
import { formatBytes } from '../../utils/format';

const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAACABAAZGF0YQAAAAA=';
const sample = (name: string) => `Hi, I'm ${name}. This is how I'll sound reading your book.`;

export function useNeural(id: NeuralId) {
  const c = neural[id];
  return useSyncExternalStore(c.subscribe, c.getState);
}

/** State of whichever of Piper or Kitten is active (or undefined). */
export function useActiveNeural(engine: string | undefined) {
  const p = useNeural('piper');
  const k = useNeural('kitten');
  return engine === 'piper' ? p : engine === 'kitten' ? k : undefined;
}

export const voicesFor = (id: NeuralId) => (id === 'piper' ? PIPER_VOICES : KITTEN_VOICES);

/** Where the Piper package downloads a voice from (used only to tell whether it is saved on this device). */
const piperModelUrl = (voice: string) => {
  const [lang, name, quality] = voice.split('-');
  return `https://huggingface.co/diffusionstudio/piper-voices/resolve/main/${lang.split('_')[0]}/${lang}/${name}/${quality}/${voice}.onnx`;
};

/** Which voices (Piper) or whether the model (Kitten) are already saved on this device. */
export function useSavedModels(id: NeuralId, refresh: unknown) {
  const [saved, setSaved] = useState<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    (async () => {
      const out = new Set<string>();
      try {
        if (id === 'piper') {
          const cache = await caches.open('piper-voices');
          for (const v of PIPER_VOICES) if (await cache.match(piperModelUrl(v.id))) out.add(v.id);
        } else {
          const keys = await (await caches.open('kitten-tts')).keys();
          if (keys.some((r) => r.url.endsWith('.onnx'))) KITTEN_VOICES.forEach((v) => out.add(v.id));
        }
      } catch {
        /* storage unavailable */
      }
      if (live) setSaved(out);
    })();
    return () => {
      live = false;
    };
  }, [id, refresh]);
  return saved;
}

function useSecondsSince(since: number | undefined, active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return since ? Math.max(0, Math.round((now - since) / 1000)) : 0;
}

/** Load the engine (and, for Piper, the chosen voice), freeing any other model first. */
export function loadEngine(id: NeuralId, voice: string) {
  keepOnly(id);
  return neural[id].init(id === 'piper' ? voice : '');
}

const selectedVoice = (id: NeuralId, s: { piperVoice: string; kittenVoice: string }) => (id === 'piper' ? s.piperVoice : s.kittenVoice);
const voiceName = (id: NeuralId, voice: string) => voicesFor(id).find((v) => v.id === voice)?.name ?? voice;

/** Status card for Piper or Kitten (shown where Kokoro's status card would be). */
export function NeuralStatusCard({ id }: { id: NeuralId }) {
  const s = useNeural(id);
  const { settings } = useSettings();
  const p = usePlayer();
  const info = ENGINE_INFO[id];
  const stepSecs = useSecondsSince(s.stepAt, s.status === 'loading');
  const dot = s.status === 'ready' ? 'bg-[#5E8F6E]' : s.status === 'error' ? 'bg-danger' : s.status === 'loading' ? 'bg-[#B98A3E]' : 'bg-muted';
  const voice = id === 'piper' ? voiceName(id, s.loadedVoice ?? settings.piperVoice) : '';
  return (
    <div className="card flex flex-col gap-2.5 p-4" data-neural-status={id}>
      <div className="flex items-center gap-2.5 text-[13px] font-semibold">
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        {s.status === 'ready' && `${info.name} ready${voice ? ` · ${voice}` : ''}`}
        {s.status === 'loading' && `Loading ${info.name}${id === 'piper' ? ` · ${voiceName(id, settings.piperVoice)}` : ''}…`}
        {s.status === 'idle' && `${info.name} not loaded yet`}
        {s.status === 'error' && `${info.name} unavailable`}
      </div>
      {s.status === 'loading' && (
        <>
          <ProgressBar value={s.total ? Math.min(1, s.loaded / s.total) : null} label={`${info.name} download`} />
          <span className="text-xs text-muted" data-neural-step>
            {s.total && s.loaded < s.total ? `${formatBytes(s.loaded)} of ${formatBytes(s.total)}` : s.step ?? 'Starting'}
            {stepSecs > 1 ? ` · ${stepSecs} s` : ''}
          </span>
        </>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted [&>span]:whitespace-nowrap">
        {s.status === 'ready' && <span>{s.fromCache ? 'Loaded from this device' : s.saveError ? 'Downloaded (not saved)' : 'Downloaded and saved on this device'}</span>}
        {s.speed !== undefined && (
          <span data-neural-speed title="Seconds of speech generated per second of work. Above 1× keeps up with listening.">
            Speed on this device{' '}
            <b className={`inline-block min-w-[3.6em] text-right font-semibold tabular-nums ${s.speed >= 1 ? 'text-ink' : 'text-danger'}`}>{s.speed.toFixed(1)}×</b>
            <b className={`font-semibold ${s.speed >= 1 ? 'text-ink' : 'text-danger'}`}> real time</b>
          </span>
        )}
        <span>
          Active engine <b className="font-semibold text-ink">{engineLabel(p.engine)}</b>
        </span>
      </div>
      {s.status === 'ready' && s.saveError && (
        <p className="text-xs leading-relaxed text-danger" data-neural-save-error>
          This device couldn't save {info.name}, so it will download again next time ({s.saveError}). Freeing some storage may help.
        </p>
      )}
      {s.error && <p className="text-xs leading-relaxed text-danger">{s.error}</p>}
    </div>
  );
}

export const engineLabel = (e: string | undefined) =>
  e === 'kokoro' ? 'Kokoro' : e === 'piper' ? 'Piper' : e === 'kitten' ? 'Kitten' : e === 'webspeech' ? 'Browser voice' : 'None yet';

/** Settings section for Piper or Kitten: download, voices with previews. */
export function NeuralSection({ id }: { id: NeuralId }) {
  const { settings, update } = useSettings();
  const s = useNeural(id);
  const info = ENGINE_INFO[id];
  const voices = voicesFor(id);
  const current = selectedVoice(id, settings);
  const saved = useSavedModels(id, `${s.status}:${s.loadedVoice}`);
  const [gender, setGender] = useState<'all' | 'Female' | 'Male'>('all');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const clips = useRef(new Map<string, string>());
  const token = useRef(0);
  const stepSecs = useSecondsSince(s.stepAt, !!busy || s.status === 'loading');

  const stop = () => {
    token.current++;
    audio.current?.pause();
    setPreviewing(null);
    setBusy(null);
  };
  useEffect(() => stop, []);

  const choose = (v: NeuralVoice) => update(id === 'piper' ? { piperVoice: v.id } : { kittenVoice: v.id });
  const needsLoad = s.status !== 'ready' || (id === 'piper' && s.loadedVoice !== current);

  const preview = async (v: NeuralVoice) => {
    if (previewing === v.id) return stop();
    stop();
    if (player.getState().status === 'playing') player.pause();
    const t = ++token.current;
    setMsg(null);
    setPreviewing(v.id);
    // iOS only lets audio start inside a tap: start a silent clip now so the same element can play later.
    const el = (audio.current = audio.current ?? new Audio());
    const done = () => setPreviewing((cur) => (cur === v.id ? null : cur));
    const ready = clips.current.get(v.id);
    el.onended = ready ? done : null;
    el.src = ready ?? SILENT_WAV;
    el.playbackRate = settings.speed;
    const unlocked = el.play().catch((e: Error) => e);
    if (ready) {
      if ((await unlocked) instanceof Error) setPreviewing(null);
      return;
    }
    try {
      setBusy(v.id);
      await loadEngine(id, v.id);
      if (t !== token.current) return;
      neural[id].cancelQueued();
      const a = await neural[id].generate(sample(v.name), v.id);
      clips.current.set(v.id, a.url);
      if (t !== token.current) return;
      setBusy(null);
      await unlocked;
      el.src = a.url;
      el.onended = done;
      el.playbackRate = settings.speed;
      try {
        await el.play();
      } catch {
        setPreviewing(null);
        setMsg(`The ${v.name} preview is ready. Tap play again to hear it.`);
      }
    } catch (e) {
      if (t !== token.current) return;
      setBusy(null);
      setPreviewing(null);
      const m = (e as Error).message;
      if (m !== 'cancelled' && m !== 'unloaded') setMsg(`Couldn't play the preview: ${m}`);
    }
  };

  const list = voices.filter((v) => gender === 'all' || v.gender === gender);
  const loadingThis = s.status === 'loading';

  return (
    <div className="flex flex-col gap-4" data-neural-section={id}>
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-line p-4 text-[13px]">
        <p className="leading-relaxed text-muted">
          {info.blurb} Download size: {info.size}. It's saved on this device after the first download and works offline.
        </p>
        {s.status === 'error' && <p className="leading-relaxed text-danger">{info.name} couldn't start: {s.error}</p>}
        {loadingThis && <ProgressBar value={s.total ? Math.min(1, s.loaded / s.total) : null} className="w-full" label={`${info.name} download`} />}
        {needsLoad && (
          <button className="btn-soft" disabled={loadingThis} onClick={() => loadEngine(id, current).catch(() => undefined)} data-neural-load>
            {loadingThis ? <Spinner size={14} /> : <Download size={15} />}{' '}
            {loadingThis
              ? s.total
                ? `Downloading… ${Math.round(Math.min(1, s.loaded / s.total) * 100)}%`
                : 'Starting…'
              : `${saved.has(current) ? 'Load' : 'Download'} ${id === 'piper' ? voiceName(id, current) : info.name}${saved.has(current) ? '' : ` (${id === 'piper' ? '63 MB' : '41 MB'})`}`}
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="seg" role="radiogroup" aria-label="Voice gender">
          {(['all', 'Female', 'Male'] as const).map((g) => (
            <button key={g} role="radio" aria-checked={gender === g} onClick={() => setGender(g)}>
              {g === 'all' ? 'All voices' : g}
            </button>
          ))}
        </div>
        {busy && (
          <span className="flex items-center gap-1.5 text-xs text-muted" data-neural-preview-busy>
            <Spinner size={12} /> {s.status === 'loading' ? `Loading ${voiceName(id, busy)}…` : 'Generating preview…'} {stepSecs > 1 ? `${stepSecs} s` : ''}
          </span>
        )}
      </div>
      {msg && !busy && (
        <p className="text-xs leading-relaxed text-ink" role="status" data-neural-preview-msg>
          {msg}
        </p>
      )}
      {id === 'piper' && <p className="-mt-2 text-xs text-muted">Each Piper voice is its own 63 MB download. Previewing a voice downloads it.</p>}
      <div className="max-h-[340px] overflow-y-auto rounded-xl border border-line scrollbar-thin" role="radiogroup" aria-label={`${info.name} voices`}>
        {list.map((v) => {
          const on = v.id === current;
          return (
            <div key={v.id} className={`flex items-center gap-3 border-b border-line px-3.5 py-2.5 text-[13.5px] last:border-b-0 ${on ? 'bg-accent/40' : 'bg-surface'}`}>
              <button role="radio" aria-checked={on} onClick={() => choose(v)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border-[1.5px] ${on ? 'border-primary' : 'border-muted'}`}>{on && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{v.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {v.gender} · {v.accent}
                    {id === 'piper' ? (saved.has(v.id) ? ' · Saved on this device' : ' · 63 MB download') : ''}
                  </span>
                </span>
              </button>
              <button className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line bg-bg text-primary" aria-label={previewing === v.id ? `Stop preview of ${v.name}` : `Preview ${v.name}`} onClick={() => preview(v)}>
                {previewing === v.id ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Compact voice list for the listening page's voice switcher. */
export function NeuralSwitcherPanel({ id }: { id: NeuralId }) {
  const { settings, update } = useSettings();
  const s = useNeural(id);
  const p = usePlayer();
  const info = ENGINE_INFO[id];
  const current = selectedVoice(id, settings);
  const saved = useSavedModels(id, `${s.status}:${s.loadedVoice}`);
  const [gender, setGender] = useState<'all' | 'Female' | 'Male'>('all');
  const list = voicesFor(id).filter((v) => gender === 'all' || v.gender === gender);
  return (
    <>
      {s.status === 'loading' && (
        <div className="flex flex-col gap-2 text-[12.5px] text-muted">
          <span className="flex items-center gap-2">
            <Spinner size={13} /> Downloading {info.name}…
          </span>
          <ProgressBar value={s.total ? Math.min(1, s.loaded / s.total) : 0.02} label={`${info.name} download`} />
        </div>
      )}
      {s.status === 'error' && <p className="text-[12px] leading-snug text-danger">{info.name} couldn't start: {s.error}</p>}
      <div className="flex gap-1.5" role="radiogroup" aria-label="Voice gender">
        {(['all', 'Female', 'Male'] as const).map((g) => (
          <button key={g} role="radio" aria-checked={gender === g} className="chip px-2.5 py-1" onClick={() => setGender(g)}>
            {g === 'all' ? 'All' : g}
          </button>
        ))}
      </div>
      <ul className="-mx-2 max-h-[260px] overflow-y-auto scrollbar-thin" role="radiogroup" aria-label="Voices">
        {list.map((v) => {
          const on = v.id === current;
          return (
            <li key={v.id}>
              <button role="radio" aria-checked={on} onClick={() => update(id === 'piper' ? { piperVoice: v.id } : { kittenVoice: v.id })} className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] ${on ? 'bg-accent/45' : 'hover:bg-bg'}`}>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate ${on ? 'font-semibold text-primary' : 'font-medium'}`}>{v.name}</span>
                  <span className="block truncate text-[11.5px] text-muted">
                    {v.gender} · {v.accent}
                    {id === 'piper' && !saved.has(v.id) ? ' · 63 MB download' : ''}
                  </span>
                </span>
                {on && <Check size={15} className="shrink-0 text-primary" />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="text-[11px] leading-snug text-muted">
        {id === 'piper' ? 'A Piper voice downloads the first time you use it. ' : ''}
        {p.status === 'playing' || p.status === 'preparing' ? 'The current sentence restarts in the voice you pick.' : 'The new voice is used when you press play.'}
      </p>
    </>
  );
}
