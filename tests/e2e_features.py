"""Browser tests for colour highlights, notes, summaries and voice switching."""
import os, time
from playwright.sync_api import sync_playwright
BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
FAKE = """
window.__utter=[];
const V=[{voiceURI:'test-en', name:'Test Voice (Female)', lang:'en-US', localService:true, default:true},{voiceURI:'test-gb', name:'Other Voice (Male)', lang:'en-GB', localService:true, default:false}];
const fake = { speaking:false, pending:false, paused:false,
 getVoices(){return V},
 speak(u){ window.__utter.push({text:u.text, rate:u.rate, voice:u.voice&&u.voice.voiceURI}); this._cur=u; this._t=setTimeout(()=>{ const c=this._cur; this._cur=null; c && c.onend && c.onend({}) }, 400);},
 cancel(){ clearTimeout(this._t); if(this._cur){ const u=this._cur; this._cur=null; u.onerror && u.onerror({error:'canceled'})}},
 pause(){}, resume(){}, addEventListener(){}, removeEventListener(){} };
Object.defineProperty(window,'speechSynthesis',{value:fake, configurable:true});
window.SpeechSynthesisUtterance = class { constructor(t){this.text=t; this.rate=1; this.volume=1;} };
if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'webspeech', webVoiceURI:'test-en'}));
"""
results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

