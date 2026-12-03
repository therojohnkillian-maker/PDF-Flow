"""Listening page stays still between sentences (desktop, Kokoro).
- No spinner and no "Preparing narration…" flash when the next sentence was already prepared.
- The Chapters panel doesn't move when a sentence of a different length starts.
- A sentence that isn't ready yet still shows the spinner, so slow devices aren't left without feedback.
A stand-in Kokoro worker is used (Hugging Face is unreachable from the build environment).
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_listen_smooth.py"""
import os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)

FAKE_KOKORO = """
window.__genMs = 60;
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('kokoro.worker')) return new RealWorker(url, opts);
  const send = (data) => setTimeout(() => w.onmessage && w.onmessage({ data }), 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length) return;
    busy = true; const job = queue.shift();
    setTimeout(() => {
      busy = false;
      const samples = new Float32Array(Math.round(24000 * 0.7));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 24000, genMs: window.__genMs });
      pump();
    }, window.__genMs);
  };
  const w = { onmessage: null, onerror: null, terminate() {}, addEventListener() {}, removeEventListener() {},
    postMessage(msg) {
      if (msg.type === 'init') {
        send({ type: 'alive' });
        setTimeout(() => send({ type: 'ready', backend: 'webgpu', voices: [
          { id: 'af_heart', name: 'Heart', language: 'en-us', gender: 'Female', overallGrade: 'A' } ] }), 50);
        setTimeout(() => send({ type: 'speed', speed: 5 }), 100);
      } else if (msg.type === 'generate') { queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue.length = 0; }
    } };
  return w;
};
"""

# Records every animation frame: is the play button a spinner, the status line, and where the Chapters heading sits.
WATCH = """() => {
  window.__frames = [];
  const tick = () => {
    const btn = document.querySelector('button[aria-label="Pause narration"], button[aria-label="Play narration"]');
    const h = [...document.querySelectorAll('h2')].find((e) => e.textContent === 'Chapters');
    const st = document.querySelector('p[aria-live="polite"]');
    window.__frames.push({ spin: !!btn?.querySelector('.animate-spin'), status: st?.textContent || '',
      top: h ? Math.round(h.getBoundingClientRect().top) : null, t: performance.now() });
    window.__raf = requestAnimationFrame(tick);
  };
  tick();
}"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(service_workers="block", viewport={"width": 1600, "height": 900})
    ctx.add_init_script(FAKE_KOKORO + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'kokoro'}));")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE); page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    href = page.get_attribute("a[aria-label='Read The Quiet Orchard']", "href")
    book = href.split("/read/")[1]
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)

    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.includes('Sentence')", timeout=15000)
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]').textContent.includes('Kokoro')", timeout=15000)
    time.sleep(1.0)  # let prefetch fill the queue
    page.evaluate(WATCH)
    start = page.evaluate("document.querySelector('p[aria-live=\"polite\"]').textContent")
    time.sleep(5.0)  # ~6 sentence changes at 0.7 s each
    frames = page.evaluate("cancelAnimationFrame(window.__raf), window.__frames")
    end = page.evaluate("document.querySelector('p[aria-live=\"polite\"]').textContent")
    page.screenshot(path=SHOTS + "listen-smooth.png")

    sentences = {f["status"] for f in frames if "Sentence" in f["status"]}
    check("narration moved through several sentences", len(sentences) >= 4, (start, end, len(sentences)))
    spin = [f for f in frames if f["spin"]]
    check("no spinner flash between prepared sentences", not spin, len(spin))
    prep = [f for f in frames if "Preparing" in f["status"]]
    check("no 'Preparing narration…' flash between prepared sentences", not prep, len(prep))
    tops = {f["top"] for f in frames}
    check("Chapters panel doesn't move as sentences change", len(tops) == 1, sorted(tops))
    check("page itself doesn't scroll", page.evaluate("document.querySelector('main').scrollTop") == 0)

    # A sentence that isn't ready still shows that narration is waiting.
    page.evaluate("window.__genMs = 2500")
    page.click("button[aria-label='Pause narration']")
    page.click("button[aria-label='Play narration']")
    # Jump ahead past the prefetched sentences so the next one has to be generated.
    page.locator("[data-chapter-list] button").last.click()
    page.wait_for_function("!!document.querySelector('button[aria-label=\"Pause narration\"] .animate-spin')", timeout=3000)
    check("a sentence that isn't ready shows the spinner", True)
    check("no page errors", not errors, errors)
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
