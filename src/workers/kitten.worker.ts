/// <reference lib="webworker" />
/**
 * Kitten TTS (0.8, micro: 40M parameters, about 41 MB) in a Web Worker.
 * Same message protocol as the Kokoro worker: init → alive/log/progress/ready, generate → audio/genError.
 * Text preparation is copied from kitten-tts-js (Apache-2.0); the model runs on ONNX Runtime Web 1.18.0.
 */
import * as ort from 'onnxruntime-web/wasm';
import { TextCleaner, basic_english_tokenize } from '../services/tts/kitten/text-cleaner';
import { TextPreprocessor } from '../services/tts/kitten/preprocess';
import { phonemize } from '../services/tts/kitten/phonemizer';
import { loadNpz } from '../services/tts/kitten/npz-loader';
import { cachedFetch, installFetchCache } from './modelCache';

type InMsg =
  | { type: 'init'; model?: string }
  | { type: 'generate'; id: number; text: string; voice: string }
  | { type: 'cancel' }
  | { type: 'ping' };

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
const log = (step: string) => post({ type: 'log', step, at: performance.now() });

const KITTEN_CACHE = 'kitten-tts';
const ORT_VERSION = '1.18.0'; // must match the installed onnxruntime-web
const HF = 'https://huggingface.co';
const SAMPLE_RATE = 24000;
const AUDIO_TRIM = 5000; // the model adds a tail; the reference implementation trims it
const MAX_CHARS = 400;

/** Friendly names → voice keys in voices.npz (from the model card and kitten-tts-js). */
const VOICES: { id: string; key: string; gender: 'Female' | 'Male' }[] = [
  { id: 'Bella', key: 'expr-voice-2-f', gender: 'Female' },
  { id: 'Jasper', key: 'expr-voice-2-m', gender: 'Male' },
  { id: 'Luna', key: 'expr-voice-3-f', gender: 'Female' },
  { id: 'Bruno', key: 'expr-voice-3-m', gender: 'Male' },
  { id: 'Rosie', key: 'expr-voice-4-f', gender: 'Female' },
  { id: 'Hugo', key: 'expr-voice-4-m', gender: 'Male' },
  { id: 'Kiki', key: 'expr-voice-5-f', gender: 'Female' },
  { id: 'Leo', key: 'expr-voice-5-m', gender: 'Male' },
];

let session: ort.InferenceSession | null = null;
let voices: Record<string, { data: Float32Array; shape: number[] }> = {};
let config: { speed_priors?: Record<string, number>; voice_aliases?: Record<string, string> } = {};
const cleaner = new TextCleaner();
const pre = new TextPreprocessor({ remove_punctuation: false });

// The ONNX Runtime WebAssembly files (from jsDelivr) are saved in Kitten's own cache too, so Kitten
// works offline and removing another engine never breaks it.
// (Model files are saved by cachedFetch, with progress; only the runtime goes through this wrapper.)
const net = installFetchCache(KITTEN_CACHE, (u) => u.startsWith('https://cdn.jsdelivr.net/'));

let queue: { id: number; text: string; voice: string }[] = [];
let busy = false;

