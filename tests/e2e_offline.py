"""Offline check: the app caches itself, then opens, reads and narrates with the network turned off.
Serve dist/ under a subpath like GitHub Pages, e.g. /tmp/site/PDF-Flow -> dist, then run with
PAGEFLOW_URL=http://localhost:4174/PDF-Flow/ python3 tests/e2e_offline.py"""
import os, time
from playwright.sync_api import sync_playwright
BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4174/PDF-Flow/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
FAKE = """
window.__utter=[];
const fake = { speaking:false, pending:false, paused:false,
 getVoices(){return [{voiceURI:'test-en', name:'Test Voice (Female)', lang:'en-US', localService:true, default:true}]},
 speak(u){ window.__utter.push({text:u.text}); this._cur=u; this._t=setTimeout(()=>{ const c=this._cur; this._cur=null; c && c.onend && c.onend({}) }, 250);},
 cancel(){ clearTimeout(this._t); if(this._cur){ const u=this._cur; this._cur=null; u.onerror && u.onerror({error:'canceled'})}},
 pause(){}, resume(){}, addEventListener(){}, removeEventListener(){} };
Object.defineProperty(window,'speechSynthesis',{value:fake, configurable:true});
window.SpeechSynthesisUtterance = class { constructor(t){this.text=t; this.rate=1; this.volume=1;} };
if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'webspeech', webVoiceURI:'test-en'}));
"""
results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 1280, "height": 860})
    ctx.add_init_script(FAKE)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    # 1. Online first visit: manifest, service worker, precache.
    page.goto(BASE); page.wait_for_selector("text=Your library is empty")
    man = page.evaluate("fetch(document.querySelector('link[rel=manifest]').href).then(r=>r.json())")
    check("manifest linked and parsed", man.get("name") == "PageFlow" and man.get("display") == "standalone", man.get("start_url"))
    check("manifest has 192 and 512 icons", {"192x192", "512x512"} <= {i["sizes"] for i in man["icons"]})
    page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null || (navigator.serviceWorker.ready.then(()=>window.__swready=true), window.__swready === true)", timeout=30000)
    page.evaluate("navigator.serviceWorker.ready")
    scope = page.evaluate("navigator.serviceWorker.ready.then(r => r.scope)")
    check("service worker scoped to the repo path", scope.rstrip('/').endswith('/PDF-Flow'), scope)
    page.wait_for_selector("text=ready to use offline", timeout=30000)
    check("'ready to use offline' toast shown", True)
    n = page.evaluate("caches.keys().then(async ks => { let n=0; for (const k of ks) if (k.includes('precache')) n += (await (await caches.open(k)).keys()).length; return n })")
    check("app files precached (>=90)", n >= 90, n)

    # Import a PDF and an EPUB while online, open the PDF once.
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf", F + "tidal-cities.epub"])
    page.wait_for_function("document.querySelectorAll('a[aria-label^=\"Read \"]').length >= 2", timeout=30000)
    time.sleep(0.8)

    # 2. Go offline and reload.
    ctx.set_offline(True)
    page.reload(); page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=15000)
    check("app opens offline after reload", True)
    check("offline banner shown", page.is_visible("text=You're offline"))
    page.screenshot(path=SHOTS + "o1-offline-home.png")
    page.wait_for_selector("text=You're offline", state="detached", timeout=10000)
    check("offline banner fades on its own", True)

    # Fresh tab offline (cold navigation goes through the service worker).
    page2 = ctx.new_page()
    page2.goto(BASE + "#/library"); page2.wait_for_selector("a[aria-label='Read Notes on Tidal Cities']", timeout=15000)
    check("new tab opens offline at a deep link", True)
    page2.close()

    # Read the PDF offline (PDF.js worker must come from cache).
    page.click("a[aria-label='Read The Quiet Orchard']")
    page.wait_for_selector("article.reading [data-k]", timeout=15000)
    check("PDF reading mode works offline", "[The Inventory p1.1]" in page.inner_text("article.reading"))
    orig = page.locator("button:visible", has_text="Original")
    if orig.count():
        orig.first.click()
        page.wait_for_selector("canvas", timeout=15000)
        check("original PDF pages render offline", page.locator("canvas").count() > 0)
        page.locator("button:visible", has_text="Reading").first.click()
        page.wait_for_selector("article.reading [data-k]")

    # Narrate offline with the browser voice.
    page.click("button:visible:has-text('Listen')")
    page.wait_for_function("window.__utter.length >= 2", timeout=10000)
    check("narration runs offline", page.evaluate("window.__utter.length") >= 2)
    page.locator("button[aria-label='Pause']:visible, button[aria-label^='Pause']:visible").first.click()

    # EPUB, summary (worker from cache), notes, settings offline.
    page.goto(BASE + "#/library"); page.click("a[aria-label='Read Notes on Tidal Cities']")
    page.wait_for_selector("article.reading [data-k]", timeout=15000)
    check("EPUB opens offline", page.locator("article.reading [data-k]").count() > 0)
    bid = page.evaluate("location.hash.split('/').pop()")
    page.goto(BASE + "#/summary/" + bid)
    page.wait_for_selector("text=Key points", timeout=30000)
    check("summary generated offline", page.locator("[data-sk]").count() >= 2)
    page.goto(BASE + "#/settings"); page.wait_for_selector("text=Offline use")
    panel = page.locator("section[aria-labelledby='s-offline']")
    panel.scroll_into_view_if_needed()
    txt = panel.inner_text()
    check("settings shows offline status", "opens without a connection" in txt and "You are offline" in txt, txt[:160])
    panel.screenshot(path=SHOTS + "o2-settings-offline.png")

    # 3. Back online.
    ctx.set_offline(False)
    page.wait_for_selector("text=You are online", timeout=5000)
    check("status returns to online", True)
    check("no page errors", not errors, errors[:3])
    b.close()

ok = sum(1 for _, c in results if c)
print(f"\n{ok}/{len(results)} passed")
raise SystemExit(0 if ok == len(results) else 1)
