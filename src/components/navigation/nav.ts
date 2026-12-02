import { Bookmark, Clock3, Home, Library, Settings, Sparkles, StickyNote } from 'lucide-react';

export const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/library', label: 'My Library', icon: Library, end: false },
  { to: '/recent', label: 'Recent', icon: Clock3, end: false },
  { to: '/notes', label: 'Notes', icon: StickyNote, end: false },
  { to: '/bookmarks', label: 'Bookmarks', icon: Bookmark, end: false },
  { to: '/summaries', label: 'Summaries', icon: Sparkles, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
] as const;

/** The phone tab bar shows the first four of these; the rest live under More. */
export const MOBILE_PRIMARY = ['/', '/library', '/notes', '/bookmarks'];
