# Testing checklist

Status legend: ✅ verified by the automated browser test (`tests/e2e.py`, headless Chrome) · 🔶 verified in code and partially in the browser · ⬜ needs a manual check on a real device.

| # | Acceptance criterion | Status | How it was checked |
| --- | --- | --- | --- |
| 1 | A PDF can be imported | ✅ | Sample PDF imported through the file input; title read from PDF metadata |
| 2 | An EPUB can be imported | ✅ | Sample EPUB 3 imported; title, author and table of contents parsed |
| 3 | Original PDF rendering works | ✅ | Canvas painted, text layer created (72 spans), page counter "/ 6", zoom and next page |
| 4 | PDF Reading Mode extracts and displays text | ✅ | Paragraphs reconstructed, running header and page numbers removed, 3 chapters from the outline |
| 5 | EPUB chapters render correctly | ✅ | Headings, paragraphs, list items, quotes; chapter names from nav; "Dr. Okafor" not split into two sentences |
| 6 | Text can be narrated | ✅ | Listen starts narration; mini-player and full player show the current sentence |
| 7 | Kokoro produces playable speech | ⬜ | Worker, WAV encoding and queue are implemented and build cleanly. The test sandbox blocks huggingface.co, so model download and inference must be checked on a real browser: press Listen and confirm the status reads "Kokoro · …" |
| 8 | Fallback TTS works where available | ✅ | Web Speech path exercised with a simulated `speechSynthesis` (headless Chrome has no voices) |
| 9 | Playback speed changes actual playback | ✅ / 🔶 | Browser voice: the sentence is re-spoken at rate 2 after choosing 2.0×. Kokoro: `playbackRate` is applied to the audio element immediately (code path) |
| 10 | Sentence highlighting follows narration | ✅ | `.s.now` moves from sentence to sentence; exactly one sentence is highlighted at a time |
| 11 | Next and previous paragraph controls work | ✅ | Next jumps to the first sentence of the next block; Previous returns to the start of the previous block |
| 12 | Reading position is saved | ✅ | Position restored after a refresh; "Continue reading" card shows progress |
| 13 | Playback position is saved | 🔶 | Sentence location and audio offset are saved on every sentence change and on pause; the Listen page resumes from the saved sentence |
| 14 | Bookmarks work | ✅ | Bookmark added, shown on the Bookmarks page after refresh, navigable |
| 15 | Reading preferences persist | ✅ | Font size and theme apply live; speed 2× still set after refresh |
| 16 | Documents remain after refresh | ✅ | Three books listed after reload |
| 17 | Desktop and mobile interfaces work | ✅ / ⬜ | Desktop 1440×900 and mobile 390×844 screenshots reviewed; no horizontal overflow on mobile. Check Safari on iOS by hand |
| 18 | The production build succeeds | ✅ | `npm run build` (tsc + Vite) passes |
| 19 | GitHub Pages deployment works | ⬜ | Workflow committed and an initial build pushed to `gh-pages`. Confirm the site URL loads after GitHub finishes publishing |

## Added features (`tests/e2e_features.py`, 39 checks, all passing)

| Feature | Status | What was checked |
| --- | --- | --- |
| Colour highlights | ✅ | Five swatches in the selection toolbar; apply green, re-colour to blue, pink and purple, remove; the current colour is shown as selected; colours persist after refresh |
| Notes | ✅ | Note from a selection (quote shown, colour chosen), pin and underline in text, edit through the pin, reader Notes panel, note at current position, persistence after refresh |
| Notes section | ✅ | Sits before Bookmarks; lists notes from all books; Highlights tab merges passages; colour filter; search; opens the book at the passage |
| Summaries | ✅ | Summaries section; summary page with key topics, key points and one card per chapter; cached after first generation; key point opens the book; topic opens in-book search; Listen to summary narrates with highlighting |
| Voice switching | ✅ | Voice picker in the mini-player and full player; picking a voice re-speaks the current sentence in that voice without losing position; the button shows the new voice |
| Mobile | ✅ | Tab bar with Notes and a More sheet (Recent, Summaries, Settings) that clears the tab bar; summary page has no overflow; selection toolbar fits a 390 px screen; reader More menu |

