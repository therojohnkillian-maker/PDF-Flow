"""Background playback (iPhone 14 view, stand-in Piper worker).
iOS keeps a web app running in the background only while its audio is playing, so the audio element must
never stop between sentences. These checks can't reproduce iOS suspending the app; they check what PageFlow
controls. The real test is on the phone (lock the screen and listen).
- A slow sentence: the element keeps playing (silence on a loop) and is never paused or emptied, then the sentence plays.
- Chapter boundary: the next chapter's first sentences are generated before the current chapter ends.
- Paused by something else (call, Siri, headphones): player and lock screen show paused; the lock-screen play resumes.
- Lock-screen next: moves on without resetting the audio element.
- Engine fails while in the background: pauses with a notice, no switch to browser speech.
- Sleep timer still stops when timers are frozen (end time checked on audio updates).
- Audio session set to "playback"; lock-screen metadata shows the chapter; position state is valid.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_background.py"""
import os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

SETUP = """
window.__genDelay = 150; window.__generated = []; window.__failInit = false; window.__clip = 0.6;
window.__skip = 0; const realNow = Date.now; Date.now = () => realNow() + window.__skip;
// Remember the audio element PageFlow plays through, and log what it plays.
window.__plays = [];
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  window.__el = this; window.__plays.push(String(this.src).slice(0, 5));
  return realPlay.call(this).catch(() => undefined);
};
// Lock screen (Media Session) and audio session stand-ins that record what PageFlow sets.
window.__handlers = {}; window.__positions = []; window.__meta = null;
const ms = { playbackState: 'none',
  set metadata(m) { window.__meta = m; }, get metadata() { return window.__meta; },
  setActionHandler(a, f) { window.__handlers[a] = f; },
  setPositionState(p) {
    if (!(p.duration > 0) || p.position < 0 || p.position > p.duration || !(p.playbackRate > 0)) throw new TypeError('bad position state');
    window.__positions.push(p);
  } };
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: ms });
window.MediaMetadata = class { constructor(o) { Object.assign(this, o); } };
Object.defineProperty(navigator, 'audioSession', { configurable: true, value: { type: 'auto' } });
// Browser speech stand-in: records anything spoken.
window.__spoken = [];
Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
  getVoices: () => [{ voiceURI: 'v', name: 'Samantha', lang: 'en-US', localService: true }],
  speak(u) { window.__spoken.push(u.text); }, cancel() {}, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} } });
window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
window.__hide = (hidden) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); document.dispatchEvent(new Event('visibilitychange')); };
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('piper.worker')) return new RealWorker(url, opts);
  let dead = false;
  const send = (data, ms) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), ms || 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length) return;
    busy = true; const job = queue.shift();
    window.__generated.push(job.text);
    send({ type: 'log', step: 'Running the model', at: 1 });
    setTimeout(() => {
      busy = false; if (dead) return;
      const samples = new Float32Array(Math.round(22050 * window.__clip));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 22050, genMs: window.__genDelay });
      pump();
    }, window.__genDelay);
  };
  const w = { onmessage: null, onerror: null, addEventListener() {}, removeEventListener() {}, terminate() { dead = true; },
    postMessage(msg) {
      if (msg.type === 'init') {
        if (window.__failInit) { send({ type: 'error', message: 'stand-in failure' }, 100); return; }
        send({ type: 'ready', backend: 'wasm', fromCache: true, voice: msg.voice }, 100);
      } else if (msg.type === 'generate') { queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue.length = 0; }
    } };
  return w;
};
"""

