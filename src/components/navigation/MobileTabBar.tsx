import { MoreHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { MOBILE_PRIMARY, NAV_ITEMS } from './nav';

export function MobileTabBar() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const primary = NAV_ITEMS.filter((n) => MOBILE_PRIMARY.includes(n.to));
  const more = NAV_ITEMS.filter((n) => !MOBILE_PRIMARY.includes(n.to));
  const moreActive = more.some((n) => pathname.startsWith(n.to)) || pathname.startsWith('/summary/');
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      {open && (
        <div className="fixed inset-0 z-40" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" aria-hidden />
          <nav aria-label="More" className="absolute inset-x-0 bottom-0 rounded-t-3xl border-t border-line bg-surface px-4 pt-3 shadow-soft" style={{ paddingBottom: 'calc(5.5rem + env(safe-area-inset-bottom))' }} onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line" />
            {more.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] ${isActive ? 'bg-accent/40 font-semibold text-primary' : 'text-ink'}`}>
                <Icon size={19} strokeWidth={1.8} aria-hidden /> {label}
              </NavLink>
            ))}
          </nav>
        </div>
      )}
      <nav aria-label="Primary" className="safe-bottom relative z-50 flex justify-around border-t border-line bg-surface px-2 pt-2">
        {primary.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => `flex min-w-[56px] flex-col items-center gap-1 pb-2 text-[10.5px] ${isActive ? 'font-semibold text-primary' : 'text-muted'}`}>
            <Icon size={20} strokeWidth={1.7} aria-hidden />
            {label === 'My Library' ? 'Library' : label}
          </NavLink>
        ))}
        <button aria-expanded={open} aria-label="More sections" onClick={() => setOpen((o) => !o)} className={`flex min-w-[56px] flex-col items-center gap-1 pb-2 text-[10.5px] ${moreActive || open ? 'font-semibold text-primary' : 'text-muted'}`}>
          <MoreHorizontal size={20} strokeWidth={1.7} aria-hidden />
          More
        </button>
      </nav>
    </>
  );
}