Also covered by the browser test: search with highlighted matches and navigation, sentence highlights that persist, switching between Reading and Original PDF, sleep timer, scanned-PDF detection, and no console errors.

## Loading and progress (`tests/e2e_loading.py`, 24 checks, all passing)

Uses a generated 400-page PDF and Chrome's CPU throttling so progress is visible.

| Check | Status |
| --- | --- |
| Placeholder tile with percentage, bar and "page N of 400" appears in the library | ✅ |
| Percentage rises through many steps; the tile becomes the real book when done | ✅ |
| Imports panel appears on other pages, keeps advancing and collapses to one bar | ✅ |
| A second file waits its turn; cancelling stops the import and adds no book | ✅ |
| A damaged PDF shows its error on the tile, which can be dismissed | ✅ |
| Opening a book shows its cover, title, step and percentage | ✅ |
| Top loading bar appears while opening and disappears afterwards | ✅ |
| Original PDF shows preparation progress and per-page placeholders | ✅ |
| On a 390 px phone the Imports panel fits the screen and sits above the tab bar | ✅ |
| No page errors | ✅ |

## Voice previews on iPhone (`tests/e2e_kokoro_preview.py`, 19 checks, all passing)

Emulates the iOS rule that audio may only start inside a tap (or on an element started inside one), with a stand-in Kokoro worker that takes 6 s per clip, like a phone. The previous preview code was silently blocked under this rule (0 clips played); the current code plays.

| Check | Status |
| --- | --- |
| Loading shows the warm-up step, then "Speed on this device" | ✅ |
| Preview shows a seconds counter while generating | ✅ |
| The voice plays after generation, under the iOS audio rule | ✅ |
| Replaying a voice reuses its clip and plays at once | ✅ |
| Switching voices quickly doesn't pile up generations; only the newest plays | ✅ |
| The row shows Stop while playing and returns to Play at the end | ✅ |
| A failed generation shows its error and stops the spinner | ✅ |
| No page errors | ✅ |

## Kokoro on iPhone (`tests/e2e_kokoro_mobile.py`, 22 checks, all passing)

Chrome with an iPhone 13 profile (iOS 26 Safari user agent, 390 px, touch) and WebGPU reported as available. The Kokoro worker is replaced by a stand-in that records how it was started and fails like a blocked download, because Hugging Face is unreachable from the build environment.

| Check | Status |
| --- | --- |
| The **real** Kokoro worker starts and answers (here with a network error, as Hugging Face is blocked), rather than stalling | ✅ |
| Settings explains that iPhone uses WebAssembly, shows "about 92 MB", hides the WebGPU option | ✅ |
| Kokoro starts on WebAssembly (q8, 92 MB), even when WebGPU was saved as the backend | ✅ |
| A failed load shows its error and leaves no crash marker; a normal reload is not a crash | ✅ |
| After a simulated crash: message at launch and in Settings; Kokoro paused on the device | ✅ |
| After a crash, Listen uses the browser voice and does not start Kokoro | ✅ |
| "Try Kokoro again" retries on WebAssembly | ✅ |
| Desktop with WebGPU chosen starts on WebGPU; a crash there steps down to WebAssembly | ✅ |
| "Use automatic again" leaves low-memory mode | ✅ |
| No page errors | ✅ |

## Smooth listening (`tests/e2e_listen_smooth.py`, 7 checks, all passing)
Desktop listening page with a stand-in Kokoro voice, checked on every animation frame across several sentences.
- No spinner and no "Preparing narration…" between sentences that are already prepared.
- The Chapters panel stays in place as sentences of different lengths start and the speed figure changes from one digit to two.
- The page itself doesn't scroll.
- A sentence that isn't ready yet still shows the spinner.
- Before the fix, the same test caught 3 spinner flashes and a 20 px jump.

On iPhone the stand-in skips the background speed test like the real worker; speed appears after the first preview, and the Premium-voice tip appears in the voice list when no Premium or Enhanced voice is installed.

