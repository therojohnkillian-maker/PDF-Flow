"""Piper and Kitten engines (iPhone 14 view, stand-in workers; the real models are checked by real_engines.py on GitHub).
- Settings shows four engines; Piper and Kitten download with progress, list their voices and preview them.
- Narration on the listening page uses the chosen engine and moves through sentences.
- Switching engine while listening keeps only one voice model in memory.
- Switching away from Kokoro while it loads doesn't mark Kokoro as having crashed.
- If an engine can't start, narration falls back to the browser voice and says why.
- Storage lists each engine's saved files, and Remove deletes them.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_engines.py"""
import os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

FAKES = """
window.__live = { kokoro: 0, piper: 0, kitten: 0 }; window.__maxLive = 0; window.__inits = []; window.__played = [];
window.__failInit = {}; window.__kokoroHang = false;
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  if (String(this.src).startsWith('blob:')) window.__played.push(this.src);
  return realPlay.call(this).catch(() => undefined);
};
// Browser speech stand-in, for the fallback check.
const utterances = [];
window.__spoken = utterances;
Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
  getVoices: () => [{ voiceURI: 'v-sam', name: 'Samantha', lang: 'en-US', localService: true }],
  speak(u) { utterances.push(u.text); setTimeout(() => { u.onstart && u.onstart(); setTimeout(() => u.onend && u.onend(), 300); }, 10); },
  cancel() {}, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {}, speaking: false, pending: false,
} });
window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
const RealWorker = window.Worker;
const total = () => window.__live.kokoro + window.__live.piper + window.__live.kitten;
window.Worker = function (url, opts) {
  const u = String(url);
  const kind = u.includes('piper.worker') ? 'piper' : u.includes('kitten.worker') ? 'kitten' : u.includes('kokoro.worker') ? 'kokoro' : null;
  if (!kind) return new RealWorker(url, opts);
  window.__live[kind]++; window.__maxLive = Math.max(window.__maxLive, total());
  let dead = false;
  const send = (data, ms) => setTimeout(() => !dead && w.onmessage && w.onmessage({ data }), ms || 0);
  const w = { onmessage: null, onerror: null, addEventListener() {}, removeEventListener() {},
    terminate() { if (!dead) { dead = true; window.__live[kind]--; } },
    postMessage(msg) {
      if (msg.type === 'init') {
        window.__inits.push(kind + ':' + (msg.voice || msg.device || ''));
        send({ type: 'alive' });
        if (kind === 'kokoro' && window.__kokoroHang) { send({ type: 'log', step: 'Loading model', at: 1 }, 50); return; }
        if (window.__failInit[kind]) { send({ type: 'error', message: 'stand-in failure' }, 200); return; }
        send({ type: 'log', step: 'Downloading the voice', at: 1 }, 20);
        send({ type: 'progress', loaded: 20, total: 100 }, 100);
        send({ type: 'progress', loaded: 100, total: 100 }, 250);
        if (kind === 'kokoro') send({ type: 'ready', backend: 'wasm', voices: [{ id: 'af_heart', name: 'Heart', language: 'en-us', gender: 'Female', overallGrade: 'A' }] }, 400);
        else send({ type: 'ready', backend: 'wasm', fromCache: false, voice: msg.voice }, 400);
      } else if (msg.type === 'generate') {
        send({ type: 'log', step: 'Running the model', at: 1 }, 5);
        const samples = new Float32Array(Math.round(24000 * 0.8));
        for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.05;
        send({ type: 'audio', id: msg.id, samples, sampleRate: 24000, genMs: 200 }, 200);
      }
    } };
  return w;
};
"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

def new_page(b, settings="{}"):
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 664}, is_mobile=True, has_touch=True, device_scale_factor=3)
    ctx.add_init_script(FAKES + f"if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({settings}));")
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    return ctx, page, errs

def import_book(page):
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    return page.get_attribute("a[aria-label='Read The Quiet Orchard']", "href").split("/read/")[1]

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errors = []

    # 1. Settings: four engines; Piper downloads, lists voices, previews.
    ctx, page, errs = new_page(b)
    page.goto(BASE + "#/settings")
    page.wait_for_selector("[data-engine-option=piper]")
    opts = page.locator("[data-engine-option]").all_inner_texts()
    check("Settings shows four engines: Kokoro, Piper, Kitten, Browser voices", len(opts) == 4 and all(any(n in o for o in opts) for n in ["Kokoro", "Piper", "Kitten", "Browser voices"]), [o.split("\n")[0] for o in opts])
    page.click("[data-engine-option=piper]")
    page.wait_for_selector("[data-neural-section=piper]")
    btn = page.inner_text("[data-neural-load]")
    check("Piper: offers to download the chosen voice with its size", "Download HFC Female" in btn and "63 MB" in btn, btn)
    voices = page.locator("[data-neural-section=piper] [role=radiogroup][aria-label='Piper voices'] [role=radio]").all_inner_texts()
    check("Piper: lists its five voices", len(voices) == 5 and "Lessac" not in " ".join(voices), [v.split("\n")[0] for v in voices])
    page.click("[data-neural-load]")
    page.wait_for_selector("[data-neural-status=piper]:has-text('Piper ready · HFC Female')", timeout=5000)
    check("Piper: downloads and is ready", page.evaluate("window.__inits").count("piper:en_US-hfc_female-medium") == 1, page.evaluate("window.__inits"))
    page.screenshot(path=SHOTS + "engines-piper-settings.png", full_page=True)
    page.click("button[aria-label='Preview Ryan']")
    page.wait_for_function("window.__played.length >= 1", timeout=5000)
    check("Piper: previewing another voice loads that voice and plays", "piper:en_US-ryan-medium" in page.evaluate("window.__inits") and page.evaluate("window.__live.piper") == 1, page.evaluate("[window.__inits, window.__live]"))

    # Kitten in Settings.
    page.click("[data-engine-option=kitten]")
    page.wait_for_selector("[data-neural-section=kitten]")
    kbtn = page.inner_text("[data-neural-load]")
    check("Kitten: offers one 41 MB download", "Download Kitten" in kbtn and "41 MB" in kbtn, kbtn)
    check("Kitten: lists its eight voices", page.locator("[aria-label='Kitten voices'] [role=radio]").count() == 8)
    page.click("button[aria-label='Preview Luna']")
    page.wait_for_function("window.__played.length >= 2", timeout=5000)
    check("Kitten: preview loads Kitten (and frees Piper) and plays", page.evaluate("window.__live") == {"kokoro": 0, "piper": 0, "kitten": 1}, page.evaluate("window.__live"))
    errors += errs; ctx.close()

    # 2. Narration with Piper, then switch to Kitten mid-listen from the voice switcher.
    ctx, page, errs = new_page(b, "{engine:'piper'}")
    book = import_book(page)
    page.goto(BASE + "#/listen/" + book)
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.startsWith('Piper')", timeout=8000)
    page.wait_for_function("window.__played.length >= 3", timeout=10000)
    status = page.inner_text("p[aria-live='polite']")
    check("narration: Piper narrates and moves through sentences", "Piper" in status and "Sentence" in status and "Narrated with Piper" in page.content(), status)
    page.locator("button[aria-label^='Voice:']").first.click()
    page.wait_for_selector("[role=radiogroup][aria-label='Narration engine'] button:has-text('Kitten')")
    page.click("[role=radiogroup][aria-label='Narration engine'] button:has-text('Kitten')")
    page.wait_for_function("document.querySelector('p[aria-live=\"polite\"]')?.textContent.startsWith('Kitten')", timeout=8000)
    n = page.evaluate("window.__played.length")
    page.wait_for_function(f"window.__played.length > {n + 1}", timeout=8000)
    check("switch mid-listen: Kitten takes over and narration continues", "Kitten" in page.inner_text("p[aria-live='polite']"))
    check("switch mid-listen: only one voice model in memory", page.evaluate("window.__live") == {"kokoro": 0, "piper": 0, "kitten": 1} and page.evaluate("window.__maxLive") == 1, page.evaluate("[window.__live, window.__maxLive]"))
    page.screenshot(path=SHOTS + "engines-switcher.png")
    errors += errs; ctx.close()

    # 3. Kokoro loading, then switch to Piper and reload: Kokoro must not be marked as crashed.
    ctx, page, errs = new_page(b)
    page.goto(BASE + "#/settings")
    page.evaluate("window.__kokoroHang = true")
    page.click("button:has-text('Load Kokoro voices')")
    page.wait_for_function("localStorage.getItem('pageflow:kokoroLoading') !== null", timeout=5000)
    page.click("[data-engine-option=piper]")
    page.click("[data-neural-load]")
    page.wait_for_selector("[data-neural-status=piper]:has-text('Piper ready')", timeout=5000)
    check("Kokoro mid-load → Piper: Kokoro's loading marker is cleared", page.evaluate("localStorage.getItem('pageflow:kokoroLoading')") is None)
    page.reload()
    page.wait_for_selector("[data-engine-option=kokoro]")
    page.click("[data-engine-option=kokoro]")
    blocked = page.evaluate("[localStorage.getItem('pageflow:kokoroBlocked'), localStorage.getItem('pageflow:kokoroSafe')]")
    check("Kokoro mid-load → Piper → reload: Kokoro isn't blocked or put in safe mode", blocked == [None, None], blocked)
    check("Kokoro mid-load → Piper → reload: no crash notice", page.locator("text=closed PageFlow").count() == 0)
    errors += errs; ctx.close()

    # 4. Kitten can't start: narration falls back to the browser voice and says why.
    ctx, page, errs = new_page(b, "{engine:'kitten'}")
    book = import_book(page)
    page.evaluate("window.__failInit = { kitten: true }")
    page.goto(BASE + "#/listen/" + book)
    page.evaluate("window.__failInit = { kitten: true }")
    page.wait_for_selector("button[aria-label='Play narration']", timeout=15000)
    page.click("button[aria-label='Play narration']")
    page.wait_for_function("window.__spoken.length >= 1", timeout=8000)
    check("Kitten fails: falls back to the browser voice", "Browser voice" in page.inner_text("p[aria-live='polite']"), page.inner_text("p[aria-live='polite']"))
    check("Kitten fails: says why", page.locator("text=Kitten could not start").count() >= 1)
    errors += errs; ctx.close()

    # 5. Storage: per-engine rows and Remove.
    ctx, page, errs = new_page(b)
    page.goto(BASE + "#/settings")
    page.evaluate("""async () => {
      const c = await caches.open('piper-voices');
      await c.put('https://huggingface.co/diffusionstudio/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx', new Response(new Uint8Array(2_000_000)));
      const k = await caches.open('kitten-tts');
      await k.put('https://huggingface.co/KittenML/kitten-tts-micro-0.8/resolve/main/model.onnx', new Response(new Uint8Array(1_000_000)));
    }""")
    page.reload()
    page.wait_for_selector("[data-model-row=piper]", timeout=5000)
    check("Storage: lists Piper and Kitten separately", page.locator("[data-model-row=kitten]").count() == 1 and "1.9 MB" in page.inner_text("[data-model-row=piper]"), page.inner_text("[data-model-row=piper]"))
    page.click("[data-engine-option=piper]")
    page.wait_for_selector("[aria-label='Piper voices'] :text('Saved on this device')", timeout=5000)
    amy = [r for r in page.locator("[aria-label='Piper voices'] [role=radio]").all_inner_texts() if r.startswith("Amy")][0]
    check("Piper voice list: shows Amy as saved on this device", "Saved on this device" in amy, amy.replace("\n", " "))
    page.click("button[aria-label='Remove Piper from this device']")
    page.click("button:has-text('Remove')")
    page.wait_for_selector("[data-model-row=piper]", state="detached", timeout=5000)
    check("Storage: Remove deletes Piper's files and keeps Kitten's", page.evaluate("caches.has('piper-voices')") is False and page.locator("[data-model-row=kitten]").count() == 1)
    errors += errs; ctx.close()

    check("no page errors", not errors, errors[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