async function load(model: string) {
  ort.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
  ort.env.wasm.numThreads = 1; // GitHub Pages can't enable threads (no cross-origin isolation)
  const repo = `KittenML/${model}`;
  const url = (f: string) => `${HF}/${repo}/resolve/main/${f}`;

  log('Fetching the model settings');
  const cfg = await cachedFetch(url('config.json'), KITTEN_CACHE);
  config = JSON.parse(new TextDecoder().decode(cfg.buffer));
  const modelFile = (config as { model_file?: string }).model_file;
  if (!modelFile) throw new Error('The Kitten model settings are missing the model file name.');
  const voicesFile = (config as { voices?: string }).voices || 'voices.npz';

  // Progress across both files (the voices file is small).
  let mLoaded = 0, mTotal = 0, vLoaded = 0, vTotal = 0;
  const report = () => post({ type: 'progress', loaded: mLoaded + vLoaded, total: mTotal + vTotal });
  log('Downloading the voice model');
  const [m, v] = await Promise.all([
    cachedFetch(url(modelFile), KITTEN_CACHE, (l, t) => { mLoaded = l; mTotal = t; report(); }),
    cachedFetch(url(voicesFile), KITTEN_CACHE, (l, t) => { vLoaded = l; vTotal = t; report(); }),
  ]);
  log(m.fromCache ? 'Loading the saved model' : 'Preparing the model');
  session = await ort.InferenceSession.create(new Uint8Array(m.buffer), { executionProviders: ['wasm'] });
  await Promise.allSettled(net.saves);
  voices = await loadNpz(v.buffer);
  const available = VOICES.filter((x) => voices[(config.voice_aliases?.[x.id]) ?? x.key]);
  post({
    type: 'ready',
    backend: 'wasm',
    fromCache: m.fromCache && v.fromCache,
    saveError: m.saveError ?? v.saveError ?? net.saveError,
    voices: available.map((x) => ({ id: x.id, name: x.id, language: 'en-us', gender: x.gender })),
  });
}

/** Split a long sentence at word boundaries; PageFlow already sends one sentence at a time. */
function chunks(text: string): string[] {
  const t = text.trim();
  if (t.length <= MAX_CHARS) return [t];
  const out: string[] = [];
  let cur = '';
  for (const w of t.split(/\s+/)) {
    if (cur && cur.length + w.length + 1 > MAX_CHARS) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out;
}

const withPunct = (t: string) => (/[.!?,;:]$/.test(t) ? t : `${t},`);

async function synth(text: string, voiceId: string): Promise<Float32Array> {
  if (!session) throw new Error('Kitten is not loaded.');
  const known = VOICES.find((x) => x.id === voiceId) ?? VOICES[0];
  const key = config.voice_aliases?.[known.id] ?? known.key;
  const entry = voices[key];
  if (!entry) throw new Error(`Voice ${voiceId} is not in this model.`);
  const [numStyles, styleDim] = entry.shape;
  const parts: Float32Array[] = [];
  for (const c of chunks(text)) {
    const phon = basic_english_tokenize(await phonemize(pre.process(withPunct(c)))).join(' ');
    const ids: number[] = cleaner.clean(phon);
    const ref = Math.min(ids.length, numStyles - 1);
    const style = entry.data.slice(ref * styleDim, (ref + 1) * styleDim);
    const speed = config.speed_priors?.[key] ?? 1;
    const out = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map((n) => BigInt(n))), [1, ids.length]),
      style: new ort.Tensor('float32', new Float32Array(style), [1, styleDim]),
      speed: new ort.Tensor('float32', new Float32Array([speed]), [1]),
    });
    const data = out[Object.keys(out)[0]].data as Float32Array;
    parts.push(data.slice(0, Math.max(0, data.length - AUDIO_TRIM)));
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return all;
}

async function pump() {
  if (busy || !queue.length) return;
  busy = true;
  const job = queue.shift()!;
  try {
    log('Running the model');
    const t0 = performance.now();
    const samples = await synth(job.text, job.voice);
    const genMs = performance.now() - t0;
    log(`Model ran in ${(genMs / 1000).toFixed(1)} s`);
    post({ type: 'audio', id: job.id, samples, sampleRate: SAMPLE_RATE, genMs }, [samples.buffer]);
  } catch (e) {
    post({ type: 'genError', id: job.id, message: (e as Error)?.message ?? String(e) });
  } finally {
    busy = false;
    void pump();
  }
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      await load(msg.model ?? 'kitten-tts-micro-0.8');
    } catch (err) {
      post({ type: 'error', message: (err as Error)?.message ?? String(err) });
    }
  } else if (msg.type === 'generate') {
    queue.push(msg);
    void pump();
  } else if (msg.type === 'cancel') {
    queue = [];
  } else if (msg.type === 'ping') {
    post({ type: 'pong' });
  }
};

post({ type: 'alive' });