## Kokoro stops answering or is very slow (`tests/e2e_kokoro_stall.py`, 21 checks, all passing)
iPhone 14 view, with a stand-in worker that can freeze the way a worker iOS stopped in the background does.
- A frozen worker during a preview: "Restarting Kokoro…", the voice list stays on screen, a new worker starts and the preview plays.
- Two stalls in a row: "Kokoro stopped responding on this device" and Try again (which works), with no spinner left.
- Back from the background with a frozen idle worker: it is restarted quietly, and the next preview plays at once.
- Narration continues after a frozen worker is restarted.
- A slow sentence that has visibly started is not mistaken for a frozen worker.
- Slow but working (about 0.1×, real time limits): the hint shows Kokoro's current step; after 30 s the spinner stops and offers Keep waiting or Use iPhone voices instead; Keep waiting plays the preview when ready; the worker is not restarted; Use iPhone voices switches the engine.

## Piper and Kitten (`tests/e2e_engines.py`, 20 checks, all passing)
iPhone 14 view with stand-in workers.
- Settings shows four engines; Piper offers "Download HFC Female (63 MB)", lists five voices (no Lessac), downloads and is ready; previewing another Piper voice loads that voice and plays.
- Kitten offers one 41 MB download, lists eight voices, and previewing it frees Piper.
- Narration with Piper moves through sentences; switching to Kitten from the listening page's voice switcher continues narration with only one model in memory.
- Kokoro stopped mid-load by choosing Piper: its loading marker is cleared and, after a reload, it isn't blocked or put in safe mode.
- Kitten failing to start falls back to the browser voice and says why.
- Storage lists Piper and Kitten separately; Amy shows as saved; Remove deletes Piper's files and keeps Kitten's.

## Piper and Kitten with the real models (`tests/real_engines.py`, GitHub Actions)
In the built app, for Chrome desktop, Chrome iPhone 13 and WebKit iPhone 13: each engine downloads, speaks one sentence of real audio (length 2–9 s, not silent), then after a reload loads from the saved copy and speaks again. The saved-copy check is skipped only when the test browser itself keeps no Cache Storage across a reload (reported as INFO).

## Background playback (`tests/e2e_background.py`, 19 checks, all passing)
iPhone 14 view, stand-in Piper worker, Media Session and audio session stand-ins. Can't reproduce iOS suspending the app; checks what PageFlow controls.
- Audio session set to "playback"; lock screen shows the chapter title and the book; position state valid.
- Slow sentence: silence (a `data:` clip) keeps the element playing; sampled every 50 ms, it is never paused or emptied while narrating; the sentence then plays.
- Chapter boundary: the next chapter's first sentences are generated before the chapter ends; narration carries on with the element never stopping; the lock-screen title follows.
- Paused by something else: player and lock screen show paused; lock-screen play resumes.
- Lock-screen next: moves on and keeps playing without resetting the element.
- Sleep timer stops on time with timers frozen (clock moved 16 minutes), including while silence loops.
- Engine fails while hidden: pauses with a notice; no browser speech.

On the iPhone (not automatable): start Piper, lock the screen for 10 minutes or more across a chapter boundary; use the lock-screen pause, play, next and previous; take a call or play another app's audio and resume; repeat after switching to another app.

## Skipping 10 seconds (`tests/e2e_skip.py`, 13 checks, all passing)
iPhone 14 view, stand-in Piper worker whose clips last as long as the sentence would.
- Forward and back 10 s move about 10 s and keep playing; sampled every 40 ms, the player never shows paused and the audio element is never paused, emptied or muted. Any mute at all, however brief, is recorded and fails the test (iOS ends the session for muted audio in the background).
- Lock screen: forward uses the system's skip size (15 s in the test); dragging the progress bar moves narration.
- Forward past a chapter's end goes into the next chapter; back at its start goes to the previous one.
- While paused, a skip moves the position and stays paused; play resumes there.

## Engine recovery in the background (`tests/e2e_engine_recovery.py`, 8 checks, all passing)
iPhone 14 view, stand-in Piper worker, page hidden (screen locked). Narration must play 16 more sentences (more than the 12 prepared ahead) and the audio element must never be paused, emptied or muted.
- The worker crashes mid-narration: a new worker starts and narration continues.
- The worker stops answering: it's replaced (about 25 s) and narration continues.
- A sentence can't be generated (every chapter ending in the Tidal Cities sample): it's skipped and narration goes on into the next chapter.
On 1.7.2: 2/8 (narration stopped, or stayed silent).

