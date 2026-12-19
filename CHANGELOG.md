# Changelog

Each version lives on its own branch, `release/vX.Y.Z`. Restore any version by deploying its branch (see RELEASING.md).

## 1.7.7 (`release/v1.7.7`)
- **Faster narration on older devices.** Kokoro is the most natural voice but, on WebAssembly, can generate speech slower than it plays (about 0.4× real time on GitHub's test machines, slower on old laptops and phones), so narration pauses between sentences. Piper (2.7–4×) and Kitten (1.7–2×) keep up on the same hardware.
  - When narration has to wait because Kokoro is slower than real time on this device, the player says so, with this device's speed, and offers **Use Piper**, which switches in one tap and carries on from the same sentence. It's shown once per device.
  - Settings › Narration: the "slower than real time" card now offers Piper and Kitten as well as browser voices.
- Tests: `e2e_slow_kokoro_hint.py` (9 checks); `e2e_kokoro_preview.py` checks the new buttons.

## 1.7.6 (`release/v1.7.6`)
- **Headings in scanned books.** OCR now finds headings by the size of the printed type, as Reading mode does for PDFs with text: titles printed about 1.5× the body size become chapter headings, and about 1.25× section headings. Without an outline, a scanned book is split into chapters at its chapter headings and the chapters are named after them, instead of "Pages 1–10".
- **Skipped pages are counted.** When OCR finishes, a notice says how many pages had no readable text (blank or too faint) and were left out. The count is also kept with the book.
- Fix: pressing Listen on a scanned PDF still said OCR was planned. It now points to Read the pages.
- README: scanned PDFs and OCR described as they work now.
- Tests: `e2e_ocr_layout.py` (11 checks) runs the real engine on a new three-page sample, `scan-book.pdf`.

## 1.7.5 (`release/v1.7.5`)
- Fix: with the screen locked, an iPhone can run Piper or Kitten much more slowly (background limits, Low Power Mode, heat). PageFlow restarted the voice engine and then stopped with "stopped responding", although every sentence was still coming. Now, when a freshly restarted engine is still working on the same sentence, PageFlow waits up to 2 minutes per sentence instead of giving up, and goes back to the quick limits once sentences come back fast again.
- Tests: `e2e_slow_engine.py` (5 checks; fails 2 of 5 on 1.7.4's engine code).

## 1.7.4 (`release/v1.7.4`)
- **OCR for scanned PDFs.** A PDF with no text layer now offers "Read the pages". PageFlow reads each page on this device with Tesseract (English), then the book opens in Reading mode, with search, narration and summaries, and the text is kept after reloading.
  - Nothing leaves the device. The text engine, its English language data (about 7 MB in all) are served from PageFlow's own site and downloaded only when OCR first runs. They are not in the offline precache.
  - Pages are drawn at about 200 dpi and read one at a time, with a progress bar and a Cancel button. Cancelling keeps the book as it was.
  - Paragraphs come from the page layout. Headings aren't detected yet, so a scanned book has paragraphs and chapters but no heading levels.
  - Quality depends on the scan: clean, upright, printed pages read well; faint, skewed or low-resolution pages read less accurately, and a page with no readable text is skipped (the count is not shown yet).
- Import message updated: a scanned PDF points to "Read the pages".
- Tests: `e2e_ocr.py` (10 checks) runs the real engine on an image-only sample and checks the text, saving, offline assets and the phone layout. `make_samples.py` now also writes `scan-text.pdf`.

## 1.7.3 (`release/v1.7.3`)
From the bug hunt on background audio (the user chose option A) and the user's report "narration stops after two skips".
- Fix: two skips in quick succession stopped narration with the screen locked. The second press often lands while the first skip's sentence is still being prepared; that path reset the audio element instead of keeping it playing, so iOS ended the session. A skip now keeps the audio playing (silence while preparing) whether or not the previous one has finished.
- Fix: Piper and Kitten now recover when iOS stops or freezes their worker in the background (option A).
  - A crashed worker, or one that doesn't answer within a time based on the sentence's length and this device's speed (at least 20 s, at most 60 s), is restarted from the copy saved on the device, and the waiting sentences carry on. Before, a crash stopped narration at once and a frozen worker left up to 2 minutes of silence before it stopped.
  - At most 2 automatic restarts in 10 minutes, and one retry per sentence; after that, narration stops with a message.
- Fix: a sentence the voice can't read is skipped (with a short notice) instead of stopping narration; after 3 in a row it stops and says why.
- GitHub runs Tests and Real Kokoro on `trial/` branches too.
- Tests: `e2e_engine_recovery.py` (8 checks; 2/8 on 1.7.2) and `e2e_skip_rapid.py` (7 checks; caught the reset on 1.7.2).

## 1.7.2 (`release/v1.7.2`)
- Fix: after a couple of skips from the lock screen, iOS showed "Not Playing" and narration stopped. 1.7.1 started a skipped-to sentence by playing it muted for a moment while it jumped to the right point. iOS doesn't count muted audio as playing, so in the background it ended the session and suspended PageFlow.
  - Starting partway into a sentence now plays a trimmed copy of the clip that begins at that point. The silent clip keeps playing until it's ready, so the audio is never muted, paused or emptied.
  - Positions, skips within the sentence and the saved position account for the trimmed part.
- Tests: `e2e_skip.py` now records any mute, however brief (13 checks). On 1.7.1 it caught 4 mutes; `e2e_background.py` also flags a muted element.

## 1.7.1 (`release/v1.7.1`)
- Fix: skipping 10 seconds didn't work properly. Sentences are only a few seconds long, so most skips cross into another sentence, and that path briefly paused narration and reset the audio element before starting again. In the app that stuttered; on the lock screen, resetting the element in the background could make iOS stop PageFlow.
  - Skips now keep playing straight through: no pause, no reset. Starting partway into a sentence plays at once (muted for a moment) and jumps to the right point as soon as the clip is ready.
  - Lock-screen skips use the size iOS asks for (10 or 15 seconds), and dragging the lock-screen progress bar now moves narration.
  - Skipping past the end of a chapter goes into the next one; skipping back at a chapter's start goes to the previous one.
  - Positions are more accurate for sentences not generated yet: estimates are scaled by how long this voice actually takes.
- Tests: `e2e_skip.py` (12 checks). On 1.7.0 it caught the pause and reset on every skip and the ignored lock-screen skip size.

## 1.7.0 (`release/v1.7.0`)
- **Background playback**: narration keeps going when the screen locks or you switch app (Piper, Kitten and Kokoro).
  - iOS keeps a web app running in the background only while its audio plays, so the audio element never stops between sentences now: if the next sentence isn't ready, a short silent clip loops on the same element until it is.
  - The next chapter's first three sentences are prepared before the current chapter ends, so narration carries on into it without a gap. In the background PageFlow prepares 12 sentences ahead.
  - Lock-screen next and previous swap the clip in place instead of resetting the audio element.
  - The audio session is set to "playback" (iOS 16.4 and later), so audio is treated as media.
  - Paused by something else (a call, Siri, another app, headphones unplugged): the player and the lock screen show paused, and the lock-screen play button resumes.
  - The lock screen shows the chapter title, the author and the book, with chapter progress.
  - The sleep timer checks its end time on every audio update and sentence (also while silence loops), so it still stops on time when the phone delays timers.
  - The position is saved whenever PageFlow goes to the background.
  - If an engine can't start while PageFlow is in the background, narration pauses with a notice instead of switching to the browser voice (browser voices usually stop when the screen locks).
- Not verified on a real iPhone: Playwright can't reproduce iOS suspending a backgrounded app. Browser voices (speech synthesis) are not expected to play in the background.
- Tests: `e2e_background.py` (19 checks). All earlier suites pass unchanged.

## 1.6.0 (`release/v1.6.0`)
- **Reverted 1.5.0** (the voice speed test page). The live site was rolled back to 1.4.3 first, at the user's request.
- New voice engines you can download and use for narration: **Piper** and **Kitten**, next to Kokoro and browser voices.
  - Settings › Narration: four engine cards. Piper and Kitten each have a download button with progress, a status card (ready, loaded from this device, speed on this device), their voices and previews.
  - Piper: five voices (HFC Female, Amy, Alba, HFC Male, Ryan), 63 MB each, downloaded when first used or previewed. Kitten: one 41 MB model (0.8 micro) with eight voices.
  - The listening page's voice switcher offers all four engines and their voices; switching mid-listen restarts the sentence in the new voice.
  - Only one voice model is kept in memory; choosing or previewing an engine frees the others. Stopping Kokoro on purpose clears its crash marker.
  - Downloads are saved with the Cache API (works in Safari), so they load from the device and work offline. If saving fails, the status card says so.
  - If Piper or Kitten can't start, narration uses the browser voice and says why.
  - Storage lists Kokoro, Piper and Kitten separately, each with Remove.
- Real models checked on GitHub (Chrome desktop, Chrome and WebKit with the iPhone 13 profile), in `tests/real_engines.py`, which must pass:
  - A Whisper transcript of each engine's audio matches the sentence (Kitten 100%, Piper 87–100%), so the words are right, not just the volume.
  - WebKit speed for one sentence: Piper 2.7–4× real time, Kitten 1.7–2×. Kitten speaks more slowly (about 1.9 words per second against Piper's 3.8), which is its natural pace.
  - In Chrome: each engine's model and runtime files are in its own Cache API store (nothing in Piper's file storage), and with the download hosts blocked both engines reload and speak from the saved copy.
  - Playwright's WebKit keeps no Cache Storage across a reload (even a 1 KB entry), so the saved-copy check can't run there; it needs confirming on the iPhone.
- Piper's phonemizer data (loaded with XMLHttpRequest) is cached too, so Piper works offline; Kitten keeps its runtime files in its own cache, so removing Kokoro doesn't break it.
- The engine descriptions only claim what was measured ("about 8 times faster than Kokoro on the same machine").
- Tests: `e2e_engines.py` (20 checks). All earlier suites pass unchanged.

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
