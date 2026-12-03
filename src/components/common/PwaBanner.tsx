import { RefreshCw, WifiOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { APP_VERSION, applyUpdate, dismissUpdate, takeUpdatedFrom, usePwa } from '../../services/pwa/pwa';
import { useToast } from './Toast';
import { kokoro } from '../../services/tts/kokoroClient';

/** Tells the user when a new version is ready, when the app becomes available offline, and when they go offline. */
export function PwaBanner() {
  const pwa = usePwa();
  const toast = useToast();
  const [offlineDismissed, setOfflineDismissed] = useState(false);
  const announced = useRef(false);
  const wasReady = useRef(pwa.offlineReady);

  useEffect(() => {
    // If Kokoro took the page down last time, say so once at launch.
    const notice = kokoro.getState().notice;
    if (notice) toast(notice, 'info');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (takeUpdatedFrom()) toast(`PageFlow updated to version ${APP_VERSION}.`, 'success');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Announce once, the first time the app finishes caching itself.
    if (pwa.offlineReady && !wasReady.current && !announced.current) {
      announced.current = true;
      toast('PageFlow is ready to use offline.', 'success');
    }
    wasReady.current = pwa.offlineReady;
  }, [pwa.offlineReady, toast]);

  useEffect(() => {
    if (pwa.online) {
      setOfflineDismissed(false);
      return;
    }
    // The notice is brief so it never sits over the reader's controls.
    const t = setTimeout(() => setOfflineDismissed(true), 6000);
    return () => clearTimeout(t);
  }, [pwa.online]);

  if (pwa.needRefresh) {
    return (
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-[55] flex justify-center px-4 md:bottom-6">
        <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl2 border border-line bg-surface px-4 py-3 text-sm shadow-soft">
          <RefreshCw size={16} className="shrink-0 text-primary" aria-hidden />
          <span className="flex-1 leading-snug">A new version of PageFlow is ready.</span>
          <button className="btn-primary h-8 px-3 text-[13px]" onClick={applyUpdate}>
            Reload
          </button>
          <button className="text-muted hover:text-ink" aria-label="Later" onClick={dismissUpdate}>
            <X size={16} />
          </button>
        </div>
      </div>
    );
  }

  if (!pwa.online && !offlineDismissed) {
    return (
      <div role="status" className="pointer-events-none fixed inset-x-0 top-3 z-[55] flex justify-center px-4">
        <div className="pointer-events-auto flex max-w-md items-center gap-3 rounded-full border border-line bg-surface py-2 pl-4 pr-2 text-[13px] shadow-soft">
          <WifiOff size={15} className="shrink-0 text-muted" aria-hidden />
          <span className="leading-snug">You're offline. Your library and downloaded voices still work.</span>
          <button className="btn-icon h-7 w-7 text-muted" aria-label="Dismiss" onClick={() => setOfflineDismissed(true)}>
            <X size={14} />
          </button>
        </div>
      </div>
    );
  }
  return null;
}
