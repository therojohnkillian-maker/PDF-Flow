"""iPhone 14 checks for the two issues reported on 1.3.3.
1. Layout: the page itself must never scroll (iOS could slide the whole app up and leave it stuck with a blank
   strip under the tab bar). Checked on every main screen, in Safari (390x664) and as a home-screen app (390x844).
2. Updates: a newly deployed version is picked up when the app comes back to the foreground, applied at once when
   nothing is in progress, and offered with a Reload button while reading.
Needs two builds served under /PDF-Flow/ on port 4175: dist (current) and dist-next (APP_VERSION=9.9.9);
tests/run_all.sh prepares them. Run: python3 tests/e2e_iphone.py"""
import os, shutil, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
SUB = os.environ.get("PAGEFLOW_SUB_URL", "http://localhost:4175/PDF-Flow/")
SITE_LINK = os.environ.get("PAGEFLOW_SUB_LINK", "/tmp/site-upd/PDF-Flow")
DIST, NEXT = os.path.abspath("dist"), os.path.abspath(os.environ.get("PAGEFLOW_NEXT_DIST", "dist-next"))
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

def point(target):
    if os.path.islink(SITE_LINK) or os.path.exists(SITE_LINK):
        os.remove(SITE_LINK)
    os.symlink(target, SITE_LINK)

LAYOUT = """() => {
  const se = document.scrollingElement;
  window.scrollTo(0, 500); const moved = window.scrollY; window.scrollTo(0, 0);
  const navs = [...document.querySelectorAll('nav')].filter(n => n.offsetParent && n.getBoundingClientRect().bottom > innerHeight - 120);
  const tab = navs.pop();
  return { overflow: se.scrollHeight - se.clientHeight, moved, tabBottom: tab ? Math.round(tab.getBoundingClientRect().bottom) : null, vh: innerHeight };
}"""

FOREGROUND = """() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange')); }"""

with sync_playwright() as p:
    b = p.chromium.launch()
    dev = dict(p.devices["iPhone 14"]); dev.pop("default_browser_type")

    # ---------- 1. Layout ----------
    for label, h in (("Safari", 664), ("home-screen app", 844)):
        ctx = b.new_context(service_workers="block", **{**dev, "viewport": {"width": 390, "height": h}})
        pg = ctx.new_page()
        pg.goto(BASE); pg.wait_for_selector("input[type=file]", state="attached")
        pg.set_input_files("input[type=file]", [F + "quiet-orchard.pdf", F + "tidal-cities.epub"])
        pg.wait_for_function("document.querySelectorAll('a[aria-label^=\"Read \"]').length >= 2", timeout=30000)
        time.sleep(0.5)
        bad = []
        for route in ["", "#/library", "#/recent", "#/notes", "#/bookmarks", "#/summaries", "#/settings"]:
            pg.goto(BASE + route); time.sleep(0.5)
            r = pg.evaluate(LAYOUT)
            if r["overflow"] > 0 or r["moved"] > 0 or r["tabBottom"] != r["vh"]:
                bad.append((route or "#/", r))
        check(f"{label} {h}px: page never scrolls and tab bar sits at the bottom on every screen", not bad, bad[:2])
        # Pull up hard at the bottom of Home's content: only the content may move.
        pg.goto(BASE); time.sleep(0.4)
        main = pg.locator("main")
        main.evaluate("m => m.scrollTo(0, m.scrollHeight)")
        box = main.bounding_box()
        pg.mouse.move(box["x"] + 100, box["y"] + box["height"] - 50)
        for _ in range(6):
            pg.mouse.wheel(0, 600)
        time.sleep(0.3)
        r = pg.evaluate(LAYOUT)
        check(f"{label}: pulling past the bottom of Home leaves the app in place", r["overflow"] == 0 and r["moved"] == 0 and r["tabBottom"] == r["vh"], r)
        if h == 844:
            pg.screenshot(path=SHOTS + "i1-home-bottom.png")
        # Reader (no tab bar): page still never scrolls.
        pg.goto(BASE + "#/library"); pg.click("a[aria-label='Read The Quiet Orchard']")
        pg.wait_for_selector("article.reading [data-k]", timeout=15000)
        r = pg.evaluate("() => { const se = document.scrollingElement; window.scrollTo(0, 500); return [se.scrollHeight - se.clientHeight, window.scrollY]; }")
        check(f"{label}: reader page never scrolls", r == [0, 0], r)
        ctx.close()

    # ---------- 2. Updates ----------
    point(DIST)
    ctx = b.new_context(**{**dev, "viewport": {"width": 390, "height": 844}})
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(SUB); pg.wait_for_selector("input[type=file]", state="attached")
    pg.evaluate("navigator.serviceWorker.ready.then(() => true)")
    pg.reload(); pg.wait_for_selector("input[type=file]", state="attached")
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=30000)
    pg.goto(SUB + "#/settings")
    v1 = pg.inner_text("[data-app-version]")
    check("Settings shows the app version", v1 and v1 != "9.9.9", v1)

    # Deploy a new version, then bring the app back to the foreground on an idle screen.
    point(NEXT)
    pg.goto(SUB + "#/library"); time.sleep(0.3)
    pg.evaluate(FOREGROUND)
    try:
        pg.wait_for_function("document.querySelector('[data-update-status]') === null && document.body.innerText.includes('updated to version 9.9.9')", timeout=45000)
        ok = True
    except Exception:
        ok = False
    check("new version applied automatically when coming back to the app (idle)", ok)
    pg.goto(SUB + "#/settings")
    check("Settings now shows the new version", pg.inner_text("[data-app-version]") == "9.9.9", pg.inner_text("[data-app-version]"))
    pg.screenshot(path=SHOTS + "i2-updated.png")
    ctx.close()

    # While reading, a new version is offered instead of reloading under the reader.
    point(DIST)
    ctx = b.new_context(**{**dev, "viewport": {"width": 390, "height": 844}})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(SUB); pg.wait_for_selector("input[type=file]", state="attached")
    pg.evaluate("navigator.serviceWorker.ready.then(() => true)")
    pg.reload(); pg.wait_for_selector("input[type=file]", state="attached")
    pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=30000)
    pg.set_input_files("input[type=file]", [F + "quiet-orchard.pdf"])
    pg.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    pg.click("a[aria-label='Read The Quiet Orchard']")
    pg.wait_for_selector("article.reading [data-k]", timeout=15000)
    point(NEXT)
    pg.evaluate("window.__sameDocument = true")
    pg.evaluate(FOREGROUND)
    pg.wait_for_selector("text=A new version of PageFlow is ready", timeout=45000)
    check("while reading: new version offered with Reload, no reload under the reader", pg.evaluate("window.__sameDocument === true"))
    pg.screenshot(path=SHOTS + "i3-update-while-reading.png")
    pg.click("button:has-text('Reload')")
    pg.wait_for_selector("text=updated to version 9.9.9", timeout=30000)
    check("Reload switches to the new version", True)
    ctx.close()
    point(DIST)

    check("no page errors", not errors, errors[:3])
    b.close()

ok = sum(1 for _, c in results if c)
print(f"\n{ok}/{len(results)} passed")
raise SystemExit(0 if ok == len(results) else 1)
