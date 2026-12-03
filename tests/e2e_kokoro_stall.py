"""Kokoro stops answering (iPhone 14 view).
On iPhone, iOS can stop a home-screen app's worker while the app is in the background, and the worker then
never answers. Before 1.4.2 a preview waited forever ("Generating preview… 354 s").
- A frozen worker during a preview is restarted from the saved model and the preview plays.
- Two stalls in a row end with a clear message, not an endless spinner.
- Coming back to the app after a while: a frozen idle worker is noticed and restarted quietly.
- Narration also recovers from a frozen worker.
A stand-in Kokoro worker is used (Hugging Face is unreachable from the build environment).
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_kokoro_stall.py"""
import os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

# window.__freeze: how many of the next workers freeze (stop answering) once loaded. A frozen worker ignores
# generate and ping, like a worker iOS stopped in the background.
FAKE_KOKORO = """
window.__workers = 0; window.__freeze = 0; window.__played = []; window.__genDelay = 300;
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  if (String(this.src).startsWith('blob:')) window.__played.push(this.src);
  return realPlay.call(this).catch(() => undefined);
};
const realNow = Date.now; window.__skip = 0; Date.now = () => realNow() + window.__skip;
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('kokoro.worker')) return new RealWorker(url, opts);
  window.__workers++;
  let frozen = false, dead = false;
  const send = (data) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length || frozen) return;
    busy = true; const job = queue.shift();
    send({ type: 'log', step: 'Running the model', at: 1 });  // as the real worker reports
    setTimeout(() => {
      busy = false;
      if (frozen) return;
      const samples = new Float32Array(Math.round(24000 * 1.5));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 24000, genMs: 1000 });
      pump();
    }, window.__genDelay);
  };
  const w = { onmessage: null, onerror: null, terminate() { dead = true; }, addEventListener() {}, removeEventListener() {},
    freeze() { frozen = true; },
    postMessage(msg) {
      if (msg.type === 'init') {
        send({ type: 'alive' });
        setTimeout(() => send({ type: 'ready', backend: 'wasm', voices: [
          { id: 'af_heart', name: 'Heart', language: 'en-us', gender: 'Female', overallGrade: 'A' },
          { id: 'af_alloy', name: 'Alloy', language: 'en-us', gender: 'Female', overallGrade: 'C' } ] }), window.__workers > 1 ? 1500 : 200);
        if (!msg.skipWarm) setTimeout(() => send({ type: 'speed', speed: 1.5 }), window.__workers > 1 ? 1600 : 300);  // phones skip the speed test
      } else if (msg.type === 'generate') { if (window.__freeze > 0 && !frozen) { window.__freeze--; frozen = true; } queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue.length = 0; }
      else if (msg.type === 'ping') { if (!frozen && window.__freeze > 0) { window.__freeze--; frozen = true; } if (!frozen) send({ type: 'pong' }); }
    } };
  window.__last = w;
  return w;
};
"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

def new_page(b, fast_timeout=True):
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 664}, is_mobile=True, has_touch=True, device_scale_factor=3)
    ctx.add_init_script(FAKE_KOKORO + ("localStorage.setItem('pageflow:kokoroGenTimeoutMs', '3000');" if fast_timeout else ""))
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    return ctx, page, errs

def load_kokoro(page):
    page.goto(BASE + "#/settings")
    page.click("button:has-text('Load Kokoro voices')")
    page.wait_for_selector("button[aria-label='Preview Heart']", timeout=10000)
    time.sleep(0.5)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errors = []

    # 1. The worker freezes during a preview: Kokoro restarts and the preview plays.
    ctx, page, errs = new_page(b)
    load_kokoro(page)
    page.evaluate("window.__freeze = 1")
    page.click("button[aria-label='Preview Heart']")
    page.wait_for_selector("[data-preview-busy]:has-text('Restarting Kokoro')", timeout=6000)
    check("frozen worker: shows 'Restarting Kokoro…'", True)
    page.screenshot(path=SHOTS + "stall-restarting.png")
    check("frozen worker: the voice list stays on screen while restarting", page.locator("button[aria-label='Stop preview of Heart']").count() == 1)
    page.wait_for_function("window.__played.length >= 1", timeout=8000)
    check("frozen worker: the preview plays after the restart", True)
    check("frozen worker: a new worker was started", page.evaluate("window.__workers") == 2, page.evaluate("window.__workers"))
    page.wait_for_selector("[data-preview-busy]", state="detached", timeout=3000)
    check("frozen worker: the spinner goes away", True)
    errors += errs; ctx.close()

    # 2. It freezes again after the restart: a clear message instead of an endless spinner.
    ctx, page, errs = new_page(b)
    load_kokoro(page)
    page.evaluate("window.__freeze = 2")
    t0 = time.time()
    page.click("button[aria-label='Preview Heart']")
    page.wait_for_selector("text=Kokoro stopped responding on this device", timeout=15000)
    check("two stalls: ends with 'Kokoro stopped responding' and Try again", page.locator("button:has-text('Try Kokoro again')").count() == 1, f"{time.time() - t0:.1f} s")
    check("two stalls: no spinner left", page.locator("[data-preview-busy]").count() == 0)
    page.screenshot(path=SHOTS + "stall-failed.png")
    page.evaluate("window.__freeze = 0")
    page.click("button:has-text('Try Kokoro again')")
    page.wait_for_selector("button[aria-label='Preview Heart']", timeout=10000)
    time.sleep(0.4)
    page.click("button[aria-label='Preview Heart']")
    page.wait_for_function("window.__played.length >= 1", timeout=6000)
    check("two stalls: Try again works", True)
    errors += errs; ctx.close()

    # 3. Back from the background with a frozen, idle worker: restarted quietly before the next preview.
    ctx, page, errs = new_page(b)
    load_kokoro(page)
    page.evaluate("""() => {
      window.__freeze = 1;
      const set = (v) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); };
      set('hidden'); window.__skip = 5 * 60 * 1000; set('visible');
    }""")
    page.wait_for_function("window.__workers === 2", timeout=12000)
    check("background: a frozen idle worker is restarted on return", True)
    page.wait_for_selector("button[aria-label='Preview Heart']", timeout=8000)
    time.sleep(0.4)
    page.click("button[aria-label='Preview Heart']")
    page.wait_for_function("window.__played.length >= 1", timeout=4000)
    check("background: the next preview plays at once (no stall)", page.locator("text=Restarting Kokoro").count() == 0)
    errors += errs; ctx.close()

    # 4. Narration: the worker freezes mid-book; narration continues after the restart.
    ctx, page, errs = new_page(b)
    load_kokoro(page)
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    book = page.get_attribute("a[aria-label='Read The Quiet Orchard']", "href").split("/read/")[1]
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("window.__played.length >= 1", timeout=10000)
    page.evaluate("window.__last.freeze()")
    before = page.evaluate("window.__played.length")
    # The sentence in progress had reported "Running the model", so it gets the working allowance (4x the 3 s test limit).
    page.wait_for_function("window.__workers >= 2", timeout=25000)
    page.wait_for_function(f"window.__played.length > {before + 1}", timeout=15000)
    status = page.inner_text("p[aria-live='polite']")
    check("narration: continues after a frozen worker is restarted", "Sentence" in status, status)
    errors += errs; ctx.close()

    # 4b. A slow sentence that has visibly started ("Running the model") is not mistaken for a frozen worker,
    #     even past the normal limit (3 s here): it gets the longer ceiling for working workers.
    ctx, page, errs = new_page(b)
    load_kokoro(page)
    page.evaluate("window.__genDelay = 7000")
    page.click("button[aria-label='Preview Heart']")
    page.wait_for_function("window.__played.length >= 1", timeout=12000)
    check("working: a slow sentence that has started is not restarted", page.evaluate("window.__workers") == 1 and page.locator("text=Restarting Kokoro").count() == 0, page.evaluate("window.__workers"))
    errors += errs; ctx.close()

    # 5. Slow but alive, with the real time limits (no test override): a phone generating at about 0.1x.
    #    The preview must not spin on: after 30 s it offers a choice, and it isn't restarted while working.
    ctx, page, errs = new_page(b, fast_timeout=False)
    load_kokoro(page)
    page.evaluate("window.__genDelay = 40000")
    t0 = time.time()
    page.click("button[aria-label='Preview Heart']")
    page.wait_for_selector("[data-preview-step]", timeout=12000)
    check("slow: the hint shows what Kokoro is doing", "Kokoro:" in page.inner_text("[data-preview-hint]"), page.inner_text("[data-preview-hint]"))
    page.wait_for_selector("[data-preview-capped]", timeout=35000)
    waited = time.time() - t0
    check("slow: after about 30 s the spinner stops and a choice is offered", 29 <= waited <= 34 and page.locator("[data-preview-busy]").count() == 0, f"{waited:.1f} s")
    page.screenshot(path=SHOTS + "stall-slow-capped.png")
    check("slow: offers 'Use iPhone voices instead'", page.locator("button:has-text('Use iPhone voices instead')").count() == 1)
    check("slow: explains how to add iPhone Premium voices", "Spoken Content" in page.inner_text("[data-preview-capped]"))
    page.click("button:has-text('Keep waiting')")
    check("slow: Keep waiting brings the spinner back", page.locator("[data-preview-busy]").count() == 1)
    page.wait_for_function("window.__played.length >= 1", timeout=15000)
    check("slow: the preview plays when it is ready", True, f"{time.time() - t0:.1f} s")
    check("slow: a working (slow) worker is not restarted", page.evaluate("window.__workers") == 1, page.evaluate("window.__workers"))
    page.evaluate("window.__genDelay = 40000")
    page.click("button[aria-label='Preview Alloy']")
    page.wait_for_selector("[data-preview-capped]", timeout=35000)
    page.click("button:has-text('Use iPhone voices instead')")
    page.wait_for_function("JSON.parse(localStorage.getItem('pageflow:settings') || '{}').engine === 'webspeech'", timeout=3000)
    check("slow: 'Use iPhone voices instead' switches to iPhone voices", page.locator("[data-preview-capped]").count() == 0)
    errors += errs; ctx.close()

    check("no page errors", not errors, errors)
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
