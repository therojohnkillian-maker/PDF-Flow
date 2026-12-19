/**
 * The narration engine shared by the whole app (reader, mini-player, full player).
 *
 * Text is spoken sentence by sentence. Each sentence is one narration unit, which gives exact
 * sentence-level highlighting. With Kokoro, Piper or Kitten, upcoming sentences are generated in a Web
 * Worker and queued while the current one plays. Speed uses the audio element's playbackRate (pitch preserved),
 * so changes take effect immediately. The Web Speech API is the fallback engine.
 */
import type { BookContent, BookMeta, Loc, Settings } from '../../types';
import { DEFAULT_SETTINGS } from '../../types';
import { storage } from '../storage/db';
import { kokoro, type GeneratedAudio } from '../tts/kokoroClient';
import { ENGINE_INFO, isNeuralId, kitten, neural, piper } from '../tts/neuralClient';
import { keepOnly } from '../tts/engines';
import { speakWeb, webSpeechSupported } from '../tts/webSpeech';

export type PlayerStatus = 'idle' | 'preparing' | 'playing' | 'paused' | 'ended' | 'error';
export type ActiveEngine = 'kokoro' | 'webspeech' | 'piper' | 'kitten';

/** Engines that generate audio clips which play in the audio element (everything but browser speech). */
const playsClips = (e: ActiveEngine | undefined) => e === 'kokoro' || e === 'piper' || e === 'kitten';

export interface PlayerState {
  book?: Pick<BookMeta, 'id' | 'title' | 'author' | 'coverUrl' | 'format'>;
  chapter: number;
  block: number;
  sentence: number;
  chapterTitle: string;
  chapterCount: number;
  status: PlayerStatus;
  engine?: ActiveEngine;
  speed: number;
  volume: number;
  /** Seconds of narration (at 1×) before the current point in this chapter. */
  elapsed: number;
  /** Estimated seconds of narration (at 1×) in this chapter. */
  total: number;
  unitIndex: number;
  unitCount: number;
  sleepEndsAt?: number;
  error?: string;
  notice?: string;
  /** With a notice that Kokoro can't keep up here: the faster engine to offer (one tap switches to it). */
  fasterEngine?: 'piper' | 'kitten';
}

interface Unit {
  block: number;
  sentence: number;
  text: string;
}

const CHARS_PER_SECOND = 14.5;
const PREFETCH = 3;
/** Below this speed (seconds of speech per second of work), Kokoro can't keep up even with sentences prepared ahead. */
const SLOW_KOKORO = 0.9;
/** Set once the "Kokoro is slower than real time" notice has been shown on this device, so it's shown only once. */
const SLOW_HINT_KEY = 'pageflow:slowKokoroHint';
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAACABAAZGF0YQAAAAA=';

const estimate = (text: string) => Math.max(0.6, text.length / CHARS_PER_SECOND);
const unitKey = (c: number, b: number, s: number) => `${c}:${b}:${s}`;
/** Sentences to prepare ahead while PageFlow is in the background (the screen is locked or another app is open). */
const BACKGROUND_PREFETCH = 12;
/** First sentences of the next chapter to prepare before the current chapter ends. */
const NEXT_CHAPTER_PREFETCH = 3;
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * A copy of a 16-bit PCM WAV clip that starts `offset` seconds in (all PageFlow clips are written by
 * encodeWav, with a 44-byte header). Returns a blob: URL.
 */
async function trimWav(url: string, offset: number): Promise<string> {
  const buf = await (await fetch(url)).arrayBuffer();
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(36) !== 'data') throw new Error('unexpected WAV layout');
  const channels = v.getUint16(22, true);
  const rate = v.getUint32(24, true);
  const frame = channels * (v.getUint16(34, true) / 8);
  const start = 44 + Math.floor(offset * rate) * frame;
  if (start >= buf.byteLength - frame) throw new Error('offset past the end');
  const data = buf.byteLength - start;
  const out = new Uint8Array(44 + data);
  out.set(new Uint8Array(buf, 0, 44), 0);
  out.set(new Uint8Array(buf, start, data), 44);
  const ov = new DataView(out.buffer);
  ov.setUint32(4, 36 + data, true);
  ov.setUint32(40, data, true);
  return URL.createObjectURL(new Blob([out], { type: 'audio/wav' }));
}

/** One second of silence as a data: URL (8 kHz, about 21 KB), kept distinct from the blob: URLs of real sentences. */
function silentDataUrl(): string {
  const rate = 8000;
  const bytes = new Uint8Array(44 + rate * 2);
  const v = new DataView(bytes.buffer);
  const str = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + rate * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, rate * 2, true);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

