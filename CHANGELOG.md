# Changelog

Each version lives on its own branch, `release/vX.Y.Z`. Restore any version by deploying its branch (see RELEASING.md).

## 1.5.0 (`release/v1.5.0`)
- New: **Voice speed test** page (Settings › About › Voice speed test, or `bench.html`). It measures, on this device, how fast **Piper** and **Kokoro** make speech, and whether narration would keep up without pauses. It's a test page only: PageFlow itself still uses Kokoro and browser voices.
  - One engine per run, each in its own worker that is closed when the run ends, so only one model is in memory at a time (two at once can crash an iPhone).
  - The same text, split by PageFlow's own sentence splitter, goes to both engines. Short (5 sentences) or full page (about 25).
  - Reports load time (download or saved copy), first sentence, speed in real time (overall, after the first sentence, and model only), and a simulated listen with the number of pauses and the time spent waiting. You can play each run back to compare the voices.
  - Results are kept on the device and can be copied as text.
  - A run that never finishes a sentence still says something useful: Stop records how long it waited and the last step ("Didn't finish the first sentence in 240 s · last step: Running the model"), with no made-up speed figures. If the page closes mid-run (on iPhone, often out of memory), the next visit says so.
  - Piper voices: Lessac, HFC female, Amy (US) and Alba (UK), 63 MB each, from `@mintplex-labs/piper-tts-web` with ONNX Runtime 1.18.0. Kokoro is loaded the same way PageFlow loads it on this device, but without touching PageFlow's Kokoro settings or crash guard.
  - Piper is bundled only with the test page; the app's own bundle is unchanged.
- The service worker no longer answers `bench.html` with the app.
- First results, real models on GitHub's machines (short text): Piper 3.4–3.7× real time with no pauses, first sentence 1.2–1.4 s; Kokoro 0.40–0.49× with 4 pauses in 5 sentences, first sentence 10–13 s. In Safari's engine Piper's voice was not saved for next time (the package's storage doesn't work there), so it would download again each time; that needs fixing before Piper goes into PageFlow.
- Test fixes: two checks in `e2e_loading.py` no longer fail when a fast machine finishes an import or opens a book before the check looks.
- Tests: `e2e_bench.py` (24 checks, including one with the service worker active). The real-model workflow also runs the test page with real Piper and Kokoro in Chrome and WebKit (iPhone 13 profile).

## 1.4.3 (`release/v1.4.3`)
- iPhone report: a preview was still spinning after 109 s on 1.4.2, on a freshly started engine. That is not the frozen-in-background case 1.4.2 handles. Kokoro may simply be too slow on the phone, and a Kokoro preview has not yet been confirmed playing on the iPhone.
- Previews stop spinning after 30 s and offer a choice: **Keep waiting**, or **Use iPhone voices instead** (browser voices on other devices). The preview keeps generating in the background and plays if it finishes.
- While a preview is generating, Settings shows what Kokoro is doing ("Kokoro: Running the model · 41 s"), so a screenshot shows where it is stuck.
- iPhone and low-memory devices skip the background speed test, which could hold up the first preview; speed is measured from the first real sentence instead.
- The restart time limit has a 2-minute ceiling. A worker that has reported starting a sentence counts as working and gets that full ceiling instead of being restarted.
- Removed the "usually takes 10 to 20 seconds" hint, which was never measured on a phone.
- iPhone: the 30-second card explains how to add Premium and Enhanced iPhone voices, and the iPhone voice list shows the same tip when none are installed. (With no speed test on iPhone, the slow-device card that carried this advice could otherwise never appear.)
- Tests: `e2e_kokoro_stall.py` adds a Kokoro that is slow but working, run with the real time limits (21 checks). The stand-in workers now skip the speed test on iPhone like the real worker, and the iPhone checks in `e2e_kokoro_preview.py` were rewritten for that (19 checks). `real_kokoro.py` no longer waits for a speed test on iPhone profiles.

