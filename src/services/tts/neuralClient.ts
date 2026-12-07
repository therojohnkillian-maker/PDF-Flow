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
  text: string;
  voice: string;
  /** Restarts this job has already been through. */
  tries: number;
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
 * A sentence that takes this long (scaled to its length and this device's speed, at least 20 s) means the
 * worker has stopped: iOS can stop or freeze a web app's worker in the background. A worker that has just
 * reported a step is working, and gets WORKING_MS.
 */
const MIN_STALL_MS = 20_000;
const MIN_WORKING_MS = 25_000;
const MAX_STALL_MS = 60_000;
/**
 * After a restart, a fresh worker that is still on the same sentence when the limit comes is working, only
 * slowly (the iPhone can slow it down with the screen locked). From then on each sentence gets this long.
 */
const PATIENT_MS = 120_000;
const LOAD_STALL_MS = 180_000;
/** At most this many automatic restarts in RESTART_WINDOW_MS before giving up. */
const MAX_RESTARTS = 2;
const RESTART_WINDOW_MS = 10 * 60_000;
const lsNumber = (k: string) => {
  try {
    return Number(localStorage.getItem(k)) || 0;
  } catch {
    return 0;
  }
};

class NeuralClient {
  private worker: Worker | null = null;
  private state: NeuralState = { status: 'idle', loaded: 0, total: 0 };
  private listeners = new Set<() => void>();
  private pending = new Map<number, Job>();
  private nextId = 1;
  private readyWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private loadingVoice = '';
  /** Restarting a worker that stopped; sentences wait and are re-sent when it's ready. */
  private restarting = false;
  private restarts: number[] = [];
  /** This device has shown it can be slow (see PATIENT_MS): wait longer before deciding the worker stopped. */
  private patient = false;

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
    this.restarts = [];
    this.patient = false;
    this.loadingVoice = voice;
    this.set({ status: 'loading', loaded: 0, total: 0, error: undefined, step: 'Starting', stepAt: Date.now(), fromCache: undefined });
    const p = new Promise<void>((resolve, reject) => this.readyWaiters.push({ resolve, reject }));
    this.startWorker(voice);
    return p;
  }

  private startWorker(voice: string) {
    try {
      this.worker = this.makeWorker();
    } catch (e) {
      this.fail(`Could not start ${ENGINE_INFO[this.id].name}: ${(e as Error).message}`);
      return;
    }
    this.worker.onmessage = (e) => this.onMessage(e.data);
    // A crash after loading (iOS can stop a backgrounded worker) is restarted; one while loading is an error.
    this.worker.onerror = (e) => {
      if (this.state.status === 'ready' || this.restarting) this.restart('stopped unexpectedly');
      else this.fail(e.message || `${ENGINE_INFO[this.id].name} stopped unexpectedly.`);
    };
    this.arm(LOAD_STALL_MS, `${ENGINE_INFO[this.id].name} took too long to load. Check your connection and try again.`);
    this.worker.postMessage({ type: 'init', voice });
  }

  /** How long to wait for the next sentence before deciding the worker has stopped. */
  private stallLimit(working: boolean): number {
    const override = lsNumber('pageflow:neuralStallMs');
    if (override) return this.patient ? override * 6 : working ? override * 2 : override;
    if (this.patient) return PATIENT_MS;
    const first = this.pending.values().next().value as Job | undefined;
    const words = first ? first.text.split(/\s+/).length : 20;
    const expected = (words / 2.5 / Math.max(0.2, this.state.speed ?? 1)) * 1000;
    // A worker that has just started a sentence is working, so it gets a little longer; both are capped,
    // because waiting in silence is what the user hears.
    return working
      ? Math.min(MAX_STALL_MS, Math.max(MIN_WORKING_MS, expected * 5))
      : Math.min(MAX_STALL_MS, Math.max(MIN_STALL_MS, expected * 3 + 10_000));
  }
  private armJobs(working = false) {
    if (!this.pending.size || this.restarting) return this.disarm();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.onStall(), this.stallLimit(working));
  }

  /** No sentence came back in time. */
  private onStall() {
    const retried = [...this.pending.values()].some((j) => j.tries >= 1);
    if (retried && !this.patient && this.state.status === 'ready') {
      // A fresh worker loaded fine and is still on the sentence it was given again: it's working, just
      // slowly. Restarting again or giving up would stop narration, so wait longer instead.
      this.patient = true;
      this.armJobs(true);
      return;
    }
    this.restart('stopped responding');
  }

  /**
   * The worker crashed or stopped answering: start a fresh one (the model loads from this device) and
   * re-send the waiting sentences. Each sentence gets one retry; repeated failures give up.
   */
  private restart(reason: string) {
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.restarts.length >= MAX_RESTARTS || [...this.pending.values()].some((j) => j.tries >= 1)) {
      this.fail(`${ENGINE_INFO[this.id].name} ${reason}.`);
      return;
    }
    this.restarts.push(now);
    this.pending.forEach((j) => j.tries++);
    this.disarm();
    this.worker?.terminate();
    this.worker = null;
    this.restarting = true;
    const voice = this.state.loadedVoice ?? this.loadingVoice;
    this.loadingVoice = voice;
    this.set({ status: 'loading', step: `Restarting ${ENGINE_INFO[this.id].name}`, stepAt: now });
    this.startWorker(voice);
  }

  private fail(message: string) {
    this.restarting = false;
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
        if (this.state.status === 'ready' && this.pending.size) this.armJobs(true);
        else if (this.state.status === 'loading') this.arm(LOAD_STALL_MS, `${ENGINE_INFO[this.id].name} took too long to load. Check your connection and try again.`);
        break;
      case 'progress':
        this.set({ loaded: Number(msg.loaded), total: Number(msg.total) });
        this.arm(LOAD_STALL_MS, `${ENGINE_INFO[this.id].name} download stalled. Check your connection and try again.`);
        break;
      case 'ready': {
        this.disarm();
        const wasRestart = this.restarting;
        this.restarting = false;
        this.set({ status: 'ready', step: undefined, fromCache: !!msg.fromCache, saveError: msg.saveError ? String(msg.saveError) : undefined, loadedVoice: this.id === 'piper' ? String(msg.voice ?? this.loadingVoice) : undefined });
        this.readyWaiters.splice(0).forEach((w) => w.resolve());
        // Sentences that waited while the worker restarted go to the new one.
        if (wasRestart) {
          this.pending.forEach((j, id) => this.worker!.postMessage({ type: 'generate', id, text: j.text, voice: j.voice }));
          this.armJobs();
        }
        break;
      }
      case 'error':
        this.fail(String(msg.message));
        break;
      case 'audio': {
        const p = this.pending.get(msg.id as number);
        if (!p) break;
        this.pending.delete(msg.id as number);
        this.armJobs();
        const samples = msg.samples as Float32Array;
        const rate = msg.sampleRate as number;
        const genMs = msg.genMs as number | undefined;
        // Fast again (screen unlocked, say): back to the quick limits.
        if (this.patient && genMs && genMs < MIN_STALL_MS / 2) this.patient = false;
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
        this.armJobs();
        break;
      }
    }
  }

  generate(text: string, voice: string): Promise<GeneratedAudio> {
    const waiting = this.restarting && this.state.status === 'loading';
    if (!waiting && (!this.worker || this.state.status !== 'ready')) return Promise.reject(new Error(`${ENGINE_INFO[this.id].name} is not ready.`));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, text, voice, tries: 0 });
      // While restarting, it's sent when the new worker is ready.
      if (!waiting) this.worker!.postMessage({ type: 'generate', id, text, voice });
      if (!this.timer) this.armJobs();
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
    this.restarting = false;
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
