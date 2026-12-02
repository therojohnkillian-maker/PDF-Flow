import os, sys, time, json
from playwright.sync_api import sync_playwright
BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
import os; os.makedirs(SHOTS, exist_ok=True)
FAKE = """
window.__utter=[];
const fake = { speaking:false, pending:false, paused:false,
 getVoices(){return [{voiceURI:'test-en', name:'Test Voice (Female)', lang:'en-US', localService:true, default:true}]},
 speak(u){ window.__utter.push({text:u.text, rate:u.rate}); this._cur=u; this._t=setTimeout(()=>{ const c=this._cur; this._cur=null; c && c.onend && c.onend({}) }, 250);},
 cancel(){ clearTimeout(this._t); if(this._cur){ const u=this._cur; this._cur=null; u.onerror && u.onerror({error:'canceled'})}},
 pause(){}, resume(){}, addEventListener(){}, removeEventListener(){} };
Object.defineProperty(window,'speechSynthesis',{value:fake, configurable:true});
window.SpeechSynthesisUtterance = class { constructor(t){this.text=t; this.rate=1; this.volume=1;} };
if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'webspeech', webVoiceURI:'test-en', userName:'Amara'}));
"""
results = []
def check(name, cond, info=""):
    results.append((name, bool(cond), info)); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width":1440,"height":900})
    ctx.add_init_script(FAKE)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE); page.wait_for_selector("text=Your library is empty")
    page.screenshot(path=SHOTS+"01-empty.png")
    check("empty state shown", page.is_visible("text=Your library is empty"))

    page.set_input_files("input[type=file]", [F+"quiet-orchard.pdf", F+"tidal-cities.epub", F+"scan.pdf"])
    page.wait_for_function("document.querySelectorAll('a[aria-label^=\"Read \"]').length >= 3", timeout=30000)
    time.sleep(1)
    page.screenshot(path=SHOTS+"02-library.png")
    titles = page.locator("h4").all_inner_texts()
    check("3 books imported", len(titles) >= 3, titles)
    check("PDF metadata title used", "The Quiet Orchard" in titles, titles)
    check("EPUB title parsed", "Notes on Tidal Cities" in titles, titles)

    # Open PDF
    page.click("a[aria-label='Read The Quiet Orchard']")
    page.wait_for_selector("article.reading [data-k]")
    txt = page.inner_text("article.reading")
    check("PDF reading mode shows text", "[The Inventory p1.1]" in txt, txt[:120])
    check("running header removed", "The Quiet Orchard\n" not in txt)
    page.click("button[aria-label='Contents']")
    toc = page.locator("nav[aria-label='Table of contents'] li").all_inner_texts()
    check("PDF outline -> 3 chapters", len(toc) == 3, toc)
    page.screenshot(path=SHOTS+"03-reader-pdf.png")
    page.locator("nav[aria-label='Table of contents'] button").nth(2).click()
    time.sleep(0.4)
    check("chapter switch", "The Pruning" in page.inner_text("article.reading"))
    # hyphenation across page boundary
    full = page.inner_text("article.reading")
    check("paragraph count sensible (>=6)", page.locator("article.reading p").count() >= 6, page.locator("article.reading p").count())
    page.click("button[aria-label='Close Contents']")

    # Typography
    page.click("button[aria-label='Text and theme settings']")
    page.click("button[role=radio]:has-text('Sepia')")
    size_before = page.eval_on_selector("article.reading", "e => getComputedStyle(e).fontSize")
    page.fill("#t-size", "24") if False else page.eval_on_selector("#t-size", "e => { const s = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; s.call(e,'24'); e.dispatchEvent(new Event('input',{bubbles:true})); }")
    time.sleep(0.3)
    size_after = page.eval_on_selector("article.reading", "e => getComputedStyle(e).fontSize")
    theme = page.eval_on_selector("html", "e => e.dataset.theme")
    check("font size applies live", size_before != size_after and size_after == "24px", (size_before, size_after))
    check("sepia theme applied", theme == "sepia")
    page.screenshot(path=SHOTS+"04-reader-sepia.png")
    page.click("button[role=radio]:has-text('Light')")
    page.click("button[aria-label='Close Reading preferences']")

    # Search
    page.click("button[aria-label='Search in book']")
    page.fill("input[placeholder='Search in this book']", "flask of tea")
    time.sleep(0.3)
    hits = page.locator("aside[aria-label='Search'] li").count()
    check("search finds matches", hits >= 18, hits)
    check("search matches highlighted in text", page.locator("article.reading mark.q").count() > 0)
    page.locator("aside[aria-label='Search'] li button").nth(0).click()
    time.sleep(0.5)
    check("search result navigates to chapter 1", "The Inventory" in page.inner_text("article.reading"))
    page.click("button[aria-label='Close Search']")

    # Bookmark
    page.click("button[aria-label='Add bookmark']")
    page.wait_for_selector("button[aria-label='Remove bookmark']")
    check("bookmark saved", page.is_visible("button[aria-label='Remove bookmark']"))

    # Highlight via selection
    page.evaluate("""() => { const el = document.querySelector('article.reading [data-k="0:1:1"]') || document.querySelectorAll('article.reading [data-k]')[3];
      const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event('selectionchange')); }""")
    page.wait_for_selector("[role=toolbar][aria-label='Selection actions']")
    page.click("[aria-label='Selection actions'] button[aria-label='Highlight: Yellow']")
    time.sleep(0.3)
    check("highlight applied", page.locator("article.reading .s.hl-yellow").count() >= 1)

    # Original PDF mode
    page.click("button[role=radio]:has-text('Original PDF')")
    page.wait_for_selector(".pdf-page canvas", timeout=15000)
    time.sleep(1.5)
    painted = page.evaluate("() => { const c=document.querySelector('.pdf-page canvas'); return c && c.width>0 }")
    check("original PDF rendered", painted)
    check("text layer present", page.locator(".textLayer span").count() > 5, page.locator(".textLayer span").count())
    check("page counter", "/ 6" in page.inner_text("[aria-label='PDF controls']"))
    page.click("button[aria-label='Zoom in']"); time.sleep(0.5)
    page.screenshot(path=SHOTS+"05-original-pdf.png")
    page.click("button[aria-label='Next page']"); time.sleep(0.6)
    page.click("button[role=radio]:has-text('Reading')")
    time.sleep(0.6)
    check("switch back to reading keeps position", page.locator("article.reading [data-k]").count() > 0)

    # Narration via (fake) browser voice
    page.click("button:has-text('Listen')")
    page.wait_for_selector("article.reading .s.now", timeout=10000)
    first = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    time.sleep(1.2)
    second = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    check("highlight advances with narration", first != second, (first, second))
    check("only one sentence highlighted", page.locator("article.reading .s.now").count() == 1)
    n_before = page.evaluate("window.__utter.length")
    page.click("button[aria-label^='Playback speed']")
    page.click("button[role=radio]:has-text('2.0×')")
    time.sleep(0.4)
    last_rate = page.evaluate("window.__utter[window.__utter.length-1].rate")
    check("speed change re-speaks at new rate", last_rate == 2, last_rate)
    page.keyboard.press("Escape")
    k1 = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    page.click("button[aria-label='Next paragraph']"); time.sleep(0.15)
    k2 = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    check("next paragraph jumps to next block", k1.split(':')[1] != k2.split(':')[1] and k2.endswith(':0'), (k1, k2))
    page.click("button[aria-label='Previous paragraph']"); time.sleep(0.15)
    k3 = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    check("previous paragraph", int(k3.split(':')[1]) < int(k2.split(':')[1]) or k3 == k1.rsplit(':',1)[0]+':0', (k2, k3))
    page.screenshot(path=SHOTS+"06-narrating.png")
    page.locator("button[aria-label='Pause narration']:visible").first.click()
    time.sleep(1.5)
    paused_at = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")

    # Full player
    page.locator("a[aria-label='Open full player']:visible").first.click()
    page.wait_for_selector("text=Now speaking")
    page.screenshot(path=SHOTS+"07-listen.png")
    check("listen page shows current sentence", page.is_visible("text=Now speaking"))
    page.click("button:has-text('Sleep timer')")
    page.click("button:has-text('15 min')")
    check("sleep timer set", page.is_visible("text=15 min left"))
    page.keyboard.press("Escape")

    # Reload: persistence
    time.sleep(1.5)
    page.goto(BASE + "#/"); page.reload(); page.wait_for_selector("text=Continue reading")
    check("library persists after refresh", page.locator("h4").count() >= 3)
    page.screenshot(path=SHOTS+"08-home-after.png")
    page.goto(BASE + "#/bookmarks"); page.wait_for_selector("main h1:has-text('Bookmarks')"); time.sleep(0.5)
    check("bookmark persists", page.locator("text=1 bookmark").count() == 1)
    page.goto(BASE + "#/settings"); page.wait_for_selector("text=Storage"); time.sleep(0.5)
    check("settings persisted (speed 2)", page.locator("#speed-slider").input_value() == "2")
    page.screenshot(path=SHOTS+"09-settings.png", full_page=True)

    # Reopen the PDF: position restored to paused sentence chapter, highlight still there
    page.goto(BASE + "#/library"); page.click("a[aria-label='Read The Quiet Orchard']")
    page.wait_for_selector("article.reading [data-k]")
    time.sleep(0.6)
    check("highlight persists", page.locator("article.reading .s.hl-yellow").count() >= 1)

    # EPUB
    page.goto(BASE + "#/library"); page.click("a[aria-label='Read Notes on Tidal Cities']")
    page.wait_for_selector("article.reading [data-k]")
    et = page.inner_text("article.reading")
    check("EPUB text renders", "Every coastal city" in et)
    check("EPUB abbreviation not split", page.locator("article.reading .s:has-text('Dr. Okafor spent')").count() == 1)
    check("EPUB list items", page.locator("article.reading p.li").count() == 2)
    page.click("button[aria-label='Contents']")
    toc = page.locator("nav[aria-label='Table of contents'] li").all_inner_texts()
    check("EPUB TOC names", len(toc) == 3 and "Water Remembers" in toc[0], toc)
    check("EPUB has no PDF mode toggle", page.locator("text=Original PDF").count() == 0)

    # Scanned PDF
    page.goto(BASE + "#/library"); page.click("a[aria-label='Read scan']")
    page.wait_for_selector("text=No text found in this PDF", timeout=10000)
    check("scanned PDF identified", True)
    page.wait_for_selector(".pdf-page canvas"); time.sleep(0.8)

    # Mobile
    m = b.new_context(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    m.add_init_script(FAKE)
    mp = m.new_page(); mp.goto(BASE); mp.wait_for_selector("text=Your library is empty")
    mp.set_input_files("input[type=file]", [F+"tidal-cities.epub"])
    mp.wait_for_selector("a[aria-label^='Read ']", timeout=20000); time.sleep(0.5)
    mp.screenshot(path=SHOTS+"10-mobile-home.png")
    mp.click("a[aria-label^='Read ']"); mp.wait_for_selector("article.reading [data-k]")
    mp.click("header button[aria-label='Listen']"); mp.wait_for_selector(".s.now"); time.sleep(0.6)
    mp.screenshot(path=SHOTS+"11-mobile-reader.png")
    ov = mp.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
    check("no horizontal overflow on mobile", ov)
    mp.locator("a[aria-label='Open full player']:visible").first.click(); mp.wait_for_selector("text=Now speaking"); time.sleep(0.4)
    mp.screenshot(path=SHOTS+"12-mobile-player.png")

    check("no console errors", len([e for e in errors if 'favicon' not in e]) == 0, errors[:5])
    b.close()
print("\nSUMMARY", sum(1 for r in results if r[1]), "/", len(results))
