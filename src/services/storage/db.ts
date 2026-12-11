import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BookContent, BookMeta, Bookmark, BookSummary, Highlight, Note, Position, Settings } from '../../types';

interface PageFlowDB extends DBSchema {
  books: { key: string; value: BookMeta };
  files: { key: string; value: { id: string; blob: Blob } };
  content: { key: string; value: BookContent };
  positions: { key: string; value: Position };
  bookmarks: { key: string; value: Bookmark; indexes: { byBook: string } };
  highlights: { key: string; value: Highlight; indexes: { byBook: string } };
  notes: { key: string; value: Note; indexes: { byBook: string } };
  summaries: { key: string; value: BookSummary };
  kv: { key: string; value: unknown };
}

let dbPromise: Promise<IDBPDatabase<PageFlowDB>> | null = null;

function db() {
  if (!dbPromise) {
    dbPromise = openDB<PageFlowDB>('pageflow', 2, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          d.createObjectStore('books', { keyPath: 'id' });
          d.createObjectStore('files', { keyPath: 'id' });
          d.createObjectStore('content', { keyPath: 'id' });
          d.createObjectStore('positions', { keyPath: 'bookId' });
          d.createObjectStore('bookmarks', { keyPath: 'id' }).createIndex('byBook', 'bookId');
          d.createObjectStore('highlights', { keyPath: 'id' }).createIndex('byBook', 'bookId');
          d.createObjectStore('kv');
        }
        if (oldVersion < 2) {
          d.createObjectStore('notes', { keyPath: 'id' }).createIndex('byBook', 'bookId');
          d.createObjectStore('summaries', { keyPath: 'bookId' });
        }
      },
    });
  }
  return dbPromise;
}

