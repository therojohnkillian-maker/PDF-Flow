import { Check, Download, Mic } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { VoiceInfo } from '../../types';
import { useSettings } from '../../hooks/useSettings';
import { useKokoro, usePlayer } from '../../hooks/useStores';
import { kokoro, kokoroPlan } from '../../services/tts/kokoroClient';
import { listWebVoices, webSpeechSupported } from '../../services/tts/webSpeech';
import { ProgressBar } from '../common/ProgressBar';
import { Popover } from './Popover';
import { isNeuralId, KITTEN_VOICES, PIPER_VOICES } from '../../services/tts/neuralClient';
import { NeuralSwitcherPanel } from '../settings/NeuralVoices';
import { Spinner } from './icons';

function useWebVoices() {
  const [voices, setVoices] = useState<VoiceInfo[]>([]);
  useEffect(() => {
    listWebVoices().then(setVoices);
  }, []);
  return voices;
}

/** "af_heart" → "Heart" when the model's voice list hasn't loaded yet. */
const prettyKokoroId = (id: string) => id.replace(/^[a-z]{2}_/, '').replace(/^\w/, (c) => c.toUpperCase());

export function useCurrentVoiceName() {
  const { settings } = useSettings();
  const k = useKokoro();
  const p = usePlayer();
  const web = useWebVoices();
  const engine = p.engine ?? (settings.engine === 'webspeech' ? 'webspeech' : isNeuralId(settings.engine) ? settings.engine : 'kokoro');
  if (engine === 'piper') return PIPER_VOICES.find((v) => v.id === settings.piperVoice)?.name ?? 'Piper';
  if (engine === 'kitten') return KITTEN_VOICES.find((v) => v.id === settings.kittenVoice)?.name ?? 'Kitten';
  if (engine === 'kokoro') return k.voices.find((v) => v.id === settings.kokoroVoice)?.name ?? prettyKokoroId(settings.kokoroVoice);
  return web.find((v) => v.id === settings.webVoiceURI)?.name ?? web[0]?.name ?? 'Browser voice';
}

