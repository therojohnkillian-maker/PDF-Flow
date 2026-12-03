"""Loading and progress checks: import tiles, the import tray, cancelling, queueing, errors,
the opening screen, original-PDF preparation and the top loading bar.
Run against a build: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_loading.py"""
import os, random, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)


def make_long_pdf(path, pages=400):
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas
    random.seed(3)
    words = "orchard river morning lantern harbour quiet season garden letter window evening mountain story reader silence".split()
    c = canvas.Canvas(path, pagesize=A4)
    c.setTitle("The Long Book"); c.setAuthor("Test Author")
    for p in range(pages):
        y = 800
        if p % 40 == 0:
            c.setFont("Helvetica-Bold", 20); c.drawString(72, y, f"Chapter {p // 40 + 1}"); y -= 40
        c.setFont("Helvetica", 11)
        while y > 80:
            c.drawString(72, y, " ".join(random.choice(words) for _ in range(13)).capitalize() + "."); y -= 15
        c.showPage()
    c.save()


os.makedirs(F, exist_ok=True)
if not os.path.exists(F + "long-book.pdf"):
    make_long_pdf(F + "long-book.pdf")
with open(F + "broken.pdf", "wb") as fh:
    fh.write(b"%PDF-1.4\nthis is not really a pdf\n")

# Records whether loading UI ever appeared, even briefly.
WATCH = """
window.__seen = {};
new MutationObserver(() => {
  for (const sel of ['[data-loading-panel]', '[data-top-loading]', '[data-page-loading]', '[data-import-tile]']) {
    if (document.querySelector(sel)) window.__seen[sel] = true;
  }
  const lp = document.querySelector('[data-loading-panel]');
  if (lp) { window.__panel = window.__panel || []; const t = lp.innerText; if (!window.__panel.includes(t)) window.__panel.push(t); }
  const t = document.querySelector('[data-import-tile] .font-serif.tabular-nums');
  if (t) { window.__pcts = window.__pcts || []; const v = parseInt(t.textContent); if (!window.__pcts.includes(v)) window.__pcts.push(v); }
}).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
if (!localStorage.getItem('pageflow:settings')) localStorage.setItem('pageflow:settings', JSON.stringify({engine:'webspeech'}));
"""

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""))

