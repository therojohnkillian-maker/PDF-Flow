/// <reference lib="webworker" />
/**
 * Piper (VITS) text-to-speech for the voice speed test only. Not used by PageFlow itself.
 * Uses @mintplex-labs/piper-tts-web. Each model run is timed separately ("model time") from the package's
 * per-sentence set-up (it rebuilds its phonemizer for every sentence), so we can see what a tighter
 * integration could reach.
 */
import * as ort from 'onnxruntime-web/wasm';
import { TtsSession } from '@mintplex-labs/piper-tts-web';

type InMsg = { type: 'init'; voiceId: string } | { type: 'generate'; id: number; text: string };

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
const ORT_VERSION = '1.18.0'; // must match the installed onnxruntime-web the package imports
const ORT_CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

// Time every model run. Piper imports the same 'onnxruntime-web/wasm' module, so this wraps its sessions too.
let modelMs = 0;
let runs = 0;
const proto = (ort.InferenceSession as unknown as { prototype: { run: (...a: unknown[]) => Promise<unknown> } }).prototype;
const realRun = proto.run;
proto.run = async function (this: unknown, ...a: unknown[]) {
  const t = performance.now();
  try {
    return await realRun.apply(this, a);
  } finally {
    modelMs += performance.now() - t;
    runs++;
  }
};

let session: TtsSession | null = null;

/** Was the voice already saved in this browser's private file storage (so no download)? */
async function inStorage(voiceId: string): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('piper');
    await dir.getFileHandle(`${voiceId}.onnx`);
    return true;
  } catch {
    return false;
  }
}

/** Duration of a 16-bit PCM WAV blob, read from its header. */
async function wavSeconds(blob: Blob): Promise<{ seconds: number; sampleRate: number }> {
  const head = new DataView(await blob.slice(0, 44).arrayBuffer());
  const sampleRate = head.getUint32(24, true);
  const channels = head.getUint16(22, true);
  const bits = head.getUint16(34, true);
  const bytes = blob.size - 44;
  return { seconds: bytes / (sampleRate * channels * (bits / 8)), sampleRate };
}

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      const cached = await inStorage(msg.voiceId);
      post({ type: 'log', step: cached ? 'Loading the saved voice' : 'Downloading the voice' });
      const t0 = performance.now();
      // create() waits for the load the constructor starts; calling init() again would download the voice twice.
      session = await TtsSession.create({
        voiceId: msg.voiceId,
        progress: (p) => {
          if (p.url !== 'tts://inference-progress') post({ type: 'progress', loaded: p.loaded, total: p.total });
        },
        logger: (text) => post({ type: 'log', step: text }),
        wasmPaths: { ...TtsSession.WASM_LOCATIONS, onnxWasm: ORT_CDN },
      });
      post({
        type: 'ready',
        loadMs: performance.now() - t0,
        fromStorage: cached,
        savedNow: !cached && (await inStorage(msg.voiceId)),
        isolated: !!(self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated,
      });
    } catch (err) {
      post({ type: 'error', message: (err as Error)?.message ?? String(err) });
    }
  } else if (msg.type === 'generate') {
    if (!session) return post({ type: 'genError', id: msg.id, message: 'Piper is not loaded.' });
    try {
      modelMs = 0;
      runs = 0;
      const t0 = performance.now();
      const wav = await session.predict(msg.text);
      const totalMs = performance.now() - t0;
      const { seconds, sampleRate } = await wavSeconds(wav);
      post({ type: 'audio', id: msg.id, wav, seconds, sampleRate, totalMs, modelMs, runs });
    } catch (err) {
      post({ type: 'genError', id: msg.id, message: (err as Error)?.message ?? String(err) });
    }
  }
};

post({ type: 'alive' });
