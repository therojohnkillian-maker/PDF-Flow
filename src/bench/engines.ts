/**
 * The two engines under test, behind one small interface. Each runs in its own worker, which is
 * terminated when the run ends, so only one model is ever in memory (two at once can crash an iPhone).
 * Kokoro's worker is driven directly, not through PageFlow's kokoroClient, so this page never touches
 * PageFlow's Kokoro crash-guard keys in localStorage.
 */
import { encodeWav } from '../services/tts/wav';

export type EngineId = 'kokoro' | 'piper';

export interface LoadInfo {
  loadMs: number;
  /** The model was already saved on this device (no download). */
  fromStorage: boolean;
  /** Piper: the voice was saved after downloading, so the next load can skip the download. */
  savedNow?: boolean;
  backend: string;
  isolated?: boolean;
}

export interface Clip {
  url: string;
  seconds: number;
  /** Wall time for the whole sentence (text to sound + model). */
  totalMs: number;
  /** Model run only, when the engine reports it. */
  modelMs?: number;
}

export interface Engine {
  load(onStep: (step: string) => void, onProgress: (loaded: number, total: number) => void): Promise<LoadInfo>;
  generate(text: string): Promise<Clip>;
  dispose(): void;
}

/** Same rule as PageFlow: iPhone, iPad and low-memory devices use WebAssembly with the 92 MB model. */
export function constrainedDevice(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return ios || (mem !== undefined && mem <= 4);
}

type Pending = { resolve: (c: Clip) => void; reject: (e: Error) => void; t0: number };

abstract class WorkerEngine implements Engine {
  protected worker: Worker | null = null;
  protected pending = new Map<number, Pending>();
  protected nextId = 1;
  protected onStep: (s: string) => void = () => undefined;
  protected onProgress: (l: number, t: number) => void = () => undefined;
  private loadWaiter: { resolve: (i: LoadInfo) => void; reject: (e: Error) => void } | null = null;
  protected t0 = 0;
  protected fromStorage = false;

  protected abstract makeWorker(): Worker;
  protected abstract initMessage(): unknown;
  protected abstract checkStorage(): Promise<boolean>;
  protected abstract handle(msg: Record<string, unknown>): void;

  async load(onStep: (s: string) => void, onProgress: (l: number, t: number) => void): Promise<LoadInfo> {
    this.onStep = onStep;
    this.onProgress = onProgress;
    this.fromStorage = await this.checkStorage();
    this.t0 = performance.now();
    this.worker = this.makeWorker();
    this.worker.onmessage = (e) => this.onMessage(e.data);
    this.worker.onerror = (e) => this.fail(e.message || 'The engine stopped unexpectedly.');
    const p = new Promise<LoadInfo>((resolve, reject) => (this.loadWaiter = { resolve, reject }));
    this.worker.postMessage(this.initMessage());
    return p;
  }

  protected ready(info: LoadInfo) {
    this.loadWaiter?.resolve(info);
    this.loadWaiter = null;
  }

  protected fail(message: string) {
    this.loadWaiter?.reject(new Error(message));
    this.loadWaiter = null;
    this.pending.forEach((p) => p.reject(new Error(message)));
    this.pending.clear();
  }

  private onMessage(msg: Record<string, unknown>) {
    switch (msg.type) {
      case 'log':
        this.onStep(String(msg.step));
        break;
      case 'progress':
        this.onProgress(Number(msg.loaded), Number(msg.total));
        break;
      case 'error':
        this.fail(String(msg.message));
        break;
      case 'genError': {
        const p = this.pending.get(msg.id as number);
        this.pending.delete(msg.id as number);
        p?.reject(new Error(String(msg.message)));
        break;
      }
      default:
        this.handle(msg);
    }
  }

  generate(text: string): Promise<Clip> {
    if (!this.worker) return Promise.reject(new Error('Not loaded.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, t0: performance.now() });
      this.worker!.postMessage(this.generateMessage(id, text));
    });
  }
  protected abstract generateMessage(id: number, text: string): unknown;

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.fail('Stopped.');
  }
}

