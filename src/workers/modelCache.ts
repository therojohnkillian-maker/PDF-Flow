/// <reference lib="webworker" />
/**
 * Downloads model files once and keeps them in the Cache API, which works in every browser PageFlow
 * supports, including Safari on iPhone (unlike the Origin Private File System's writable streams).
 */

export interface Fetched {
  buffer: ArrayBuffer;
  fromCache: boolean;
  /** Why the download couldn't be saved on the device, if it couldn't. */
  saveError?: string;
}

/** Fetch `url`, from `cacheName` if saved before; otherwise download it with progress and save it. */
export async function cachedFetch(url: string, cacheName: string, onProgress?: (loaded: number, total: number) => void): Promise<Fetched> {
  let cache: Cache | null = null;
  let saveError: string | undefined;
  try {
    cache = await caches.open(cacheName);
    const hit = await cache.match(url);
    if (hit) return { buffer: await hit.arrayBuffer(), fromCache: true };
  } catch (e) {
    cache = null; // storage unavailable (e.g. private mode): download every time
    saveError = `storage unavailable: ${(e as Error)?.message ?? e}`;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url.split('/').pop()}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let buffer: ArrayBuffer;
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.length;
      onProgress(loaded, total);
    }
    const out = new Uint8Array(loaded);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    buffer = out.buffer;
  } else {
    buffer = await res.arrayBuffer();
  }
  try {
    await cache?.put(url, new Response(buffer.slice(0), { headers: { 'content-type': res.headers.get('content-type') || 'application/octet-stream' } }));
  } catch (e) {
    // Quota or storage error: still usable this session, but it will download again next time.
    saveError = `${(e as Error)?.name ?? 'Error'}: ${(e as Error)?.message ?? e}`;
  }
  return { buffer, fromCache: false, saveError };
}

/** Is `url` already saved in `cacheName`? */
export async function isCached(url: string, cacheName: string): Promise<boolean> {
  try {
    return !!(await (await caches.open(cacheName)).match(url));
  } catch {
    return false;
  }
}

/**
 * Route this worker's model and runtime downloads (Hugging Face, jsDelivr) through the Cache API, so
 * they load from the device next time and work offline. Each engine keeps its own cache, so removing
 * one engine's files never breaks another.
 */
export function installFetchCache(
  cacheName: string,
  cacheable: (url: string) => boolean = (u) => u.startsWith('https://huggingface.co/') || u.startsWith('https://cdn.jsdelivr.net/'),
) {
  const state = { downloadedModel: false, saveError: undefined as string | undefined, saves: [] as Promise<unknown>[] };
  const realFetch = self.fetch.bind(self);
  self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!cacheable(url)) return realFetch(input, init);
    let cache: Cache | null = null;
    try {
      cache = await caches.open(cacheName);
      const hit = await cache.match(url);
      if (hit) return hit;
    } catch {
      cache = null;
    }
    const res = await realFetch(input, init);
    if (res.ok && cache) {
      if (url.endsWith('.onnx')) state.downloadedModel = true;
      state.saves.push(cache.put(url, res.clone()).catch((e: Error) => (state.saveError = `${e?.name ?? 'Error'}: ${e?.message ?? e}`)));
    }
    return res;
  };
  return state;
}
