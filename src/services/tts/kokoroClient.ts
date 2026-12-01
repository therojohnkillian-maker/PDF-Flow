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
  private pending = new Map<number, { resolve: (a: GeneratedAudio) => void; reject: (e: Error) => void }>();
  private readyWaiters: { resolve: () => void; reject: (e: Error) => void }[] = [];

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

  /** Starts downloading the model (on demand) and resolves when it can speak. */
  init(device: DeviceChoice = 'auto'): Promise<void> {
    if (this.state.status === 'ready') return Promise.resolve();
    const waiter = new Promise<void>((resolve, reject) => this.readyWaiters.push({ resolve, reject }));
    if (this.state.status === 'loading') return waiter;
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
    this.worker.postMessage({ type: 'init', device });
    return waiter;
  }

  private fail(message: string) {
    this.set({ status: 'error', error: message });
    this.readyWaiters.splice(0).forEach((w) => w.reject(new Error(message)));
    this.pending.forEach((p) => p.reject(new Error(message)));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  private onMessage(msg: { type: string; [k: string]: unknown }) {
    switch (msg.type) {
      case 'progress':
        this.set({ loaded: msg.loaded as number, total: msg.total as number });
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
        this.set({ status: 'ready', backend: msg.backend as 'webgpu' | 'wasm', voices });
        this.readyWaiters.splice(0).forEach((w) => w.resolve());
        break;
      }
      case 'error':
        this.fail(String(msg.message));
        break;
      case 'audio': {
        const p = this.pending.get(msg.id as number);
        if (!p) break;
        this.pending.delete(msg.id as number);
        const samples = msg.samples as Float32Array;
        const rate = msg.sampleRate as number;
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
        break;
      }
    }
  }

  generate(text: string, voice: string): Promise<GeneratedAudio> {
    if (!this.worker || this.state.status !== 'ready') return Promise.reject(new Error('Kokoro is not ready.'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ type: 'generate', id, text, voice });
    });
  }

  /** Drops queued (not yet started) generations, e.g. after the reader jumps elsewhere. */
  cancelQueued() {
    this.worker?.postMessage({ type: 'cancel' });
    // Requests the worker drops will never answer; reject them so callers can move on.
    this.pending.forEach((p) => p.reject(new Error('cancelled')));
    this.pending.clear();
  }
}

export const kokoro = new KokoroClient();
