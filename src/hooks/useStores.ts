import { useEffect, useState, useSyncExternalStore } from 'react';
import { player } from '../services/player/PlayerService';
import { kokoro } from '../services/tts/kokoroClient';
import { onLibraryChange, storage } from '../services/storage/db';
import type { BookMeta, Bookmark, Highlight, Note } from '../types';

export function usePlayer() {
  return useSyncExternalStore(player.subscribe, player.getState);
}

export function useKokoro() {
  return useSyncExternalStore(kokoro.subscribe, kokoro.getState);
}

export function useLibrary() {
  const [books, setBooks] = useState<BookMeta[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      storage
        .listBooks()
        .then((b) => alive && setBooks(b))
        .catch(() => alive && setBooks([]));
    load();
    const off = onLibraryChange(load);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return books;
}

export function useBookmarks(bookId?: string) {
  const [items, setItems] = useState<Bookmark[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => storage.listBookmarks(bookId).then((b) => alive && setItems(b));
    load();
    const off = onLibraryChange(load);
    return () => {
      alive = false;
      off();
    };
  }, [bookId]);
  return items;
}

export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener('change', on);
    on();
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return match;
}

export function useNotes(bookId?: string) {
  const [items, setItems] = useState<Note[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => storage.listNotes(bookId).then((n) => alive && setItems(n));
    load();
    const off = onLibraryChange(load);
    return () => {
      alive = false;
      off();
    };
  }, [bookId]);
  return items;
}

export function useHighlights(bookId?: string) {
  const [items, setItems] = useState<Highlight[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => storage.listHighlights(bookId).then((h) => alive && setItems(h));
    load();
    const off = onLibraryChange(load);
    return () => {
      alive = false;
      off();
    };
  }, [bookId]);
  return items;
}