# Samples the audio element every 50 ms while narration is "playing": it must never be paused or empty.
WATCH = """() => { window.__bad = []; window.__watch = setInterval(() => {
  const st = document.querySelector('p[aria-live="polite"]')?.textContent || '';
  const el = window.__el;
  if (!el || !/Sentence|Preparing/.test(st)) return;
  // A clip that has just finished reads as paused and ended until the next sentence starts; that moment is fine.
  if (el.paused && el.ended && String(el.src).startsWith('blob:')) return;
  if (el.paused || el.muted || !el.getAttribute('src')) window.__bad.push({ st, paused: el.paused, muted: el.muted, src: (el.getAttribute('src') || '').slice(0, 5) });
}, 50); }"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

def setup(b):
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 664}, is_mobile=True, has_touch=True)
    ctx.add_init_script(SETUP + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'piper'}));")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "tidal-cities.epub"])
    page.wait_for_selector("a[aria-label^='Read ']", timeout=30000)
    book = page.get_attribute("a[aria-label^='Read ']", "href").split("/read/")[1]
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    return ctx, page, errs

status = lambda page: page.inner_text("p[aria-live='polite']")

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errors = []

    # 1. Slow sentence, and the chapter boundary.
    ctx, page, errs = setup(b)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=8000)
    check("audio session set to 'playback'", page.evaluate("navigator.audioSession.type") == "playback")
    meta = page.evaluate("({ title: window.__meta?.title, album: window.__meta?.album })")
    check("lock screen shows the chapter title and the book", meta["title"] and meta["album"] and meta["title"] != meta["album"], meta)
    check("lock screen position state is set and valid", len(page.evaluate("window.__positions")) >= 1)
    page.evaluate(WATCH)
    page.evaluate("window.__genDelay = 1500")  # the next sentences take longer than the current one lasts
    time.sleep(0.2)
    page.evaluate("window.__plays = []")
    time.sleep(4.5)
    plays = page.evaluate("window.__plays")
    bad = page.evaluate("window.__bad")
    check("slow sentence: silence keeps the audio element playing during the gap", "data:" in plays, plays[:8])
    check("slow sentence: the element is never paused or emptied while narrating", not bad, bad[:3])
    check("slow sentence: the real sentence plays once it's ready", plays.count("blob:") >= 1, plays[:8])
    page.evaluate("window.__genDelay = 150")

    # Chapter boundary: when the chapter's last sentence is playing, the next chapter's opening is already generated.
    page.wait_for_function("""(() => { const m = /Sentence (\\d+) of (\\d+)/.exec(document.querySelector('p[aria-live="polite"]')?.textContent || ''); return m && +m[1] === +m[2]; })()""", timeout=30000)
    gen = page.evaluate("window.__generated")
    check("chapter boundary: next chapter's first sentences are prepared before this chapter ends", any(t.startswith("Part 2") or "Part 2" in t for t in gen), [g[:20] for g in gen[-6:]])
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence 1 of')", timeout=10000)
    bad = page.evaluate("window.__bad")
    check("chapter boundary: narration carries on into the next chapter without the element stopping", not bad, bad[:3])
    check("chapter boundary: the lock screen title follows the new chapter", page.evaluate("window.__meta?.title") != meta["title"], page.evaluate("window.__meta?.title"))
    page.evaluate("clearInterval(window.__watch)")

    # 2. Paused by something else, then resumed from the lock screen.
    page.evaluate("window.__el.pause()")
    page.wait_for_selector("button[aria-label='Play narration']", timeout=3000)
    check("paused by something else: player shows paused", True)
    check("paused by something else: lock screen shows paused", page.evaluate("navigator.mediaSession.playbackState") == "paused")
    page.evaluate("window.__handlers.play()")
    page.wait_for_selector("button[aria-label='Pause narration']", timeout=5000)
    check("lock-screen play resumes", page.evaluate("navigator.mediaSession.playbackState") == "playing" and not page.evaluate("window.__el.paused"))

    # 3. Lock-screen next: moves on without resetting the element.
    page.evaluate(WATCH)
    before = status(page)
    page.evaluate("window.__handlers.nexttrack()")
    page.wait_for_function(f"document.querySelector('p[aria-live=\"polite\"]')?.textContent !== {before!r}", timeout=5000)
    time.sleep(1.2)
    bad = page.evaluate("window.__bad")
    check("lock-screen next: moves on and keeps playing", "Sentence" in status(page) and page.evaluate("navigator.mediaSession.playbackState") == "playing", status(page))
    check("lock-screen next: the audio element is never reset", not bad, bad[:3])
    page.evaluate("clearInterval(window.__watch)")

    # 4. Sleep timer with frozen timers: the end time is checked on audio updates.
    page.locator("button:has-text('Sleep timer')").first.click()
    page.locator("button:text-is('15 min')").first.click()
    page.evaluate("window.__skip = 16 * 60 * 1000")  # 16 minutes pass without the timer firing
    page.wait_for_selector("button[aria-label='Play narration']", timeout=5000)
    check("sleep timer stops on time even when timers are frozen", page.locator("text=Sleep timer ended").count() >= 1)

    # Sleep timer while silence loops (the next sentence takes longer than the timer): still stops on time.
    page.evaluate("window.__skip = 0")
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=8000)
    page.evaluate("window.__genDelay = 60000")  # the next sentence won't be ready: silence loops
    page.locator("button:has-text('Sleep timer')").first.click()
    page.locator("button:text-is('15 min')").first.click()
    page.wait_for_function("window.__el && String(window.__el.src).startsWith('data:') && !window.__el.paused", timeout=8000)
    page.evaluate("window.__skip = 16 * 60 * 1000")
    page.wait_for_selector("button[aria-label='Play narration']", timeout=5000)
    check("sleep timer stops on time while silence loops", page.locator("text=Sleep timer ended").count() >= 1 and page.evaluate("window.__el.paused"))
    page.evaluate("window.__genDelay = 150; window.__skip = 0")
    errors += errs; ctx.close()

    # 5. In the background the engine fails: pause with a notice, no browser speech.
    ctx, page, errs = setup(b)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=8000)
    page.evaluate("window.__handlers.pause()")
    page.evaluate("window.__failInit = true; window.__pageflowEngines.piper.unload(); window.__hide(true)")
    page.evaluate("window.__handlers.play()")
    page.wait_for_selector("text=stopped while PageFlow was in the background", timeout=5000)
    check("background failure: pauses and says why", "Play narration" in page.content())
    check("background failure: doesn't switch to browser speech", page.evaluate("window.__spoken.length") == 0)
    page.evaluate("window.__hide(false)")
    errors += errs; ctx.close()

    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
