"""Kokoro on iPhone: the app must load the small WebAssembly model (not the 326 MB WebGPU model),
and if a load ever kills the page, the next launch must not try the same thing again.
The Kokoro worker is replaced by a stand-in that records how it was asked to start and then fails like a
blocked download. The worker maps 'wasm' to the q8 model (about 92 MB) and 'webgpu' to fp32 (about 326 MB).
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_kokoro_mobile.py"""
import json, os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)

IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"
# iOS 26 Safari exposes WebGPU; pretend this browser does too.
GPU = "Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => ({}) }, configurable: true });"
FAKE_SPEECH = """
window.__utter=[];
const fake = { speaking:false, pending:false, paused:false,
 getVoices(){return [{voiceURI:'test-en', name:'Test Voice', lang:'en-US', localService:true, default:true}]},
 speak(u){ window.__utter.push(u.text); this._cur=u; this._t=setTimeout(()=>{ const c=this._cur; this._cur=null; c && c.onend && c.onend({}) }, 200);},
 cancel(){ clearTimeout(this._t); if(this._cur){ const u=this._cur; this._cur=null; u.onerror && u.onerror({error:'canceled'})}},
 pause(){}, resume(){}, addEventListener(){}, removeEventListener(){} };
Object.defineProperty(window,'speechSynthesis',{value:fake, configurable:true});
window.SpeechSynthesisUtterance = class { constructor(t){this.text=t;} };
"""

