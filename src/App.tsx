import { lazy, Suspense } from 'react';
import { HashRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/navigation/AppShell';
import { SettingsProvider } from './hooks/useSettings';
import { ToastProvider } from './components/common/Toast';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { RecentPage } from './pages/RecentPage';
import { Spinner } from './components/audio/icons';

const ReaderPage = lazy(() => import('./pages/ReaderPage'));
const ListenPage = lazy(() => import('./pages/ListenPage'));
const BookmarksPage = lazy(() => import('./pages/BookmarksPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));

function Loading() {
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
        {/* Hash routing keeps deep links and refreshes working on GitHub Pages without a server. */}
        <HashRouter>
          <AppShell>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/recent" element={<RecentPage />} />
                <Route path="/bookmarks" element={<BookmarksPage />} />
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
