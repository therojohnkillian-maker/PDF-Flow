import { NavLink } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { Logo, LogoMark } from '../common/Logo';
import { NAV_ITEMS } from './nav';
import { useKokoro, useLibrary } from '../../hooks/useStores';
import { storage } from '../../services/storage/db';
import { formatBytes } from '../../utils/format';

export function Sidebar({ compact = false }: { compact?: boolean }) {
  const books = useLibrary();
  const k = useKokoro();
  const [bytes, setBytes] = useState(0);
  useEffect(() => {
    storage.documentBytes().then(setBytes).catch(() => undefined);
  }, [books]);

  return (
    <aside className={`flex h-full flex-col gap-7 border-r border-line bg-sidebar ${compact ? 'w-[72px] items-center px-2 py-6' : 'w-[232px] px-4 py-6'}`}>
      {compact ? <LogoMark className="h-8 w-8" /> : <Logo />}
      <nav aria-label="Primary" className="flex w-full flex-col gap-0.5">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            title={compact ? label : undefined}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-[10px] text-sm font-medium transition-colors ${compact ? 'justify-center p-2.5' : 'px-2.5 py-2'} ${isActive ? 'bg-surface text-primary shadow-sm' : 'text-ink hover:bg-surface/60'}`
            }
          >
            <Icon size={18} strokeWidth={1.8} aria-hidden />
            {compact ? <span className="sr-only">{label}</span> : label}
            {!compact && to === '/library' && books && <span className="ml-auto text-xs text-muted">{books.length}</span>}
          </NavLink>
        ))}
      </nav>
      {!compact && (
        <div className="mt-auto rounded-xl2 border border-line bg-surface p-3.5 text-xs leading-relaxed text-muted">
          <b className="mb-1 block text-[13px] text-ink">Stored on this device</b>
          {books?.length ?? 0} {books?.length === 1 ? 'book' : 'books'} · {formatBytes(bytes)}
          <div className="mt-2.5">
            Voice:{' '}
            {k.status === 'ready' ? `Kokoro ready (${k.backend === 'webgpu' ? 'WebGPU' : 'WebAssembly'})` : k.status === 'loading' ? 'Kokoro downloading…' : k.status === 'error' ? 'Kokoro unavailable' : 'Kokoro loads on first play'}
          </div>
        </div>
      )}
    </aside>
  );
}
