/**
 * Clients for the downloadable voice engines other than Kokoro: Piper and Kitten.
 * Each runs its model in its own Web Worker (same message protocol as the Kokoro worker) and is unloaded
 * when another engine is chosen, so only one voice model is in memory at a time. An iPhone can crash
 * with two loaded.
 */
import { encodeWav } from './wav';
import type { GeneratedAudio } from './kokoroClient';

export type NeuralId = 'piper' | 'kitten';
export type NeuralStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface NeuralVoice {
  id: string;
  name: string;
  accent: string;
  gender: 'Female' | 'Male';
  /** Download size in MB, when each voice is its own download (Piper). */
  mb?: number;
}

export interface NeuralState {
  status: NeuralStatus;
  loaded: number;
  total: number;
  step?: string;
  stepAt?: number;
  error?: string;
  /** Loaded from the copy saved on this device (no download). */
  fromCache?: boolean;
  /** Seconds of speech per second of work on this device. */
  speed?: number;
  /** For Piper: the voice whose model is loaded. */
  loadedVoice?: string;
  /** The download couldn't be saved on the device (it will download again next time). */
  saveError?: string;
}

interface Job {
  resolve: (a: GeneratedAudio) => void;
  reject: (e: Error) => void;
}

/** Piper voices offered. Each is a separate model of about 63 MB. Lessac is left out: its recordings
 * carry the restrictive Blizzard licence. Check each voice's MODEL_CARD before redistributing. */
export const PIPER_VOICES: NeuralVoice[] = [
  { id: 'en_US-hfc_female-medium', name: 'HFC Female', accent: 'American English', gender: 'Female', mb: 63 },
  { id: 'en_US-amy-medium', name: 'Amy', accent: 'American English', gender: 'Female', mb: 63 },
  { id: 'en_GB-alba-medium', name: 'Alba', accent: 'British English', gender: 'Female', mb: 63 },
  { id: 'en_US-hfc_male-medium', name: 'HFC Male', accent: 'American English', gender: 'Male', mb: 63 },
  { id: 'en_US-ryan-medium', name: 'Ryan', accent: 'American English', gender: 'Male', mb: 63 },
];

export const KITTEN_VOICES: NeuralVoice[] = [
  { id: 'Bella', name: 'Bella', accent: 'American English', gender: 'Female' },
  { id: 'Luna', name: 'Luna', accent: 'American English', gender: 'Female' },
  { id: 'Rosie', name: 'Rosie', accent: 'American English', gender: 'Female' },
  { id: 'Kiki', name: 'Kiki', accent: 'American English', gender: 'Female' },
  { id: 'Jasper', name: 'Jasper', accent: 'American English', gender: 'Male' },
  { id: 'Bruno', name: 'Bruno', accent: 'American English', gender: 'Male' },
  { id: 'Hugo', name: 'Hugo', accent: 'American English', gender: 'Male' },
  { id: 'Leo', name: 'Leo', accent: 'American English', gender: 'Male' },
];

export const ENGINE_INFO: Record<NeuralId, { name: string; size: string; blurb: string }> = {
  piper: {
    name: 'Piper',
    size: '63 MB per voice',
    blurb: 'Clear voices that run on this device. The fastest engine here: about 8 times faster than Kokoro on the same machine in our tests, a little less expressive.',
  },
  kitten: {
    name: 'Kitten',
    size: '41 MB for all 8 voices',
    blurb: 'A very small model with eight voices that runs on this device. The smallest download; faster than Kokoro in our tests, with simpler quality.',
  },
};

/**
 * No answer from the worker for this long while a sentence is pending means it has stopped (iOS can stop or
 * freeze a web app's worker in the background). The player then reloads the engine and retries.
 */
const STALL_MS = 30_000;
const LOAD_STALL_MS = 180_000;

class NeuralClient {
  private worker: Worker | null = null;
  private state: NeuralState = { status: 'idle', loaded: 0, total: 0 };
  private listeners = new Set<() => void>();
  private pending = new Map<number, Job>();
  private nextId = 1;
  private readyWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private loadingVoice = '';

