import { lazy, Suspense } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/navigation/AppShell';
import { SettingsProvider } from './hooks/useSettings';
import { ToastProvider } from './components/common/Toast';
import { PwaBanner } from './components/common/PwaBanner';
import { ImportTray } from './components/library/ImportProgress';
import { TopLoadingBar } from './components/common/TopLoadingBar';
import { useLoadingTask } from './services/loading';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { RecentPage } from './pages/RecentPage';
import { Spinner } from './components/audio/icons';

const ReaderPage = lazy(() => import('./pages/ReaderPage'));
const ListenPage = lazy(() => import('./pages/ListenPage'));
const BookmarksPage = lazy(() => import('./pages/BookmarksPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotesPage = lazy(() => import('./pages/NotesPage'));
const SummariesPage = lazy(() => import('./pages/SummariesPage'));
const SummaryPage = lazy(() => import('./pages/SummaryPage'));

function Loading() {
  // Lazy page code is downloading (or loading from the offline cache).
  useLoadingTask('route', true);
  return (
    <div className="grid h-full place-items-center text-muted" role="status">
      <span className="flex items-center gap-2 text-sm">
        <Spinner /> Loading…
      </span>
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <ToastProvider>
        <PwaBanner />
        <TopLoadingBar />
        {/* Hash routing keeps deep links and refreshes working on GitHub Pages without a server. */}
        <HashRouter>
          <ImportTray />
          <AppShell>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/recent" element={<RecentPage />} />
                <Route path="/notes" element={<NotesPage />} />
                <Route path="/bookmarks" element={<BookmarksPage />} />
                <Route path="/summaries" element={<SummariesPage />} />
                <Route path="/summary/:id" element={<SummaryPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/read/:id" element={<ReaderPage />} />
                <Route path="/listen/:id" element={<ListenPage />} />
                <Route path="*" element={<HomePage />} />
              </Routes>
            </Suspense>
          </AppShell>
        </HashRouter>
      </ToastProvider>
    </SettingsProvider>
  );
}
