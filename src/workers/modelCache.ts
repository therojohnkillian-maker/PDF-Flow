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

/**
 * Emscripten loads some files (Piper's phonemizer data) with XMLHttpRequest, which the fetch wrapper
 * doesn't see. For cacheable URLs, answer those requests from the Cache API (downloading and saving
 * them the first time), so they work offline too. Other requests use the real XMLHttpRequest.
 */
export function installXhrCache(cacheName: string, cacheable: (url: string) => boolean) {
  const RealXHR = self.XMLHttpRequest;
  if (!RealXHR) return;
  class CachedXHR {
    private real: XMLHttpRequest | null = null;
    private url = '';
    responseType: XMLHttpRequestResponseType = '';
    response: unknown = null;
    status = 0;
    statusText = '';
    readyState = 0;
    onload: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onprogress: ((e: unknown) => void) | null = null;
    onreadystatechange: ((e: unknown) => void) | null = null;
    open(method: string, url: string | URL, ...rest: unknown[]) {
      this.url = String(url);
      // Only asynchronous GETs are answered from the cache; synchronous requests use the real object.
      const isAsync = rest.length === 0 || rest[0] !== false;
      if (method.toUpperCase() !== 'GET' || !cacheable(this.url) || !isAsync) {
        this.real = new RealXHR();
        (this.real.open as (...a: unknown[]) => void)(method, url, ...rest);
      }
    }
    send(body?: Document | XMLHttpRequestBodyInit | null) {
      if (this.real) {
        const r = this.real;
        r.responseType = this.responseType;
        const sync = () => {
          this.readyState = r.readyState;
          this.status = r.status;
          this.statusText = r.statusText;
          if (r.readyState === 4) this.response = r.response;
        };
        r.onreadystatechange = (e) => { sync(); this.onreadystatechange?.(e); };
        r.onprogress = (e) => this.onprogress?.(e);
        r.onload = (e) => { sync(); this.onload?.(e); };
        r.onerror = (e) => { sync(); this.onerror?.(e); };
        r.send(body);
        return;
      }
      void (async () => {
        try {
          const cache = await caches.open(cacheName).catch(() => null);
          let res = cache ? await cache.match(this.url) : undefined;
          if (!res) {
            const net = await fetch(this.url);
            if (!net.ok) throw new Error(`HTTP ${net.status}`);
            res = net.clone();
            await cache?.put(this.url, net).catch(() => undefined);
          }
          const buf = await res.arrayBuffer();
          this.response = this.responseType === 'text' || this.responseType === '' ? new TextDecoder().decode(buf) : buf;
          this.status = 200;
          this.statusText = 'OK';
          this.readyState = 4;
          this.onprogress?.({ lengthComputable: true, loaded: buf.byteLength, total: buf.byteLength });
          this.onreadystatechange?.({});
          this.onload?.({});
        } catch (e) {
          this.status = 0;
          this.readyState = 4;
          this.onreadystatechange?.({});
          this.onerror?.(e);
        }
      })();
    }
    abort() { this.real?.abort(); }
    setRequestHeader(n: string, v: string) { this.real?.setRequestHeader(n, v); }
    overrideMimeType(m: string) { this.real?.overrideMimeType(m); }
    getResponseHeader(n: string) { return this.real ? this.real.getResponseHeader(n) : null; }
    getAllResponseHeaders() { return this.real ? this.real.getAllResponseHeaders() : ''; }
    addEventListener(type: string, fn: (e: unknown) => void) {
      if (type === 'load') this.onload = fn;
      else if (type === 'error') this.onerror = fn;
      else if (type === 'progress') this.onprogress = fn;
      else if (type === 'readystatechange') this.onreadystatechange = fn;
    }
  }
  (self as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = CachedXHR;
}