  constructor(readonly id: NeuralId, private makeWorker: () => Worker) {}

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(patch: Partial<NeuralState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private arm(ms: number, message: string) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.fail(message), ms);
  }
  private disarm() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /**
   * Load the model (downloading it the first time). For Piper `voice` picks the model; loading a
   * different Piper voice replaces the one in memory.
   */
  init(voice = ''): Promise<void> {
    if (this.state.status === 'ready' && (this.id !== 'piper' || this.state.loadedVoice === voice)) return Promise.resolve();
    if (this.state.status === 'loading' && (this.id !== 'piper' || this.loadingVoice === voice)) {
      return new Promise((resolve, reject) => this.readyWaiters.push({ resolve, reject }));
    }
    this.unload();
    this.loadingVoice = voice;
    this.set({ status: 'loading', loaded: 0, total: 0, error: undefined, step: 'Starting', stepAt: Date.now(), fromCache: undefined });
    const p = new Promise<void>((resolve, reject) => this.readyWaiters.push({ resolve, reject }));
    try {
      this.worker = this.makeWorker();
    } catch (e) {
      this.fail(`Could not start ${ENGINE_INFO[this.id].name}: ${(e as Error).message}`);
      return p;
    }
    this.worker.onmessage = (e) => this.onMessage(e.data);
    this.worker.onerror = (e) => this.fail(e.message || `${ENGINE_INFO[this.id].name} stopped unexpectedly.`);
    this.arm(LOAD_STALL_MS, `${ENGINE_INFO[this.id].name} took too long to load. Check your connection and try again.`);
    this.worker.postMessage({ type: 'init', voice });
    return p;
  }

  private fail(message: string) {
    this.disarm();
    this.worker?.terminate();
    this.worker = null;
    this.set({ status: 'error', error: message, step: undefined });
    this.readyWaiters.splice(0).forEach((w) => w.reject(new Error(message)));
    this.pending.forEach((p) => p.reject(new Error(message)));
    this.pending.clear();
  }

  private onMessage(msg: Record<string, unknown>) {
    switch (msg.type) {
      case 'log':
        this.set({ step: String(msg.step), stepAt: Date.now() });
        // A step means the worker is working: give the current sentence the full allowance.
        if (this.state.status === 'ready' && this.pending.size) this.arm(STALL_MS, `${ENGINE_INFO[this.id].name} stopped responding.`);
        else if (this.state.status === 'loading') this.arm(LOAD_STALL_MS, `${ENGINE_INFO[this.id].name} took too long to load. Check your connection and try again.`);
        break;
      case 'progress':
        this.set({ loaded: Number(msg.loaded), total: Number(msg.total) });
        this.arm(LOAD_STALL_MS, `${ENGINE_INFO[this.id].name} download stalled. Check your connection and try again.`);
        break;
      case 'ready':
        this.disarm();
        this.set({ status: 'ready', step: undefined, fromCache: !!msg.fromCache, saveError: msg.saveError ? String(msg.saveError) : undefined, loadedVoice: this.id === 'piper' ? String(msg.voice ?? this.loadingVoice) : undefined });
        this.readyWaiters.splice(0).forEach((w) => w.resolve());
        break;
      case 'error':
        this.fail(String(msg.message));
        break;
      case 'audio': {
        const p = this.pending.get(msg.id as number);
        if (!p) break;
        this.pending.delete(msg.id as number);
        if (this.pending.size) this.arm(STALL_MS, `${ENGINE_INFO[this.id].name} stopped responding.`);
        else this.disarm();
        const samples = msg.samples as Float32Array;
        const rate = msg.sampleRate as number;
        const genMs = msg.genMs as number | undefined;
        if (genMs && samples.length > rate * 0.5) {
          const s = samples.length / rate / (genMs / 1000);
          this.set({ speed: this.state.speed ? this.state.speed * 0.7 + s * 0.3 : s });
        }
        p.resolve({ url: URL.createObjectURL(encodeWav(samples, rate)), duration: samples.length / rate });
        break;
      }
      case 'genError': {
        const p = this.pending.get(msg.id as number);
        this.pending.delete(msg.id as number);
        p?.reject(new Error(String(msg.message)));
        if (!this.pending.size) this.disarm();
        break;
      }
    }
  }

  generate(text: string, voice: string): Promise<GeneratedAudio> {
    if (!this.worker || this.state.status !== 'ready') return Promise.reject(new Error(`${ENGINE_INFO[this.id].name} is not ready.`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ type: 'generate', id, text, voice });
      if (!this.timer) this.arm(STALL_MS, `${ENGINE_INFO[this.id].name} stopped responding.`);
    });
  }

  cancelQueued() {
    this.worker?.postMessage({ type: 'cancel' });
    this.pending.forEach((p) => p.reject(new Error('cancelled')));
    this.pending.clear();
    this.disarm();
  }

  /** Free the model's memory. The downloaded files stay saved on the device. */
  unload() {
    this.disarm();
    this.worker?.terminate();
    this.worker = null;
    this.readyWaiters.splice(0).forEach((w) => w.reject(new Error('unloaded')));
    this.pending.forEach((p) => p.reject(new Error('unloaded')));
    this.pending.clear();
    if (this.state.status !== 'idle') this.set({ status: 'idle', step: undefined, loaded: 0, total: 0, loadedVoice: undefined });
  }

  /** Clear an error so the user can try again. */
  reset() {
    if (this.state.status === 'error') this.set({ status: 'idle', error: undefined });
  }
}

export const piper = new NeuralClient('piper', () => new Worker(new URL('../../workers/piper.worker.ts', import.meta.url), { type: 'module' }));
export const kitten = new NeuralClient('kitten', () => new Worker(new URL('../../workers/kitten.worker.ts', import.meta.url), { type: 'module' }));
export const neural: Record<NeuralId, NeuralClient> = { piper, kitten };
export type { NeuralClient };

/** Is this engine one of the downloadable ones handled here? */
export const isNeuralId = (e: string | undefined): e is NeuralId => e === 'piper' || e === 'kitten';

// Test hook for the real-model checks in GitHub Actions.
if (typeof window !== 'undefined') (window as unknown as { __pageflowEngines?: unknown }).__pageflowEngines = neural;
