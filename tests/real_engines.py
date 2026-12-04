"""Piper and Kitten with the real models, inside the built app (GitHub Actions only: needs Hugging Face and jsDelivr).
For each engine: load (download), speak one sentence and check the audio is real speech (length and loudness),
then reload the page and check the model loads from the copy saved on the device, and speaks again.
Fails (exit 1) if any check fails, so it gates the release.
Env: PAGEFLOW_URL, BROWSER (chromium|webkit), DEVICE (Playwright device name or '')."""
import base64, os, re, sys, time
from playwright.sync_api import sync_playwright

OUT = os.environ.get("AUDIO_DIR", "engine-audio")
os.makedirs(OUT, exist_ok=True)
WORDS = re.findall(r"[a-z']+", "Mira stood at the rail and watched the lighthouse shrink to a white pencil mark.".lower())

_whisper = None
def transcribe(path):
    """Transcribe with faster-whisper tiny (CPU). Returns text, or None if it isn't installed."""
    global _whisper
    try:
        if _whisper is None:
            from faster_whisper import WhisperModel
            _whisper = WhisperModel("tiny.en", device="cpu", compute_type="int8")
        # Read the 16-bit PCM WAV directly and resample to 16 kHz (avoids PyAV's file decoder).
        import wave
        import numpy as np
        with wave.open(path, "rb") as w:
            rate = w.getframerate()
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        n = int(len(pcm) * 16000 / rate)
        audio = np.interp(np.linspace(0, len(pcm) - 1, n), np.arange(len(pcm)), pcm).astype(np.float32)
        segs, _ = _whisper.transcribe(audio, language="en", beam_size=1)
        return " ".join(x.text for x in segs).strip()
    except ImportError:
        return None

def recall(text):
    got = set(re.findall(r"[a-z']+", text.lower()))
    return sum(1 for w in WORDS if w in got) / len(WORDS)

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
  let bin = ''; const u8 = new Uint8Array(buf); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  const wav = btoa(bin);
  const v = new DataView(buf);
  const rate = v.getUint32(24, true), bits = v.getUint16(34, true);
  const pcm = new Int16Array(buf, 44, (buf.byteLength - 44) >> 1);
  let sum = 0, peak = 0;
  for (let i = 0; i < pcm.length; i++) { const x = pcm[i] / 32768; sum += x * x; peak = Math.max(peak, Math.abs(x)); }
  return { wav, loadMs, fromCache, saveError, quota, genMs, duration: a.duration, rate, bits, rms: Math.sqrt(sum / Math.max(1, pcm.length)), peak };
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
        wav_b64 = r.pop("wav", None)
        print(f"RESULT {tag} {engine} first: {r}", flush=True)
        if wav_b64:
            path = os.path.join(OUT, f"{BROWSER}-{(DEVICE or 'desktop').replace(' ', '_')}-{engine}.wav")
            with open(path, "wb") as fh:
                fh.write(base64.b64decode(wav_b64))
            heard = transcribe(path)
            if heard is None:
                print(f"INFO {engine}: faster-whisper not installed; transcript check skipped", flush=True)
            else:
                rc = recall(heard)
                print(f"TRANSCRIPT {tag} {engine}: {heard!r} (word recall {rc:.0%})", flush=True)
                check(f"{engine}: says the right words (transcript recall >= 60%)", rc >= 0.6, f"{rc:.0%}: {heard!r}")
        ok = "error" not in r
        check(f"{engine}: loads and speaks", ok, r.get("error", ""))
        if ok:
            check(f"{engine}: audio length is plausible (2–9 s)", 2 <= r["duration"] <= 9, round(r["duration"], 2))
            check(f"{engine}: audio is speech, not silence", r["rms"] > 0.01 and r["peak"] > 0.1, (round(r["rms"], 4), round(r["peak"], 3)))
            check(f"{engine}: first load downloaded the model", r["fromCache"] is False)
            speed = r["duration"] / (r["genMs"] / 1000)
            wps = len(WORDS) / r["duration"]
            print(f"SPEED {tag} {engine}: {speed:.2f}x real time (sentence {r['duration']:.1f} s in {r['genMs'] / 1000:.1f} s; {wps:.1f} words/s of audio; {len(WORDS) / (r['genMs'] / 1000):.1f} words/s of work; load {r['loadMs'] / 1000:.1f} s)", flush=True)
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
        if BROWSER == "chromium" and not DEVICE:
            # Storage path Safari will use: the voice must be in PageFlow's Cache API store, not Piper's own file storage.
            where = page.evaluate("""async (engine) => {
              const name = engine === 'piper' ? 'piper-voices' : 'kitten-tts';
              const keys = (await (await caches.open(name)).keys()).map((r) => r.url);
              let opfsPiper = false;
              try { const root = await navigator.storage.getDirectory(); await root.getDirectoryHandle('piper'); opfsPiper = true; } catch {}
              return { onnx: keys.filter((u) => u.endsWith('.onnx')).length, runtime: keys.filter((u) => u.includes('cdn.jsdelivr.net')).length, opfsPiper };
            }""", engine)
            print(f"STORAGE {tag} {engine}: {where}", flush=True)
            check(f"{engine}: model saved in its own Cache API store", where["onnx"] >= 1, where)
            check(f"{engine}: runtime files saved in its own store (works offline on its own)", where["runtime"] >= 1, where)
            if engine == "piper":
                check("piper: nothing saved in Piper's own file storage (OPFS)", where["opfsPiper"] is False, where)
            # Offline: block the download hosts, reload the engine, and it must still speak.
            ctx.route("**://huggingface.co/**", lambda route: route.abort())
            ctx.route("**://cdn.jsdelivr.net/**", lambda route: route.abort())
            page.evaluate(f"window.__pageflowEngines['{engine}'].unload()")
            r3 = page.evaluate(SPEAK, [engine, voice, TEXT])
            r3.pop("wav", None)
            print(f"RESULT {tag} {engine} offline: {r3}", flush=True)
            check(f"{engine}: works offline from the saved copy", "error" not in r3 and r3["rms"] > 0.01, r3.get("error", ""))
            ctx.unroute("**://huggingface.co/**")
            ctx.unroute("**://cdn.jsdelivr.net/**")
        page.evaluate(f"window.__pageflowEngines['{engine}'].unload()")
    b.close()

print(f"\n{'ALL PASSED' if not failures else 'FAILED: ' + ', '.join(failures)}")
sys.exit(1 if failures else 0)