type Listener = () => void;
const listeners = new Set<Listener>();
/** Lets hooks refresh after any library change. */
export function onLibraryChange(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit() {
  listeners.forEach((l) => l());
}

export const storage = {
  async listBooks(): Promise<BookMeta[]> {
    return (await db()).getAll('books');
  },
  async getBook(id: string) {
    return (await db()).get('books', id);
  },
  async getContent(id: string) {
    return (await db()).get('content', id);
  },
  async getFile(id: string) {
    return (await (await db()).get('files', id))?.blob;
  },
  async addBook(meta: BookMeta, blob: Blob, content: BookContent) {
    const d = await db();
    const tx = d.transaction(['books', 'files', 'content'], 'readwrite');
    await Promise.all([tx.objectStore('books').put(meta), tx.objectStore('files').put({ id: meta.id, blob }), tx.objectStore('content').put(content), tx.done]);
    emit();
  },
  async updateBook(id: string, patch: Partial<BookMeta>) {
    const d = await db();
    const cur = await d.get('books', id);
    if (!cur) return;
    await d.put('books', { ...cur, ...patch });
    emit();
  },
  /** Replace a book's text (used when OCR finishes on a scanned PDF) and update its metadata together. */
  async replaceText(id: string, content: BookContent, patch: Partial<BookMeta>) {
    const d = await db();
    const cur = await d.get('books', id);
    if (!cur) return;
    const tx = d.transaction(['books', 'content'], 'readwrite');
    await Promise.all([tx.objectStore('books').put({ ...cur, ...patch }), tx.objectStore('content').put(content), tx.done]);
    emit();
  },
  async deleteBook(id: string) {
    const d = await db();
    const bms = await d.getAllKeysFromIndex('bookmarks', 'byBook', id);
    const hls = await d.getAllKeysFromIndex('highlights', 'byBook', id);
    const nts = await d.getAllKeysFromIndex('notes', 'byBook', id);
    const tx = d.transaction(['books', 'files', 'content', 'positions', 'bookmarks', 'highlights', 'notes', 'summaries'], 'readwrite');
    await Promise.all([
      tx.objectStore('books').delete(id),
      tx.objectStore('files').delete(id),
      tx.objectStore('content').delete(id),
      tx.objectStore('positions').delete(id),
      tx.objectStore('positions').delete(`summary:${id}`),
      ...bms.map((k) => tx.objectStore('bookmarks').delete(k)),
      ...hls.map((k) => tx.objectStore('highlights').delete(k)),
      ...nts.map((k) => tx.objectStore('notes').delete(k)),
      tx.objectStore('summaries').delete(id),
      tx.done,
    ]);
    emit();
  },
  async getPosition(bookId: string) {
    return (await db()).get('positions', bookId);
  },
  async savePosition(pos: Position) {
    await (await db()).put('positions', pos);
  },
  async listBookmarks(bookId?: string): Promise<Bookmark[]> {
    const d = await db();
    const all = bookId ? await d.getAllFromIndex('bookmarks', 'byBook', bookId) : await d.getAll('bookmarks');
    return all.sort((a, b) => b.createdAt - a.createdAt);
  },
  async putBookmark(b: Bookmark) {
    await (await db()).put('bookmarks', b);
    emit();
  },
  async deleteBookmark(id: string) {
    await (await db()).delete('bookmarks', id);
    emit();
  },
  async listHighlights(bookId?: string): Promise<Highlight[]> {
    const d = await db();
    return bookId ? d.getAllFromIndex('highlights', 'byBook', bookId) : d.getAll('highlights');
  },
  async putHighlights(items: Highlight[]) {
    const d = await db();
    const tx = d.transaction('highlights', 'readwrite');
    await Promise.all([...items.map((h) => tx.store.put(h)), tx.done]);
    emit();
  },
  async deleteHighlights(ids: string[]) {
    const d = await db();
    const tx = d.transaction('highlights', 'readwrite');
    await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
    emit();
  },
  async listNotes(bookId?: string): Promise<Note[]> {
    const d = await db();
    const all = bookId ? await d.getAllFromIndex('notes', 'byBook', bookId) : await d.getAll('notes');
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async putNote(n: Note) {
    await (await db()).put('notes', n);
    emit();
  },
  async deleteNote(id: string) {
    await (await db()).delete('notes', id);
    emit();
  },
  async getSummary(bookId: string) {
    return (await db()).get('summaries', bookId);
  },
  async putSummary(s: BookSummary) {
    await (await db()).put('summaries', s);
  },
  async getSettings(): Promise<Partial<Settings> | undefined> {
    return (await (await db()).get('kv', 'settings')) as Partial<Settings> | undefined;
  },
  async saveSettings(s: Settings) {
    await (await db()).put('kv', s, 'settings');
  },
  /** Approximate bytes used by documents (files + parsed content). */
  async documentBytes(): Promise<number> {
    const d = await db();
    const files = await d.getAll('files');
    const books = await d.getAll('books');
    const fileBytes = files.reduce((n, f) => n + (f.blob?.size ?? 0), 0);
    // Parsed text is roughly the size of its characters; covers are data URLs.
    const extra = books.reduce((n, b) => n + (b.coverUrl?.length ?? 0) + b.sentenceCount * 90, 0);
    return fileBytes + extra;
  },
  async clearAll() {
    const d = await db();
    const stores = ['books', 'files', 'content', 'positions', 'bookmarks', 'highlights', 'notes', 'summaries', 'kv'] as const;
    const tx = d.transaction([...stores], "readwrite");
    await Promise.all([...stores.map((s) => tx.objectStore(s).clear()), tx.done]);
    emit();
  },
};

/** Cache Storage buckets per voice engine. 'onnx-runtime' (shared runtime files) is counted with Kokoro. */
export const ENGINE_CACHES = {
  kokoro: ['transformers-cache', 'kokoro-voices', 'onnx-runtime'],
  piper: ['piper-voices'],
  kitten: ['kitten-tts'],
} as const;
export type CachedEngine = keyof typeof ENGINE_CACHES;
export const MODEL_CACHES = [...ENGINE_CACHES.kokoro, ...ENGINE_CACHES.piper, ...ENGINE_CACHES.kitten] as const;

/** Size of the cached TTS model files (Cache Storage), kept separate from documents. */
export async function modelCacheBytes(names: readonly string[] = MODEL_CACHES): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  let total = 0;
  for (const name of names) {
    try {
      if (!(await caches.has(name))) continue;
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        const res = await cache.match(req);
        const len = res?.headers.get('content-length');
        if (len) total += Number(len);
        else if (res) total += (await res.clone().blob()).size;
      }
    } catch {
      /* ignore an unreadable cache */
    }
  }
  return total;
}

export async function clearModelCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all(MODEL_CACHES.map((name) => caches.delete(name)));
}

/** Bytes saved per engine. */
export async function engineCacheBytes(): Promise<Record<CachedEngine, number>> {
  const [kokoro, piper, kitten] = await Promise.all((Object.keys(ENGINE_CACHES) as CachedEngine[]).map((e) => modelCacheBytes(ENGINE_CACHES[e])));
  return { kokoro, piper, kitten };
}

/** Delete one engine's saved files (it downloads again next time it is used). */
export async function clearEngineCache(engine: CachedEngine): Promise<void> {
  if (typeof caches === 'undefined') return;
  await Promise.all(ENGINE_CACHES[engine].map((name) => caches.delete(name)));
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* not supported */
  }
}