# Stand-in for the Kokoro worker only; other workers (PDF, summaries) are real.
SPY = """
window.__kinit = [];
const RealWorker = window.Worker;
window.Worker = function (url, opts) {
  if (!String(url).includes('kokoro.worker')) return new RealWorker(url, opts);
  const w = { onmessage: null, onerror: null, terminate() {}, addEventListener() {}, removeEventListener() {},
    postMessage(msg) {
      if (msg && msg.type === 'init') {
        window.__kinit.push(msg.device);
        setTimeout(() => w.onmessage && w.onmessage({ data: { type: 'error', message: 'model download blocked in test' } }), 300);
      }
    } };
  return w;
};
"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))


def hf_router(log):
    def handle(route):
        url = route.request.url
        log.append(url)
        name = url.split("/resolve/main/")[-1].split("?")[0] if "/resolve/main/" in url else url
        if name.endswith(".onnx"):
            return route.fulfill(status=503, body="blocked in test")
        if name == "config.json":
            return route.fulfill(status=200, content_type="application/json", body=json.dumps({"model_type": "style_text_to_speech_2", "architectures": ["StyleTextToSpeech2Model"]}))
        if name.endswith(".json"):
            return route.fulfill(status=200, content_type="application/json", body="{}")
        return route.fulfill(status=404, body="")
    return handle


def inits(page):
    return page.evaluate("window.__kinit")


with sync_playwright() as p:
    b = p.chromium.launch()

    def new_ctx(mobile=True):
        opts = dict(viewport={"width": 390, "height": 664}, user_agent=IPHONE_UA, device_scale_factor=3, is_mobile=True, has_touch=True) if mobile else dict(viewport={"width": 1280, "height": 860})
        ctx = b.new_context(service_workers="block", **opts)
        ctx.add_init_script(GPU + FAKE_SPEECH + SPY)
        log = []
        ctx.route("**/huggingface.co/**", hf_router(log))
        ctx.route("**/hf.co/**", hf_router(log))
        return ctx, log

    # 0. The REAL Kokoro worker starts and answers (no stand-in). Hugging Face is unreachable here,
    #    so a working engine reports a download error quickly; a broken one would stall or time out.
    rctx = b.new_context(service_workers="block", viewport={"width": 1280, "height": 860})
    rp = rctx.new_page()
    rp.goto(BASE + "#/settings")
    rp.click("button:has-text('Load Kokoro voices')")
    # Offline (build sandbox): a download error. Online (CI): loading steps, download progress or the voice list.
    rp.wait_for_function("() => document.body.innerText.includes(\"Kokoro couldn't start\") || !!document.querySelector('[data-kokoro-step]') || /MB of|Setting up|Warming up|Preview /.test(document.body.innerText)", timeout=25000)
    msg = rp.inner_text("main")
    check("real Kokoro worker runs and answers within seconds", any(t in msg for t in ["Kokoro couldn't start", "Step:", "MB of", "Setting up", "Warming up"]))
    check("real worker reports progress or a network error, not a stall", "didn't start" not in msg and "Couldn't reach" not in msg)
    rctx.close()

    # 1. iPhone: Settings explains the mode and the right size; loading asks for the small model only.
    ctx, log = new_ctx()
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE + "#/settings")
    page.wait_for_selector("[data-kokoro-constrained='ios']", timeout=15000)
    note = page.inner_text("[data-kokoro-constrained]")
    check("iPhone: Settings says Kokoro uses WebAssembly on iPhone", "On iPhone and iPad" in note)
    check("iPhone: download size shown as about 92 MB", "about 92 MB on this device" in page.inner_text("main"))
    check("iPhone: WebGPU backend option is hidden", page.locator("select:has(option[value='webgpu'])").count() == 0)
    page.click("button:has-text('Load Kokoro voices')")
    page.wait_for_function("() => document.body.innerText.includes(\"Kokoro couldn't start\") || document.body.innerText.includes('Try Kokoro again')", timeout=30000)
    check("iPhone: Kokoro starts on WebAssembly (92 MB q8 model)", inits(page) == ["wasm"], inits(page))
    check("iPhone: the error is shown instead of a crash", "model download blocked in test" in page.inner_text("main"))
    check("a failed load leaves no crash marker", page.evaluate("localStorage.getItem('pageflow:kokoroLoading')") is None)
    page.locator("[data-kokoro-constrained]").scroll_into_view_if_needed()
    page.screenshot(path=SHOTS + "k1-iphone-settings.png")

    # 2. Even with WebGPU chosen explicitly in saved settings, iPhone still uses the small model.
    page.evaluate("""() => { const s = JSON.parse(localStorage.getItem('pageflow:settings') || '{}'); s.kokoroDevice = 'webgpu'; localStorage.setItem('pageflow:settings', JSON.stringify(s)); }""")
    page.reload(); page.wait_for_selector("[data-kokoro-constrained='ios']")
    page.click("button:has-text('Load Kokoro voices'), button:has-text('Try Kokoro again')")
    page.wait_for_function("() => document.body.innerText.includes(\"Kokoro couldn't start\")", timeout=30000)
    check("iPhone with WebGPU saved: still WebAssembly", inits(page) == ["wasm"], inits(page))

    # 3. A normal reload during loading is not treated as a crash.
    page.evaluate("localStorage.removeItem('pageflow:kokoroBlocked'); localStorage.removeItem('pageflow:kokoroSafe')")
    page.reload(); page.wait_for_selector("[data-kokoro-constrained]")
    page.evaluate("localStorage.setItem('pageflow:kokoroLoading', JSON.stringify({at: Date.now(), device: 'wasm'}))")
    page.reload(); page.wait_for_selector("[data-kokoro-constrained]")
    check("normal reload is not treated as a crash", page.evaluate("localStorage.getItem('pageflow:kokoroBlocked')") is None)

    # 4. Simulated crash: the marker survives because the page was killed (no pagehide).
    crash = "localStorage.setItem('pageflow:kokoroLoading', JSON.stringify({at: Date.now(), device: '%s'}))"
    ctx2, log2 = new_ctx()
    ctx2.add_init_script("if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded','1'); localStorage.setItem('pageflow:settings', JSON.stringify({engine:'auto', webVoiceURI:'test-en'})); %s }" % (crash % "wasm"))
    pg = ctx2.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(BASE + "#/settings")
    pg.wait_for_selector("text=Kokoro closed PageFlow the last time it loaded", timeout=15000)
    check("after a crash: Settings explains what happened", True)
    check("after a crash: a message also appears at launch", pg.locator("[role=status], [role=alert]").filter(has_text="closed PageFlow").count() >= 1)
    check("after a crash: Kokoro is paused on this device", pg.evaluate("localStorage.getItem('pageflow:kokoroBlocked')") == "1")
    pg.screenshot(path=SHOTS + "k2-iphone-after-crash.png")

    # Listening now uses the browser voice without touching Kokoro.
    pg.goto(BASE + "#/library")
    pg.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    pg.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    pg.click("a[aria-label='Read The Quiet Orchard']")
    pg.wait_for_selector("article.reading [data-k]", timeout=15000)
    pg.locator("button[aria-label='Listen']:visible, button:visible:has-text('Listen')").first.click()
    pg.wait_for_function("window.__utter.length >= 2", timeout=15000)
    check("after a crash: narration falls back to the browser voice", True)
    check("after a crash: Kokoro is not started again", inits(pg) == [], inits(pg))
    pg.locator("button[aria-label^='Pause']:visible").first.click()

    # Try again is still possible, and asks for the small model.
    pg.goto(BASE + "#/settings")
    pg.click("button:has-text('Try Kokoro again')")
    pg.wait_for_function("() => document.body.innerText.includes(\"Kokoro couldn't start\")", timeout=30000)
    check("'Try Kokoro again' retries, on WebAssembly", inits(pg) == ["wasm"], inits(pg))
    ctx2.close()

    # 5. Desktop: an explicit WebGPU choice uses the full model; a crash there steps down to the small one.
    ctx3, log3 = new_ctx(mobile=False)
    ctx3.add_init_script("if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded','1'); localStorage.setItem('pageflow:settings', JSON.stringify({engine:'auto', kokoroDevice:'webgpu'})); }")
    d = ctx3.new_page()
    d.goto(BASE + "#/settings")
    d.wait_for_selector("button:has-text('Load Kokoro voices')")
    check("desktop: no iPhone note", d.locator("[data-kokoro-constrained]").count() == 0)
    d.click("button:has-text('Load Kokoro voices')")
    d.wait_for_function("() => document.body.innerText.includes(\"Kokoro couldn't start\")", timeout=30000)
    check("desktop with WebGPU chosen: starts on WebGPU", inits(d) == ["webgpu"], inits(d))
    ctx3.close()
    # Launch again with the marker a killed WebGPU load would leave behind.
    ctx4, log3 = new_ctx(mobile=False)
    ctx4.add_init_script("if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded','1'); localStorage.setItem('pageflow:settings', JSON.stringify({engine:'auto', kokoroDevice:'webgpu'})); %s }" % (crash % "webgpu"))
    d2 = ctx4.new_page()
    d2.goto(BASE + "#/settings")
    d2.wait_for_selector("[data-kokoro-constrained]", timeout=15000)
    txt = d2.inner_text("main")
    stepped = d2.evaluate("localStorage.getItem('pageflow:kokoroSafe')") == "1"
    check("desktop crash: steps down to low-memory mode", stepped and "low-memory mode" in txt)
    d2.click("button:has-text('Load Kokoro voices'), button:has-text('Try Kokoro again')")
    d2.wait_for_function("() => document.body.innerText.includes(\"Kokoro couldn't start\")", timeout=30000)
    check("desktop low-memory mode: starts on WebAssembly", inits(d2) == ["wasm"], inits(d2))
    d2.click("button:has-text('Use automatic again')")
    d2.wait_for_selector("[data-kokoro-constrained]", state="detached", timeout=5000)
    check("'Use automatic again' leaves low-memory mode", d2.evaluate("localStorage.getItem('pageflow:kokoroSafe')") is None)

    check("no page errors", not errors, errors[:3])
    b.close()

ok = sum(1 for _, c in results if c)
print(f"\n{ok}/{len(results)} passed")
raise SystemExit(0 if ok == len(results) else 1)
