import { Cpu, Download, Play, Square, Globe, Feather, Zap } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { VoiceInfo } from '../../types';
import { useSettings } from '../../hooks/useSettings';
import { useKokoro, usePlayer } from '../../hooks/useStores';
import { isAppleMobile, kokoro, kokoroBlocked, kokoroPlan, resetKokoroSafety } from '../../services/tts/kokoroClient';
import { listWebVoices, speakWeb, webSpeechSupported } from '../../services/tts/webSpeech';
import { player } from '../../services/player/PlayerService';
import { ProgressBar } from '../common/ProgressBar';
import { formatBytes } from '../../utils/format';
import { Spinner } from '../audio/icons';
import { isNeuralId } from '../../services/tts/neuralClient';
import { NeuralSection, NeuralStatusCard, engineLabel } from './NeuralVoices';

const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAACABAAZGF0YQAAAAA=';
// Short, so a preview is quick even on a phone that generates speech slower than real time.
const sample = (name: string) => `Hi, I'm ${name}. This is how I'll sound reading your book.`;
/** Where iPhone keeps its natural-sounding voices. */
const IOS_PREMIUM_HELP = 'To add them on iPhone: Settings › Accessibility › Spoken Content (Read & Speak on newer iOS) › Voices › English, then download a Premium or Enhanced voice.';
/** After this long, stop the spinner and offer a choice instead of waiting on. */
const PREVIEW_CAP_S = 30;

/** Seconds since `since`, updated every second while `active`. */
function useSecondsSince(since: number | undefined, active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return since ? Math.max(0, Math.round((now - since) / 1000)) : 0;
}

/** Status of the chosen engine: Piper or Kitten get their own card; otherwise Kokoro's. */
export function EngineStatus() {
  const { settings } = useSettings();
  if (isNeuralId(settings.engine)) return <NeuralStatusCard id={settings.engine} />;
  return <KokoroStatus />;
}

