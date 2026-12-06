"""Two skips in quick succession, with the screen locked (iPhone 14 view, stand-in Piper worker).
The second press often lands while the first skip's sentence is still being prepared. Narration must carry on,
and the audio element must never be paused, emptied or muted (in the background iOS then ends the session
and narration stops).
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_skip_rapid.py"""
import os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

SETUP = """
window.__genDelay = 150; window.__clips = 0;
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () { window.__el = this; if (String(this.src).startsWith('blob:')) window.__clips++; return realPlay.call(this).catch(() => undefined); };
window.__handlers = {};
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { playbackState: 'none', metadata: null,
  setActionHandler(a, f) { window.__handlers[a] = f; }, setPositionState() {} } });
window.MediaMetadata = class { constructor(o) { Object.assign(this, o); } };
window.__hide = (h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); };
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('piper.worker')) return new RealWorker(url, opts);
  let dead = false; const send = (data, ms) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), ms || 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length) return; busy = true; const job = queue.shift();
    setTimeout(() => {
      busy = false; if (dead) return;
      const secs = Math.max(0.8, job.text.split(/\\s+/).length / 3.5);
      const samples = new Float32Array(Math.round(22050 * secs));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 22050, genMs: window.__genDelay }); pump();
    }, window.__genDelay);
  };
  const w = { onmessage: null, onerror: null, addEventListener() {}, removeEventListener() {}, terminate() { dead = true; },
    postMessage(msg) {
      if (msg.type === 'init') send({ type: 'ready', backend: 'wasm', fromCache: true, voice: msg.voice }, 50);
      else if (msg.type === 'generate') { queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue.length = 0; }
    } };
  return w;
};
"""

WATCH = """() => { window.__bad = []; clearInterval(window.__watch); window.__watch = setInterval(() => {
  const el = window.__el; if (!el) return;
  // A clip that has just finished reads as paused and ended until the next sentence starts; that moment is fine.
  if (el.paused && el.ended && String(el.src).startsWith('blob:')) return;
  if (el.paused || el.muted || !el.getAttribute('src')) window.__bad.push(el.paused ? 'paused' : el.muted ? 'muted' : 'emptied');
}, 20); }"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script(SETUP + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'piper'}));")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    book = page.get_attribute("a[aria-label='Read The Quiet Orchard']", "href").split("/read/")[1]
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=8000)
    time.sleep(2.5)
    page.evaluate("window.__hide(true)")  # screen locked

    # The second press lands while the first skip's sentence is still being prepared. To make sure of that,
    # the first press jumps somewhere not prepared yet (dragging the lock-screen progress bar), then a skip
    # follows at once; and then two plain skips.
    total = lambda: int(page.evaluate("""(() => { const v = document.querySelector("[role=slider][aria-label='Chapter position']").getAttribute('aria-valuetext').split(' of ')[1].split(':'); return +v[0] * 60 + +v[1]; })()"""))
    cases = [
        ("drag then skip", f"window.__handlers.seekto({{ action: 'seekto', seekTime: {int(total() * 0.7)} }})", "window.__handlers.seekforward({ action: 'seekforward', seekOffset: 10 })"),
        ("skip back twice", "window.__handlers.seekbackward({ action: 'seekbackward', seekOffset: 10 })", "window.__handlers.seekbackward({ action: 'seekbackward', seekOffset: 10 })"),
        ("skip forward twice", "window.__handlers.seekforward({ action: 'seekforward', seekOffset: 10 })", "window.__handlers.seekforward({ action: 'seekforward', seekOffset: 10 })"),
    ]
    for label, first, second in cases:
        page.evaluate("window.__genDelay = 900")  # sentences take a moment to prepare, as on the phone
        page.evaluate(WATCH)
        page.evaluate(first)
        time.sleep(0.12)
        st_mid = page.evaluate("document.querySelector('p[aria-live=\"polite\"]').textContent")
        page.evaluate(second)
        time.sleep(3)
        bad = page.evaluate("window.__bad")
        check(f"{label} (second press while preparing: {'Preparing' in st_mid}): the audio element is never paused, emptied or muted", not bad, sorted(set(bad))[:3])
        page.evaluate("window.__genDelay = 150")
        c0 = page.evaluate("window.__clips")
        t0 = time.time()
        while time.time() - t0 < 25 and page.evaluate("window.__clips") < c0 + 2:
            time.sleep(0.2)
        st = page.inner_text("p[aria-live='polite']")
        check(f"{label}: narration carries on", page.evaluate("window.__clips") >= c0 + 2 and "Sentence" in st, st)
        time.sleep(1)

    page.evaluate("clearInterval(window.__watch)")
    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