/** Voice list for switching voices mid-listen. Choosing a voice re-speaks the current sentence in it. */
export function VoiceSwitcherPanel() {
  const { settings, update } = useSettings();
  const k = useKokoro();
  const p = usePlayer();
  const web = useWebVoices();
  const [gender, setGender] = useState<'all' | 'Female' | 'Male'>('all');
  const usingKokoro = settings.engine === 'auto' || settings.engine === 'kokoro';
  const neuralChoice = isNeuralId(settings.engine) ? settings.engine : null;
  const voices = usingKokoro ? k.voices : web;
  const list = useMemo(() => voices.filter((v) => gender === 'all' || v.gender === gender), [voices, gender]);
  const selected = usingKokoro ? settings.kokoroVoice : settings.webVoiceURI || web[0]?.id;
  const fellBack = (usingKokoro || !!neuralChoice) && p.engine === 'webspeech';
  const engines = [
    { id: 'kokoro', label: 'Kokoro', on: usingKokoro, pick: () => update({ engine: 'auto' }) },
    { id: 'piper', label: 'Piper', on: neuralChoice === 'piper', pick: () => update({ engine: 'piper' }) },
    { id: 'kitten', label: 'Kitten', on: neuralChoice === 'kitten', pick: () => update({ engine: 'kitten' }) },
    { id: 'webspeech', label: 'Browser', on: settings.engine === 'webspeech', pick: () => update({ engine: 'webspeech' }), disabled: !webSpeechSupported() },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <span className="text-xs font-semibold text-muted">Voice engine</span>
        <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Narration engine">
          {engines.map((e) => (
            <button key={e.id} role="radio" aria-checked={e.on} disabled={e.disabled} onClick={e.pick} className={`rounded-full border px-1 py-1.5 text-[11.5px] font-semibold disabled:opacity-50 ${e.on ? 'border-primary bg-primary text-white' : 'border-line bg-bg text-ink'}`}>
              {e.label}
            </button>
          ))}
        </div>
      </div>
      {fellBack && <p className="text-[11.5px] leading-snug text-muted">{neuralChoice ? (neuralChoice === 'piper' ? 'Piper' : 'Kitten') : 'Kokoro'} couldn't start, so your browser's voice is speaking. Pick a browser voice, or try again from Settings.</p>}

      {neuralChoice ? (
        <NeuralSwitcherPanel id={neuralChoice} />
      ) : usingKokoro && k.status !== 'ready' ? (
        <div className="flex flex-col gap-2.5 text-[12.5px] leading-snug text-muted">
          {k.status === 'loading' ? (
            <>
              <span className="flex items-center gap-2">
                <Spinner size={13} /> Downloading Kokoro voices…
              </span>
              <ProgressBar value={k.total ? k.loaded / k.total : 0.02} label="Model download" />
            </>
          ) : (
            <>
              <span>{k.notice ?? (k.status === 'error' ? `Kokoro is unavailable: ${k.error}` : `Kokoro's voices appear once the voice model has loaded (${kokoroPlan(settings.kokoroDevice).sizeMB ? `about ${kokoroPlan(settings.kokoroDevice).sizeMB} MB` : 'one-time download'}).`)}</span>
              <button className="btn-soft self-start" onClick={() => kokoro.init(settings.kokoroDevice, { force: true }).catch(() => undefined)}>
                <Download size={14} /> {k.status === 'error' ? 'Try again' : 'Load voices'}
              </button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Voice gender">
            {(['all', 'Female', 'Male'] as const).map((g) => (
              <button key={g} role="radio" aria-checked={gender === g} className="chip px-2.5 py-1" onClick={() => setGender(g)}>
                {g === 'all' ? 'All' : g}
              </button>
            ))}
          </div>
          <ul className="-mx-2 max-h-[260px] overflow-y-auto scrollbar-thin" role="radiogroup" aria-label="Voices">
            {list.length === 0 && <li className="px-2 py-2 text-xs text-muted">{voices.length ? 'No voices match. Most browsers do not report gender, so try All.' : 'No English voices found on this device.'}</li>}
            {list.map((v) => {
              const on = v.id === selected;
              return (
                <li key={v.id}>
                  <button role="radio" aria-checked={on} onClick={() => update(usingKokoro ? { kokoroVoice: v.id } : { webVoiceURI: v.id })} className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] ${on ? 'bg-accent/45' : 'hover:bg-bg'}`}>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${on ? 'font-semibold text-primary' : 'font-medium'}`}>{v.name}</span>
                      <span className="block truncate text-[11.5px] text-muted">
                        {v.gender !== 'Unknown' ? `${v.gender} · ` : ''}
                        {v.accent}
                      </span>
                    </span>
                    {on && <Check size={15} className="shrink-0 text-primary" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="text-[11px] leading-snug text-muted">{p.status === 'playing' || p.status === 'preparing' ? 'The current sentence restarts in the voice you pick.' : 'The new voice is used when you press play.'}</p>
        </>
      )}
    </div>
  );
}

export function VoiceSwitcher({ variant = 'pill', side = 'top', align = 'right' }: { variant?: 'pill' | 'button' | 'icon'; side?: 'top' | 'bottom'; align?: 'left' | 'right' }) {
  const name = useCurrentVoiceName();
  return (
    <Popover
      label="Change voice"
      side={side}
      align={align}
      trigger={() =>
        variant === 'icon' ? (
          <button className="btn-icon" aria-label={`Voice: ${name}. Change voice`}>
            <Mic size={18} aria-hidden />
          </button>
        ) : variant === 'pill' ? (
          <button className="flex max-w-[150px] items-center gap-1.5 rounded-full border border-line bg-bg px-3 py-1.5 text-xs font-semibold text-primary" aria-label={`Voice: ${name}. Change voice`}>
            <Mic size={13} aria-hidden /> <span className="truncate">{name}</span>
          </button>
        ) : (
          <button className="btn-ghost" aria-label={`Voice: ${name}. Change voice`}>
            <Mic size={15} aria-hidden /> <span className="max-w-[120px] truncate">{name}</span>
          </button>
        )
      }
    >
      <VoiceSwitcherPanel />
    </Popover>
  );
}
