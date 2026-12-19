"""Kokoro slower than real time: the player says so once and offers Piper (desktop, stand-in workers).
- Kokoro at 0.4x real time: narration has to wait for sentences, and a notice says Kokoro is slower than
  real time on this device, with a "Use Piper" button.
- The button switches to Piper and narration carries on in Piper.
- The notice is shown once per device: after a reload, narrating with slow Kokoro again doesn't repeat it.
- Kokoro faster than real time: no notice.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_slow_kokoro_hint.py"""
import os, json, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)

# window.__kokoroX: Kokoro's seconds of speech per second of work. Piper is a quick stand-in.
FAKES = """
window.__kokoroX = window.__kokoroX || 0.4; window.__piperClips = 0;
const RealWorker = window.Worker;
function fake(onGenerate, readyMsg) {
  const w = { onmessage: null, onerror: null, terminate() { w.dead = true; }, addEventListener() {}, removeEventListener() {} };
  const send = (data, ms) => setTimeout(() => !w.dead && w.onmessage && w.onmessage({ data }), ms || 0);
  let busy = false; let queue = [];
  const pump = () => {
    if (busy || !queue.length || w.dead) return; busy = true; const job = queue.shift();
    const secs = 0.8; const ms = onGenerate(secs);
    setTimeout(() => {
      busy = false; if (w.dead) return;
      const samples = new Float32Array(Math.round(24000 * secs));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
      send({ type: 'audio', id: job.id, samples, sampleRate: 24000, genMs: ms }); pump();
    }, ms);
  };
  w.postMessage = (msg) => {
    if (w.dead) return;
    if (msg.type === 'init') readyMsg(send, msg);
    else if (msg.type === 'generate') { queue.push(msg); pump(); }
    else if (msg.type === 'cancel') { queue = []; }
  };
  return w;
};
window.Worker = function (url, opts) {
  const u = String(url);
  if (u.includes('kokoro.worker')) return fake((s) => s / window.__kokoroX * 1000, (send) => {
    send({ type: 'alive' });
    send({ type: 'ready', backend: 'wasm', voices: [{ id: 'af_heart', name: 'Heart', language: 'en-us', gender: 'Female', overallGrade: 'A' }] }, 50);
    send({ type: 'speed', speed: window.__kokoroX }, 100);
  });
  if (u.includes('piper.worker')) return fake((s) => { window.__piperClips++; return s / 4 * 1000; }, (send, msg) =>
    send({ type: 'ready', backend: 'wasm', fromCache: true, voice: msg.voice }, 100));
  return new RealWorker(url, opts);
};
"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)

NOTICE = "[role=status]:has-text('slower than real time')"

def open_book(page):
    page.goto(BASE); page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    return page.get_attribute("a[aria-label='Read The Quiet Orchard']", "href").split("/read/")[1]

def listen(page, book, secs):
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    page.click("button[aria-label='Play narration']")
    t0 = time.time()
    while time.time() - t0 < secs:
        if page.locator(NOTICE).count(): return True
        time.sleep(0.25)
    return False

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errors = []

    ctx = b.new_context(service_workers="block", viewport={"width": 1400, "height": 900})
    ctx.add_init_script(FAKES + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'kokoro'}));")
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    book = open_book(page)
    shown = listen(page, book, 25)
    check("slow Kokoro: the player says it's slower than real time", shown)
    text = page.inner_text(NOTICE) if shown else ""
    check("the notice gives this device's speed", "0.4×" in text, text[:120])
    check("the notice offers Piper", page.locator("button[data-faster-engine='piper']").count() == 1)
    page.screenshot(path=SHOTS + "slow-kokoro-hint.png")
    if shown:
        page.click("button[data-faster-engine='piper']")
    t0 = time.time()
    while time.time() - t0 < 15 and page.evaluate("window.__piperClips") < 3:
        time.sleep(0.25)
    engine = json.loads(page.evaluate("localStorage.getItem('pageflow:settings')") or "{}").get("engine")
    check("the button switches the engine to Piper", engine == "piper", engine)
    check("narration carries on in Piper", page.evaluate("window.__piperClips") >= 3, page.evaluate("window.__piperClips"))
    check("the notice goes away after switching", page.locator(NOTICE).count() == 0)

    # Once per device: back to Kokoro, reload, narrate again; no second notice.
    page.evaluate("""() => { const s = JSON.parse(localStorage.getItem('pageflow:settings') || '{}'); s.engine = 'kokoro';
      localStorage.setItem('pageflow:settings', JSON.stringify(s)); }""")
    page.reload()
    again = listen(page, book, 12)
    check("the notice isn't repeated on this device", not again)
    ctx.close()

    # Fast Kokoro: no notice.
    fctx = b.new_context(service_workers="block", viewport={"width": 1400, "height": 900})
    fctx.add_init_script("window.__kokoroX = 5;" + FAKES + "if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'kokoro'}));")
    fp = fctx.new_page()
    fp.on("pageerror", lambda e: errors.append(str(e)))
    fbook = open_book(fp)
    check("fast Kokoro: no notice", not listen(fp, fbook, 8))
    fctx.close()
    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
