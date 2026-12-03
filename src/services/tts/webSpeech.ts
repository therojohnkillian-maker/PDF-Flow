import type { VoiceInfo } from '../../types';

/** Browser speech (Web Speech API): the fallback engine. Voice quality depends on the device. */

export const webSpeechSupported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

const ACCENT_NAMES: Record<string, string> = {
  'en-US': 'American English',
  'en-GB': 'British English',
  'en-AU': 'Australian English',
  'en-IN': 'Indian English',
  'en-IE': 'Irish English',
  'en-ZA': 'South African English',
  'en-CA': 'Canadian English',
  'en-NZ': 'New Zealand English',
};

function guessGender(name: string): VoiceInfo['gender'] {
  // Only label gender when the platform's voice name says so; never guess from a person's name.
  if (/\bfemale\b/i.test(name)) return 'Female';
  if (/\bmale\b/i.test(name)) return 'Male';
  return 'Unknown';
}

export function loadWebVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!webSpeechSupported()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
}

export async function listWebVoices(): Promise<VoiceInfo[]> {
  const voices = await loadWebVoices();
  // iPhone, iPad and Mac name their natural neural voices "Premium" or "Enhanced" (downloaded in system settings).
  const tier = (n: string) => (/premium/i.test(n) ? 2 : /enhanced/i.test(n) ? 1 : 0);
  return voices
    .filter((v) => v.lang.toLowerCase().startsWith('en'))
    .map((v) => ({
      id: v.voiceURI,
      name: v.name.replace(/\s*\(.*?\)\s*/g, ' ').trim() || v.name,
      accent: ACCENT_NAMES[v.lang.replace('_', '-')] ?? v.lang,
      gender: guessGender(v.name),
      engine: 'webspeech' as const,
      grade: tier(v.name) === 2 ? 'Premium' : tier(v.name) === 1 ? 'Enhanced' : v.localService ? 'On device' : 'Online',
      _tier: tier(v.name),
    }))
    .sort((a, b) => b._tier - a._tier)
    .map(({ _tier, ...v }) => v);
}

/** Speak one chunk. Resolves when it finishes, rejects if interrupted. */
export function speakWeb(text: string, opts: { voiceURI?: string; rate: number; volume: number }): { done: Promise<void>; cancel: () => void } {
  let cancelled = false;
  const utter = new SpeechSynthesisUtterance(text);
  const voice = speechSynthesis.getVoices().find((v) => v.voiceURI === opts.voiceURI);
  if (voice) {
    utter.voice = voice;
    utter.lang = voice.lang;
  } else utter.lang = 'en-US';
  utter.rate = Math.min(Math.max(opts.rate, 0.1), 3);
  utter.volume = opts.volume;
  const done = new Promise<void>((resolve, reject) => {
    utter.onend = () => (cancelled ? reject(new Error('cancelled')) : resolve());
    utter.onerror = (e) => (cancelled || e.error === 'interrupted' || e.error === 'canceled' ? reject(new Error('cancelled')) : reject(new Error(`Browser speech failed: ${e.error}`)));
  });
  speechSynthesis.speak(utter);
  return {
    done,
    cancel: () => {
      cancelled = true;
      speechSynthesis.cancel();
    },
  };
}
