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

Also covered by the browser test: search with highlighted matches and navigation, sentence highlights that persist, switching between Reading and Original PDF, sleep timer, scanned-PDF detection, and no console errors.

## Manual checks worth doing on a real device

- [ ] Press **Listen** in Chrome or Edge with WebGPU: the model downloads with a progress bar, then speech starts. Settings shows "Backend WebGPU".
- [ ] Repeat in Firefox (WebAssembly backend).
- [ ] iPhone Safari: first tap on Listen starts audio; the lock-screen controls appear.
- [ ] Change speed during Kokoro playback: the voice speeds up immediately without changing pitch.
- [ ] Import a large PDF (300+ pages): the progress bar advances and the interface stays responsive.
- [ ] Turn the network off after the model has been downloaded once: narration still works.
