"""Voice speed test page (bench.html).
- Opens from Settings › About with PageFlow's service worker active (the service worker must not answer it with the app).
- Runs Piper, then Kokoro, one at a time, with stand-in workers (Hugging Face and the CDNs are unreachable here):
  rows fill in, a result card and verdict appear, the summary can be copied, and only one engine is in memory.
- Never writes PageFlow's Kokoro crash-guard keys.
- The real Piper worker starts and reports a step (or a clear error), instead of a blank page.
Run: PAGEFLOW_URL=http://localhost:4173/ PAGEFLOW_SUBDIR_URL=http://localhost:4174/PDF-Flow/ python3 tests/e2e_bench.py"""
import os, re, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
SUB = os.environ.get("PAGEFLOW_SUBDIR_URL", "http://localhost:4174/PDF-Flow/")
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

FAKES = """
window.__live = 0; window.__maxLive = 0; window.__inits = []; window.__hangGen = false; window.__hangLoad = false;
const RealWorker = window.Worker;
function wav(seconds, rate) {
  const n = Math.round(seconds * rate), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const s = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  return new Blob([buf], { type: 'audio/wav' });
}
window.Worker = function (url, opts) {
  const u = String(url);
  const piper = u.includes('piper.worker'), kokoro = u.includes('kokoro.worker');
  if (!piper && !kokoro) return new RealWorker(url, opts);
  window.__live++; window.__maxLive = Math.max(window.__maxLive, window.__live);
  let dead = false;
  const send = (data, ms) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), ms || 0);
  const w = { onmessage: null, onerror: null, addEventListener() {}, removeEventListener() {},
    terminate() { if (!dead) { dead = true; window.__live--; } },
    postMessage(msg) {
      if (msg.type === 'init') {
        window.__inits.push(piper ? 'piper:' + msg.voiceId : 'kokoro:' + msg.device + ':' + msg.skipWarm);
        send({ type: 'log', step: piper ? 'Downloading the voice' : 'Loading model (wasm, q8)' });
        send({ type: 'progress', loaded: 50, total: 100 }, 100);
        if (window.__hangLoad) return;  // like a model that never finishes loading
        if (piper) send({ type: 'ready', loadMs: 400, fromStorage: false, savedNow: true, isolated: false }, 300);
        else send({ type: 'ready', backend: 'wasm', voices: [] }, 300);
      } else if (msg.type === 'generate') {
        if (window.__hangGen) { send({ type: 'log', step: 'Running the model' }, 10); return; }  // never finishes
        const secs = Math.max(1, msg.text.split(/\\s+/).length / 2.5);
        if (piper) send({ type: 'audio', id: msg.id, wav: wav(secs, 22050), seconds: secs, sampleRate: 22050, totalMs: secs * 250, modelMs: secs * 150, runs: 1 }, secs * 100);
        else {
          send({ type: 'log', step: 'Running the model' }, 10);
          send({ type: 'log', step: 'Model ran in ' + (secs * 0.2).toFixed(1) + ' s' }, secs * 300 - 20);
          const samples = new Float32Array(Math.round(24000 * secs));
          send({ type: 'audio', id: msg.id, samples, sampleRate: 24000, genMs: secs * 1000 }, secs * 300);
        }
      }
    } };
  return w;
};
"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errors = []

    # 1. With the service worker active, Settings › About opens the test page (not the app).
    ctx = b.new_context(user_agent=IPHONE_UA, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(SUB + "#/settings")
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null || (navigator.serviceWorker.ready.then(()=>window.__swready=true), window.__swready === true)", timeout=30000)
    page.reload()
    page.wait_for_function("navigator.serviceWorker.controller !== null", timeout=15000)
    page.wait_for_selector("[data-bench-link]", timeout=10000)
    page.click("[data-bench-link]")
    page.wait_for_selector("h1:has-text('Voice speed test')", timeout=10000)
    check("service worker active: Settings › About opens the speed test page", "bench.html" in page.url, page.url)
    page.reload()
    page.wait_for_selector("h1:has-text('Voice speed test')", timeout=10000)
    check("service worker active: reloading the test page stays on it", True)
    check("the test page scrolls (the app's scroll lock is off)", page.evaluate("getComputedStyle(document.body).overflow") != "hidden")
    ctx.close()

    # 2. Piper, then Kokoro, with stand-in workers.
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=BASE.rstrip("/"))
    ctx.add_init_script(FAKES)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "bench.html")
    page.wait_for_selector("[data-bench-run]")
    keys_before = page.evaluate("Object.keys(localStorage)")
    page.click("[data-bench-run]")
    page.wait_for_selector("[data-bench-step]:has-text('Sentence')", timeout=5000)
    check("Piper: shows progress through the sentences", True)
    page.wait_for_selector("[data-bench-result=piper]", timeout=15000)
    page.wait_for_selector("[data-bench-step]:has-text('Done')", timeout=15000)
    rows = page.locator("[data-bench-row]").all_inner_texts()
    check("Piper: every sentence measured", len(rows) == 5 and all("×" in r for r in rows), len(rows))
    card = page.inner_text("[data-bench-result=piper]")
    check("Piper: result shows speed, model-only speed and a verdict", "real time" in card and "Model only" in card and ("Keeps up" in card or "Too slow" in card or "Nearly" in card), card.replace("\n", " ")[:160])
    check("Piper: asked for the chosen voice", page.evaluate("window.__inits[0]") == "piper:en_US-lessac-medium", page.evaluate("window.__inits"))
    check("Piper: its worker is gone after the run", page.evaluate("window.__live") == 0)
    check("Piper: 'Listen to this run' is offered", page.locator("[data-bench-result=piper] button:has-text('Listen to this run')").count() == 1)

    page.click("button[role=radio]:has-text('Kokoro')")
    page.click("[data-bench-run]")
    page.wait_for_selector("[data-bench-step]:has-text('Sentence 1 of 5 · Running the model')", timeout=10000)
    check("Kokoro: the step keeps the sentence number while the model runs", True)
    page.wait_for_selector("[data-bench-result=kokoro]", timeout=20000)
    page.wait_for_selector("[data-bench-step]:has-text('Done')", timeout=20000)
    kcard = page.inner_text("[data-bench-result=kokoro]")
    check("Kokoro: loaded like PageFlow on iPhone (WebAssembly, no speed test)", page.evaluate("window.__inits[1]") == "kokoro:wasm:true", page.evaluate("window.__inits"))
    check("Kokoro: model-only time read from the worker's log", "Model only 5.0" in kcard.replace("\n", " "), kcard.replace("\n", " ")[:200])
    check("only one engine was ever in memory", page.evaluate("window.__maxLive") == 1, page.evaluate("window.__maxLive"))
    new_keys = set(page.evaluate("Object.keys(localStorage)")) - set(keys_before)
    check("never writes PageFlow's Kokoro keys", not any(k.startswith("pageflow:kokoro") for k in new_keys) and new_keys <= {"pageflow-bench:results"}, sorted(new_keys))
    page.click("[data-bench-copy]")
    time.sleep(0.3)
    clip = page.evaluate("navigator.clipboard.readText()")
    check("Copy results: summary has both engines and the device", "Piper" in clip and "Kokoro" in clip and "iPhone" in clip, clip[:120])
    page.screenshot(path=SHOTS + "bench-results.png", full_page=True)
    page.reload()
    page.wait_for_selector("[data-bench-result=kokoro]", timeout=5000)
    check("results survive a reload", page.locator("[data-bench-result]").count() == 2)

    # Stop mid-run frees the engine.
    page.click("button[role=radio]:has-text('Full page')")
    page.click("[data-bench-run]")
    page.wait_for_selector("[data-bench-step]:has-text('Sentence 2')", timeout=10000)
    page.click("button:has-text('Stop')")
    page.wait_for_selector("[data-bench-step]:has-text('Stopped')", timeout=5000)
    check("Stop: ends the run and frees the engine", page.evaluate("window.__live") == 0)

    # A Kokoro run that never finishes its first sentence (as on the iPhone): Stop keeps the wait and the step.
    page.click("button[role=radio]:has-text('Kokoro')")  # the page starts on Piper after the reload above
    page.click("button[role=radio]:has-text('Short')")
    page.evaluate("window.__hangGen = true")
    page.click("[data-bench-run]")
    page.wait_for_selector("[data-bench-step]:has-text('Sentence 1 of 5 · Running the model')", timeout=10000)
    check("stuck run: the card says it is running", "Running…" in page.inner_text("[data-bench-result=kokoro]"))
    time.sleep(3.2)
    page.click("button:has-text('Stop')")
    page.wait_for_selector("[data-bench-unfinished]", timeout=5000)
    card = page.inner_text("[data-bench-result=kokoro]")
    check("stuck run: verdict says the first sentence didn't finish, with the time", re.search(r"Didn't finish the first sentence in [34] s", card) is not None, card.replace("\n", " ")[:160])
    check("stuck run: no fake speed figures", "real time" not in card)
    page.click("[data-bench-copy]")
    time.sleep(0.3)
    clip = page.evaluate("navigator.clipboard.readText()")
    line = [l for l in clip.split("\n") if "Kokoro" in l][0]
    check("stuck run: summary has the wait and the last step", re.search(r"Waited [34]\.\d s", line) is not None and "sentence 1" in line and "Last step: Running the model" in line and "0.00×" not in line, line[:200])

    # The page closes mid-run (on iPhone: out of memory): the next visit says so.
    page.evaluate("window.__hangGen = false; window.__hangLoad = true")
    page.click("button[role=radio]:has-text('Piper')")
    page.click("[data-bench-run]")
    page.wait_for_selector("[data-bench-step]:has-text('Downloading the voice')", timeout=5000)
    page.reload()
    page.wait_for_selector("[data-bench-result=piper]", timeout=5000)
    pcard = page.inner_text("[data-bench-result=piper]")
    check("page closed mid-run: the next visit says so", "Page closed before it finished" in pcard and "ran out of memory" in pcard, pcard.replace("\n", " ")[:160])
    ctx.close()

    # 3. The real Piper worker starts (the download itself is blocked here) and reports where it got to.
    ctx = b.new_context(service_workers="block")
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "bench.html")
    page.click("[data-bench-run]")
    # Here the download is blocked (an error); on GitHub it proceeds and the worker logs its own steps.
    page.wait_for_function("(t => t && !t.startsWith('Starting'))((document.querySelector('[data-bench-step]')?.textContent || '').trim())", timeout=20000)
    check("real Piper worker starts and reports a step", True, page.inner_text("[data-bench-step]"))
    page.click("button:has-text('Stop')") if page.locator("button:has-text('Stop')").count() else None
    ctx.close()

    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
