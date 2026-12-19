import { X } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { MobileTabBar } from './MobileTabBar';
import { MiniPlayer } from '../audio/MiniPlayer';
import { usePlayer } from '../../hooks/useStores';
import { player } from '../../services/player/PlayerService';
import { useSettings } from '../../hooks/useSettings';
import { ENGINE_INFO } from '../../services/tts/neuralClient';

function PlayerNotice() {
  const { notice, fasterEngine } = usePlayer();
  const { update } = useSettings();
  if (!notice) return null;
  return (
    <div role="status" className="flex items-start gap-3 border-t border-line bg-accent/40 px-4 py-2 text-[12.5px] text-ink">
      <span className="flex-1 leading-snug">{notice}</span>
      {fasterEngine && (
        <button
          className="shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] font-medium text-onprimary hover:opacity-90"
          data-faster-engine={fasterEngine}
          onClick={() => {
            player.dismissNotice();
            update({ engine: fasterEngine });
          }}
        >
          Use {ENGINE_INFO[fasterEngine].name}
        </button>
      )}
      <button aria-label="Dismiss" onClick={() => player.dismissNotice()} className="text-muted hover:text-ink">
        <X size={15} />
      </button>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const immersive = pathname.startsWith('/read/');
  const onListen = pathname.startsWith('/listen/');

  if (immersive) {
    return (
      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1">{children}</div>
        <PlayerNotice />
        <MiniPlayer />
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
        Skip to content
      </a>
      <div className="hidden h-full lg:block">
        <Sidebar />
      </div>
      <div className="hidden h-full md:block lg:hidden">
        <Sidebar compact />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {/* relative: keeps absolutely positioned children (e.g. the hidden file input) inside this scroll area */}
        <main id="main" className="safe-top relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain scrollbar-thin">
          {children}
        </main>
        <PlayerNotice />
        {!onListen && <MiniPlayer />}
        <div className="md:hidden">
          <MobileTabBar />
        </div>
      </div>
    </div>
  );
}
