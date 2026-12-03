"""Runs the voice speed test page with the real models (Piper, then Kokoro) and prints its summary.
Informational, for GitHub Actions: it downloads from Hugging Face and the CDNs.
Env: PAGEFLOW_URL, BROWSER (chromium|webkit), DEVICE (Playwright device name or ''), REPORT (json path)."""
import json, os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
BROWSER = os.environ.get("BROWSER", "chromium")
DEVICE = os.environ.get("DEVICE", "")
REPORT = os.environ.get("REPORT", "bench-report.json")
RUN_TIMEOUT = 600

def ev(tag, msg):
    print(f"[{tag}] {msg}", flush=True)

report = {"browser": BROWSER, "device": DEVICE or "desktop", "runs": {}}
with sync_playwright() as p:
    bt = getattr(p, BROWSER)
    b = bt.launch()
    opts = dict(p.devices[DEVICE]) if DEVICE else {}
    ctx = b.new_context(service_workers="block", **opts)
    page = ctx.new_page()
    page.on("console", lambda m: m.type in ("error", "warning") and ev("console", m.text[:200]))
    page.on("pageerror", lambda e: ev("pageerror", str(e)[:200]))
    page.goto(BASE + "bench.html")
    page.wait_for_selector("[data-bench-run]")
    for engine in ("Piper", "Kokoro"):
        page.click(f"button[role=radio]:has-text('{engine}')")
        page.click("[data-bench-run]")
        t0 = time.time()
        last = ""
        while time.time() - t0 < RUN_TIMEOUT:
            step = page.evaluate("document.querySelector('[data-bench-step]')?.textContent || ''")
            if step != last:
                ev(engine, step)
                last = step
            if step.startswith("Done") or step.startswith("Error") or step.startswith("Stopped"):
                break
            time.sleep(1)
        else:
            ev(engine, f"timed out after {RUN_TIMEOUT} s")
            page.click("button:has-text('Stop')")
            time.sleep(1)
        report["runs"][engine] = {"step": last, "seconds": round(time.time() - t0, 1)}
    summary = page.evaluate("document.querySelector('[data-bench-summary]')?.textContent || ''")
    report["summary"] = summary
    print("\nSUMMARY\n" + summary, flush=True)
    b.close()

with open(REPORT, "w") as f:
    json.dump(report, f, indent=2)