## Two quick skips with the screen locked (`tests/e2e_skip_rapid.py`, 7 checks, all passing)
Sentences take 0.9 s to prepare. The second press lands while the first skip's sentence is still being prepared (drag the lock-screen progress bar, then skip), and also two plain skips back and forward. The audio element is sampled every 20 ms and must never be paused, emptied or muted; narration must carry on. On 1.7.2 it caught the element being reset.

## OCR for scanned PDFs (`tests/e2e_ocr.py`, 10 checks, real Tesseract)
Imports `scan-text.pdf` (page image only, from `make_samples.py`). Checks: the no-text banner appears; "Read the pages" finishes without an error and shows a progress bar; the book opens in Reading mode with the page's words; the text is still there after reopening; no request goes to any host other than the app's own; no page errors; the banner fits an iPhone 14 view. Cancel during a run was also checked with a short script in 1.7.4 (it stops cleanly and the book is unchanged); that check is not in the suite yet.

## OCR layout (`tests/e2e_ocr_layout.py`, 11 checks, real Tesseract)
Imports `scan-book.pdf`: three page images with two chapter titles in large type, a section heading in medium type, body text, and a blank middle page. Checks: OCR finishes; a notice says 1 page had no readable text; the chapter titles become chapter headings and split the book into two chapters named after them; the medium heading becomes a section heading; body text stays in paragraphs and headings aren't merged into them; no page errors.

## Kokoro slower than real time (`tests/e2e_slow_kokoro_hint.py`, 9 checks)
Desktop, stand-in Kokoro worker at 0.4× real time and a quick stand-in Piper. Checks: the player's notice says Kokoro is slower than real time with this device's speed and offers Piper; the button switches the engine and narration carries on in Piper; the notice goes away and isn't shown again on the same device; with Kokoro at 5× there's no notice; no page errors.

## A slow engine on a locked iPhone (`tests/e2e_slow_engine.py`, 5 checks)
iPhone 14 view, stand-in Piper worker that slows from 3× to 0.3× real time while the page is hidden. Narration must keep going, with at most one restart, no failure, and the audio element playing. On 1.7.4's engine code: 3/5.

## Offline use (`tests/e2e_offline.py`, 17 checks, all passing)

Served from a `/PDF-Flow/` subpath, as on GitHub Pages, with the browser's network switched off after the first visit.

| Check | Status |
| --- | --- |
| Manifest is linked, standalone, with 192 px and 512 px icons | ✅ |
| Service worker registers with the repository path as its scope | ✅ |
| App files precached; "ready to use offline" notice shown | ✅ |
| Offline reload opens the library; a new tab opens a deep link offline | ✅ |
| Offline notice appears, then fades so it never covers controls | ✅ |
| PDF Reading mode and Original PDF pages work offline | ✅ |
| Narration (browser voice) works offline | ✅ |
| EPUB opens and a summary is generated offline | ✅ |
| Settings → Offline use shows the right status | ✅ |
| No page errors | ✅ |

## Manual checks worth doing on a real device

- [ ] Press **Listen** in Chrome or Edge with WebGPU: the model downloads with a progress bar, then speech starts. Settings shows "Backend WebGPU".
- [ ] Repeat in Firefox (WebAssembly backend).
- [ ] iPhone Safari: first tap on Listen starts audio; the lock-screen controls appear.
- [ ] Change speed during Kokoro playback: the voice speeds up immediately without changing pitch.
- [ ] Import a large PDF (300+ pages): the progress bar advances and the interface stays responsive.
- [ ] Turn the network off after the model has been downloaded once: narration still works.
- [ ] **iPhone (home-screen app):** Settings → Load Kokoro voices downloads about 92 MB without the page closing, then a voice preview plays.
- [ ] Install the app (Chrome/Edge install button, or Safari → Share → Add to Home Screen), switch on airplane mode and open it from the home screen.
- [ ] Push a change and reopen the app: the "new version is ready" notice appears, and Reload shows the change.
