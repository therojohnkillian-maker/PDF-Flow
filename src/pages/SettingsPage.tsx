import { useEffect, useState, type ReactNode } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { useKokoro, useLibrary } from '../hooks/useStores';
import { TypographyControls } from '../components/reader/TypographyPanel';
import { VoicePicker, EngineStatus } from '../components/settings/VoicePicker';
import { SpeedControl } from '../components/audio/SpeedControl';
import { ConfirmDialog } from '../components/common/Dialog';
import { FormatTag } from '../components/library/BookCard';
import { storage, modelCacheBytes, engineCacheBytes, clearEngineCache, type CachedEngine } from '../services/storage/db';
import { useNeural } from '../components/settings/NeuralVoices';
import { kokoro } from '../services/tts/kokoroClient';
import { neural } from '../services/tts/neuralClient';
import { player } from '../services/player/PlayerService';
import { formatBytes } from '../utils/format';
import { useToast } from '../components/common/Toast';
import type { BookMeta } from '../types';
import { APP_VERSION, applyUpdate, checkForUpdate, isIOS, promptInstall, usePwa } from '../services/pwa/pwa';

function Panel({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="card flex flex-col gap-5 p-5 sm:p-6">
      <h2 id={id} className="flex flex-wrap items-baseline justify-between gap-2 text-[15px] font-semibold">
        {title}
        {note && <span className="text-xs font-medium text-muted">{note}</span>}
      </h2>
      {children}
    </section>
  );
}

