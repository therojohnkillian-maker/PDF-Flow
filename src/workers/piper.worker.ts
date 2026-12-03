/// <reference lib="webworker" />
/**
 * Piper (VITS) voices in a Web Worker, via @mintplex-labs/piper-tts-web on ONNX Runtime Web 1.18.0.
 * Same message protocol as the Kokoro worker. One Piper voice is one model (about 63 MB), so `init`
 * names the voice and switching voice reloads the model.
 *
 * Storage: the package saves voices with the Origin Private File System, whose writable streams don't
 * work in Safari, so on iPhone it would download the voice every time. Here every download (the voice,
 * its settings, the phonemizer and the runtime) goes through the Cache API instead, and the package's own
 * file storage is switched off so nothing is stored twice.
 */
import * as ort from 'onnxruntime-web/wasm';
import { TtsSession } from '@mintplex-labs/piper-tts-web';

type InMsg =
  | { type: 'init'; voice: string }
  | { type: 'generate'; id: number; text: string; voice: string }
  | { type: 'cancel' }
  | { type: 'ping' };

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
const log = (step: string) => post({ type: 'log', step, at: performance.now() });

const PIPER_CACHE = 'piper-voices';
const ORT_VERSION = '1.18.0'; // must match the installed onnxruntime-web
const MAX_CHARS = 400;

// One thread: GitHub Pages can't enable threads (no cross-origin isolation), and the package asks for all cores.
try {
  Object.defineProperty(navigator, 'hardwareConcurrency', { value: 1, configurable: true });
} catch {
  /* read-only in some engines; ONNX Runtime then falls back to one thread by itself */
}
// Switch off the package's file storage (see the note above).
try {
  Object.defineProperty(navigator.storage, 'getDirectory', { value: () => Promise.reject(new Error('disabled')), configurable: true });
} catch {
  /* if this fails, the package also writes its own copy; harmless */
}

// Serve model and runtime downloads from the Cache API, and save them there the first time.
const cacheable = (u: string) => u.startsWith('https://huggingface.co/') || u.startsWith('https://cdn.jsdelivr.net/');
let downloaded = false;
let saveError: string | undefined;
let saves: Promise<unknown>[] = [];
const realFetch = self.fetch.bind(self);
self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!cacheable(url)) return realFetch(input, init);
  try {
    const cache = await caches.open(PIPER_CACHE);
    const hit = await cache.match(url);
    if (hit) return hit;
    const res = await realFetch(input, init);
    if (res.ok) {
      if (url.endsWith('.onnx')) downloaded = true;
      saves.push(cache.put(url, res.clone()).catch((e: Error) => (saveError = `${e?.name ?? 'Error'}: ${e?.message ?? e}`)));
    }
    return res;
  } catch {
    return realFetch(input, init);
  }
};

let session: TtsSession | null = null;
let loadedVoice = '';
let queue: { id: number; text: string; voice: string }[] = [];
let busy = false;

async function load(voice: string) {
  ort.env.wasm.numThreads = 1;
  downloaded = false;
  saveError = undefined;
  saves = [];
  log('Downloading the voice');
  // create() waits for the load the constructor starts (calling init() again would load the model twice).
  session = await TtsSession.create({
    voiceId: voice as never,
    progress: (p) => {
      if (p.url !== 'tts://inference-progress' && p.total) post({ type: 'progress', loaded: p.loaded, total: p.total });
    },
    logger: () => undefined,
    wasmPaths: { ...TtsSession.WASM_LOCATIONS, onnxWasm: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/` },
  });
  loadedVoice = voice;
  await Promise.allSettled(saves); // finish saving before reporting ready
  post({ type: 'ready', backend: 'wasm', fromCache: !downloaded, voice, saveError });
}

/** Decode the package's 16-bit PCM WAV into float samples. */
async function decodeWav(blob: Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const buf = await blob.arrayBuffer();
  const v = new DataView(buf);
  const sampleRate = v.getUint32(24, true);
  const pcm = new Int16Array(buf, 44, (buf.byteLength - 44) >> 1);
  const samples = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
  return { samples, sampleRate };
}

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

async function pump() {
  if (busy || !queue.length) return;
  busy = true;
  const job = queue.shift()!;
  try {
    if (!session) throw new Error('Piper is not loaded.');
    if (job.voice && job.voice !== loadedVoice) throw new Error(`Voice ${job.voice} is not loaded.`);
    log('Running the model');
    const t0 = performance.now();
    const parts: Float32Array[] = [];
    let rate = 22050;
    for (const c of chunks(job.text)) {
      const { samples, sampleRate } = await decodeWav(await session.predict(c));
      parts.push(samples);
      rate = sampleRate;
    }
    const total = parts.reduce((s, p) => s + p.length, 0);
    const samples = new Float32Array(total);
    let o = 0;
    for (const p of parts) {
      samples.set(p, o);
      o += p.length;
    }
    const genMs = performance.now() - t0;
    log(`Model ran in ${(genMs / 1000).toFixed(1)} s`);
    post({ type: 'audio', id: job.id, samples, sampleRate: rate, genMs }, [samples.buffer]);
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
      await load(msg.voice);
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
