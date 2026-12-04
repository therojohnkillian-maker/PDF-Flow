import type { DeviceChoice, VoiceInfo } from '../../types';
import { encodeWav } from './wav';

export type KokoroStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface KokoroState {
  status: KokoroStatus;
  loaded: number;
  total: number;
  backend?: 'webgpu' | 'wasm';
  voices: VoiceInfo[];
  error?: string;
  notice?: string;
  plan?: KokoroPlan;
  /** Setting up after the download (warm-up generation). */
  warming?: boolean;
  /** The engine's latest step, e.g. "Running the model". */
  step?: string;
  /** When that step began (Date.now()), for a live seconds counter. */
  stepAt?: number;
  /** Seconds of speech generated per second of work on this device (above 1 = faster than real time). */
  speed?: number;
  /** When the engine was last restarted after it stopped answering (Date.now()). */
  restarted?: number;
  /** Restarting now, after the engine stopped answering. */
  restarting?: boolean;
}

interface Job {
  resolve: (a: GeneratedAudio) => void;
  reject: (e: Error) => void;
  text: string;
  voice: string;
  /** Restarts this job has already been through. */
  tries: number;
}

/**
 * How Kokoro will load on this device.
 * iPhone and iPad (and other low-memory devices) always use WebAssembly with the 92 MB quantised model:
 * the 326 MB WebGPU model needs more memory than iOS allows a web page, and iOS then kills the page
 * ("A problem repeatedly occurred").
 */
export interface KokoroPlan {
  device: DeviceChoice;
  constrained: boolean;
  reason?: 'ios' | 'memory' | 'safe-mode';
  /** Approximate download, in MB. null = decided in the worker (auto). */
  sizeMB: number | null;
}

const MARK = 'pageflow:kokoroLoading';
const SAFE = 'pageflow:kokoroSafe';
const BLOCKED = 'pageflow:kokoroBlocked';
const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable */
    }
  },
  del: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* storage unavailable */
    }
  },
};

export const isAppleMobile = () =>
  typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export function kokoroPlan(choice: DeviceChoice): KokoroPlan {
  const mem = typeof navigator !== 'undefined' ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  const reason = isAppleMobile() ? 'ios' : mem !== undefined && mem <= 4 ? 'memory' : ls.get(SAFE) ? 'safe-mode' : undefined;
  if (reason) return { device: 'wasm', constrained: true, reason, sizeMB: 92 };
  if (choice === 'webgpu') return { device: 'webgpu', constrained: false, sizeMB: 326 };
  if (choice === 'wasm') return { device: 'wasm', constrained: false, sizeMB: 92 };
  return { device: 'auto', constrained: false, sizeMB: null };
}

/** Kokoro previously crashed the page on this device even in its smallest mode. */
export const kokoroBlocked = () => !!ls.get(BLOCKED);

/** Leave low-memory mode (used from Settings). */
export function resetKokoroSafety() {
  ls.del(SAFE);
  ls.del(BLOCKED);
}

export interface GeneratedAudio {
  url: string;
  duration: number;
}

const ACCENTS: Record<string, string> = { 'en-us': 'American English', 'en-gb': 'British English' };

class KokoroClient {
  private worker: Worker | null = null;
  private state: KokoroState = { status: 'idle', loaded: 0, total: 0, voices: [] };
  private listeners = new Set<() => void>();
  private nextId = 1;
  private pending = new Map<number, Job>();
  private genTimer: ReturnType<typeof setTimeout> | null = null;
  /** True while the worker is being restarted after it stopped answering. Jobs wait and are re-sent. */
  private restarting = false;
  private restarts: number[] = [];
  private lastChoice: DeviceChoice = 'auto';
  private hiddenAt = 0;
  private readyWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  private watchdog: ReturnType<typeof setTimeout> | null = null;