export default function SettingsPage() {
  const { settings, update } = useSettings();
  const books = useLibrary();
  const k = useKokoro();
  const toast = useToast();
  const [docBytes, setDocBytes] = useState(0);
  const [modelBytes, setModelBytes] = useState(0);
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [confirm, setConfirm] = useState<null | 'all' | CachedEngine | BookMeta>(null);
  const [engineBytes, setEngineBytes] = useState<Record<CachedEngine, number>>({ kokoro: 0, piper: 0, kitten: 0 });
  const piperStatus = useNeural('piper').status;
  const kittenStatus = useNeural('kitten').status;
  const [storeTick, setStoreTick] = useState(0);

  useEffect(() => {
    storage.documentBytes().then(setDocBytes);
    modelCacheBytes().then(setModelBytes);
    engineCacheBytes().then(setEngineBytes);
    navigator.storage?.estimate?.().then((e) => setQuota({ usage: e.usage ?? 0, quota: e.quota ?? 0 })).catch(() => undefined);
  }, [books, k.status, piperStatus, kittenStatus, storeTick]);

  const sorted = [...(books ?? [])].sort((a, b) => b.size - a.size);

  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-6 px-5 py-8 md:px-10 md:py-10">
      <h1 className="font-serif text-[30px] font-medium text-primary md:text-[34px]">Settings</h1>

      <Panel id="s-you" title="You">
        <label className="flex flex-col gap-2 text-[13px] sm:flex-row sm:items-center sm:justify-between">
          <span className="font-medium">Name for your greeting</span>
          <input value={settings.userName} onChange={(e) => update({ userName: e.target.value.slice(0, 40) })} placeholder="Optional" className="rounded-full border border-line bg-bg px-4 py-2 text-sm sm:w-64" />
        </label>
      </Panel>

      <Panel id="s-read" title="Reading" note="Changes apply immediately">
        <TypographyControls />
      </Panel>

      <Panel id="s-voice" title="Narration" note="Choose a voice engine. If one can't start, your browser's voice takes over">
        <EngineStatus />
        <VoicePicker />
        <div className="h-px bg-line" />
        <SpeedControl speed={settings.speed} onChange={(s) => update({ speed: s })} />
        <label className="flex items-center justify-between gap-3 text-[13px]">
          <span className="font-medium">Scroll to follow narration</span>
          <input type="checkbox" checked={settings.autoScroll} onChange={(e) => update({ autoScroll: e.target.checked })} className="h-4 w-4 accent-[rgb(var(--primary))]" />
        </label>
        <label className="flex items-center justify-between gap-3 text-[13px]">
          <span className="font-medium">Continue to the next chapter automatically</span>
          <input type="checkbox" checked={settings.continuousPlayback} onChange={(e) => update({ continuousPlayback: e.target.checked })} className="h-4 w-4 accent-[rgb(var(--primary))]" />
        </label>
      </Panel>

      <OfflinePanel modelBytes={modelBytes} />

      <AboutPanel />

      <Panel id="s-store" title="Storage" note="Books and the voice model are stored separately">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-line bg-bg p-4">
            <b className="block font-serif text-[22px] font-medium tabular-nums">
              {books?.length ?? 0} {books?.length === 1 ? 'book' : 'books'}
            </b>
            <span className="text-xs text-muted">Documents on this device · about {formatBytes(docBytes)}</span>
          </div>
          <div className="rounded-xl border border-line bg-bg p-4">
            <b className="block font-serif text-[22px] font-medium tabular-nums">{formatBytes(modelBytes)}</b>
            <span className="text-xs text-muted">Voice models · browser cache</span>
          </div>
        </div>
        {quota && quota.quota > 0 && (
          <p className="text-xs text-muted">
            This site is using {formatBytes(quota.usage)} of the {formatBytes(quota.quota)} your browser allows.
          </p>
        )}
        {sorted.length > 0 && (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {sorted.map((b) => (
              <li key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-[13.5px]">
                <span className="min-w-0 flex-1 truncate">{b.title}</span>
                <FormatTag format={b.format} />
                <span className="w-16 text-right text-xs tabular-nums text-muted">{formatBytes(b.size)}</span>
                <button className="btn-icon h-8 w-8 text-muted" aria-label={`Delete ${b.title}`} onClick={() => setConfirm(b)}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {modelBytes > 0 && (
          <ul className="divide-y divide-line rounded-xl border border-line" aria-label="Voice models saved on this device">
            {(['kokoro', 'piper', 'kitten'] as const)
              .filter((e) => engineBytes[e] > 0)
              .map((e) => (
                <li key={e} className="flex items-center gap-3 px-4 py-2.5 text-[13.5px]" data-model-row={e}>
                  <span className="min-w-0 flex-1 truncate">{e === 'kokoro' ? 'Kokoro voice model' : e === 'piper' ? 'Piper voices' : 'Kitten voice model'}</span>
                  <span className="w-16 text-right text-xs tabular-nums text-muted">{formatBytes(engineBytes[e])}</span>
                  <button className="btn-icon h-8 w-8 text-muted" aria-label={`Remove ${e === 'kokoro' ? 'Kokoro' : e === 'piper' ? 'Piper' : 'Kitten'} from this device`} onClick={() => setConfirm(e)}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn border border-danger/30 text-danger hover:bg-danger/5" onClick={() => setConfirm('all')}>
            Clear application data
          </button>
        </div>
        <p className="text-xs leading-relaxed text-muted">Clearing application data removes books, bookmarks, highlights, positions and preferences. It does not remove the voice model or the offline copy of the app. Nothing is ever uploaded: your books stay in this browser.</p>
      </Panel>

      <ConfirmDialog
        open={confirm !== null}
        danger
        title={confirm === 'all' ? 'Clear all application data?' : isEngine(confirm) ? `Remove ${engineName(confirm)} from this device?` : `Delete “${(confirm as BookMeta | null)?.title ?? ''}”?`}
        confirmLabel={confirm === 'all' ? 'Clear everything' : isEngine(confirm) ? 'Remove' : 'Delete book'}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm === 'all') {
            player.close();
            await storage.clearAll();
            try {
              localStorage.removeItem('pageflow:settings');
            } catch {
              /* ignore */
            }
            toast('All application data was cleared.');
          } else if (isEngine(confirm)) {
            // Free it from memory first, then delete its saved files.
            if (confirm === 'kokoro') kokoro.unload();
            else neural[confirm].unload();
            await clearEngineCache(confirm);
            setStoreTick((t) => t + 1);
            toast(`${engineName(confirm)} removed. It will download again the next time you use it.`);
          } else if (confirm) {
            if (player.getState().book?.id === confirm.id) player.close();
            await storage.deleteBook(confirm.id);
          }
          setConfirm(null);
        }}
      >
        {confirm === 'all' ? 'Every book, bookmark, highlight and preference on this device will be removed. This cannot be undone.' : isEngine(confirm) ? `The ${engineName(confirm)} files will be deleted from this device. Your books are not affected.` : 'The book, its bookmarks, highlights and position will be removed from this device.'}
      </ConfirmDialog>
    </div>
  );
}

const isEngine = (c: unknown): c is CachedEngine => c === 'kokoro' || c === 'piper' || c === 'kitten';
const engineName = (e: CachedEngine) => (e === 'kokoro' ? 'Kokoro' : e === 'piper' ? 'Piper' : 'Kitten');

function OfflinePanel({ modelBytes }: { modelBytes: number }) {
  const pwa = usePwa();
  const toast = useToast();
  const ios = isIOS();
  const appStatus = !pwa.supported
    ? 'This browser can\'t store the app for offline use.'
    : pwa.offlineReady
      ? 'Ready. PageFlow opens without a connection.'
      : 'Preparing. Keep this page open for a moment while the app saves itself.';
  return (
    <Panel id="s-offline" title="Offline use" note={pwa.online ? 'You are online' : 'You are offline'}>
      <ul className="flex flex-col gap-3 text-[13px]">
        <OfflineRow ok={pwa.offlineReady} label="App" detail={appStatus} />
        <OfflineRow ok label="Your books, notes and progress" detail="Always stored on this device." />
        <OfflineRow
          ok={modelBytes > 0}
          label="Kokoro AI voice"
          detail={modelBytes > 0 ? 'Downloaded. Narration works offline.' : 'Not downloaded yet. Play something with Kokoro once while online to save it for offline use.'}
        />
        <OfflineRow ok={null} label="Browser voices" detail="Depends on your device. Some browser voices need a connection." />
      </ul>
      {!pwa.installed && (pwa.canInstall || ios) && (
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-bg p-4 text-[13px] sm:flex-row sm:items-center sm:justify-between">
          <span className="leading-relaxed text-muted">
            {pwa.canInstall ? 'Install PageFlow to open it from your home screen or dock like an app.' : 'To install on iPhone or iPad, tap Share in Safari, then Add to Home Screen.'}
          </span>
          {pwa.canInstall && (
            <button className="btn-primary shrink-0" onClick={() => promptInstall().then((ok) => ok && toast('PageFlow installed.', 'success'))}>
              <Download size={15} /> Install app
            </button>
          )}
        </div>
      )}
    </Panel>
  );
}

function OfflineRow({ ok, label, detail }: { ok: boolean | null; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden
        className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${ok === null ? 'bg-line' : ok ? 'bg-primary' : 'border border-muted'}`}
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="leading-relaxed text-muted">{detail}</span>
      </span>
    </li>
  );
}

function AboutPanel() {
  const pwa = usePwa();
  const status = pwa.needRefresh
    ? 'A new version is ready.'
    : pwa.checking
      ? 'Checking for updates…'
      : pwa.lastChecked
        ? `Up to date · checked ${new Date(pwa.lastChecked).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
        : pwa.online
          ? 'Updates are checked when you open the app and every 30 minutes.'
          : "You're offline. Updates are checked when you're back online.";
  return (
    <Panel id="s-about" title="About">
      <div className="flex flex-col gap-3 text-[13px] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-0.5">
          <span>
            PageFlow <b className="font-semibold" data-app-version>{APP_VERSION}</b>
          </span>
          <span className="text-muted" data-update-status>
            {status}
          </span>
        </div>
        {pwa.needRefresh ? (
          <button className="btn-primary shrink-0" onClick={applyUpdate}>
            Update now
          </button>
        ) : (
          <button className="btn-soft shrink-0" disabled={pwa.checking || !pwa.online || !pwa.supported} onClick={() => void checkForUpdate()}>
            Check for updates
          </button>
        )}
      </div>
    </Panel>
  );
}

