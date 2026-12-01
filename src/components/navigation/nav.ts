import { Bookmark, Clock3, Home, Library, Settings } from 'lucide-react';

export const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/library', label: 'My Library', icon: Library, end: false },
  { to: '/recent', label: 'Recent', icon: Clock3, end: false },
  { to: '/bookmarks', label: 'Bookmarks', icon: Bookmark, end: false },
  { to: '/settings', label: 'Settings', icon: Settings, end: false },
] as const;
