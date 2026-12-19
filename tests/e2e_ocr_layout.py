"""OCR layout on a scanned book (desktop Chromium, the real Tesseract engine on this device).
The sample (make_samples.py → scan-book.pdf) has three pages: "Chapter One: The Frost" and "Chapter Two: The
Cutting" in large type, a "Spring Work" section heading in medium type, body text, and a blank page between.
- Large-type headings become chapter headings and split the book into two chapters, named after them.
- The medium-type heading becomes a section heading, not part of a paragraph.
- Body text stays as paragraphs.
- The blank page is counted: a notice says 1 page had no readable text.
Run: PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_ocr_layout.py"""
import os, re, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
F = os.environ.get("PAGEFLOW_SAMPLES", "/tmp/pageflow-samples").rstrip("/") + "/"
SHOTS = os.environ.get("PAGEFLOW_SHOTS", "/tmp/pageflow-shots").rstrip("/") + "/"
os.makedirs(SHOTS, exist_ok=True)

results = []
def check(name, cond, info=""):
    results.append((name, bool(cond))); print(("PASS " if cond else "FAIL ") + name + (" :: " + str(info) if info else ""), flush=True)

def norm(s):
    return re.sub(r"\s+", " ", s).strip().lower()

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(service_workers="block", viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    errs = []
    page.on("pageerror", lambda e: errs.append(str(e)))
    page.goto(BASE + "#/")
    page.wait_for_selector("text=Your library is empty")
    page.set_input_files("input[type=file]", [F + "scan-book.pdf"])
    page.wait_for_selector("a[aria-label^='Read ']", timeout=30000)
    page.locator("a[aria-label^='Read ']").first.click()
    page.wait_for_selector("text=No text found in this PDF", timeout=15000)
    page.click("button:has-text('Read the pages')")

    notices = set()
    t0 = time.time()
    while time.time() - t0 < 300:
        for t in page.locator("[role=status]").all_inner_texts():
            notices.add(t)
        if page.locator("article.reading").count() or page.locator("[role=alert]").count():
            break
        time.sleep(0.3)
    for _ in range(10):
        for t in page.locator("[role=status]").all_inner_texts():
            notices.add(t)
        time.sleep(0.2)
    alert = page.locator("[role=alert]").all_inner_texts()
    check("OCR finishes without an error", not alert, alert)
    check("book opens as readable text", page.locator("article.reading").count() == 1)
    joined = " | ".join(notices)
    check("notice says 1 page had no readable text", "1 page had no readable text" in joined, joined)

    h1 = [norm(t) for t in page.locator("article.reading h1").all_inner_texts()]
    check("chapter one's title is a chapter heading", any("chapter one" in t and "frost" in t for t in h1), h1)
    paras = [norm(t) for t in page.locator("article.reading p").all_inner_texts()]
    check("body text stays in paragraphs", any("gardener kept a ledger" in t for t in paras), paras[:3])
    check("the heading isn't merged into a paragraph", not any("chapter one" in t for t in paras), paras[:3])
    page.screenshot(path=SHOTS + "ocr-layout-ch1.png")

    page.click("button[aria-label='Contents']")
    page.wait_for_selector("nav[aria-label='Table of contents']")
    toc = [norm(t) for t in page.locator("nav[aria-label='Table of contents'] li").all_inner_texts()]
    check("the book has two chapters", len(toc) == 2, toc)
    check("chapters are named after their headings", len(toc) == 2 and "frost" in toc[0] and "cutting" in toc[1], toc)

    if len(toc) == 2:
        page.locator("nav[aria-label='Table of contents'] li button").nth(1).click()
        page.wait_for_function("() => [...document.querySelectorAll('article.reading h1')].some(h => /cutting/i.test(h.textContent))", timeout=10000)
    h2 = [norm(t) for t in page.locator("article.reading h2").all_inner_texts()]
    check("the medium-type heading is a section heading", any("spring work" in t for t in h2), h2)
    paras = [norm(t) for t in page.locator("article.reading p").all_inner_texts()]
    check("the section's text stays in paragraphs", any("ladders came out of the barn" in t for t in paras), paras[:4])
    page.screenshot(path=SHOTS + "ocr-layout-ch2.png")
    check("no page errors", not errs, errs[:3])
    b.close()

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
raise SystemExit(1 if failed else 0)