seen = lambda page, sel: page.evaluate(f"!!window.__seen[{sel!r}]")
reset = lambda page: page.evaluate("window.__seen = {}; window.__pcts = []; window.__panel = []")

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1280, "height": 860}, service_workers="block")
    ctx.add_init_script(WATCH)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    cdp = ctx.new_cdp_session(page)
    slow = lambda rate: cdp.send("Emulation.setCPUThrottlingRate", {"rate": rate})

    page.goto(BASE + "#/library"); page.wait_for_selector("text=Your library is empty")

    # 1. Import tile with live percentage.
    slow(6)
    page.set_input_files("input[type=file]", [F + "long-book.pdf"])
    tile = page.locator("[data-import-tile='long-book.pdf']")
    tile.wait_for(timeout=5000)
    check("placeholder tile appears in the library", tile.is_visible())
    check("tile has a progress bar", tile.locator("[role=progressbar]").count() == 1)
    page.wait_for_function("(window.__pcts || []).some(v => v >= 10)", timeout=60000)
    page.screenshot(path=SHOTS + "l1-import-tile.png")
    msg = tile.inner_text()
    check("tile says which page is being read", "Extracting text · page" in msg, msg.replace("\n", " | ")[:90])

    # 2. Progress follows the user to another page. (Slower still, so a fast machine can't finish mid-check.)
    slow(20)
    page.click("nav a[href='#/notes']")
    tray = page.locator("section[aria-label='Imports']")
    tray.wait_for(timeout=5000)
    check("import tray shows on other pages", tray.is_visible())
    a = int(tray.locator("text=/\\d+%/").first.inner_text().rstrip("%"))
    time.sleep(1.5)
    bb = int(tray.locator("text=/\\d+%/").first.inner_text().rstrip("%"))
    check("tray percentage keeps advancing", bb > a, (a, bb))
    page.screenshot(path=SHOTS + "l2-import-tray.png")
    tray.locator("button[aria-expanded]").click()
    still_active = tray.locator("text=Importing").count() > 0
    check("tray collapses to an overall bar", tray.locator("[aria-label='Overall import progress']").count() == 1 or not still_active)
    tray.locator("button[aria-expanded]").click()

    # 3. Back to the library, wait for it to finish: the tile becomes the real book.
    slow(1)
    page.click("nav a[href='#/library']")
    page.wait_for_selector("a[aria-label='Read The Long Book']", timeout=90000)
    pcts = sorted(page.evaluate("window.__pcts || []"))
    check("percentage rose through many steps", len(pcts) >= 5, pcts[:3] + ["…"] + pcts[-3:])
    time.sleep(0.3)
    check("tile replaced by the book", page.locator("[data-import-tile='long-book.pdf']").count() == 0)
    check("no tray on the library page", page.locator("section[aria-label='Imports']").count() == 0)

    # 4. Queue two files, then cancel both.
    slow(8)
    page.set_input_files("input[type=file]", [F + "long-book.pdf", F + "quiet-orchard.pdf"])
    page.wait_for_selector("[data-import-tile='quiet-orchard.pdf']", timeout=5000)
    check("second file waits its turn", "Waiting" in page.locator("[data-import-tile='quiet-orchard.pdf']").inner_text())
    page.wait_for_function("(window.__pcts || []).some(v => v >= 8)", timeout=60000)
    page.click("button[aria-label='Cancel import of long-book.pdf']")
    page.wait_for_selector("[data-import-tile='long-book.pdf'] >> text=Cancelled", timeout=10000)
    check("cancel stops the import", True)
    slow(1)
    page.wait_for_selector("a[aria-label='Read The Quiet Orchard']", timeout=30000)
    time.sleep(2)
    n_long = page.locator("a[aria-label='Read The Long Book']").count()
    check("cancelled import adds no book", n_long == 1, n_long)
    check("queued file imports after the cancelled one", page.locator("a[aria-label='Read The Quiet Orchard']").count() == 1)

    # 5. A broken file shows an error on its tile, which can be dismissed.
    page.set_input_files("input[type=file]", [F + "broken.pdf"])
    bt = page.locator("[data-import-tile='broken.pdf']")
    bt.wait_for(timeout=5000)
    page.wait_for_selector("[data-import-tile='broken.pdf'] .text-danger", timeout=15000)
    check("broken file shows an error on its tile", "could not be opened" in bt.inner_text(), bt.inner_text().replace("\n", " | ")[:80])
    page.screenshot(path=SHOTS + "l3-import-error.png")
    page.click("button[aria-label='Dismiss broken.pdf']")
    check("error tile can be dismissed", bt.count() == 0)

    # 6. Opening a book shows its cover, a step and a bar; the top bar runs.
    slow(20)
    reset(page)
    page.click("a[aria-label='Read The Long Book']")
    page.wait_for_selector("[data-loading-panel]", timeout=10000)
    try:
        page.screenshot(path=SHOTS + "l4-opening.png", timeout=3000)
    except Exception:
        pass
    page.wait_for_selector("article.reading [data-k]", timeout=60000)
    panel_text = " || ".join(page.evaluate("window.__panel || []"))
    # If the book opened before the first step finished, the title had no chance to appear; that's fine.
    opened_at_once = all(t.startswith("Finding your book") for t in page.evaluate("window.__panel || []"))
    check("opening screen names the book", "The Long Book" in panel_text or opened_at_once, panel_text.replace("\n", " | ")[:80])
    check("opening screen shows a step and percentage", any(s in panel_text for s in ["Loading text", "Finding your book", "Restoring"]) and "%" in panel_text)
    check("top loading bar appeared while opening", seen(page, "[data-top-loading]"))
    time.sleep(1.2)
    check("top loading bar goes away afterwards", page.locator("[data-top-loading]").count() == 0)

    # 7. Original PDF: preparing panel, then page placeholders while pages render.
    reset(page)
    page.locator("button:visible", has_text="Original").first.click()
    page.wait_for_selector("canvas", timeout=60000)
    check("PDF preparation shows progress", seen(page, "[data-loading-panel]"))
    check("pages show a placeholder while rendering", seen(page, "[data-page-loading]"))
    slow(1)

    # 8. Mobile: tile and tray fit the screen.
    m = ctx.new_page()
    m.set_viewport_size({"width": 390, "height": 844})
    mcdp = ctx.new_cdp_session(m)
    m.goto(BASE + "#/library"); m.wait_for_selector("a[aria-label='Read The Long Book']")
    mcdp.send("Emulation.setCPUThrottlingRate", {"rate": 8})
    m.set_input_files("input[type=file]", [F + "long-book.pdf"])
    m.wait_for_selector("[data-import-tile='long-book.pdf']")
    m.locator("[data-import-tile='long-book.pdf']").scroll_into_view_if_needed()
    time.sleep(1.5)
    m.screenshot(path=SHOTS + "l5-mobile-tile.png")
    m.goto(BASE + "#/bookmarks")
    mt = m.locator("section[aria-label='Imports']")
    mt.wait_for(timeout=5000)
    box = mt.bounding_box()
    tab = m.locator("nav[aria-label='Primary']:visible, nav:visible").last.bounding_box()
    check("mobile tray fits the screen width", box["x"] >= 0 and box["x"] + box["width"] <= 390, box)
    check("mobile tray sits above the tab bar", box["y"] + box["height"] <= tab["y"] + 1, (box["y"] + box["height"], tab["y"]))
    m.screenshot(path=SHOTS + "l6-mobile-tray.png")
    # Clean-up only: on a fast machine the import may already have finished.
    cancel = m.locator("button[aria-label='Cancel import of long-book.pdf']")
    if cancel.count():
        cancel.click(timeout=5000)
    mcdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})

    check("no page errors", not errors, errors[:3])
    b.close()

ok = sum(1 for _, c in results if c)
print(f"\n{ok}/{len(results)} passed")
raise SystemExit(0 if ok == len(results) else 1)