  /** Fail with a clear message if loading stalls, instead of showing "Connecting…" forever. */
  private arm(ms: number, message: string) {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.state.status === 'loading' && this.fail(message), ms);
  }
  private disarm() {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
  }

  constructor() {
    // If a previous load never finished and the page didn't close normally, the browser killed the page
    // while Kokoro was loading (on iOS: out of memory). Step down so it can't happen on every launch.
    const raw = ls.get(MARK);
    if (raw) {
      ls.del(MARK);
      try {
        const mark = JSON.parse(raw) as { at: number; device: DeviceChoice };
        if (Date.now() - mark.at < 60 * 60 * 1000) {
          if (mark.device === 'wasm') {
            ls.set(BLOCKED, '1');
            this.state.notice = 'Kokoro closed PageFlow the last time it loaded, most likely because this device ran out of memory. Browser voices will be used instead. You can try Kokoro again from Settings.';
          } else {
            ls.set(SAFE, '1');
            this.state.notice = 'Kokoro closed PageFlow the last time it loaded. It will now use its smaller WebAssembly model (about 92 MB).';
          }
        }
      } catch {
        /* ignore a malformed mark */
      }
    }
    if (typeof window !== 'undefined') {
      // A normal close or reload is not a crash.
      window.addEventListener('pagehide', () => ls.del(MARK));
      // iOS can stop a home-screen app's worker while the app is in the background. When the app comes back
      // after a while, check the worker still answers, and restart it quietly if not.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.hiddenAt = Date.now();
        else if (this.hiddenAt && Date.now() - this.hiddenAt > 60_000) this.checkAlive();
      });
    }
  }

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(patch: Partial<KokoroState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Starts downloading the model (on demand) and resolves when it can speak. `force` retries after a crash. */
  init(choice: DeviceChoice = 'auto', opts: { force?: boolean } = {}): Promise<void> {
    if (this.state.status === 'ready') return Promise.resolve();
    const waiter = new Promise<void>((resolve, reject) => this.readyWaiters.push({ resolve, reject }));
    if (this.state.status === 'loading') return waiter;
    if (kokoroBlocked()) {
      if (!opts.force) {
        this.fail('Kokoro closed PageFlow last time it loaded on this device, most likely because it ran out of memory.');
        return waiter;
      }
      ls.del(BLOCKED);
    }
    this.lastChoice = choice;
    const plan = kokoroPlan(choice);
    const device = plan.device;
    ls.set(MARK, JSON.stringify({ at: Date.now(), device }));
    if (typeof Worker === 'undefined') {
      this.fail('Web Workers are not available in this browser.');
      return waiter;
    }
    this.set({ status: 'loading', error: undefined, loaded: 0, total: 0, notice: undefined });
    try {
      this.worker = new Worker(new URL('../../workers/kokoro.worker.ts', import.meta.url), { type: 'module' });
    } catch (e) {
      this.fail(`Could not start the voice engine: ${(e as Error).message}`);
      return waiter;
    }
    this.worker.onmessage = (e) => this.onMessage(e.data);
    this.worker.onerror = (e) => this.fail(e.message || 'The voice engine stopped unexpectedly.');
    // Testing hook: force a model format (e.g. 'fp32', 'uint8') to compare speeds.
    const dtype = ls.get('pageflow:kokoroDtype') || undefined;
    // On phones the background speed test would sit in front of the first preview; skip it there.
    this.worker.postMessage({ type: 'init', device, dtype, skipWarm: plan.constrained });
    this.set({ plan });
    this.arm(20_000, "The voice engine didn't start in this browser. Reload the page and try again.");
    return waiter;
  }

  private fail(message: string) {
    this.disarm();
    ls.del(MARK);
    this.clearGenTimer();
    this.restarting = false;
    this.set({ status: 'error', error: message, step: undefined, restarting: false });
    this.readyWaiters.splice(0).forEach((w) => w.reject(new Error(message)));
    this.pending.forEach((p) => p.reject(new Error(message)));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private onMessage(msg: { type: string; [k: string]: unknown }) {
    switch (msg.type) {
      case 'log':
        console.info(`[kokoro ${msg.at}s] ${msg.step}`);
        this.set({ step: String(msg.step), stepAt: Date.now() });
        // The worker just started (or finished) a step, so it is working, only perhaps slowly. A working
        // worker can't answer while the model runs, so give it the full ceiling rather than restarting it.
        if (this.pending.size && !this.restarting) this.armGen(false, true);
        break;
      case 'alive':
        this.arm(60_000, "Couldn't reach the voice model server (huggingface.co). Check your connection and try again.");
        break;
      case 'progress':
        // Downloading: a slow connection is fine, but a download that stops for 3 minutes is not (this also covers the runtime download and setup after it).
        this.arm(180_000, 'The voice model download stopped. Check your connection and try again.');
        this.set({ loaded: msg.loaded as number, total: msg.total as number });
        break;
      case 'warming':
        this.set({ warming: true });
        break;
      case 'speed':
        this.set({ warming: false, speed: (msg.speed as number | undefined) ?? this.state.speed });
        break;
      case 'notice':
        this.set({ notice: msg.message as string });
        break;
      case 'ready': {
        const raw = msg.voices as { id: string; name: string; language: string; gender: string; overallGrade?: string }[];
        const voices: VoiceInfo[] = raw
          .filter((v) => (v.language ?? '').startsWith('en'))
          .map((v) => ({
            id: v.id,
            name: v.name,
            accent: ACCENTS[v.language] ?? v.language,
            gender: v.gender === 'Female' || v.gender === 'Male' ? v.gender : 'Unknown',
            engine: 'kokoro' as const,
            grade: v.overallGrade,
          }));
        this.disarm();
        ls.del(MARK);
        const wasRestart = this.restarting;
        this.restarting = false;
        this.set({ status: 'ready', backend: msg.backend as 'webgpu' | 'wasm', voices, notice: undefined, restarting: false, restarted: wasRestart ? Date.now() : this.state.restarted });
        this.readyWaiters.splice(0).forEach((w) => w.resolve());
        // Jobs that were waiting while the engine restarted go to the new worker.
        this.pending.forEach((job, id) => this.worker!.postMessage({ type: 'generate', id, text: job.text, voice: job.voice }));
        this.armGen();
        break;
      }
      case 'error':
        this.fail(String(msg.message));
        break;
      case 'pong':
        this.pongWaiter?.();
        break;
      case 'audio': {
        const p = this.pending.get(msg.id as number);
        // Any answer means the worker is alive: restart the timer for the next job.
        this.armGen();
        if (!p) break;
        this.pending.delete(msg.id as number);
        if (!this.pending.size) this.clearGenTimer();
        const samples = msg.samples as Float32Array;
        const rate = msg.sampleRate as number;
        const genMs = msg.genMs as number | undefined;
        if (genMs && samples.length > rate * 0.5) {
          const s = samples.length / rate / (genMs / 1000);
          // Smooth it: one long sentence shouldn't swing the estimate.
          this.set({ speed: this.state.speed ? this.state.speed * 0.7 + s * 0.3 : s });
        }
        const blob = encodeWav(samples, rate);
        p.resolve({ url: URL.createObjectURL(blob), duration: samples.length / rate });
        break;
      }
      case 'genError': {
        const p = this.pending.get(msg.id as number);
        if (p) {
          this.pending.delete(msg.id as number);
          p.reject(new Error(String(msg.message)));
        }
        if (this.pending.size) this.armGen();
        else this.clearGenTimer();
        break;
      }
    }
  }

  generate(text: string, voice: string): Promise<GeneratedAudio> {
    const waiting = this.restarting && this.state.status === 'loading';
    if (!waiting && (!this.worker || this.state.status !== 'ready')) return Promise.reject(new Error('Kokoro is not ready.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, text, voice, tries: 0 });
      // While restarting, the job is sent once the new worker is ready.
      if (!waiting) this.worker!.postMessage({ type: 'generate', id, text, voice });
      if (!this.genTimer) this.armGen();
    });
  }

  /**
   * Free Kokoro's memory when another engine is chosen (only one voice model in memory at a time).
   * Clears the crash marker: stopping it on purpose mid-load is not a crash.
   */
  unload() {
    if (this.state.status === 'idle' && !this.worker) return;
    this.disarm();
    this.clearGenTimer();
    this.restarting = false;
    this.worker?.terminate();
    this.worker = null;
    ls.del(MARK);
    this.readyWaiters.splice(0).forEach((w) => w.reject(new Error('unloaded')));
    this.pending.forEach((p) => p.reject(new Error('unloaded')));
    this.pending.clear();
    this.set({ status: 'idle', step: undefined, warming: false, restarting: false, loaded: 0, total: 0 });
  }

  /** Drops queued (not yet started) generations, e.g. after the reader jumps elsewhere. */
  cancelQueued() {
    this.worker?.postMessage({ type: 'cancel' });
    // Requests the worker drops will never answer; reject them so callers can move on.
    this.pending.forEach((p) => p.reject(new Error('cancelled')));
    this.pending.clear();
    // The sentence already being generated still runs; give it time before the next job's timer counts.
    if (this.genTimer) this.armGen(true);
  }

  /**
   * How long to wait for the worker's next answer before deciding it has stopped. Generous: it covers the
   * sentence already in progress, the job itself, and the background speed test, at this device's speed.
   */
  private genLimit(extra: boolean, working = false): number {
    const override = Number(ls.get('pageflow:kokoroGenTimeoutMs'));
    if (working) return override > 0 ? override * 4 : 120_000;
    if (override > 0) return override;
    const first = this.pending.values().next().value as Job | undefined;
    const words = first ? first.text.split(/\s+/).length : 20;
    const speed = this.state.speed ?? (this.state.backend === 'webgpu' ? 2 : 0.3);
    const expected = (words / 2.5 / Math.max(0.05, speed)) * 1000;
    // Capped: this detects a worker that has stopped, not one that is slow. A tiny speed estimate must not
    // stretch the wait to many minutes.
    return Math.min(120_000, Math.max(45_000, expected * 3 + 20_000) + (this.state.warming || extra ? 30_000 : 0));
  }
  private armGen(extra = false, working = false) {
    this.clearGenTimer();
    if (!this.pending.size || this.restarting) return;
    this.genTimer = setTimeout(() => this.restart(), this.genLimit(extra, working));
  }
  private clearGenTimer() {
    if (this.genTimer) clearTimeout(this.genTimer);
    this.genTimer = null;
  }

  /** The worker stopped answering: start a fresh one (the model loads from the cache) and re-send waiting jobs. */
  private restart() {
    this.clearGenTimer();
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < 10 * 60_000);
    // Each job gets one retry; a second stall in a few minutes means this device can't run Kokoro right now.
    if (this.restarts.length >= 2 || [...this.pending.values()].some((j) => j.tries >= 1)) {
      this.fail('Kokoro stopped responding on this device. Tap Try again, or use browser voices.');
      return;
    }
    this.restarts.push(now);
    this.pending.forEach((j) => j.tries++);
    this.worker?.terminate();
    this.worker = null;
    this.restarting = true;
    this.state = { ...this.state, status: 'idle' };
    void this.init(this.lastChoice, { force: true }).catch(() => undefined);
    this.set({ restarting: true });
  }

  private pongWaiter: (() => void) | null = null;
  /** After the app was in the background: if the worker is idle, it must answer a ping within a few seconds. */
  private checkAlive() {
    if (this.state.status !== 'ready' || !this.worker || this.pending.size || this.state.warming) return;
    const timer = setTimeout(() => {
      this.pongWaiter = null;
      if (this.state.status === 'ready' && !this.pending.size) {
        this.restarts = [];
        this.restart();
      }
    }, 8_000);
    this.pongWaiter = () => {
      clearTimeout(timer);
      this.pongWaiter = null;
    };
    this.worker.postMessage({ type: 'ping' });
  }
}

export const kokoro = new KokoroClient();
