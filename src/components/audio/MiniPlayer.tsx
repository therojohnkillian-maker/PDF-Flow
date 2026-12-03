import { ChevronUp, Redo2, SkipBack, SkipForward, Undo2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { player } from '../../services/player/PlayerService';
import { useKokoro, usePlayer } from '../../hooks/useStores';
import type { NeuralState } from '../../services/tts/neuralClient';
import { useActiveNeural } from '../settings/NeuralVoices';
import { useSettings } from '../../hooks/useSettings';
import { Cover } from '../common/Cover';
import { PauseGlyph, PlayGlyph, Spinner } from './icons';
import { Popover } from './Popover';
import { SpeedControl } from './SpeedControl';
import { Scrubber } from './Scrubber';
import { SleepTimerControl } from './SleepTimer';
import { VoiceSwitcher } from './VoiceSwitcher';

export const playerHref = (bookId: string) => (bookId.startsWith('summary:') ? `/summary/${bookId.slice(8)}` : `/listen/${bookId}`);

export function statusLine(p: ReturnType<typeof usePlayer>, k: ReturnType<typeof useKokoro>, n?: NeuralState) {
  if (p.status === 'error') return p.error ?? 'Narration stopped';
  if (p.status === 'preparing' && n?.status === 'loading') return n.total ? `Downloading voice · ${Math.round(Math.min(1, n.loaded / n.total) * 100)}%` : 'Starting voice engine…';
  if (p.status === 'preparing' && k.status === 'loading') return k.total ? `Downloading voice model · ${Math.round((k.loaded / k.total) * 100)}%` : 'Starting voice engine…';
  if (p.status === 'preparing') return 'Preparing narration…';
  const engine = p.engine === 'kokoro' ? 'Kokoro' : p.engine === 'piper' ? 'Piper' : p.engine === 'kitten' ? 'Kitten' : p.engine === 'webspeech' ? 'Browser voice' : 'Ready';
  return `${engine} · ${p.speed}× · Sentence ${p.unitIndex + 1} of ${p.unitCount}`;
}

export function PlayButton({ size = 42 }: { size?: number }) {
  const p = usePlayer();
  const playing = p.status === 'playing';
  const busy = p.status === 'preparing';
  return (
    <button
      onClick={() => player.toggle()}
      aria-label={playing || busy ? 'Pause narration' : 'Play narration'}
      className="grid shrink-0 place-items-center rounded-full bg-primary text-onprimary shadow-sm transition-transform hover:scale-[1.03] active:scale-95"
      style={{ width: size, height: size }}
    >
      {busy ? <Spinner size={size * 0.4} /> : playing ? <PauseGlyph size={size * 0.38} /> : <PlayGlyph size={size * 0.38} />}
    </button>
  );
}

export function MiniPlayer() {
  const p = usePlayer();
  const k = useKokoro();
  const { settings, update } = useSettings();
  const n = useActiveNeural(settings.engine);
  if (!p.book) return null;
  const line = statusLine(p, k, n);

  return (
    <div className="border-t border-line bg-surface/95 backdrop-blur" role="region" aria-label="Audio player">
      {/* Phone layout */}
      <div className="flex items-center gap-3 px-3 py-2.5 md:hidden">
        <Link to={playerHref(p.book.id)} className="flex min-w-0 flex-1 items-center gap-3" aria-label="Open full player">
          <Cover book={p.book} size="xs" className="w-8" />
          <div className="min-w-0">
            <b className="block truncate text-[12.5px] font-semibold">{p.chapterTitle || p.book.title}</b>
            <span className={`block truncate text-[11px] ${p.status === 'error' ? 'text-danger' : 'text-muted'}`}>{line}</span>
          </div>
        </Link>
        <VoiceSwitcher variant="icon" />
        <button className="btn-icon" aria-label="Back 10 seconds" onClick={() => player.skip(-10)}>
          <Undo2 size={18} />
        </button>
        <PlayButton size={40} />
      </div>
      <Scrubber compact className="px-3 pb-1.5 md:hidden" />

      {/* Desktop & tablet layout */}
      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)] items-center gap-5 px-5 py-3 md:grid">
        <div className="flex min-w-0 items-center gap-3">
          <Cover book={p.book} size="xs" className="w-9" />
          <div className="min-w-0">
            <b className="block truncate text-[13px] font-semibold">{p.book.title}</b>
            <span className={`block truncate text-xs ${p.status === 'error' ? 'text-danger' : 'text-muted'}`} aria-live="polite">
              {line}
            </span>
          </div>
        </div>
        <div className="flex flex-col items-center gap-1">
          <div className="flex items-center gap-2">
            <button className="btn-icon" aria-label="Previous paragraph" onClick={() => player.prevParagraph()}>
              <SkipBack size={18} />
            </button>
            <button className="btn-icon" aria-label="Back 10 seconds" onClick={() => player.skip(-10)}>
              <Undo2 size={18} />
            </button>
            <PlayButton />
            <button className="btn-icon" aria-label="Forward 10 seconds" onClick={() => player.skip(10)}>
              <Redo2 size={18} />
            </button>
            <button className="btn-icon" aria-label="Next paragraph" onClick={() => player.nextParagraph()}>
              <SkipForward size={18} />
            </button>
          </div>
          <Scrubber className="w-full max-w-[460px]" />
        </div>
        <div className="flex items-center justify-end gap-2">
          <VoiceSwitcher />
          <Popover
            label="Speed and sleep timer"
            trigger={() => (
              <button className="rounded-full border border-line bg-bg px-3 py-1.5 text-xs font-semibold tabular-nums text-primary" aria-label={`Playback speed ${p.speed}×`}>
                {p.speed}×
              </button>
            )}
          >
            <SpeedControl speed={settings.speed} onChange={(s) => update({ speed: s })} />
            <div className="my-4 h-px bg-line" />
            <SleepTimerControl />
            <div className="my-4 h-px bg-line" />
            <label className="flex items-center gap-3 text-xs text-muted" htmlFor="vol">
              Volume
              <input id="vol" type="range" className="range" min={0} max={1} step={0.05} value={settings.volume} onChange={(e) => update({ volume: Number(e.target.value) })} />
            </label>
          </Popover>
          <Link to={playerHref(p.book.id)} className="btn-icon" aria-label="Open full player">
            <ChevronUp size={18} />
          </Link>
          <button className="btn-icon" aria-label="Close player" onClick={() => player.close()}>
            <X size={16} />
          </button>
        </div>
      </div>
    </div>
  );
}
