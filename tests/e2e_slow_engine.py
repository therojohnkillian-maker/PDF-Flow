"""A slow but working voice engine must not be treated as stopped (iPhone 14 view, stand-in Piper worker).
With the screen locked, an iPhone can run Piper more slowly than in the foreground (background CPU limits,
Low Power Mode, heat). Narration then has longer gaps, but every sentence still arrives. PageFlow must keep
waiting for a worker that is still working, instead of restarting it (reloading the 63 MB model in the
background) and then giving up with "Piper stopped responding".
- Foreground: the stand-in runs at 3x real time (like Piper on an iPhone 13).
- Screen locked: it slows to 0.3x real time; each sentence takes about 30 s, but arrives.
Checks: narration keeps going (more sentences play), at most one restart, no failure, the audio element keeps playing.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_slow_engine.py"""
import os, re, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"
SLOW_X = float(os.environ.get("SLOW_X", "0.3"))

# window.__speedX: seconds of speech per second of work. Clip length follows the app's own estimate
# (2.5 words a second), and the worker reports its real work time, like the real Piper worker.
SETUP = """
window.__speedX = 3; window.__workers = 0; window.__clips = 0;
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () { window.__el = this; if (String(this.src).startsWith('blob:')) window.__clips++; return realPlay.call(this).catch(() => undefined); };
window.__hide = (h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); };
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('piper.worker')) return new RealWorker(url, opts);
  window.__workers++;
  let dead = false;
  const send = (data, ms) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), ms || 0);
  let busy = false; let queue = [];
  const pump = () => {
    if (busy || !queue.length || dead) return; busy = true; const job = queue.shift();
    const secs = Math.max(1, job.text.split(/\\s+/).length / 2.5);
    const ms = secs / window.__speedX * 1000;
    send({ type: 'log', step: 'Running the model' });
    setTimeout(() => {
      busy = false; if (dead) return;
      const samples = new Float32Array(Math.round(8000 * secs));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 9) * 0.05;
      send({ type: 'log', step: 'Model ran' });
      send({ type: 'audio', id: job.id, samples, sampleRate: 8000, genMs: ms }); pump();
    }, ms);
  };
  const w = { onmessage: null, onerror: null, addEventListener() {}, removeEventListener() {}, terminate() { dead = true; },
    postMessage(msg) {
      if (dead) return;
      if (msg.type === 'init') send({ type: 'ready', backend: 'wasm', fromCache: true, voice: msg.voice }, 300);
      else if (msg.type === 'generate') { queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue = []; }
    } };
  return w;
};
"""

# A clip that has just finished reads as paused and ended until the next sentence starts; that moment is fine.
WATCH = """() => { window.__bad = []; clearInterval(window.__watch); window.__watch = setInterval(() => {
  const el = window.__el; if (!el) return;
  if (el.paused && el.ended && String(el.src).startsWith('blob:')) return;
  if (el.paused || el.muted || !el.getAttribute('src')) window.__bad.push(el.paused ? 'paused' : el.muted ? 'muted' : 'emptied');
}, 50); }"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)

def status(page):
    return page.locator("p[aria-live='polite']").text_content() or ""

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script(SETUP + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'piper'}));")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + os.environ.get("SAMPLE", "quiet-orchard.pdf")])
    page.wait_for_selector("a[aria-label^='Read ']", timeout=30000)
    book = page.get_attribute("a[aria-label^='Read ']", "href").split("/read/")[1]
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=8000)
    time.sleep(3)
    # Screen locked: the phone runs the model more slowly from now on.
    page.evaluate(f"window.__speedX = {SLOW_X}; window.__hide(true)")
    page.evaluate(WATCH)
    c0 = page.evaluate("window.__clips")
    seen_fail = ""
    t0 = time.time()
    while time.time() - t0 < 150:
        st = status(page)
        if re.search(r"failed|stopped|not ready|Tap play", st, re.I):
            seen_fail = st
            break
        time.sleep(0.5)
    played = page.evaluate("window.__clips") - c0
    check("slow engine in the background: narration doesn't fail", not seen_fail, seen_fail or status(page))
    # One restart is allowed: a worker that stops partway through a sentence looks the same as a slow one at first.
    check("slow engine: the worker is restarted at most once", page.evaluate("window.__workers") <= 2, f"{page.evaluate('window.__workers')} workers")
    check("slow engine: sentences keep arriving and playing", played >= 4, f"{played} sentences in 150 s; now: {status(page)}")
    bad = page.evaluate("window.__bad")
    check("slow engine: the audio element keeps playing (silence while waiting)", not bad, sorted(set(bad))[:3])
    check("no page errors", not errs, errs[:3])
    ctx.close(); b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