SELECT = """(key) => { const el = document.querySelector(`article.reading [data-k="${key}"]`);
  const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new Event('selectionchange')); }"""

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 1440, "height": 900})
    ctx.add_init_script(FAKE)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(BASE); page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "quiet-orchard.pdf", F + "tidal-cities.epub"])
    page.wait_for_function("document.querySelectorAll('a[aria-label^=\"Read \"]').length >= 2", timeout=30000)

    # ---- Navigation order ----
    labels = page.locator("aside nav[aria-label='Primary'] a").all_inner_texts()
    labels = [l.split("\n")[0].strip() for l in labels]
    check("Notes sits before Bookmarks in nav", labels.index("Notes") == labels.index("Bookmarks") - 1, labels)
    check("Summaries in nav", "Summaries" in labels)

    # ---- Colour highlights ----
    page.click("a[aria-label='Read Notes on Tidal Cities']")
    page.wait_for_selector("article.reading [data-k]")
    page.evaluate(SELECT, "0:1:0")
    page.wait_for_selector("[aria-label='Selection actions']")
    sw = page.locator("[aria-label='Selection actions'] [role=radio]").count()
    check("toolbar offers 5 colours", sw == 5, sw)
    page.click("button[aria-label='Highlight: Green']"); time.sleep(0.3)
    check("green highlight applied", page.locator("[data-k='0:1:0'].hl-green").count() == 1)
    page.evaluate(SELECT, "0:1:0"); page.wait_for_selector("[aria-label='Selection actions']")
    check("current colour shown as selected", page.get_attribute("button[aria-label='Highlight: Green']", "aria-checked") == "true")
    page.click("button[aria-label='Highlight: Blue']"); time.sleep(0.3)
    check("recolour to blue", page.locator("[data-k='0:1:0'].hl-blue").count() == 1 and page.locator(".hl-green").count() == 0)
    page.evaluate(SELECT, "0:1:1"); page.wait_for_selector("[aria-label='Selection actions']")
    page.click("button[aria-label='Highlight: Pink']"); time.sleep(0.3)
    page.evaluate(SELECT, "0:2:0"); page.wait_for_selector("[aria-label='Selection actions']")
    page.click("button[aria-label='Highlight: Purple']"); time.sleep(0.3)
    page.evaluate(SELECT, "0:2:0"); page.wait_for_selector("[aria-label='Selection actions']")
    page.click("button[aria-label='Remove highlight']"); time.sleep(0.3)
    check("remove highlight", page.locator("[data-k='0:2:0'].hl-purple").count() == 0)
    page.screenshot(path=SHOTS + "f01-colours.png")

    # ---- Notes from a selection ----
    page.evaluate(SELECT, "0:3:0"); page.wait_for_selector("[aria-label='Selection actions']")
    page.click("[aria-label='Selection actions'] button:has-text('Note')")
    page.wait_for_selector("textarea#note-text")
    check("note editor quotes the selection", "First list item" in page.inner_text("form[role=dialog] blockquote"))
    page.fill("textarea#note-text", "Compare with the 1953 flood records.")
    page.click("form[role=dialog] button[aria-label='Note colour: Blue']")
    page.screenshot(path=SHOTS + "f02-note-editor.png")
    page.click("button:has-text('Save note')"); time.sleep(0.4)
    check("note pin shown in text", page.locator("article.reading .note-pin").count() == 1)
    check("noted sentence underlined", page.locator("[data-k='0:3:0'].noted").count() == 1)
    page.click("article.reading .note-pin"); page.wait_for_selector("textarea#note-text")
    check("pin opens note for editing", page.input_value("textarea#note-text") == "Compare with the 1953 flood records.")
    page.fill("textarea#note-text", "Compare with the 1953 flood records. Edited.")
    page.click("button:has-text('Save note')"); time.sleep(0.3)
    page.click("button[aria-label='Notes in this book']")
    check("reader notes panel lists note", page.locator("aside[aria-label='Notes'] >> text=Edited.").count() == 1)
    page.click("button:has-text('Note at current position')"); page.wait_for_selector("textarea#note-text")
    page.fill("textarea#note-text", "A general thought about part one.")
    page.click("button:has-text('Save note')"); time.sleep(0.3)
    check("second note via panel", page.locator("aside[aria-label='Notes'] li").count() == 2)
    page.screenshot(path=SHOTS + "f03-notes-panel.png")

    # ---- Notes page ----
    page.goto(BASE + "#/notes"); page.wait_for_selector("main h1:has-text('Notes')"); time.sleep(0.5)
    check("notes page lists both notes", page.locator("text=Compare with the 1953 flood records. Edited.").count() == 1 and page.locator("text=A general thought").count() == 1)
    page.screenshot(path=SHOTS + "f04-notes-page.png", full_page=True)
    page.click("button[role=tab]:has-text('Highlights')"); time.sleep(0.3)
    items = page.locator("main li").count()
    check("highlights tab shows colour passages", items == 2, items)
    page.click("button[aria-label='Only Pink']"); time.sleep(0.2)
    check("colour filter", page.locator("main li").count() == 1)
    page.screenshot(path=SHOTS + "f05-highlights-tab.png", full_page=True)
    page.click("button[role=tab]:has-text('Notes')"); page.click("button[role=radio]:has-text('All')")
    page.fill("input[placeholder='Search notes']", "1953"); time.sleep(0.2)
    check("notes search", page.locator("main li").count() == 1)
    page.locator("main li button").first.click()
    page.wait_for_selector("article.reading [data-k]"); time.sleep(0.5)
    check("note opens book at passage", page.locator("article.reading .note-pin").count() >= 1)

    # ---- Persistence ----
    page.reload(); page.wait_for_selector("article.reading [data-k]"); time.sleep(0.5)
    check("colours persist after refresh", page.locator(".hl-blue").count() == 1 and page.locator(".hl-pink").count() == 1)
    check("notes persist after refresh", page.locator(".note-pin").count() == 2)

    # ---- Summaries ----
    page.goto(BASE + "#/summaries"); page.wait_for_selector("main h1:has-text('Summaries')")
    page.click("a[aria-label='Open summary of The Quiet Orchard']")
    page.wait_for_selector("#h-points", timeout=20000); time.sleep(0.4)
    kp = page.locator("ol li").count()
    chs = page.locator("details").count()
    topics = page.locator("section[aria-labelledby='h-topics'] button").count()
    check("summary has key points", kp >= 2, kp)
    check("summary has a card per chapter", chs == 3, chs)
    check("summary has key topics", topics >= 3, topics)
    first_point = page.locator("ol li").first.inner_text()
    page.screenshot(path=SHOTS + "f06-summary.png", full_page=True)
    page.click("button:has-text('Listen to summary')")
    page.wait_for_function("window.__utter.length > 0", timeout=8000); time.sleep(0.2)
    check("summary narration starts with key points", "Key points" in page.evaluate("window.__utter[0].text"))
    page.wait_for_selector("[data-sk].rounded, [data-sk] .rounded", timeout=8000)
    check("spoken summary sentence highlighted", page.locator("[data-sk] .rounded, [data-sk].rounded").count() >= 1)
    page.locator("button[aria-label='Pause narration']:visible").first.click()
    page.locator("ol li button").nth(1).click()
    page.wait_for_selector("article.reading [data-k]"); time.sleep(0.5)
    check("key point opens the book", page.url.find("#/read/") >= 0)
    page.goto(BASE + "#/summaries"); page.wait_for_selector("text=Open summary")
    check("summary is cached", page.locator("a:has-text('Open summary')").count() >= 1)
    page.click("a[aria-label='Open summary of The Quiet Orchard']"); page.wait_for_selector("#h-topics")
    page.locator("section[aria-labelledby='h-topics'] button").first.click()
    page.wait_for_selector("aside[aria-label='Search']")
    check("topic opens search in book", page.locator("aside[aria-label='Search'] li").count() >= 1)

    # ---- Voice switching while listening ----
    page.click("button[aria-label='Close Search']")
    page.click("button:has-text('Listen')")
    page.wait_for_selector("article.reading .s.now", timeout=8000)
    time.sleep(0.9)
    before = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    page.locator("button[aria-label^='Voice: Test Voice']:visible").first.click()
    page.wait_for_selector("[role=dialog][aria-label='Change voice']")
    page.screenshot(path=SHOTS + "f07-voice-switch.png")
    n = page.evaluate("window.__utter.length")
    page.click("[role=dialog][aria-label='Change voice'] button[role=radio]:has-text('Other Voice')")
    time.sleep(0.15)
    last = page.evaluate("window.__utter[window.__utter.length-1]")
    after = page.eval_on_selector("article.reading .s.now", "e => e.dataset.k")
    check("new voice speaks immediately", last["voice"] == "test-gb" and page.evaluate("window.__utter.length") > n, last)
    check("position kept when switching voice", after == before, (before, after))
    check("voice button shows new name", page.locator("button[aria-label^='Voice: Other Voice']:visible").count() >= 1)
    page.keyboard.press("Escape")
    page.locator("a[aria-label='Open full player']:visible").first.click()
    page.wait_for_selector("text=Now speaking")
    check("voice switcher on full player", page.locator("button[aria-label^='Voice: Other Voice']").count() >= 1)
    page.screenshot(path=SHOTS + "f08-listen.png")

    # ---- Mobile ----
    m = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    m.add_init_script(FAKE)
    mp = m.new_page(); mp.goto(BASE); mp.wait_for_selector("text=Your library is empty")
    mp.set_input_files("input[type=file]", [F + "tidal-cities.epub"])
    mp.wait_for_selector("a[aria-label^='Read ']", timeout=20000)
    tabs = mp.locator("nav.safe-bottom[aria-label='Primary']").inner_text().split("\n")
    check("mobile tab bar: Notes and More", any("Notes" in t for t in tabs) and any("More" in t for t in tabs), tabs)
    mp.click("button[aria-label='More sections']"); mp.wait_for_selector("nav[aria-label='More']")
    check("More sheet has Summaries", mp.locator("nav[aria-label='More'] >> text=Summaries").count() == 1)
    sbox = mp.locator("nav[aria-label='More'] a:has-text('Settings')").bounding_box()
    tbox = mp.locator("nav.safe-bottom[aria-label='Primary']").bounding_box()
    check("More sheet items clear of tab bar", sbox["y"] + sbox["height"] <= tbox["y"], (sbox, tbox))
    mp.screenshot(path=SHOTS + "f09-mobile-more.png")
    mp.click("nav[aria-label='More'] >> text=Summaries"); mp.wait_for_selector("main h1:has-text('Summaries')")
    mp.click("a[aria-label^='Open summary']"); mp.wait_for_selector("#h-points", timeout=20000); time.sleep(0.3)
    mp.screenshot(path=SHOTS + "f10-mobile-summary.png")
    check("no horizontal overflow on mobile summary", mp.evaluate("() => document.documentElement.scrollWidth <= innerWidth + 1"))
    mp.goto(BASE + "#/library"); mp.click("a[aria-label^='Read ']"); mp.wait_for_selector("article.reading [data-k]")
    mp.evaluate(SELECT, "0:1:0"); mp.wait_for_selector("[aria-label='Selection actions']")
    box = mp.locator("[aria-label='Selection actions']").bounding_box()
    check("selection toolbar fits on phone", box["x"] >= 0 and box["x"] + box["width"] <= 390, box)
    mp.screenshot(path=SHOTS + "f11-mobile-toolbar.png")
    mp.click("button[aria-label='More reader tools']")
    check("reader More menu has Notes", mp.locator("text=Notes (0)").count() == 1)

    check("no console errors", len(errors) == 0, errors[:4])
    b.close()
print("\nSUMMARY", sum(1 for r in results if r[1]), "/", len(results))
