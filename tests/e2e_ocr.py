"""OCR for scanned PDFs (desktop Chromium and an iPhone 14 view). Runs the real Tesseract engine on this device.
- A scanned PDF (no text layer) shows "No text found" with a "Read the pages" button.
- Reading the pages finishes with readable text, and the book opens in Reading mode.
- The text is saved: it's still there after reloading the app.
- Everything the engine needs comes from this site: no request goes to any other host.
- On an iPhone 14 view the banner fits without sideways scrolling.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_ocr.py"""
import os, re, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)
IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1"

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(service_workers="block", viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    errs, hosts = [], set()
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.on("request", lambda r: hosts.add(re.sub(r"^(https?://[^/]+).*", r"\1", r.url)))
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "scan-text.pdf"])
    page.wait_for_selector("a[aria-label='Read scan notes'], a[aria-label^='Read ']", timeout=30000)
    link = page.locator("a[aria-label^='Read ']").first
    book = (link.get_attribute("href") or "").split("/read/")[1]
    link.click()
    page.wait_for_selector("text=No text found in this PDF", timeout=15000)
    check("scanned PDF shows the no-text banner", True)
    page.screenshot(path=SHOTS + "ocr-banner-desktop.png")

    page.click("button:has-text('Read the pages')")
    saw_progress = False
    t0 = time.time()
    while time.time() - t0 < 300:
        if page.locator("[role=progressbar][aria-label='Reading the scanned pages']").count():
            saw_progress = True
        if page.locator("article.reading").count() or page.locator("[role=alert]").count():
            break
        time.sleep(0.5)
    alert = page.locator("[role=alert]").all_inner_texts()
    check("OCR finishes without an error", not alert, alert)
    check("OCR shows a progress bar while it runs", saw_progress)
    check("book opens as readable text afterwards", page.locator("article.reading").count() == 1)
    text = page.inner_text("article.reading") if page.locator("article.reading").count() else ""
    check("recognised text contains the page's words", "orchard" in text.lower() and "gardener" in text.lower(), text[:200])
    page.screenshot(path=SHOTS + "ocr-result-desktop.png")

    # Saved: after leaving and reopening, the text is still there and no banner is shown.
    page.goto(BASE + "#/library"); page.wait_for_selector(f"a[href$='/read/{book}']", timeout=15000)
    page.goto(BASE + f"#/read/{book}")
    page.wait_for_selector("article.reading", timeout=15000)
    check("text is kept after reopening", "orchard" in page.inner_text("article.reading").lower())
    check("no banner once the text is saved", page.locator("text=No text found in this PDF").count() == 0)

    external = sorted(h for h in hosts if not h.startswith(BASE.rstrip("/").split("/#")[0]) and "localhost" not in h and "127.0.0.1" not in h and not h.startswith("data:") and not h.startswith("blob:"))
    check("no page or scan data goes to another host", not external, external[:5])
    check("no page errors", not errs, errs[:3])
    ctx.close()

    # Mobile layout: the banner fits the phone screen without sideways scrolling.
    m = b.new_context(service_workers="block", user_agent=IPHONE_UA, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    mp = m.new_page()
    mp.goto(BASE + "#/")
    mp.wait_for_selector("text=Your library is empty")
    mp.set_input_files("input[type=file]", [F + "scan-text.pdf"])
    mp.wait_for_selector("a[aria-label^='Read ']", timeout=30000)
    mp.locator("a[aria-label^='Read ']").first.click()
    mp.wait_for_selector("text=No text found in this PDF", timeout=15000)
    time.sleep(0.4)
    mp.screenshot(path=SHOTS + "ocr-banner-iphone.png")
    fits = mp.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth + 1")
    check("banner fits an iPhone 14 screen without sideways scrolling", fits)
    m.close()
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