## 1.4.2 (`release/v1.4.2`)
- Fix: a Kokoro voice preview could spin forever ("Generating preview… 354 s" on iPhone). Kokoro's worker had stopped answering, most likely because iOS stopped it while the app was in the background, and nothing noticed.
- Kokoro now has a time limit for each sentence, based on the sentence's length and this device's speed (at least 45 s). If the worker doesn't answer in time, PageFlow restarts it from the saved model and retries. A second stall within a few minutes shows "Kokoro stopped responding on this device" with Try again, instead of an endless spinner.
- When the app comes back after more than a minute in the background, PageFlow checks that Kokoro still answers and restarts it quietly if not.
- Narration recovers the same way.
- Shorter preview line ("Hi, I'm Heart. This is how I'll sound reading your book."), so previews are quicker on a phone.
- New test: `e2e_kokoro_stall.py` (iPhone 14 view).

## 1.4.1 (`release/v1.4.1`)
- Listening: the play button no longer flashes a spinner and the status no longer flashes "Preparing narration…" between sentences. "Preparing" now appears only if the next sentence isn't ready after 0.4 s.
- Listening: the page no longer jumps when a new sentence starts. The "Now speaking" card has a fixed height (long sentences scroll inside it), and the "Speed on this device" figure has a fixed width so it can't rewrap its line.
- The chapter list scrolls to the current chapter without scrolling the page.
- New test: `e2e_listen_smooth.py` watches every frame across several sentences.

## 1.4.0 (`release/v1.4.0`)
- Includes everything in 1.3.4.
- Finding: the real model works in WebKit (Safari's engine) but WebAssembly runs at about 0.3–0.6× real time on every model format, single- or multi-threaded (benchmark on GitHub Actions). The iPhone wasn't hanging; it was slow.
- Voices are listed as soon as the model loads; the speed test runs in the background ("measuring… 12 s").
- Each step shows a live seconds counter ("Step: Running the model · 41 s").
- On devices slower than real time, Settings says so and offers a one-tap switch to browser voices; on iPhone it explains how to add Premium/Enhanced voices.
- Browser voices: Premium and Enhanced voices are labelled and listed first.
- Real-model test on GitHub Actions in Chrome and WebKit (Safari's engine) with an iPhone 13 profile.
- Every release branch and pull request runs the full browser test suite; the live site deploys only from `main` after the suite passes.

## 1.3.4 (`release/v1.3.4`)
- iPhone: pulling up at the bottom no longer leaves the app stuck with a blank strip under the tab bar. The hidden file input sat outside the scroll area, so the page itself could scroll 89 points on Home; the page is now locked and only the app's panes scroll.
- Faster updates on iPhone: the app checks for a new version whenever it comes back to the foreground (and every 30 minutes). If nothing is in progress it switches to the new version at once; while reading or listening it offers Reload instead.
- Settings → About shows the version, the last update check and a "Check for updates" button. A message confirms each update.
- Release machinery from 1.4.0 (tests on every release branch, deploy gated on tests) and a new iPhone 14 test suite.

## 1.3.3 (`release/v1.3.3`)
- iPhone voice previews: audio unlocked during the tap, clip reuse, cancelling stale previews, seconds counter, visible errors.
- Warm-up generation after loading and a measured "Speed on this device".
- Known issue: on an iPhone 13 the warm-up never finished (see 1.4.0).

## 1.3.2 (`release/v1.3.2`)
- Restored the Kokoro worker emptied by 1.3.1. Load watchdog. Build fails if a worker bundle is missing or tiny.

## 1.3.1 (not kept)
- iPhone uses the 92 MB WebAssembly model and a crash guard. **Broken:** shipped an empty Kokoro worker.

## 1.3.0 (`release/v1.3.0`)
- Progress for importing and opening documents; top loading bar.

## 1.2.0 (`release/v1.2.0`)
- Offline installable app (service worker and manifest).

## 1.1.0 (`release/v1.1.0`)
- Colour highlights, notes, summaries, live voice switching.

## 1.0.0 (`release/v1.0.0`)
- PDF and EPUB reader, Reading mode, Kokoro narration with Web Speech fallback, library, bookmarks, GitHub Pages deployment.
