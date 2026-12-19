"""Kokoro voice previews on iPhone.
- iOS audio rule: media may only start inside a tap, or on an element that was started inside a tap.
  Emulated by making HTMLMediaElement.play() reject unless navigator.userActivation.isActive or the
  element was unlocked earlier.
- A stand-in Kokoro worker loads, warms up and generates slowly, like a phone on WebAssembly (6 s per clip, longer than the 5 s a tap stays "active" in Chrome)
  (Hugging Face is unreachable from the build environment, so the real model can't run here).
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_kokoro_preview.py"""
import os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

IOS_AUDIO = """
window.__played = []; window.__blocked = 0;
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  const ok = this.__unlocked || (navigator.userActivation && navigator.userActivation.isActive);
  if (!ok) { window.__blocked++; return Promise.reject(new DOMException('blocked by iOS rule', 'NotAllowedError')); }
  this.__unlocked = true;
  if (String(this.src).startsWith('blob:')) window.__played.push(this.src);
  return realPlay.call(this).catch(() => undefined);
};
"""

GEN_MS = 6000
FAKE_KOKORO = """
window.__gens = []; window.__genFail = false;
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('kokoro.worker')) return new RealWorker(url, opts);
  const send = (data) => setTimeout(() => w.onmessage && w.onmessage({ data }), 0);
  let busy = false; const queue = [];
  const pump = () => {
    if (busy || !queue.length) return;
    busy = true; const job = queue.shift(); window.__gens.push(job.voice);
    setTimeout(() => {
      busy = false;
      if (window.__genFail) send({ type: 'genError', id: job.id, message: 'test failure' });
      else { const samples = new Float32Array(24000 * 3); for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 20) * 0.1;
             send({ type: 'audio', id: job.id, samples, sampleRate: 24000, genMs: %d }); }
      pump();
    }, %d);
  };
  const w = { onmessage: null, onerror: null, terminate() {}, addEventListener() {}, removeEventListener() {},
    postMessage(msg) {
      if (msg.type === 'init') {
        send({ type: 'alive' });
        setTimeout(() => send({ type: 'progress', loaded: 50, total: 100 }), 100);
        setTimeout(() => send({ type: 'progress', loaded: 100, total: 100 }), 200);
        setTimeout(() => send({ type: 'ready', backend: 'wasm', voices: [
          { id: 'af_heart', name: 'Heart', language: 'en-us', gender: 'Female', overallGrade: 'A' },
          { id: 'af_alloy', name: 'Alloy', language: 'en-us', gender: 'Female', overallGrade: 'C' },
          { id: 'am_adam', name: 'Adam', language: 'en-us', gender: 'Male', overallGrade: 'F+' } ] }), 300);
        // Like the real worker: phones (skipWarm) get no background speed test.
        window.__skipWarm = !!msg.skipWarm;
        if (!msg.skipWarm) {
          setTimeout(() => { send({ type: 'warming' }); send({ type: 'log', step: 'Measuring speed with a test sentence', at: 1 }); }, 350);
          setTimeout(() => send({ type: 'speed', speed: window.__speed || 1.2 }), 2500);
        }
      } else if (msg.type === 'generate') { queue.push(msg); pump(); }
      else if (msg.type === 'cancel') { queue.length = 0; }
    } };
  return w;
};
""" % (GEN_MS, GEN_MS)

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 664}, is_mobile=True, has_touch=True, device_scale_factor=3)
    ctx.add_init_script(IOS_AUDIO + FAKE_KOKORO)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "#/settings")

    # iPhone: no background speed test (it would hold up the first preview); speed comes from the first sentence.
    page.click("button:has-text('Load Kokoro voices')")
    page.wait_for_selector("button[aria-label='Preview Heart']", timeout=5000)
    check("iPhone asks the worker to skip the speed test", page.evaluate("window.__skipWarm") is True)
    time.sleep(1.0)
    check("iPhone: no 'measuring…' speed test in front of the first preview", page.locator("[data-kokoro-measuring]").count() == 0 and page.locator("[data-kokoro-speed]").count() == 0)

    # Preview: generation takes a while; the counter runs; then the voice actually plays despite the iOS rule.
    page.locator("button[aria-label='Preview Heart']").tap()
    page.wait_for_selector("[data-preview-busy]", timeout=3000)
    time.sleep(2.2)
    busy = page.inner_text("[data-preview-busy]")
    check("preview shows a seconds counter", " s" in busy, busy)
    page.screenshot(path=SHOTS + "p1-preview-generating.png")
    page.wait_for_selector("[data-preview-busy]", state="detached", timeout=10000)
    time.sleep(0.4)
    check("preview plays after generation, under the iOS audio rule", len(page.evaluate("window.__played")) == 1, page.evaluate("[window.__played.length, window.__blocked]"))
    # 3 s of audio in 6 s of work = 0.5x.
    sp_text = page.inner_text("[data-kokoro-speed]") if page.locator("[data-kokoro-speed]").count() else ""
    check("iPhone: speed is shown after the first preview", "0.5×" in sp_text, sp_text)

    # Second tap on the same voice plays at once, with no new generation.
    page.wait_for_selector("button[aria-label='Preview Heart']", timeout=10000)  # first playback finished
    gens_before = len(page.evaluate("window.__gens"))
    page.locator("button[aria-label='Preview Heart']").tap()
    time.sleep(0.5)
    check("replaying a voice reuses its clip (no regeneration)", len(page.evaluate("window.__gens")) == gens_before)
    check("replayed clip plays immediately", len(page.evaluate("window.__played")) == 2, len(page.evaluate("window.__played")))

    # Rapid taps: only the newest voice is generated and played.
    page.evaluate("window.__gens = []; window.__played = []")
    page.locator("button[aria-label^='Preview Alloy'], button[aria-label^='Stop preview of Alloy']").first.tap()
    time.sleep(0.2)
    page.locator("button[aria-label='Preview Adam']").tap()
    page.wait_for_selector("[data-preview-busy]", state="detached", timeout=15000)
    time.sleep(0.5)
    gens = page.evaluate("window.__gens")
    check("switching voices doesn't pile up generations", gens.count("am_adam") == 1 and len(gens) <= 2, gens)
    check("only the newest preview plays", len(page.evaluate("window.__played")) == 1, page.evaluate("window.__played.length"))
    check("Adam's row shows it is playing", page.locator("button[aria-label='Stop preview of Adam']").count() == 1)

    # A failed generation shows its error instead of spinning.
    page.wait_for_selector("button[aria-label='Preview Adam']", timeout=10000)
    check("the row returns to Play when the clip ends", True)
    # Use a fresh page so no clip is cached for the failure check.
    page.reload(); page.wait_for_selector("button:has-text('Load Kokoro voices')")
    page.evaluate("window.__genFail = true")
    page.click("button:has-text('Load Kokoro voices')")
    page.wait_for_selector("button[aria-label='Preview Heart']", timeout=10000)
    page.locator("button[aria-label='Preview Heart']").tap()
    page.wait_for_selector("[data-preview-msg]", timeout=10000)
    msg = page.inner_text("[data-preview-msg]")
    check("a failed preview shows its error", "Couldn't generate the preview" in msg, msg)
    check("the spinner stops after a failure", page.locator("[data-preview-busy]").count() == 0)

    # Slow device: plain advice and a one-tap switch to browser voices; Premium voices listed first.
    sctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 664}, is_mobile=True, has_touch=True)
    sctx.add_init_script(IOS_AUDIO + FAKE_KOKORO + '''
      const vs = [{voiceURI:'v-basic', name:'Samantha', lang:'en-US', localService:true},
                  {voiceURI:'v-enh', name:'Daniel (Enhanced)', lang:'en-GB', localService:true},
                  {voiceURI:'v-prem', name:'Ava (Premium)', lang:'en-US', localService:true}];
      Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => vs, speak() {}, cancel() {}, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} }, configurable: true });
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };''')
    sp = sctx.new_page()
    sp.on("pageerror", lambda e: errors.append(str(e)))
    sp.goto(BASE + "#/settings")
    sp.click("button:has-text('Load Kokoro voices')")
    sp.wait_for_selector("button[aria-label='Preview Heart']", timeout=5000)
    # On iPhone the speed is known after the first preview (3 s of audio in 6 s = 0.5x).
    sp.locator("button[aria-label='Preview Heart']").tap()
    sp.wait_for_selector("[data-kokoro-slow]", timeout=15000)
    slow = sp.inner_text("[data-kokoro-slow]")
    check("slow device: says Kokoro is slower than real time", "slower than real time" in slow and "0.5×" in slow, slow[:80])
    check("slow device on iPhone: explains Premium/Enhanced voices", "Premium or Enhanced" in slow and "Spoken Content" in slow)
    check("slow device: offers the faster Piper and Kitten engines", sp.locator("[data-kokoro-slow] button:has-text('Use Piper')").count() == 1 and sp.locator("[data-kokoro-slow] button:has-text('Use Kitten')").count() == 1)
    sp.locator("[data-kokoro-slow]").scroll_into_view_if_needed()
    sp.screenshot(path=SHOTS + "p2-slow-device.png")
    sp.click("[data-kokoro-slow] button:has-text('Use browser voices')")
    sp.wait_for_selector("div[role=radiogroup][aria-label='Voices'] >> text=Ava", timeout=5000)
    rows = sp.locator("div[role=radiogroup][aria-label='Voices'] > div").all_inner_texts()
    check("browser voices: Premium first, then Enhanced", len(rows) >= 3 and "Ava" in rows[0] and "Premium" in rows[0] and "Daniel" in rows[1] and "Enhanced" in rows[1], [r.replace(chr(10), ' ')[:40] for r in rows[:3]])
    check("browser voices: no 'add Premium voices' tip when they're installed", sp.locator("[data-premium-help]").count() == 0)
    sctx.close()

    # iPhone with only standard voices: the voice list explains how to add Premium/Enhanced voices.
    bctx = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 664}, is_mobile=True, has_touch=True)
    bctx.add_init_script('''localStorage.setItem('pageflow:settings', JSON.stringify({engine:'webspeech'}));
      const vs = [{voiceURI:'v-basic', name:'Samantha', lang:'en-US', localService:true}];
      Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => vs, speak() {}, cancel() {}, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} }, configurable: true });
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };''')
    bp = bctx.new_page()
    bp.on("pageerror", lambda e: errors.append(str(e)))
    bp.goto(BASE + "#/settings")
    bp.wait_for_selector("[data-premium-help]", timeout=5000)
    tip = bp.inner_text("[data-premium-help]")
    check("iPhone without Premium voices: explains how to add them", "No Premium or Enhanced voices" in tip and "Spoken Content" in tip, tip[:80])
    bctx.close()

    check("no page errors", not errors, errors[:3])
    b.close()

ok = sum(1 for _, c in results if c)
print(f"\n{ok}/{len(results)} passed")
raise SystemExit(0 if ok == len(results) else 1)