function KokoroStatus() {
  const k = useKokoro();
  const busy = k.status === 'loading' || !!k.warming;
  const stepSecs = useSecondsSince(k.stepAt, busy);
  const p = usePlayer();
  const dot = k.status === 'ready' ? 'bg-[#5E8F6E]' : k.status === 'error' ? 'bg-danger' : k.status === 'loading' ? 'bg-[#B98A3E]' : 'bg-muted';
  return (
    <div className="card flex flex-col gap-2.5 p-4">
      <div className="flex items-center gap-2.5 text-[13px] font-semibold">
        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
        {k.status === 'ready' && `Kokoro-82M ready`}
        {k.status === 'loading' && 'Downloading Kokoro-82M…'}
        {k.status === 'idle' && 'Kokoro-82M not loaded yet'}
        {k.status === 'error' && 'Kokoro-82M unavailable'}
      </div>
      {k.status === 'loading' && (
        <>
          <ProgressBar value={k.total && k.loaded < k.total ? k.loaded / k.total : null} label="Model download" />
          {k.step && (
            <span className="text-[11px] text-muted" data-kokoro-step>
              Step: {k.step} · {stepSecs} s
            </span>
          )}
          <span className="text-xs text-muted" data-kokoro-stage>
            {k.warming
              ? 'Warming up the voice engine with a test sentence (up to a minute on a phone)…'
              : !k.total
                ? 'Connecting…'
                : k.loaded < k.total
                  ? `${formatBytes(k.loaded)} of ${formatBytes(k.total)}`
                  : 'Downloaded. Setting up the voice engine (this can take a minute on a phone)…'}
          </span>
        </>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted [&>span]:whitespace-nowrap">
        {k.backend && (
          <span>
            Backend <b className="font-semibold text-ink">{k.backend === 'webgpu' ? 'WebGPU' : 'WebAssembly'}</b>
          </span>
        )}
        {k.warming && k.speed === undefined && (
          <span data-kokoro-measuring>
            Speed on this device <b className="font-semibold text-ink">measuring… {stepSecs} s</b>
          </span>
        )}
        {k.speed !== undefined && (
          <span data-kokoro-speed title="Seconds of speech generated per second of work. Above 1× keeps up with listening.">
            Speed on this device{' '}
            {/* Fixed width so the figure updating after each sentence can't rewrap the row and move the page. */}
            <b className={`inline-block min-w-[3.6em] text-right font-semibold tabular-nums ${k.speed >= 1 ? 'text-ink' : 'text-danger'}`}>{k.speed.toFixed(1)}×</b>
            <b className={`font-semibold ${k.speed >= 1 ? 'text-ink' : 'text-danger'}`}> real time</b>
          </span>
        )}
        <span>
          Active engine <b className="font-semibold text-ink">{engineLabel(p.engine)}</b>
        </span>
      </div>
      {k.notice && <p className="text-xs text-muted">{k.notice}</p>}
      {k.error && <p className="text-xs leading-relaxed text-danger">{k.error}</p>}
    </div>
  );
}

function VoiceRow({ v, selected, onSelect, previewing, onPreview }: { v: VoiceInfo; selected: boolean; onSelect: () => void; previewing: boolean; onPreview: () => void }) {
  return (
    <div className={`flex items-center gap-3 border-b border-line px-3.5 py-2.5 text-[13.5px] last:border-b-0 ${selected ? 'bg-accent/40' : 'bg-surface'}`}>
      <button role="radio" aria-checked={selected} onClick={onSelect} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border-[1.5px] ${selected ? 'border-primary' : 'border-muted'}`}>{selected && <span className="h-2 w-2 rounded-full bg-primary" />}</span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{v.name}</span>
          <span className="block truncate text-xs text-muted">
            {v.gender !== 'Unknown' ? `${v.gender} · ` : ''}
            {v.accent}
            {v.grade ? ` · ${v.engine === 'kokoro' ? `Quality ${v.grade}` : v.grade}` : ''}
          </span>
        </span>
      </button>
      <button className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line bg-bg text-primary" aria-label={previewing ? `Stop preview of ${v.name}` : `Preview ${v.name}`} onClick={onPreview}>
        {previewing ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
      </button>
    </div>
  );
}

export function VoicePicker() {
  const { settings, update } = useSettings();
  const k = useKokoro();
  const [webVoices, setWebVoices] = useState<VoiceInfo[]>([]);
  const [gender, setGender] = useState<'all' | 'Female' | 'Male'>('all');
  const [accent, setAccent] = useState('all');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewSecs, setPreviewSecs] = useState(0);
  const [previewMsg, setPreviewMsg] = useState<string | null>(null);
  /** The user chose to keep waiting past the cap. */
  const [previewPatient, setPreviewPatient] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  // Clips already generated in this visit, so a second tap plays at once (and inside the tap, which iOS needs).
  const clips = useRef(new Map<string, string>());
  const previewToken = useRef(0);

  useEffect(() => {
    if (!previewBusy) return;
    setPreviewSecs(0);
    setPreviewPatient(false);
    const t = setInterval(() => setPreviewSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [previewBusy]);
  const webStop = useRef<(() => void) | null>(null);

  useEffect(() => {
    listWebVoices().then(setWebVoices);
  }, []);

  const showKokoro = settings.engine === 'auto' || settings.engine === 'kokoro';
  const neuralChoice = isNeuralId(settings.engine) ? settings.engine : null;
  const voices = showKokoro ? k.voices : webVoices;
  const accents = useMemo(() => [...new Set(voices.map((v) => v.accent))].sort(), [voices]);
  const filtered = voices.filter((v) => (gender === 'all' || v.gender === gender) && (accent === 'all' || v.accent === accent));
  const selectedId = showKokoro ? settings.kokoroVoice : settings.webVoiceURI;
  const previewCapped = previewBusy && previewSecs >= PREVIEW_CAP_S && !previewPatient && !k.restarting;
  const stepSecs = useSecondsSince(k.stepAt, previewBusy);

  const stopPreview = () => {
    previewToken.current++;
    audio.current?.pause();
    webStop.current?.();
    setPreviewing(null);
    setPreviewBusy(false);
  };
  useEffect(() => stopPreview, []);

  const preview = async (v: VoiceInfo) => {
    if (previewing === v.id) return stopPreview();
    stopPreview();
    if (player.getState().status === 'playing') player.pause();
    setPreviewing(v.id);
    if (v.engine === 'kokoro') {
      const token = ++previewToken.current;
      setPreviewMsg(null);
      // iOS only lets audio start inside a tap. Start (silently) now, while we are still in the tap,
      // so the same element may play the voice when it is ready a few seconds later.
      const el = (audio.current = audio.current ?? new Audio());
      const onEnded = () => setPreviewing((cur) => (cur === v.id ? null : cur));
      const ready = clips.current.get(v.id);
      // The silent unlock clip ends at once; only the real clip's end should finish the preview.
      el.onended = ready ? onEnded : null;
      el.src = ready ?? SILENT_WAV;
      el.playbackRate = settings.speed;
      const unlocked = el.play().catch((e: Error) => e);
      if (ready) {
        const r = await unlocked;
        if (r instanceof Error) setPreviewing(null);
        return;
      }
      // Only the newest preview should be generated.
      kokoro.cancelQueued();
      try {
        setPreviewBusy(true);
        const a = await kokoro.generate(sample(v.name), v.id);
        clips.current.set(v.id, a.url);
        if (token !== previewToken.current) return;
        setPreviewBusy(false);
        await unlocked;
        el.src = a.url;
        el.onended = onEnded;
        el.playbackRate = settings.speed;
        try {
          await el.play();
        } catch {
          setPreviewing(null);
          setPreviewMsg(`The ${v.name} preview is ready. Tap play again to hear it.`);
        }
      } catch (e) {
        if (token !== previewToken.current) return;
        setPreviewBusy(false);
        setPreviewing(null);
        const m = (e as Error).message;
        if (m !== 'cancelled') setPreviewMsg(`Couldn't generate the preview: ${m}`);
      }
    } else {
      const h = speakWeb(sample(v.name.split(/[(,]/)[0].trim()), { voiceURI: v.id, rate: settings.speed, volume: settings.volume });
      webStop.current = h.cancel;
      h.done.finally(() => setPreviewing((cur) => (cur === v.id ? null : cur)));
    }
  };

  const [, setSafetyTick] = useState(0);
  const plan = kokoroPlan(settings.kokoroDevice);
  const blocked = k.status !== 'ready' && kokoroBlocked();
  const sizeText = plan.sizeMB ? `about ${plan.sizeMB} MB on this device` : 'about 92–326 MB depending on backend';
  const constrainedNote =
    plan.reason === 'ios'
      ? 'On iPhone and iPad, Kokoro uses WebAssembly and its smaller model, because the WebGPU model needs more memory than iOS allows a web page.'
      : plan.reason === 'memory'
        ? 'This device reports limited memory, so Kokoro uses WebAssembly and its smaller model.'
        : plan.reason === 'safe-mode'
          ? 'Kokoro is in low-memory mode on this device because a previous load closed the app.'
          : null;
  const load = () => kokoro.init(settings.kokoroDevice, { force: true }).catch(() => undefined);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Narration engine">
        {(
          [
            { id: 'kokoro', on: showKokoro, pick: () => update({ engine: 'auto' }), icon: <Cpu size={15} />, name: 'Kokoro-82M', tag: 'Most natural', text: `Expressive neural voices generated on this device. Slow on phones. Downloads once (${sizeText}).` },
            { id: 'piper', on: neuralChoice === 'piper', pick: () => update({ engine: 'piper' }), icon: <Zap size={15} />, name: 'Piper', tag: 'Fast', text: 'Clear neural voices; the fastest engine here. 63 MB per voice, saved on this device.' },
            { id: 'kitten', on: neuralChoice === 'kitten', pick: () => update({ engine: 'kitten' }), icon: <Feather size={15} />, name: 'Kitten', tag: 'Smallest', text: 'A tiny neural model with 8 voices. 41 MB in total, saved on this device.' },
            { id: 'webspeech', on: settings.engine === 'webspeech', pick: () => update({ engine: 'webspeech' }), icon: <Globe size={15} />, name: 'Browser voices', tag: 'No download', text: `Voices built into your ${isAppleMobile() ? 'iPhone' : 'browser'}. Quality varies by device. ${webVoices.length ? `${webVoices.length} English voice${webVoices.length === 1 ? "" : "s"} found.` : webSpeechSupported() ? '' : 'Not available in this browser.'}`, disabled: !webSpeechSupported() },
          ] as const
        ).map((o) => (
          <button key={o.id} role="radio" aria-checked={o.on} disabled={'disabled' in o ? o.disabled : false} onClick={o.pick} data-engine-option={o.id} className={`flex flex-col gap-1.5 rounded-xl border p-3.5 text-left text-[13px] disabled:opacity-50 ${o.on ? 'border-[1.5px] border-primary bg-surface' : 'border-line bg-bg'}`}>
            <span className="flex flex-wrap items-center justify-between gap-1 font-semibold">
              <span className="flex items-center gap-2">
                {o.icon} {o.name}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10.5px] ${o.on ? 'bg-accent text-primary' : 'bg-line text-muted'}`}>{o.tag}</span>
            </span>
            <span className="text-[12px] leading-relaxed text-muted">{o.text}</span>
          </button>
        ))}
      </div>

      {neuralChoice && <NeuralSection id={neuralChoice} />}
      {!neuralChoice && (
      <>
      {showKokoro && (
        <label className="flex items-center justify-between gap-3 text-[13px]">
          <span className="font-medium">If Kokoro can't start</span>
          <select value={settings.engine} onChange={(e) => update({ engine: e.target.value as 'auto' | 'kokoro' })} className="rounded-full border border-line bg-surface px-3 py-1.5">
            <option value="auto">Fall back to browser voice</option>
            <option value="kokoro">Show an error instead</option>
          </select>
        </label>
      )}
      {showKokoro && constrainedNote && (
        <div className="flex flex-col gap-2 rounded-xl bg-bg p-3 text-xs leading-relaxed text-muted sm:flex-row sm:items-center sm:justify-between" data-kokoro-constrained={plan.reason}>
          <span>{constrainedNote}</span>
          {plan.reason === 'safe-mode' && (
            <button className="btn-soft shrink-0" onClick={() => { resetKokoroSafety(); setSafetyTick((t) => t + 1); }}>
              Use automatic again
            </button>
          )}
        </div>
      )}
      {showKokoro && k.speed !== undefined && k.speed < 1 && (
        <div className="rounded-xl border border-line bg-surface p-3 text-xs leading-relaxed" role="note" data-kokoro-slow>
          <p className="font-semibold text-ink">Kokoro is slower than real time on this device ({k.speed.toFixed(1)}×).</p>
          <p className="mt-1 text-muted">
            It works, but narration will pause while each sentence is prepared. For uninterrupted listening, choose Piper or Kitten: they generate speech several times faster than Kokoro on the same device, and download once.
            {isAppleMobile()
              ? ` Browser voices are another option: pick a Premium or Enhanced voice. They sound natural, start instantly and work offline. ${IOS_PREMIUM_HELP}`
              : ' Browser voices start instantly, and Kokoro keeps up on a computer with WebGPU.'}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button className="btn-soft" onClick={() => update({ engine: 'piper' })}>
              Use Piper
            </button>
            <button className="btn-soft" onClick={() => update({ engine: 'kitten' })}>
              Use Kitten
            </button>
            <button className="btn-soft" onClick={() => update({ engine: 'webspeech' })}>
              Use browser voices
            </button>
          </div>
        </div>
      )}
      {!showKokoro && isAppleMobile() && webVoices.length > 0 && !webVoices.some((v) => v.grade === 'Premium' || v.grade === 'Enhanced') && (
        <div className="rounded-xl border border-line bg-surface p-3 text-xs leading-relaxed" role="note" data-premium-help>
          <p className="font-semibold text-ink">No Premium or Enhanced voices on this iPhone yet.</p>
          <p className="mt-1 text-muted">They sound much more natural than the standard voices, and they're free. {IOS_PREMIUM_HELP} Then reopen PageFlow.</p>
        </div>
      )}
      {showKokoro && !plan.constrained && (
        <label className="flex items-center justify-between gap-3 text-[13px]">
          <span className="font-medium">Kokoro backend</span>
          <select value={settings.kokoroDevice} onChange={(e) => update({ kokoroDevice: e.target.value as 'auto' | 'webgpu' | 'wasm' })} className="rounded-full border border-line bg-surface px-3 py-1.5" aria-describedby="backend-note">
            <option value="auto">Automatic (WebGPU if available)</option>
            <option value="webgpu">WebGPU (faster, larger download)</option>
            <option value="wasm">WebAssembly (smaller download)</option>
          </select>
        </label>
      )}
      {showKokoro && k.status !== 'idle' && settings.kokoroDevice !== 'auto' && (
        <p id="backend-note" className="-mt-2 text-xs text-muted">
          A backend change applies after you reload the page.
        </p>
      )}

      {showKokoro && k.status !== 'ready' && !k.restarting ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-line p-4 text-[13px] text-muted">
          {blocked || k.notice ? (
            <p className="leading-relaxed text-ink" role="alert">{k.notice ?? 'Kokoro closed PageFlow last time it loaded on this device, most likely because it ran out of memory. Browser voices are used instead.'}</p>
          ) : k.status === 'error' ? (
            <p className="leading-relaxed text-danger">Kokoro couldn't start: {k.error}</p>
          ) : (
            <p className="leading-relaxed">Kokoro's voice list appears once the model is loaded. It downloads automatically the first time you press Listen, or you can load it now ({sizeText}).</p>
          )}
          {k.status === 'loading' && <ProgressBar value={k.total ? k.loaded / k.total : null} className="w-full" label="Kokoro download" />}
          <button className="btn-soft" disabled={k.status === 'loading'} onClick={load}>
            {k.status === 'loading' ? <Spinner size={14} /> : <Download size={15} />} {k.status === 'loading' ? (k.total ? `Downloading… ${Math.round((k.loaded / k.total) * 100)}%` : 'Starting…') : k.status === 'error' || blocked ? 'Try Kokoro again' : 'Load Kokoro voices'}
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg" role="radiogroup" aria-label="Voice gender">
              {(['all', 'Female', 'Male'] as const).map((g) => (
                <button key={g} role="radio" aria-checked={gender === g} onClick={() => setGender(g)}>
                  {g === 'all' ? 'All voices' : g}
                </button>
              ))}
            </div>
            {accents.length > 1 && (
              <select aria-label="Accent" value={accent} onChange={(e) => setAccent(e.target.value)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[13px]">
                <option value="all">All accents</option>
                {accents.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            )}
            {previewBusy && !previewCapped && (
              <span className="flex items-center gap-1.5 text-xs text-muted" data-preview-busy>
                <Spinner size={12} /> {k.restarting ? 'Restarting Kokoro…' : 'Generating preview…'} {previewSecs > 1 ? `${previewSecs} s` : ''}
              </span>
            )}
          </div>
          {previewBusy && !previewCapped && (k.restarting || previewSecs >= 8) && (
            <p className="text-xs leading-relaxed text-muted" data-preview-hint>
              {k.restarting
                ? 'Kokoro stopped responding, so PageFlow is restarting it from the saved model. Your preview will play when it is ready.'
                : 'Still working.'}{' '}
              {/* The engine's current step, so a screenshot shows where it is. */}
              {k.step && <span data-preview-step>Kokoro: {k.step}{stepSecs > 1 ? ` · ${stepSecs} s` : ''}.</span>}
            </p>
          )}
          {previewCapped && (
            <div className="flex flex-col items-start gap-2 rounded-xl border border-line bg-bg p-3 text-xs leading-relaxed text-ink" role="status" data-preview-capped>
              <p>
                Kokoro hasn't finished this preview after {previewSecs} s.
                {isAppleMobile() ? ' On this iPhone it may be too slow to use right now.' : ' It may be too slow on this device right now.'}
                {k.step && <span className="text-muted"> Kokoro: {k.step}{stepSecs > 1 ? ` · ${stepSecs} s` : ''}.</span>}
              </p>
              {isAppleMobile() && (
                <p className="text-muted" data-premium-help>
                  iPhone's Premium and Enhanced voices sound natural, start instantly and work offline. {IOS_PREMIUM_HELP}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button className="btn-soft" onClick={() => setPreviewPatient(true)}>Keep waiting</button>
                {webSpeechSupported() && (
                  <button className="btn-soft" onClick={() => { stopPreview(); update({ engine: 'webspeech' }); }}>
                    {isAppleMobile() ? 'Use iPhone voices instead' : 'Use browser voices instead'}
                  </button>
                )}
              </div>
            </div>
          )}
          {previewMsg && !previewBusy && (
            <p className="text-xs leading-relaxed text-ink" role="status" data-preview-msg>
              {previewMsg}
            </p>
          )}
          {!showKokoro && webVoices.some((v) => v.gender === 'Unknown') && gender !== 'all' && <p className="text-xs text-muted">Most browsers don't report a voice's gender, so some voices only appear under All voices.</p>}
          <div className="max-h-[340px] overflow-y-auto rounded-xl border border-line scrollbar-thin" role="radiogroup" aria-label="Voices">
            {filtered.length === 0 && <p className="p-4 text-sm text-muted">No voices match these filters.</p>}
            {filtered.map((v) => (
              <VoiceRow key={v.id} v={v} selected={selectedId === v.id || (!selectedId && !showKokoro && v === filtered[0])} previewing={previewing === v.id} onSelect={() => update(showKokoro ? { kokoroVoice: v.id } : { webVoiceURI: v.id })} onPreview={() => preview(v)} />
            ))}
          </div>
        </>
      )}
      </>
      )}
    </div>
  );
}
