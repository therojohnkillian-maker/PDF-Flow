/// <reference lib="webworker" />
/**
 * Kokoro-82M runs here, off the main thread, so narration never freezes the interface.
 * Messages in:  init { device, dtype? } | generate { id, text, voice } | cancel { ids? }
 * Messages out: progress | ready | audio { id, samples, sampleRate } | error
 */
import { KokoroTTS } from 'kokoro-js';

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

type InMsg =
  | { type: 'init'; device: 'auto' | 'webgpu' | 'wasm'; dtype?: string; skipWarm?: boolean }
  | { type: 'generate'; id: number; text: string; voice: string }
  | { type: 'cancel' }
  | { type: 'ping' };

let tts: KokoroTTS | null = null;
let queue: { id: number; text: string; voice: string }[] = [];
let busy = false;

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
const T0 = performance.now();
/** Step-by-step progress, shown in Settings and logged, so a stall can be located. */
const log = (step: string) => post({ type: 'log', step, at: Math.round((performance.now() - T0) / 100) / 10 });

async function hasWebGPU(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

// Model sizes: fp32 (WebGPU) is about 326 MB, q8 (WebAssembly) about 92 MB.
let dtypeOverride: string | undefined;
/** Phones: skip the background speed test, so it can't hold up the first real request. */
let skipWarm = false;

async function load(device: 'auto' | 'webgpu' | 'wasm') {
  const useGpu = device === 'webgpu' || (device === 'auto' && (await hasWebGPU()));
  const files = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (p: { status: string; file?: string; loaded?: number; total?: number }) => {
    if (p.status === 'progress' && p.file) {
      files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
      let loaded = 0;
      let total = 0;
      files.forEach((f) => {
        loaded += f.loaded;
        total += f.total;
      });
      post({ type: 'progress', loaded, total });
    }
  };
  const attempt = async (backend: 'webgpu' | 'wasm') =>
    KokoroTTS.from_pretrained(MODEL_ID, { dtype: (dtypeOverride ?? (backend === 'webgpu' ? 'fp32' : 'q8')) as 'q8', device: backend, progress_callback });

  let backend: 'webgpu' | 'wasm' = useGpu ? 'webgpu' : 'wasm';
  const iso = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated;
  log(`Loading model (${backend}, ${dtypeOverride ?? (backend === 'webgpu' ? 'fp32' : 'q8')}, ${iso ? `multi-threaded, ${navigator.hardwareConcurrency} cores` : 'single-threaded'})`);
  try {
    tts = await attempt(backend);
  } catch (err) {
    if (backend === 'webgpu') {
      post({ type: 'notice', message: 'WebGPU failed to start, switching to WebAssembly.' });
      backend = 'wasm';
      tts = await attempt('wasm');
    } else throw err;
  }
  log('Model loaded');
  // Time the model step separately from text-to-phoneme conversion.
  const t = tts as unknown as { generate_from_ids: (...a: unknown[]) => Promise<unknown> };
  const run = t.generate_from_ids.bind(tts);
  t.generate_from_ids = async (...a: unknown[]) => {
    const s = performance.now();
    log('Running the model');
    const r = await run(...a);
    log(`Model ran in ${((performance.now() - s) / 1000).toFixed(1)} s`);
    return r;
  };
  const voices = Object.entries(tts.voices).map(([id, v]) => ({ id, ...(v as Record<string, string>) }));
  // Voices are usable now. The warm-up (first generation initialises everything, slow on phones) and
  // speed measurement run in the background; real requests queue behind it.
  post({ type: 'ready', backend, voices });
  if (skipWarm) {
    log('Ready (speed is measured from the first sentence)');
    void pump();
    return;
  }
  busy = true;
  post({ type: 'warming' });
  let speed: number | undefined;
  try {
    const t0 = performance.now();
    log('Measuring speed with a test sentence');
    const warm = await tts.generate('Hello there, this is a short test.', { voice: 'af_heart' as never, speed: 1 });
    const sec = (warm.audio as Float32Array).length / warm.sampling_rate;
    speed = sec / Math.max(0.001, (performance.now() - t0) / 1000);
    log('Speed measured');
  } catch (err) {
    log(`Speed test failed: ${(err as Error)?.message ?? err}`);
  } finally {
    busy = false;
    post({ type: 'speed', speed });
    void pump();
  }
}

async function pump() {
  if (busy || !tts) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  try {
    const t0 = performance.now();
    const audio = await tts.generate(job.text, { voice: job.voice as never, speed: 1 });
    const samples = audio.audio as Float32Array;
    const genMs = performance.now() - t0;
    post({ type: 'audio', id: job.id, samples, sampleRate: audio.sampling_rate, genMs }, [samples.buffer]);
  } catch (err) {
    post({ type: 'genError', id: job.id, message: (err as Error)?.message ?? String(err) });
  } finally {
    busy = false;
    void pump();
  }
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    if (tts) return;
    try {
      dtypeOverride = msg.dtype;
      skipWarm = !!msg.skipWarm;
      await load(msg.device);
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

// Tell the page the engine is running, so it can tell a stalled start from a slow download.
post({ type: 'alive' });
