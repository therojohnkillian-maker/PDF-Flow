import { NavLink } from 'react-router-dom';
import { NAV_ITEMS } from './nav';

export function MobileTabBar() {
  return (
    <nav aria-label="Primary" className="safe-bottom flex justify-around border-t border-line bg-surface px-2 pt-2">
      {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => `flex min-w-[56px] flex-col items-center gap-1 pb-2 text-[10.5px] ${isActive ? 'font-semibold text-primary' : 'text-muted'}`}>
          <Icon size={20} strokeWidth={1.7} aria-hidden />
          {label === 'My Library' ? 'Library' : label}
        </NavLink>
      ))}
    </nav>
  );
}
