"""Skipping 10 seconds (iPhone 14 view, stand-in Piper worker whose clips last as long as the sentence would).
Sentences are a few seconds long, so most skips cross into another sentence.
- Forward and back 10 s: the position moves by about 10 s, narration keeps playing (never shows paused),
  and the audio element is never paused, emptied or muted (in the background iOS then ends the session,
  "Not Playing", and suspends PageFlow).
- Lock screen: forward uses the system's skip size; dragging the lock-screen progress bar moves narration.
- Skipping past the end of a chapter goes into the next one; back at a chapter's start goes to the previous one.
- While paused, a skip moves the position and stays paused; play resumes there.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_skip.py"""
import os, re, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

SETUP = """
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () { window.__el = this; return realPlay.call(this).catch(() => undefined); };
// Record any mute, however brief (iOS ends the session for muted audio in the background).
window.__mutes = 0;
const mutedDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
Object.defineProperty(HTMLMediaElement.prototype, 'muted', { configurable: true, get() { return mutedDesc.get.call(this); },
  set(v) { if (v) window.__mutes++; mutedDesc.set.call(this, v); } });
window.__handlers = {};
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: { playbackState: 'none', metadata: null,
  setActionHandler(a, f) { window.__handlers[a] = f; }, setPositionState() {} } });
window.MediaMetadata = class { constructor(o) { Object.assign(this, o); } };
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('piper.worker')) return new RealWorker(url, opts);
  let dead = false; const send = (data, ms) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), ms || 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length) return; busy = true; const job = queue.shift();
    setTimeout(() => {
      busy = false; if (dead) return;
      const secs = Math.max(0.8, job.text.split(/\\s+/).length / 3.5);  // about Piper's pace
      const samples = new Float32Array(Math.round(22050 * secs));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 22050, genMs: 200 }); pump();
    }, 120);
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
  const playBtn = !!document.querySelector('button[aria-label="Play narration"]');
  const el = window.__el;
  if (playBtn) window.__bad.push('showed paused');
  else if (el && (el.paused || !el.getAttribute('src'))) window.__bad.push('element ' + (el.paused ? 'paused' : 'emptied'));
  else if (el && el.muted) window.__bad.push('element muted');  // iOS doesn't count muted audio as playing
}, 40); }"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

def secs(t):
    m, s = t.split(":")[-2:]
    return int(m) * 60 + int(s)

def pos(page):
    """(elapsed, total) in seconds, from the progress bar's label."""
    v = page.get_attribute("[role=slider][aria-label='Chapter position']", "aria-valuetext")
    a, b = v.split(" of ")
    return secs(a), secs(b)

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
    time.sleep(3)  # let a few sentences generate so durations are known

    # 1. Forward 10 s, then back 10 s, from the app's buttons.
    page.evaluate(WATCH)
    e0, _ = pos(page)
    page.click("button[aria-label='Forward 10 seconds']")
    time.sleep(1.5)
    e1, _ = pos(page)
    check("forward 10 s: moves about 10 s ahead", 8 <= e1 - e0 <= 14, (e0, e1))
    bad = page.evaluate("window.__bad")
    check("forward 10 s: keeps playing; never paused or reset", not bad, bad[:3])
    page.evaluate(WATCH)
    e2, _ = pos(page)
    page.click("button[aria-label='Back 10 seconds']")
    time.sleep(1.5)
    e3, _ = pos(page)
    check("back 10 s: moves about 10 s back", 6 <= (e2 + 1.5) - e3 <= 13, (e2, e3))
    bad = page.evaluate("window.__bad")
    check("back 10 s: keeps playing; never paused or reset", not bad, bad[:3])

    # 2. Lock screen: the system's skip size, and dragging the progress bar.
    page.evaluate(WATCH)
    e4, total = pos(page)
    page.evaluate("window.__handlers.seekforward({ action: 'seekforward', seekOffset: 15 })")
    time.sleep(1.5)
    e5, _ = pos(page)
    check("lock screen forward: uses the system's skip size (15 s)", 12 <= e5 - e4 <= 20, (e4, e5))
    page.evaluate(f"window.__handlers.seekto({{ action: 'seekto', seekTime: {total // 2} }})")
    time.sleep(1.5)
    e6, _ = pos(page)
    check("lock screen progress bar: dragging moves narration", abs(e6 - total // 2) <= 4, (e6, total // 2))
    bad = page.evaluate("window.__bad")
    check("lock screen skips: keep playing; never paused or reset", not bad, bad[:3])
    check("skips never mute the audio, even briefly", page.evaluate("window.__mutes") == 0, page.evaluate("window.__mutes"))
    page.evaluate("clearInterval(window.__watch)")

    # 3. Past the end of the chapter: into the next one; back at the start: the previous one.
    ch_before = page.evaluate("document.querySelector('[data-now-speaking] small')?.textContent.match(/Chapter (\\d+)/)?.[1]")
    _, total = pos(page)
    page.evaluate(f"window.__handlers.seekto({{ action: 'seekto', seekTime: {max(0, total - 3)} }})")
    time.sleep(1)
    page.click("button[aria-label='Forward 10 seconds']")
    page.wait_for_function(f"document.querySelector('[data-now-speaking] small')?.textContent.match(/Chapter (\\d+)/)?.[1] !== {ch_before!r}", timeout=6000)
    ch_after = page.evaluate("document.querySelector('[data-now-speaking] small')?.textContent.match(/Chapter (\\d+)/)?.[1]")
    check("forward past the chapter's end: goes into the next chapter", ch_after and ch_before and int(ch_after) == int(ch_before) + 1, (ch_before, ch_after))
    time.sleep(0.8)
    page.click("button[aria-label='Back 10 seconds']")
    page.click("button[aria-label='Back 10 seconds']")
    page.wait_for_function(f"document.querySelector('[data-now-speaking] small')?.textContent.match(/Chapter (\\d+)/)?.[1] === {ch_before!r}", timeout=6000)
    check("back at a chapter's start: goes to the previous chapter", True)

    # 4. Paused: skip moves the position and stays paused; play resumes there.
    time.sleep(1)
    page.click("button[aria-label='Pause narration']")
    page.wait_for_selector("button[aria-label='Play narration']")
    e7, _ = pos(page)
    page.click("button[aria-label='Back 10 seconds']")
    time.sleep(0.5)
    e8, _ = pos(page)
    check("paused: skip back moves the position and stays paused", e8 < e7 and page.locator("button[aria-label='Play narration']").count() == 1, (e7, e8))
    page.click("button[aria-label='Play narration']")
    page.wait_for_selector("button[aria-label='Pause narration']", timeout=5000)
    time.sleep(0.6)
    e9, _ = pos(page)
    check("paused: play resumes from the new position", abs(e9 - e8) <= 3, (e8, e9))

    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