export class KokoroEngine extends WorkerEngine {
  private lastModelS: number | undefined;
  private backend = 'wasm';
  protected makeWorker() {
    return new Worker(new URL('../workers/kokoro.worker.ts', import.meta.url), { type: 'module' });
  }
  protected initMessage() {
    // Same plan as PageFlow; no background speed test (this page measures speed itself).
    return { type: 'init', device: constrainedDevice() ? 'wasm' : 'auto', skipWarm: true };
  }
  protected generateMessage(id: number, text: string) {
    return { type: 'generate', id, text, voice: 'af_heart' };
  }
  protected async checkStorage() {
    try {
      const keys = await (await caches.open('transformers-cache')).keys();
      return keys.some((r) => r.url.includes('Kokoro'));
    } catch {
      return false;
    }
  }
  protected handle(msg: Record<string, unknown>) {
    if (msg.type === 'ready') {
      this.backend = String(msg.backend);
      this.ready({ loadMs: performance.now() - this.t0, fromStorage: this.fromStorage, backend: `Kokoro-82M · ${this.backend === 'webgpu' ? 'WebGPU (fp32)' : 'WebAssembly (q8)'}`, isolated: crossOriginIsolated });
    } else if (msg.type === 'audio') {
      const p = this.pending.get(msg.id as number);
      this.pending.delete(msg.id as number);
      if (!p) return;
      const samples = msg.samples as Float32Array;
      const rate = msg.sampleRate as number;
      p.resolve({ url: URL.createObjectURL(encodeWav(samples, rate)), seconds: samples.length / rate, totalMs: performance.now() - p.t0, modelMs: this.lastModelS !== undefined ? this.lastModelS * 1000 : undefined });
      this.lastModelS = undefined;
    }
  }
  async load(onStep: (s: string) => void, onProgress: (l: number, t: number) => void) {
    // The worker logs "Model ran in 7.0 s" after each model run: keep it as the model-only time.
    return super.load((s) => {
      const m = /^Model ran in ([\d.]+) s/.exec(s);
      if (m) this.lastModelS = Number(m[1]);
      onStep(s);
    }, onProgress);
  }
}

export const PIPER_VOICES = [
  { id: 'en_US-lessac-medium', label: 'Lessac · US · medium', mb: 63 },
  { id: 'en_US-hfc_female-medium', label: 'HFC female · US · medium', mb: 63 },
  { id: 'en_GB-alba-medium', label: 'Alba · UK · medium', mb: 63 },
  { id: 'en_US-amy-low', label: 'Amy · US · low (16 kHz audio, may be faster)', mb: 63 },
] as const;

export class PiperEngine extends WorkerEngine {
  constructor(private voiceId: string) {
    super();
  }
  protected makeWorker() {
    return new Worker(new URL('./piper.worker.ts', import.meta.url), { type: 'module' });
  }
  protected initMessage() {
    return { type: 'init', voiceId: this.voiceId };
  }
  protected generateMessage(id: number, text: string) {
    return { type: 'generate', id, text };
  }
  protected async checkStorage() {
    return false; // the worker checks its own storage and reports it
  }
  protected handle(msg: Record<string, unknown>) {
    if (msg.type === 'ready') {
      this.ready({ loadMs: Number(msg.loadMs), fromStorage: !!msg.fromStorage, savedNow: !!msg.savedNow, backend: `Piper · ${this.voiceId} · WebAssembly`, isolated: !!msg.isolated });
    } else if (msg.type === 'audio') {
      const p = this.pending.get(msg.id as number);
      this.pending.delete(msg.id as number);
      if (!p) return;
      p.resolve({ url: URL.createObjectURL(msg.wav as Blob), seconds: Number(msg.seconds), totalMs: Number(msg.totalMs), modelMs: Number(msg.modelMs) });
    }
  }
}