class PlayerService {
  private state: PlayerState = {
    chapter: 0,
    block: 0,
    sentence: 0,
    chapterTitle: '',
    chapterCount: 0,
    status: 'idle',
    speed: 1,
    volume: 1,
    elapsed: 0,
    total: 0,
    unitIndex: 0,
    unitCount: 0,
  };
  private listeners = new Set<() => void>();
  private settings: Settings = DEFAULT_SETTINGS;
  private content?: BookContent;
  private units: Unit[] = [];
  private durations = new Map<string, number>();
  private cache = new Map<string, Promise<GeneratedAudio>>();
  private audio: HTMLAudioElement | null = null;
  private token = 0;
  private webHandle: { cancel: () => void } | null = null;
  private sleepTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Background playback. iOS keeps a web app (and its voice worker) running in the background only while
   * audio is actually playing, so between sentences the audio element must never stop. When the next
   * sentence isn't ready, it plays a short silent clip on a loop until it is.
   */
  private keepAliveOn = false;
  private keepAliveUrl: string | null = null;
  /** Sentences whose audio has finished generating (so they can start at once). */
  private readyKeys = new Set<string>();
  /**
   * Set just before PageFlow itself pauses the element or swaps its clip (which fires a pause event),
   * and cleared once audio is playing again. A pause event while it's clear came from outside.
   */
  private ownPausePending = false;
  private backgroundSetUp = false;
  private lastPositionAt = 0;
  /**
   * When narration starts partway into a sentence, the clip is a trimmed copy that starts at that point;
   * clipBase is how many seconds were trimmed off, so positions stay right.
   */
  private clipBase = 0;
  /** Sentences skipped in a row because the voice couldn't read them (stops a broken engine skipping forever). */
  private skipStreak = 0;
  private trimmedUrl: string | null = null;
  /** Seconds of generated audio and of matching estimates, for paceRatio(). */
  private paceReal = 0;
  private paceEst = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private unlocked = false;
  private pendingOffset = 0;

  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private set(patch: Partial<PlayerState>) {
    // A new notice replaces the old one together with its button.
    if ('notice' in patch && !('fasterEngine' in patch)) patch = { ...patch, fasterEngine: undefined };
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  configure(settings: Settings) {
    const voiceChanged =
      settings.kokoroVoice !== this.settings.kokoroVoice ||
      settings.webVoiceURI !== this.settings.webVoiceURI ||
      settings.piperVoice !== this.settings.piperVoice ||
      settings.kittenVoice !== this.settings.kittenVoice;
    const engineChanged = settings.engine !== this.settings.engine;
    this.settings = settings;
    if (settings.speed !== this.state.speed) this.applySpeed(settings.speed);
    if (settings.volume !== this.state.volume) {
      this.set({ volume: settings.volume });
      if (this.audio) this.audio.volume = settings.volume;
    }
    if ((voiceChanged || engineChanged) && this.state.book) {
      this.clearCache();
      if (engineChanged) this.set({ engine: undefined });
      if (this.state.status === 'playing' || this.state.status === 'preparing') {
        // Re-speak the current sentence in the new voice, keeping the listener's place.
        this.restartCurrent();
      } else {
        // Paused: drop the old voice's audio so Play starts in the new voice.
        this.stopAudio();
      }
    }
  }

  // ---------- Loading ----------

  async load(book: BookMeta, content: BookContent, start: Loc, opts: { autoplay?: boolean; offset?: number } = {}) {
    if (this.state.book?.id === book.id && this.content) {
      this.jump(start, opts.autoplay ?? this.isActive());
      return;
    }
    this.token++;
    this.stopAudio();
    this.clearCache();
    this.durations.clear();
    this.units = [];
    this.content = content;
    this.pendingOffset = opts.offset ?? 0;
    this.set({
      book: { id: book.id, title: book.title, author: book.author, coverUrl: book.coverUrl, format: book.format },
      chapterCount: content.chapters.length,
      status: 'paused',
      error: undefined,
      notice: undefined,
    });
    this.setLocation(start);
    this.updateMediaSession();
    if (opts.autoplay) await this.play();
  }

  close() {
    this.stopAudio();
    this.clearCache();
    this.content = undefined;
    this.units = [];
    this.clearSleep();
    this.set({ book: undefined, status: 'idle', unitCount: 0, unitIndex: 0 });
  }

  private isActive() {
    return this.state.status === 'playing' || this.state.status === 'preparing';
  }

  private setLocation(loc: Loc) {
    if (!this.content) return;
    const prevChapter = this.state.chapter;
    const chapter = Math.min(Math.max(loc.chapter, 0), this.content.chapters.length - 1);
    const ch = this.content.chapters[chapter];
    if (chapter !== this.state.chapter || !this.units.length) {
      this.units = [];
      ch.blocks.forEach((b, bi) => b.sentences.forEach((s, si) => this.units.push({ block: bi, sentence: si, text: s })));
    }
    let idx = this.units.findIndex((u) => u.block === loc.block && u.sentence === loc.sentence);
    if (idx < 0) idx = this.units.findIndex((u) => u.block >= loc.block);
    if (idx < 0) idx = 0;
    const unit = this.units[idx];
    this.set({
      chapter,
      chapterTitle: ch.title,
      block: unit?.block ?? 0,
      sentence: unit?.sentence ?? 0,
      unitIndex: idx,
      unitCount: this.units.length,
      total: this.units.reduce((n, u) => n + this.durationOf(chapter, u), 0),
      elapsed: this.elapsedBefore(idx),
    });
    // The lock screen shows the chapter title.
    if (chapter !== prevChapter && this.state.book) this.updateMediaSession();
    this.scheduleSave();
  }

  private durationOf(chapter: number, u: Unit) {
    return this.durations.get(unitKey(chapter, u.block, u.sentence)) ?? estimate(u.text) * this.paceRatio();
  }
  /**
   * How long this voice actually takes compared with the rough estimate, from sentences already generated.
   * Makes skips and the progress bar land closer to the right place for sentences not generated yet.
   */
  private paceRatio() {
    return this.paceEst > 2 ? Math.min(3, Math.max(0.33, this.paceReal / this.paceEst)) : 1;
  }
  private elapsedBefore(idx: number) {
    let n = 0;
    for (let i = 0; i < idx; i++) n += this.durationOf(this.state.chapter, this.units[i]);
    return n;
  }

  // ---------- Transport ----------

  /** Must be called from a user gesture the first time (iOS Safari audio unlock). */
  private unlock() {
    if (this.unlocked) return;
    const el = this.el();
    el.src = SILENT_WAV;
    el.play().then(() => {
      this.ownPause();
      el.pause();
    }).catch(() => undefined);
    this.unlocked = true;
  }

  private el(): HTMLAudioElement {
    if (!this.audio) {
      const a = new Audio();
      a.preload = 'auto';
      (a as HTMLAudioElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean }).preservesPitch = true;
      (a as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
      a.addEventListener('ended', () => {
        if (!this.keepAliveOn) this.onUnitEnded();
      });
      a.addEventListener('timeupdate', () => {
        // Checked even while silence loops (no sentence ends then), so the sleep timer stops on time.
        if (this.checkSleep()) return;
        if (this.keepAliveOn) return;
        if (playsClips(this.state.engine) && this.state.status === 'playing') {
          this.set({ elapsed: this.elapsedBefore(this.state.unitIndex) + this.clipBase + a.currentTime });
          if (performance.now() - this.lastPositionAt > 5000) this.updatePositionState();
        }
      });
      // Paused by something else: a phone call, Siri, another app's audio, headphones unplugged.
      a.addEventListener('playing', () => {
        this.ownPausePending = false;
      });
      a.addEventListener('pause', () => {
        if (a.ended || this.ownPausePending || !playsClips(this.state.engine)) return;
        if (this.state.status !== 'playing' && this.state.status !== 'preparing') return;
        this.keepAliveOn = false;
        a.loop = false;
        this.token++;
        this.set({ status: 'paused' });
        this.setMediaPlaying(false);
        this.scheduleSave(true);
      });
      this.audio = a;
    }
    return this.audio;
  }

  async play() {
    if (!this.content || !this.units.length) return;
    this.unlock();
    this.setUpBackground();
    if (this.state.status === 'ended') this.jump({ chapter: 0, block: 0, sentence: 0 }, false);
    const token = ++this.token;
    this.set({ status: 'preparing', error: undefined });
    const engine = await this.ensureEngine();
    if (token !== this.token) return;
    if (!engine) return;
    const resumeOffset = this.pendingOffset;
    this.pendingOffset = 0;
    if (playsClips(engine)) {
      const el = this.el();
      // Resume a paused sentence in place rather than regenerating it.
      if (el.src.startsWith('blob:') && el.dataset.key === this.currentKey() && el.currentTime > 0 && !el.ended) {
        el.playbackRate = this.state.speed;
        el.volume = this.state.volume;
        try {
          await el.play();
          this.set({ status: 'playing' });
          this.setMediaPlaying(true);
          this.prefetch();
          return;
        } catch {
          /* fall through and reload */
        }
      }
      await this.playClip(token, resumeOffset);
    } else {
      this.playWeb(token);
    }
  }

  pause() {
    this.token++;
    this.ownPause();
    this.keepAliveOn = false;
    if (this.audio) this.audio.loop = false;
    if (playsClips(this.state.engine)) this.audio?.pause();
    if (this.state.engine === 'webspeech') {
      this.webHandle?.cancel();
      this.webHandle = null;
    }
    if (this.state.book) this.set({ status: 'paused' });
    this.setMediaPlaying(false);
    this.scheduleSave(true);
  }

  toggle() {
    if (this.isActive()) this.pause();
    else void this.play();
  }

  /** Jump to a sentence. Keeps playing if narration was active. */
  jump(loc: Loc, keepPlaying = this.isActive()) {
    this.token++;
    // Continuing (e.g. next/previous from the lock screen): swap to silence instead of resetting the
    // audio element, so iOS keeps PageFlow running while the new sentence is prepared.
    // This includes a jump while the previous one is still being prepared (two quick skips), when the
    // element is already playing silence.
    if (keepPlaying && playsClips(this.state.engine) && this.audio && (this.keepAliveOn || !this.audio.paused)) this.startKeepAlive();
    else this.stopAudio();
    this.cancelQueued();
    this.dropStalePromises();
    this.setLocation(loc);
    if (keepPlaying) void this.play();
    else if (this.state.book) this.set({ status: 'paused' });
  }

  nextSentence() {
    this.step(1);
  }
  prevSentence() {
    this.step(-1);
  }
  private step(delta: number) {
    const idx = this.state.unitIndex + delta;
    if (idx >= 0 && idx < this.units.length) {
      const u = this.units[idx];
      this.jump({ chapter: this.state.chapter, block: u.block, sentence: u.sentence });
    } else if (idx >= this.units.length) this.nextChapter();
    else if (idx < 0 && this.state.chapter > 0) this.goToChapter(this.state.chapter - 1, true);
  }

  nextParagraph() {
    const cur = this.state.block;
    const u = this.units.find((x) => x.block > cur);
    if (u) this.jump({ chapter: this.state.chapter, block: u.block, sentence: 0 });
    else this.nextChapter();
  }
  prevParagraph() {
    const cur = this.state.block;
    // Within the first sentence of a paragraph, go to the previous paragraph; otherwise restart this one.
    const target = this.state.sentence > 0 ? cur : cur - 1;
    if (target < 0) {
      if (this.state.chapter > 0) this.goToChapter(this.state.chapter - 1, true);
      return;
    }
    const u = this.units.find((x) => x.block >= target);
    if (u) this.jump({ chapter: this.state.chapter, block: u.block, sentence: 0 });
  }

  goToChapter(chapter: number, atEnd = false) {
    if (!this.content || chapter < 0 || chapter >= this.content.chapters.length) return;
    const blocks = this.content.chapters[chapter].blocks;
    if (atEnd && blocks.length) {
      const lb = blocks.length - 1;
      this.jump({ chapter, block: lb, sentence: 0 });
    } else this.jump({ chapter, block: 0, sentence: 0 });
  }
  nextChapter() {
    if (this.content && this.state.chapter < this.content.chapters.length - 1) this.goToChapter(this.state.chapter + 1);
  }

  /** Rewind or fast-forward by seconds, crossing sentence boundaries when needed. */
  skip(seconds: number) {
    if (!this.units.length) return;
    if (playsClips(this.state.engine) && this.audio && this.audio.src.startsWith('blob:')) {
      const el = this.audio;
      const t = el.currentTime + seconds;
      const dur = isFinite(el.duration) ? el.duration : this.durationOf(this.state.chapter, this.units[this.state.unitIndex]);
      if (t >= 0 && t < dur) {
        el.currentTime = t;
        this.set({ elapsed: this.elapsedBefore(this.state.unitIndex) + this.clipBase + t });
        return;
      }
    }
    // Walk across sentences using known or estimated durations.
    const playingClip = playsClips(this.state.engine) && this.audio && this.audio.src.startsWith('blob:');
    // While the previous skip is still being prepared, count from where it was heading.
    const offsetNow = playingClip ? this.clipBase + this.audio!.currentTime : this.pendingOffset;
    const target = this.elapsedBefore(this.state.unitIndex) + offsetNow + seconds;
    // Past the end of the chapter: into the next one. Before its start: the end of the previous one.
    if (this.content && target >= this.state.total && this.state.chapter < this.content.chapters.length - 1) {
      this.goToChapter(this.state.chapter + 1);
      return;
    }
    if (target < 0 && seconds < 0 && offsetNow + this.elapsedBefore(this.state.unitIndex) < 1 && this.state.chapter > 0) {
      this.goToChapter(this.state.chapter - 1, true);
      return;
    }
    this.seekSeconds(Math.max(0, Math.min(target, this.state.total - 0.1)));
  }

  /** Seek to a fraction (0..1) of the current chapter. */
  seekFraction(f: number) {
    this.seekSeconds(Math.max(0, Math.min(1, f)) * this.state.total);
  }

  private seekSeconds(target: number) {
    let acc = 0;
    for (let i = 0; i < this.units.length; i++) {
      const d = this.durationOf(this.state.chapter, this.units[i]);
      if (acc + d > target || i === this.units.length - 1) {
        const u = this.units[i];
        // Keep playing through the jump: no pause, and the audio element isn't reset (in the background
        // a reset can make iOS suspend PageFlow). play() picks up the offset into the sentence.
        this.pendingOffset = playsClips(this.state.engine) ? Math.max(0, target - acc) : 0;
        this.jump({ chapter: this.state.chapter, block: u.block, sentence: u.sentence });
        return;
      }
      acc += d;
    }
  }

  setSpeed(speed: number) {
    this.applySpeed(speed);
  }

  private applySpeed(speed: number) {
    const s = Math.min(3, Math.max(0.5, Math.round(speed * 100) / 100));
    this.set({ speed: s });
    if (this.audio) this.audio.playbackRate = s;
    // Browser speech cannot change rate mid-utterance, so restart the sentence at the new rate.
    if (this.state.engine === 'webspeech' && this.state.status === 'playing') this.restartCurrent();
  }

  setSleepTimer(minutes: number | null) {
    this.clearSleep();
    if (!minutes) {
      this.set({ sleepEndsAt: undefined });
      return;
    }
    const ms = minutes * 60_000;
    // Timers can be delayed or frozen in the background, so the end time is also checked on every
    // sentence and audio update; this timeout is only a backup.
    this.sleepTimer = setTimeout(() => this.checkSleep(), ms);
    this.set({ sleepEndsAt: Date.now() + ms });
  }
  private checkSleep() {
    const end = this.state.sleepEndsAt;
    if (!end || Date.now() < end) return false;
    this.clearSleep();
    this.pause();
    this.set({ sleepEndsAt: undefined, notice: 'Sleep timer ended. Narration paused.' });
    return true;
  }
  private clearSleep() {
    if (this.sleepTimer) clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
  }

  dismissNotice() {
    this.set({ notice: undefined, fasterEngine: undefined });
  }

  /**
   * Narration had to wait for a sentence. When Kokoro is the reason (slower than real time on this device),
   * say so once and offer Piper, which is several times faster on the same hardware.
   */
  private maybeSuggestFaster() {
    if (this.state.engine !== 'kokoro' || isHidden()) return;
    const speed = kokoro.getState().speed;
    if (speed === undefined || speed >= SLOW_KOKORO) return;
    try {
      if (localStorage.getItem(SLOW_HINT_KEY)) return;
      localStorage.setItem(SLOW_HINT_KEY, '1');
    } catch {
      return; // storage unavailable: don't risk showing it on every sentence
    }
    this.set({
      notice: `Kokoro is slower than real time on this device (${speed.toFixed(1)}×), so narration pauses while sentences are prepared. Piper is several times faster here and downloads once (63 MB).`,
      fasterEngine: 'piper',
    });
  }

  // ---------- Engines ----------

  private async ensureEngine(): Promise<ActiveEngine | null> {
    const choice = this.settings.engine;
    if (this.state.engine === 'kokoro' && kokoro.getState().status === 'ready') return 'kokoro';
    if (this.state.engine === 'piper' && piper.getState().status === 'ready' && piper.getState().loadedVoice === this.settings.piperVoice) return 'piper';
    if (this.state.engine === 'kitten' && kitten.getState().status === 'ready') return 'kitten';
    if (this.state.engine === 'webspeech' && choice !== 'kokoro' && !isNeuralId(choice)) return 'webspeech';
    if (choice === 'webspeech') {
      if (!webSpeechSupported()) return this.fail('Browser speech is not available in this browser. Choose Kokoro in Settings.');
      this.set({ engine: 'webspeech' });
      return 'webspeech';
    }
    if (isNeuralId(choice)) {
      // Piper or Kitten: only one voice model in memory at a time.
      keepOnly(choice);
      const client = neural[choice];
      const name = ENGINE_INFO[choice].name;
      try {
        if (client.getState().status !== 'ready') this.set({ notice: `Preparing the ${name} voice. The first time it downloads (${ENGINE_INFO[choice].size}); after that it loads from this device.` });
        await client.init(choice === 'piper' ? this.settings.piperVoice : '');
        this.set({ engine: choice, notice: undefined });
        return choice;
      } catch (e) {
        if ((e as Error).message === 'unloaded') return null;
        if (isHidden()) return this.pauseInBackground(`${name} stopped while PageFlow was in the background`);
        if (webSpeechSupported()) {
          this.set({ engine: 'webspeech', notice: `${name} could not start (${(e as Error).message}). Using your browser's voice instead.` });
          return 'webspeech';
        }
        return this.fail(`${name} could not start: ${(e as Error).message}`);
      }
    }
    keepOnly('kokoro');
    try {
      if (kokoro.getState().status !== 'ready') this.set({ notice: 'Preparing the Kokoro voice model. The first download takes a minute; after that it loads from cache.' });
      await kokoro.init(this.settings.kokoroDevice);
      this.set({ engine: 'kokoro', notice: undefined });
      return 'kokoro';
    } catch (e) {
      if (isHidden()) return this.pauseInBackground('Kokoro stopped while PageFlow was in the background');
      if (choice === 'auto' && webSpeechSupported()) {
        this.set({ engine: 'webspeech', notice: `Kokoro could not start (${(e as Error).message}). Using your browser's voice instead.` });
        return 'webspeech';
      }
      return this.fail(`Kokoro could not start: ${(e as Error).message}`);
    }
  }

  private fail(message: string): null {
    if (this.keepAliveOn) this.stopKeepAlive();
    this.set({ status: 'error', error: message });
    this.setMediaPlaying(false);
    return null;
  }

  private stopKeepAlive() {
    this.keepAliveOn = false;
    this.ownPause();
    if (this.audio) {
      this.audio.loop = false;
      this.audio.pause();
    }
  }

  /** Browser voices usually stop when the screen locks, so don't fall back to them in the background. */
  private pauseInBackground(why: string): null {
    this.stopKeepAlive();
    this.set({ status: 'paused', notice: `${why}. Open PageFlow and press play to continue.` });
    this.setMediaPlaying(false);
    this.scheduleSave(true);
    return null;
  }

  private currentKey() {
    return unitKey(this.state.chapter, this.state.block, this.state.sentence);
  }

  private getAudio(chapter: number, u: Unit): Promise<GeneratedAudio> {
    const key = unitKey(chapter, u.block, u.sentence);
    let p = this.cache.get(key);
    if (!p) {
      const e = this.state.engine;
      p =
        e === 'piper'
          ? piper.generate(u.text, this.settings.piperVoice)
          : e === 'kitten'
            ? kitten.generate(u.text, this.settings.kittenVoice)
            : kokoro.generate(u.text, this.settings.kokoroVoice);
      p.then(
        (a) => {
          if (!this.durations.has(key)) {
            this.paceReal += a.duration;
            this.paceEst += estimate(u.text);
          }
          this.durations.set(key, a.duration);
          if (this.cache.get(key) === p) this.readyKeys.add(key);
        },
        () => {
          this.cache.delete(key);
          this.readyKeys.delete(key);
        },
      );
      this.cache.set(key, p);
      this.trimCache();
    }
    return p;
  }

  private prefetch() {
    const start = this.state.unitIndex + 1;
    // On devices that generate speech slower than real time (phones on WebAssembly), prepare further ahead
    // so pauses between sentences are rarer.
    const e = this.state.engine;
    const speed = e === 'piper' ? piper.getState().speed : e === 'kitten' ? kitten.getState().speed : kokoro.getState().speed;
    let depth = speed !== undefined && speed < 1.5 ? 8 : PREFETCH;
    // In the background, prepare further ahead so a slow moment never leaves a gap.
    if (isHidden()) depth = Math.max(depth, BACKGROUND_PREFETCH);
    for (let i = start; i < Math.min(start + depth, this.units.length); i++) void this.getAudio(this.state.chapter, this.units[i]).catch(() => undefined);
    // Near the end of the chapter, start on the next chapter's first sentences, so narration carries on
    // into it without a gap.
    if (this.content && this.settings.continuousPlayback && start + depth >= this.units.length) {
      const next = this.state.chapter + 1;
      if (next < this.content.chapters.length) {
        for (const u of this.unitsOf(next).slice(0, NEXT_CHAPTER_PREFETCH)) void this.getAudio(next, u).catch(() => undefined);
      }
    }
  }

  private unitsOf(chapter: number): Unit[] {
    const out: Unit[] = [];
    this.content?.chapters[chapter]?.blocks.forEach((b, bi) => b.sentences.forEach((s, si) => out.push({ block: bi, sentence: si, text: s })));
    return out;
  }

  /** Loop a short silent clip on the same (already unlocked) audio element until the next sentence is ready. */
  private startKeepAlive() {
    const el = this.el();
    if (!this.keepAliveUrl) this.keepAliveUrl = silentDataUrl();
    if (this.keepAliveOn && el.src === this.keepAliveUrl && !el.paused) return; // already running
    this.ownPause();
    this.keepAliveOn = true;
    el.loop = true;
    el.src = this.keepAliveUrl;
    delete el.dataset.key;
    el.playbackRate = 1;
    void el.play().catch(() => undefined);
  }

  /** Mark the next pause event as PageFlow's own (pausing, or swapping the clip). */
  private ownPause() {
    this.ownPausePending = true;
  }

  private async playClip(token: number, offset = 0): Promise<void> {
    const u = this.units[this.state.unitIndex];
    if (!u) return;
    let audio: GeneratedAudio;
    // Narration is continuing but this sentence isn't ready yet: keep the audio element playing (silence)
    // so iOS doesn't suspend PageFlow while it's generated.
    const waiting = !this.readyKeys.has(this.currentKey()) && this.state.status === 'playing';
    if (!this.readyKeys.has(this.currentKey()) && (this.keepAliveOn || this.state.status === 'playing') && this.unlocked) this.startKeepAlive();
    if (waiting) this.maybeSuggestFaster();
    // Only show "Preparing" when the next sentence is genuinely not ready. Prefetched sentences resolve at
    // once, and flipping the status for a few milliseconds made the play button flash a spinner.
    const showBusy = this.state.status === 'playing' ? setTimeout(() => {
      if (token === this.token) this.set({ status: 'preparing' });
    }, 400) : (this.set({ status: 'preparing' }), undefined);
    try {
      audio = await this.getAudio(this.state.chapter, u);
    } catch (e) {
      clearTimeout(showBusy);
      if (token !== this.token) return;
      if ((e as Error).message === 'cancelled') {
        this.cache.delete(this.currentKey());
        return this.playClip(token, offset);
      }
      // The engine was switched while this sentence was generating; the new engine takes over.
      if ((e as Error).message === 'unloaded') return;
      // The engine is fine but couldn't read this one sentence: skip it rather than stopping narration
      // (in the background, stopping would end the session).
      if (this.engineReady() && this.skipStreak < 3) {
        this.skipStreak++;
        this.set({ status: 'playing', notice: "Skipped a sentence the voice couldn't read." });
        this.onUnitEnded();
        return;
      }
      this.fail(`Narration failed: ${(e as Error).message}`);
      return;
    }
    this.skipStreak = 0;
    clearTimeout(showBusy);
    if (token !== this.token) return;
    // Starting partway into the sentence (after a skip or a resume): play a trimmed copy that starts at
    // that point. The silent clip (if running) keeps playing meanwhile. Muting or seeking before playing
    // would leave the element silent or paused for a moment, and in the background iOS then ends the
    // session ("Not Playing") and suspends PageFlow.
    let src = audio.url;
    let base = 0;
    if (offset > 0.05 && offset < audio.duration - 0.05) {
      const trimmed = await trimWav(audio.url, offset).catch(() => null);
      if (token !== this.token) {
        if (trimmed) URL.revokeObjectURL(trimmed);
        return;
      }
      if (trimmed) {
        src = trimmed;
        base = offset;
      }
    }
    const el = this.el();
    this.ownPause();
    this.keepAliveOn = false;
    el.loop = false;
    if (this.trimmedUrl && this.trimmedUrl !== src) URL.revokeObjectURL(this.trimmedUrl);
    this.trimmedUrl = base > 0 ? src : null;
    this.clipBase = base;
    el.src = src;
    el.dataset.key = this.currentKey();
    el.playbackRate = this.state.speed;
    el.volume = this.state.volume;
    try {
      await el.play();
    } catch (e) {
      if (token !== this.token) return;
      // Autoplay was blocked (no recent tap). Wait for the user to press play.
      this.set({ status: 'paused', notice: 'Tap play to start narration.' });
      return;
    }
    if (token !== this.token) return;
    el.playbackRate = this.state.speed; // some browsers reset rate on src change
    this.set({ status: 'playing', total: this.units.reduce((n, x) => n + this.durationOf(this.state.chapter, x), 0) });
    this.setMediaPlaying(true);
    this.updatePositionState();
    this.prefetch();
  }

  private playWeb(token: number) {
    const u = this.units[this.state.unitIndex];
    if (!u) return;
    this.webHandle?.cancel();
    const handle = speakWeb(u.text, { voiceURI: this.settings.webVoiceURI, rate: this.state.speed, volume: this.state.volume });
    this.webHandle = handle;
    this.set({ status: 'playing', elapsed: this.elapsedBefore(this.state.unitIndex) });
    this.setMediaPlaying(true);
    handle.done.then(
      () => {
        if (token === this.token) this.onUnitEnded();
      },
      (err: Error) => {
        if (token !== this.token || err.message === 'cancelled') return;
        this.fail(err.message);
      },
    );
  }

  private onUnitEnded() {
    if (this.state.status !== 'playing') return;
    if (this.checkSleep()) return;
    const next = this.state.unitIndex + 1;
    const token = ++this.token;
    if (next < this.units.length) {
      const u = this.units[next];
      this.setLocation({ chapter: this.state.chapter, block: u.block, sentence: u.sentence });
      if (playsClips(this.state.engine)) void this.playClip(token);
      else this.playWeb(token);
      return;
    }
    // End of chapter
    if (this.content && this.settings.continuousPlayback && this.state.chapter < this.content.chapters.length - 1) {
      const finished = this.state.chapter;
      this.setLocation({ chapter: this.state.chapter + 1, block: 0, sentence: 0 });
      // Free the finished chapter's audio but keep the next chapter's sentences that are already prepared.
      this.dropChapter(finished);
      if (playsClips(this.state.engine)) void this.playClip(token);
      else this.playWeb(token);
    } else {
      const atBookEnd = !this.content || this.state.chapter >= this.content.chapters.length - 1;
      this.set({ status: atBookEnd ? 'ended' : 'paused', notice: atBookEnd ? 'You reached the end of the book.' : 'End of chapter.' });
      this.setMediaPlaying(false);
    }
  }

  private restartCurrent() {
    const loc = { chapter: this.state.chapter, block: this.state.block, sentence: this.state.sentence };
    this.jump(loc, true);
  }

  private stopAudio() {
    this.keepAliveOn = false;
    this.ownPause();
    if (this.audio) {
      this.audio.loop = false;
      this.audio.pause();
      this.audio.removeAttribute('src');
      delete this.audio.dataset.key;
      this.audio.load();
    }
    this.webHandle?.cancel();
    this.webHandle = null;
  }

  private dropStalePromises() {
    // Pending (unresolved) generations were rejected by cancelQueued; resolved ones stay reusable.
    for (const [key, p] of this.cache) {
      let settled = false;
      p.then(
        () => (settled = true),
        () => (settled = true),
      );
      queueMicrotask(() => {
        if (!settled) {
          this.cache.delete(key);
          this.readyKeys.delete(key);
        }
      });
    }
  }

  private trimCache() {
    if (this.cache.size <= 24) return;
    const keys = [...this.cache.keys()];
    for (const key of keys.slice(0, this.cache.size - 24)) {
      if (key === this.currentKey()) continue;
      this.cache.get(key)?.then((a) => URL.revokeObjectURL(a.url), () => undefined);
      this.cache.delete(key);
      this.readyKeys.delete(key);
    }
  }

  /** Is the active clip engine loaded and answering? */
  private engineReady() {
    const e = this.state.engine;
    if (e === 'piper') return piper.getState().status === 'ready';
    if (e === 'kitten') return kitten.getState().status === 'ready';
    if (e === 'kokoro') return kokoro.getState().status === 'ready';
    return false;
  }

  /** Drop queued generations in every engine (only the active one has any). */
  private cancelQueued() {
    kokoro.cancelQueued();
    piper.cancelQueued();
    kitten.cancelQueued();
  }

  private clearCache() {
    this.cancelQueued();
    this.cache.forEach((p) => p.then((a) => URL.revokeObjectURL(a.url), () => undefined));
    this.cache.clear();
    this.readyKeys.clear();
  }

  /** Free one chapter's audio (after it finished), keeping everything else that is prepared or queued. */
  private dropChapter(chapter: number) {
    const prefix = `${chapter}:`;
    for (const [key, p] of [...this.cache]) {
      if (!key.startsWith(prefix)) continue;
      p.then((a) => URL.revokeObjectURL(a.url), () => undefined);
      this.cache.delete(key);
      this.readyKeys.delete(key);
    }
  }

  // ---------- Persistence ----------

  private scheduleSave(immediate = false) {
    if (!this.state.book) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    const run = () => void this.savePosition();
    if (immediate) run();
    else this.saveTimer = setTimeout(run, 1200);
  }

  private async savePosition() {
    const book = this.state.book;
    if (!book || !this.content) return;
    const prev = await storage.getPosition(book.id);
    const block = this.content.chapters[this.state.chapter]?.blocks[this.state.block];
    await storage.savePosition({
      ...(prev ?? {}),
      bookId: book.id,
      chapter: this.state.chapter,
      block: this.state.block,
      sentence: this.state.sentence,
      pdfPage: block?.page ?? prev?.pdfPage,
      audioOffset: this.audio && playsClips(this.state.engine) ? this.clipBase + this.audio.currentTime : 0,
      updatedAt: Date.now(),
    });
    await storage.updateBook(book.id, { progress: this.bookProgress(), lastOpenedAt: Date.now(), lastMode: 'listen' });
  }

  private bookProgress() {
    if (!this.content) return 0;
    let before = 0;
    let total = 0;
    this.content.chapters.forEach((c, ci) =>
      c.blocks.forEach((b, bi) => {
        const n = b.sentences.length;
        total += n;
        if (ci < this.state.chapter || (ci === this.state.chapter && bi < this.state.block)) before += n;
        else if (ci === this.state.chapter && bi === this.state.block) before += this.state.sentence;
      }),
    );
    return total ? before / total : 0;
  }

  // ---------- Media Session (lock screen / headphones) ----------

  private updateMediaSession() {
    const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
    if (!ms || !this.state.book) return;
    try {
      ms.metadata = new MediaMetadata({
        title: this.state.chapterTitle || this.state.book.title,
        artist: this.state.book.author,
        album: this.state.book.title,
        artwork: this.state.book.coverUrl ? [{ src: this.state.book.coverUrl, sizes: '360x540', type: 'image/jpeg' }] : [],
      });
      ms.setActionHandler('play', () => void this.play());
      ms.setActionHandler('pause', () => this.pause());
      ms.setActionHandler('previoustrack', () => this.prevParagraph());
      ms.setActionHandler('nexttrack', () => this.nextParagraph());
      ms.setActionHandler('seekbackward', (d) => this.skip(-(d?.seekOffset || 10)));
      ms.setActionHandler('seekforward', (d) => this.skip(d?.seekOffset || 10));
      try {
        ms.setActionHandler('seekto', (d) => {
          if (typeof d?.seekTime === 'number' && this.state.total > 0) this.seekFraction(d.seekTime / this.state.total);
        });
      } catch {
        /* older browsers */
      }
    } catch {
      /* optional */
    }
  }
  private setMediaPlaying(playing: boolean) {
    const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
    if (ms) ms.playbackState = playing ? 'playing' : 'paused';
    this.updatePositionState();
  }

  /** Lock-screen progress for the current chapter (estimated where sentences aren't generated yet). */
  private updatePositionState() {
    this.lastPositionAt = performance.now();
    const ms = (navigator as Navigator & { mediaSession?: MediaSession }).mediaSession;
    if (!ms?.setPositionState) return;
    const duration = Math.max(1, this.state.total || 1);
    const position = Math.min(Math.max(0, this.state.elapsed || 0), duration);
    const playbackRate = this.state.speed > 0 ? this.state.speed : 1;
    try {
      ms.setPositionState({ duration, position, playbackRate });
    } catch {
      /* optional */
    }
  }

  /**
   * Once, on the first play: ask iOS to treat PageFlow as media playback (keeps playing with the silent
   * switch on and in the background, iOS 16.4+), and save the position whenever PageFlow is hidden,
   * because iOS may close a backgrounded web app.
   */
  private setUpBackground() {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session && session.type !== 'playback') {
      try {
        session.type = 'playback';
      } catch {
        /* not supported */
      }
    }
    if (this.backgroundSetUp || typeof document === 'undefined') return;
    this.backgroundSetUp = true;
    document.addEventListener('visibilitychange', () => {
      if (isHidden()) {
        this.scheduleSave(true);
        if (this.isActive() && playsClips(this.state.engine)) this.prefetch();
      }
    });
    window.addEventListener('pagehide', () => this.scheduleSave(true));
  }
}

export const player = new PlayerService();
