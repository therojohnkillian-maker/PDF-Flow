"""Real Kokoro test: downloads the actual model from Hugging Face, warms up, and generates a voice preview.
Needs internet access (it runs on GitHub Actions; the build sandbox can't reach Hugging Face).

  PAGEFLOW_URL=http://localhost:4173/ BROWSER=webkit DEVICE="iPhone 13" python3 tests/real_kokoro.py

Writes a JSON report to $REPORT (default real-kokoro-<browser>.json) and prints a timeline.
Exit code 0 only if the model loaded, warmed up, and a preview clip was generated and played."""
import json, os, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("PAGEFLOW_URL", "http://localhost:4173/")
BROWSER = os.environ.get("BROWSER", "chromium")
DEVICE = os.environ.get("DEVICE", "")
LOAD_TIMEOUT = int(os.environ.get("LOAD_TIMEOUT", "600"))
PREVIEW_TIMEOUT = int(os.environ.get("PREVIEW_TIMEOUT", "300"))
DTYPE = os.environ.get("DTYPE", "")
REPORT = os.environ.get("REPORT", f"real-kokoro-{BROWSER}{'-' + DEVICE.replace(' ', '') if DEVICE else ''}.json")

PLAY_SPY = """
window.__played = []; window.__playErr = [];
const realPlay = HTMLMediaElement.prototype.play;
HTMLMediaElement.prototype.play = function () {
  const src = String(this.src);
  return realPlay.call(this).then(() => { if (src.startsWith('blob:')) window.__played.push(src); },
                                  (e) => { window.__playErr.push(e.name + ': ' + e.message); throw e; });
};
"""

report = {"browser": BROWSER, "device": DEVICE or "desktop", "events": [], "ok": False}
t0 = time.time()
def ev(kind, detail=""):
    e = {"t": round(time.time() - t0, 1), "kind": kind, "detail": detail}
    report["events"].append(e)
    print(f"[{e['t']:7.1f}s] {kind}: {detail}", flush=True)

with sync_playwright() as p:
    bt = getattr(p, BROWSER)
    b = bt.launch()
    opts = dict(p.devices[DEVICE]) if DEVICE else {"viewport": {"width": 1280, "height": 900}}
    ctx = b.new_context(service_workers="block", **opts)
    ctx.add_init_script(PLAY_SPY + (f"localStorage.setItem('pageflow:kokoroDtype', '{DTYPE}');" if DTYPE else ""))
    page = ctx.new_page()
    page.on("console", lambda m: ev("console", m.text[:300]) if ("kokoro" in m.text.lower() or m.type == "error") else None)
    page.on("pageerror", lambda e: ev("pageerror", str(e)[:300]))
    page.on("crash", lambda: ev("CRASH", "page crashed"))
    page.on("worker", lambda w: (ev("worker", w.url.split('/')[-1]), w.on("console", lambda m: ev("worker-console", m.text[:300]))))

    page.goto(BASE + "#/settings")
    page.wait_for_selector("button:has-text('Load Kokoro voices')", timeout=30000)
    report["isolated"] = page.evaluate("self.crossOriginIsolated")
    ev("crossOriginIsolated", report["isolated"])
    report["plan"] = page.evaluate("document.querySelector('[data-kokoro-constrained]')?.dataset.kokoroConstrained || 'none'")
    ev("plan", report["plan"])
    page.click("button:has-text('Load Kokoro voices')")

    # Load and warm up.
    last = None
    deadline = time.time() + LOAD_TIMEOUT
    while time.time() < deadline:
        state = page.evaluate("""() => ({
          stage: document.querySelector('[data-kokoro-stage]')?.innerText || '',
          step: document.querySelector('[data-kokoro-step]')?.innerText || '',
          speed: document.querySelector('[data-kokoro-speed]')?.innerText || '',
          ready: !!document.querySelector("button[aria-label^='Preview ']"),
          error: (document.body.innerText.match(/Kokoro couldn't start[^\\n]*/) || [''])[0],
        })""")
        key = (state["stage"], state["step"], state["error"])
        if key != last:
            ev("state", json.dumps(state))
            last = key
        if state["error"]:
            report["error"] = state["error"]
            break
        if state["ready"]:
            ev("ready", "voices listed")
            # On iPhone (1.4.3+) there is no background speed test: speed is measured from the first sentence.
            try:
                page.wait_for_selector("[data-kokoro-speed]", timeout=5000 if DEVICE else 180000)
                report["speed"] = page.inner_text("[data-kokoro-speed]")
            except Exception:
                report["speed"] = "no speed test on iPhone (measured from the first sentence)" if DEVICE else "speed test did not finish in 180 s"
            ev("speed", report["speed"])
            break
        time.sleep(2)
    else:
        report["error"] = f"timed out after {LOAD_TIMEOUT}s"
        ev("TIMEOUT", report["error"])

    if not report.get("error"):
        # Generate and play a preview clip.
        page.locator("button[aria-label='Preview Heart']").first.click()
        start = time.time()
        while time.time() - start < PREVIEW_TIMEOUT:
            played = page.evaluate("window.__played.length")
            msg = page.evaluate("document.querySelector('[data-preview-msg]')?.innerText || ''")
            busy = page.evaluate("document.querySelector('[data-preview-busy]')?.innerText || ''")
            if played:
                report["previewSeconds"] = round(time.time() - start, 1)
                report["previewModelStep"] = page.evaluate("document.querySelector('[data-kokoro-speed]')?.innerText || ''")
                ev("preview played", f"{report['previewSeconds']} s")
                report["ok"] = True
                break
            if msg:
                report["error"] = msg
                ev("preview message", msg)
                break
            time.sleep(1)
        else:
            report["error"] = f"preview not ready after {PREVIEW_TIMEOUT}s ({busy})"
            ev("TIMEOUT", report["error"])
        report["playErrors"] = page.evaluate("window.__playErr")
        step = page.evaluate("document.querySelector('[data-kokoro-step]')?.innerText || ''")
        report["speedAfter"] = page.evaluate("document.querySelector('[data-kokoro-speed]')?.innerText || ''")
        ev("final", f"speed {report['speedAfter']} {step}")
    b.close()

report["totalSeconds"] = round(time.time() - t0, 1)
with open(REPORT, "w") as f:
    json.dump(report, f, indent=2)
print(f"\nRESULT {BROWSER} {DEVICE or 'desktop'} dtype={DTYPE or 'default'} isolated={report.get('isolated')}: {'OK' if report['ok'] else 'FAILED'} · {report.get('speed') or ''} · preview {report.get('previewSeconds', '-')} s · {report.get('error', '')}")
raise SystemExit(0 if report["ok"] else 1)
