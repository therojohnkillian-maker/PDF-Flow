"""Narration recovers when the voice engine fails in the background (iPhone 14 view, stand-in Piper worker).
On iPhone, iOS can stop or freeze a web app's worker in the background (for example under memory pressure).
Narration should carry on by itself, without the user unlocking the phone:
- The Piper worker crashes mid-narration: a new one starts and narration continues.
- The Piper worker stops answering: it is replaced within about 30 s (not 2 minutes of silence) and narration continues.
- One sentence can't be generated: it's skipped and narration continues.
Throughout, the audio element keeps playing (silence while waiting), so iOS keeps PageFlow running.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_engine_recovery.py"""
import os, re, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

# window.__mode: 'ok' | 'crash' (next generate crashes the worker) | 'freeze' (worker stops answering)
# window.__badText: a sentence containing this text fails to generate.
SETUP = """
window.__mode = 'ok'; window.__badText = null; window.__workers = 0;
const realPlay = HTMLMediaElement.prototype.play;
window.__clips = 0;  // sentences actually started (real clips, not the silent filler)
HTMLMediaElement.prototype.play = function () { window.__el = this; if (String(this.src).startsWith('blob:')) window.__clips++; return realPlay.call(this).catch(() => undefined); };
window.__hide = (h) => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => h ? 'hidden' : 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); };
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('piper.worker')) return new RealWorker(url, opts);
  window.__workers++;
  let dead = false, frozen = false;
  const send = (data, ms) => setTimeout(() => !dead && !frozen && w.onmessage && w.onmessage({ data }), ms || 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length || frozen) return; busy = true; const job = queue.shift();
    if (window.__mode === 'crash') { window.__mode = 'ok'; dead = true; setTimeout(() => w.onerror && w.onerror({ message: 'worker crashed (stand-in)' }), 10); return; }
    if (window.__mode === 'freeze') { window.__mode = 'ok'; frozen = true; return; }
    send({ type: 'log', step: 'Running the model', at: 1 });
    setTimeout(() => {
      busy = false; if (dead || frozen) return;
      if (window.__badText && job.text.includes(window.__badText)) { send({ type: 'genError', id: job.id, message: 'could not voice this sentence (stand-in)' }); pump(); return; }
      const secs = Math.max(0.6, job.text.split(/\\s+/).length / 6);
      const samples = new Float32Array(Math.round(22050 * secs));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 22050, genMs: 150 }); pump();
    }, 150);
  };
  const w = { onmessage: null, onerror: null, addEventListener() {}, removeEventListener() {}, terminate() { dead = true; },
    postMessage(msg) {
      if (dead) return;
      if (msg.type === 'init') send({ type: 'ready', backend: 'wasm', fromCache: true, voice: msg.voice }, 300);
      else if (msg.type === 'generate') { queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue.length = 0; }
    } };
  return w;
};
"""

# A clip that has just finished reads as paused (and ended) for a moment, until the handler that starts the next
# sentence runs; slow machines can catch that. Anything else paused, muted or emptied is a real stop.
WATCH = """() => { window.__bad = []; clearInterval(window.__watch); window.__watch = setInterval(() => {
  const el = window.__el; if (!el) return;
  const endedClip = el.paused && el.ended && String(el.src).startsWith('blob:');
  if (endedClip) return;
  if (el.paused || el.muted || !el.getAttribute('src'))
    window.__bad.push((el.paused ? 'paused' : el.muted ? 'muted' : 'emptied') + ` (src ${String(el.src).slice(0, 5)}, ended ${el.ended}, t ${el.currentTime.toFixed(2)}/${(el.duration || 0).toFixed(2)})`);
}, 50); }"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)

def sentence(page):
    m = re.search(r"Sentence (\d+)", page.inner_text("p[aria-live='polite']"))
    return int(m.group(1)) if m else -1

def status(page):
    return page.inner_text("p[aria-live='polite']")

def start(b, sample="quiet-orchard.pdf", bad_text=None):
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    ctx.add_init_script(SETUP + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'piper'}));")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + sample])
    page.wait_for_selector("a[aria-label^='Read ']", timeout=30000)
    book = page.get_attribute("a[aria-label^='Read ']", "href").split("/read/")[1]
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    if bad_text:
        page.evaluate(f"window.__badText = {bad_text!r}")
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=8000)
    time.sleep(2)
    page.evaluate("window.__hide(true)")  # screen locked
    page.evaluate(WATCH)
    return ctx, page, errs

def keeps_going(page, wait_s, need=16):
    """Narration plays `need` more sentences within wait_s seconds: more than the 12 prepared ahead in the
    background, so it can't pass on sentences generated before the failure."""
    c0 = page.evaluate("window.__clips")
    t0 = time.time()
    while time.time() - t0 < wait_s:
        if page.evaluate("window.__clips") >= c0 + need and "Sentence" in status(page):
            return True, f"{need} sentences in {time.time() - t0:.1f} s"
        time.sleep(0.25)
    return False, f"{page.evaluate('window.__clips') - c0} sentences; now: {status(page)}"

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errors = []

    # A. The worker crashes in the background.
    ctx, page, errs = start(b)
    page.evaluate("window.__mode = 'crash'")
    ok, info = keeps_going(page, 60)
    check("worker crashes in the background: narration continues by itself", ok, info)
    check("worker crashes: a new worker was started", page.evaluate("window.__workers") >= 2, page.evaluate("window.__workers"))
    bad = page.evaluate("window.__bad")
    check("worker crashes: the audio element keeps playing throughout", not bad, bad[:3])
    errors += errs; ctx.close()

    # B. The worker stops answering in the background.
    ctx, page, errs = start(b)
    page.evaluate("window.__mode = 'freeze'")
    ok, info = keeps_going(page, 90)
    check("worker stops answering: replaced within about 30 s and narration continues", ok, info)
    bad = page.evaluate("window.__bad")
    check("worker stops answering: the audio element keeps playing throughout", not bad, bad[:3])
    errors += errs; ctx.close()

    # C. One sentence can't be generated: every chapter of this sample ends with "Chapter N ends here...",
    #    which the stand-in always fails. Narration should skip it and go on into the next chapter.
    ctx, page, errs = start(b, "tidal-cities.epub", "ends here")
    chap = lambda: page.evaluate("+(document.querySelector('[data-now-speaking] small')?.textContent.match(/Chapter (\\d+)/)?.[1] || 0)")
    c0 = chap()
    t0 = time.time()
    while time.time() - t0 < 20 and not (chap() > c0 and "Sentence" in status(page)):
        time.sleep(0.25)
    check("a sentence can't be generated: it's skipped and narration continues", chap() > c0 and "Sentence" in status(page), (c0, chap(), status(page)))
    bad = page.evaluate("window.__bad")
    check("a sentence fails: the audio element keeps playing throughout", not bad, bad[:3])
    errors += errs; ctx.close()

    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
