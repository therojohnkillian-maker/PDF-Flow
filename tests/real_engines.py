"""Piper and Kitten with the real models, inside the built app (GitHub Actions only: needs Hugging Face and jsDelivr).
For each engine: load (download), speak one sentence and check the audio is real speech (length and loudness),
then reload the page and check the model loads from the copy saved on the device, and speaks again.
Fails (exit 1) if any check fails, so it gates the release.
Env: PAGEFLOW_URL, BROWSER (chromium|webkit), DEVICE (Playwright device name or '')."""
import os, sys, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
BROWSER = os.environ.get("BROWSER", "chromium")
DEVICE = os.environ.get("DEVICE", "")
TEXT = "Mira stood at the rail and watched the lighthouse shrink to a white pencil mark."
ENGINES = [("kitten", "Bella"), ("piper", "en_US-hfc_female-medium")]

SPEAK = """async ([id, voice, text]) => {
  const e = window.__pageflowEngines[id];
  const t0 = performance.now();
  try { await e.init(voice); } catch (err) { return { error: 'load: ' + err.message, step: e.getState().step }; }
  const loadMs = performance.now() - t0;
  const fromCache = !!e.getState().fromCache;
  const saveError = e.getState().saveError || null;
  let quota = null; try { const q = await navigator.storage.estimate(); quota = { usageMB: Math.round(q.usage / 1e6), quotaMB: Math.round(q.quota / 1e6) }; } catch {}
  const t1 = performance.now();
  let a;
  try { a = await e.generate(text, voice); } catch (err) { return { error: 'speak: ' + err.message }; }
  const genMs = performance.now() - t1;
  const buf = await (await fetch(a.url)).arrayBuffer();
  const v = new DataView(buf);
  const rate = v.getUint32(24, true), bits = v.getUint16(34, true);
  const pcm = new Int16Array(buf, 44, (buf.byteLength - 44) >> 1);
  let sum = 0, peak = 0;
  for (let i = 0; i < pcm.length; i++) { const x = pcm[i] / 32768; sum += x * x; peak = Math.max(peak, Math.abs(x)); }
  return { loadMs, fromCache, saveError, quota, genMs, duration: a.duration, rate, bits, rms: Math.sqrt(sum / Math.max(1, pcm.length)), peak };
}"""

failures = []
def check(name, cond, info=""):
    print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)
    if not cond:
        failures.append(name)

with sync_playwright() as p:
    b = getattr(p, BROWSER).launch()
    opts = dict(p.devices[DEVICE]) if DEVICE else {}
    ctx = b.new_context(service_workers="block", **opts)
    page = ctx.new_page()
    page.on("pageerror", lambda e: print("[pageerror]", str(e)[:200], flush=True))
    page.on("console", lambda m: m.type == "error" and print("[console]", m.text[:200], flush=True))
    tag = f"{BROWSER} {DEVICE or 'desktop'}"
    # Does this browser keep Cache Storage across a reload at all (from the page, and from a worker)?
    PROBE = '''async (phase) => {
      const url = location.origin + '/__probe.bin';
      const main = await caches.open('probe-main');
      if (phase === 'put') await main.put(url, new Response(new Uint8Array(1000)));
      const mainHit = !!(await main.match(url));
      const src = `self.onmessage = async (e) => { const c = await caches.open('probe-worker'); if (e.data === 'put') await c.put('${url}', new Response(new Uint8Array(1000))); self.postMessage(!!(await c.match('${url}'))); };`;
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      const workerHit = await new Promise((r) => { w.onmessage = (e) => r(e.data); w.postMessage(phase); });
      w.terminate();
      return { mainHit, workerHit, cacheNames: await caches.keys() };
    }'''
    page.goto(BASE)
    before = page.evaluate(PROBE, "put")
    page.reload()
    after = page.evaluate(PROBE, "check")
    print(f"PROBE {tag}: after put {before}; after reload {after}", flush=True)
    probe_persists = after["mainHit"] and after["workerHit"]
    for engine, voice in ENGINES:
        page.goto(BASE)
        page.wait_for_function("!!window.__pageflowEngines", timeout=20000)
        r = page.evaluate(SPEAK, [engine, voice, TEXT])
        print(f"RESULT {tag} {engine} first: {r}", flush=True)
        ok = "error" not in r
        check(f"{engine}: loads and speaks", ok, r.get("error", ""))
        if ok:
            check(f"{engine}: audio length is plausible (2–9 s)", 2 <= r["duration"] <= 9, round(r["duration"], 2))
            check(f"{engine}: audio is speech, not silence", r["rms"] > 0.01 and r["peak"] > 0.1, (round(r["rms"], 4), round(r["peak"], 3)))
            check(f"{engine}: first load downloaded the model", r["fromCache"] is False)
            speed = r["duration"] / (r["genMs"] / 1000)
            print(f"SPEED {tag} {engine}: {speed:.2f}x real time (sentence {r['duration']:.1f} s in {r['genMs'] / 1000:.1f} s; load {r['loadMs'] / 1000:.1f} s)", flush=True)
        # Reload: the saved copy must be used.
        page.reload()
        page.wait_for_function("!!window.__pageflowEngines", timeout=20000)
        r2 = page.evaluate(SPEAK, [engine, voice, TEXT])
        print(f"RESULT {tag} {engine} after reload: {r2}", flush=True)
        ok2 = "error" not in r2
        if probe_persists:
            check(f"{engine}: after a reload it loads from the saved copy", ok2 and r2["fromCache"] is True, r2.get("error", r2.get("fromCache")))
        else:
            print(f"INFO {engine}: this test browser doesn't keep Cache Storage across a reload, so the saved-copy check is skipped here (fromCache={r2.get('fromCache')})", flush=True)
        check(f"{engine}: after a reload it speaks again", ok2 and r2["rms"] > 0.01, r2.get("error", ""))
        page.evaluate(f"window.__pageflowEngines['{engine}'].unload()")
    b.close()

print(f"\n{'ALL PASSED' if not failures else 'FAILED: ' + ', '.join(failures)}")
sys.exit(1 if failures else 0)
