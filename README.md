# PageFlow

A private, premium PDF and EPUB reader that reads your books aloud with natural AI narration.

- **Read** PDFs as the original pages or in a clean, reflowable **Reading mode**, and EPUBs as a book.
- **Listen** with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), a neural text-to-speech model that runs entirely in your browser (WebGPU, with WebAssembly as a fallback). Your browser's built-in voices are the fallback engine.
- **Follow along**: the sentence being spoken is highlighted and kept in view.
- **Annotate**: highlight in five colours and write notes on any passage. Everything is collected in the Notes section.
- **Summaries**: key points, key topics and a chapter-by-chapter summary of every book, generated on your device. You can read them or listen to them.
- **Private by design**: no account, no server. Books, bookmarks, highlights and positions stay in your browser's IndexedDB.

Live site (after the first deploy): `https://therojohnkillian-maker.github.io/PDF-Flow/`

---

## Features

| Area | What works |
| --- | --- |
| Library | Drag-and-drop or file picker import (PDF, EPUB), covers, continue reading, recent, sort, search, filter by format, delete |
| PDF: Original | PDF.js rendering, lazy page rendering, zoom, fit width, full screen, page counter and jump, selectable text layer, search highlighting |
| PDF: Reading mode | Text reconstruction (line grouping, header/footer removal, heading detection, paragraph joining, de-hyphenation), chapters from the PDF outline, large headings or page ranges. Switch modes without losing your place |
| Scanned PDFs | Detected automatically. **Read the pages** reads them on this device with OCR (Tesseract, English), with chapter and section headings from the type size, and the book then reads, searches and narrates like any other. Pages with no readable text are counted and left out |
| EPUB | EPUB 2 and 3, spine order, chapter names from the nav document or NCX, covers, headings, paragraphs, lists and quotes |
| Reading preferences | Theme (light, sepia, dark), typeface (Literata, Lora, Georgia, Inter), size, line spacing, paragraph spacing, width, margins, alignment. Applied instantly and remembered |
| Narration | Kokoro in a Web Worker with on-demand download and caching, sentence queue with prefetch, Web Speech fallback, manual engine choice, voice list from the active engine only, voice preview |
| Player | Play/pause, previous/next paragraph, previous/next sentence, ±10 s, chapter scrubber, chapter list, volume, speeds 0.5×–3× (presets and slider, applied to the actual audio), sleep timer (15/30/45/60 min), continuous chapter playback, mini-player across the app, lock-screen controls (Media Session) |
| Sync | Sentence-level highlight that advances with speech, auto-scroll, shared reading/listening position, resume where you paused |
| Highlights | Select text and pick one of five colours (yellow, green, blue, pink, purple). Re-colour or remove a highlight. Colours are tuned for the light, sepia and dark themes |
| Notes | Write a note on any selection, or at your current position. Notes show as an underline and a pin in the text. The Notes section (before Bookmarks) lists every note and highlight across books, with search, colour filters, editing and jump-to-passage |
| Summaries | The Summaries section, plus a summary page per book: key topics (opening one searches the book), key points and chapter-by-chapter summaries that link back to the text. Listen to the summary with sentence highlighting, or copy it as text |
| Voice switching | Change the voice (and engine) from the mini-player or the full player while listening. The current sentence restarts in the new voice, so you don't lose your place |
| Bookmarks | Per book and across books, plus "Read aloud from here" |
| Storage | Library survives refresh, storage usage shown, delete individual books, clear all data, documents shown separately from the cached voice model |

## Loading and progress

- **Imports** run one at a time in an app-wide queue, so they keep going if you move to another page. In the library each file appears as a placeholder book with a percentage, a progress bar and the current step (for example "Extracting text · page 35 of 400"). On other pages a small Imports panel shows the same progress and can be collapsed. Any import can be cancelled; a queued file waits its turn; a file that can't be read shows its error on the tile. Closing the tab mid-import asks for confirmation.
- **Opening a book** shows its cover, title, the current step (finding the book, loading text, restoring your place) and a progress bar. **Original PDF** mode shows its own steps (loading the PDF engine, reading the file, opening the document, preparing pages), then each page shows a placeholder until it has rendered.
- **A thin bar along the top of the screen** runs whenever the app is loading something: a page of the app, a book, PDF pages or a summary.

## Offline use

PageFlow is an installable web app (PWA). After one visit with a connection:

- **The app opens offline.** A service worker (generated by `vite-plugin-pwa` with Workbox) precaches the app shell, both reader workers, the summary worker and the fonts, about 5 MB. Refreshes and deep links work offline too.
- **Your library is always local.** Books, positions, bookmarks, highlights, notes and summaries are in IndexedDB.
- **Kokoro works offline once downloaded.** Play something with Kokoro once while online. The model is cached by Transformers.js, the voices by kokoro-js, and the ONNX Runtime files (loaded from jsDelivr) by the service worker in an `onnx-runtime` cache. Settings → Remove voice model clears all three.
- **Browser voices** depend on the device; some need a connection.
- **Install it** from Settings → Offline use (Chrome, Edge, Android), or in Safari on iPhone and iPad with Share → Add to Home Screen.
- **Updates.** When a new version is deployed, the app downloads it in the background and shows "A new version of PageFlow is ready" with a Reload button, so it never reloads in the middle of reading.

## How summaries work

Summaries are **extractive** and are generated entirely on your device, in a Web Worker, the first time you open them. They are then cached in IndexedDB. No text leaves the browser and nothing is downloaded.

1. Every sentence becomes a TF-IDF vector (stop words removed, light stemming).
2. A chapter's summary is the set of sentences closest to that chapter's centroid, chosen with Maximal Marginal Relevance so they don't repeat each other. They are then shown in reading order.
3. Key points use the same method against the whole book, drawing from every chapter.
4. Key topics are the most distinctive words and two-word phrases.
5. Fragments, dialogue, questions and sentences that depend on earlier context ("This…", "But…") are down-weighted.

Because the summaries quote the book's own sentences, they never invent facts. The trade-off is that they read as selected passages rather than rewritten prose.

## How narration works

1. The first time you press **Listen**, PageFlow downloads Kokoro-82M from Hugging Face (`onnx-community/Kokoro-82M-v1.0-ONNX`): about 330 MB in fp32 for WebGPU, or about 90 MB quantised (q8) for WebAssembly. Transformers.js caches it in the browser's Cache Storage, so later sessions load it locally.
2. The model runs in a Web Worker (`src/workers/kokoro.worker.ts`), so the interface stays responsive.
3. Text is spoken **one sentence at a time**. While a sentence plays, the next three are generated, so playback continues without gaps and the highlight always matches the audio.
4. Speed uses the audio element's `playbackRate` with pitch preserved, so changes are immediate. With browser voices, the current sentence restarts at the new rate.
5. **iPhone and iPad (and devices reporting 4 GB of memory or less) always use WebAssembly with the 92 MB q8 model.** iOS 26 Safari has WebGPU, but the 326 MB fp32 WebGPU model needs more memory than iOS allows a web page, and iOS kills the page ("A problem repeatedly occurred").
6. **Crash guard.** Before loading, PageFlow writes a marker that it clears when loading finishes, fails, or the page closes normally. If the marker is still there at the next launch, the page was killed mid-load: after a WebGPU load, Kokoro switches to low-memory mode (WebAssembly, 92 MB); after a WebAssembly load, Kokoro is paused on that device and browser voices are used. Either way the app says so at launch and in Settings, and **Try Kokoro again** / **Use automatic again** undo it.
7. **No silent stalls.** The worker reports that it is running; if it doesn't within 20 seconds, or can't reach Hugging Face within a minute, or a download stops for 3 minutes, PageFlow shows an error with **Try again** instead of "Connecting…" forever. After the download, Settings says it is setting up the voice engine.
8. **Warm-up and speed.** After loading, the worker generates one short test sentence. This makes the first real request quicker and measures how fast this device generates speech, shown in Settings as "Speed on this device" (above 1× keeps up with listening). On devices under 1.5×, the player prepares 8 sentences ahead instead of 3.
9. **Voice previews on iOS.** iOS only lets audio start inside a tap, but generation finishes seconds later. The preview starts a silent clip during the tap so the same audio element may play the voice afterwards, keeps generated clips for instant replay, and cancels a previous preview's queued generation.
10. If Kokoro can't start (no WebGPU or WebAssembly, the download is blocked, or the device runs out of memory), PageFlow switches to the Web Speech API and says so. In Settings you can choose to show an error instead.

### Background playback (1.7.0)

Narration keeps playing when the screen locks or another app is open, as long as the engine generates audio clips (Piper, Kitten, Kokoro).

- iOS keeps a web app and its workers running in the background only while audio is playing. `PlayerService` therefore never lets the audio element stop between sentences: when the next sentence isn't ready it loops one second of silence (a `data:` URL) on the same, already unlocked element, and swaps the sentence in when it's ready.
- It prepares the next chapter's first sentences before the current chapter ends (`NEXT_CHAPTER_PREFETCH`) and 12 sentences ahead while hidden (`BACKGROUND_PREFETCH`).
- Lock-screen next/previous swap the clip in place (no element reset). `navigator.audioSession.type = 'playback'` where supported (iOS 16.4+).
- Pause events PageFlow didn't cause (calls, Siri, other apps, headphones) update the player and the lock screen; the lock-screen play resumes.
- Media Session: chapter title, author and book, chapter position state. The sleep timer checks its stored end time on every audio update. The position is saved on `visibilitychange` (hidden) and `pagehide`.
- While hidden, an engine that can't start pauses narration with a notice instead of falling back to browser speech, which usually stops when the screen locks.

### Piper and Kitten (1.6.0)

Settings › Narration offers four engines: **Kokoro**, **Piper**, **Kitten** and **Browser voices**. The listening page's voice switcher offers the same four.

- **Piper** (`src/workers/piper.worker.ts`): VITS voices via `@mintplex-labs/piper-tts-web` on ONNX Runtime Web 1.18.0. Each voice is its own model of about 63 MB, downloaded the first time it is used or previewed. Offered voices: HFC Female, Amy, Alba (UK), HFC Male and Ryan. Lessac is left out because its recordings carry the restrictive Blizzard licence.
- **Kitten** (`src/workers/kitten.worker.ts`): Kitten TTS 0.8 *micro* (40M parameters, about 41 MB) with eight voices. Text preparation is copied from `kitten-tts-js` (Apache-2.0, see `src/services/tts/kitten/`); the model runs on ONNX Runtime Web 1.18.0.
- Both keep their downloads in the Cache API (`piper-voices`, `kitten-tts`), which works in Safari, and use one thread (GitHub Pages can't enable threads). If a download can't be saved, the status card says so.
- **One model in memory at a time.** Choosing or previewing an engine frees the others (`src/services/tts/engines.ts`). Stopping Kokoro on purpose clears its crash marker, so it isn't treated as a crash.
- If Piper or Kitten can't start, narration uses the browser voice and says why.
- Real-model results on GitHub's machines (WebKit, iPhone 13 profile, one sentence): Piper 2.7–4× real time, Kitten 1.7–2×, Kokoro about 0.4×. A Whisper transcript confirms the words. These are not iPhone measurements.
- Offline: checked in Chrome with the download hosts blocked. Piper's phonemizer data is loaded with XMLHttpRequest, so the Piper worker also answers those requests from its cache.
- Storage lists each engine's saved files separately, with Remove.

Only voices the active engine actually reports are listed. Kokoro's voices appear after the model loads. Browser voices depend on your device. Most browsers don't report a voice's gender, so PageFlow doesn't guess it.

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm install --ignore-scripts   # skips onnxruntime-node's native download, which the web app doesn't use
npm run dev                    # http://localhost:5173
npm run build                  # type-check, build into dist/, check worker bundle sizes
npm run preview                # serve the production build
```

## Publish on GitHub Pages

This repository includes `.github/workflows/deploy.yml`. On every push to `main`, it:

1. installs dependencies (`npm ci --ignore-scripts`),
2. type-checks and builds (`npm run build`),
3. publishes `dist/` to the `gh-pages` branch.

First-time setup:

1. Push to `main` (already done for this repository).
2. Open **Settings → Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**, then choose branch **gh-pages** and folder **/ (root)**. GitHub usually selects this automatically when the `gh-pages` branch first appears.
3. If the workflow fails with a permissions error, open **Settings → Actions → General → Workflow permissions** and choose **Read and write permissions**.
4. The site appears at `https://<user>.github.io/<repo>/` within a minute or two.

### Base path

PageFlow uses hash routing (`#/library`, `#/read/<id>`), so refreshing any page works on GitHub Pages without a `404.html` workaround. It is built with a relative base (`./`) by default, so it works under any repository name or subfolder. To use an absolute base, set `VITE_BASE` (for example `VITE_BASE=/PDF-Flow/ npm run build`, or edit the workflow).

Static-hosting details that are already handled:

- the PDF.js worker is bundled and resolved with `new URL(..., import.meta.url)`;
- the Kokoro worker is an ES module worker emitted by Vite;
- ONNX Runtime's WebAssembly file is bundled in `assets/` (no CDN needed);
- `.nojekyll` is included so GitHub doesn't drop files that start with `_`.

GitHub Pages can't send the cross-origin isolation headers that multi-threaded WebAssembly needs, so the WebAssembly backend runs single-threaded. WebGPU is unaffected.

## Project structure

```
src/
  components/
    audio/        mini-player, scrubber, speed and sleep controls
    common/       cover, dialogs, toasts, progress
    library/      import zone, book cards
    navigation/   app shell, sidebar, mobile tab bar
    pdf/          PDF.js viewer (original pages)
    reader/       reading view, contents, typography, search, bookmarks
    settings/     voice and engine picker
  hooks/          settings context, store hooks, importer
  pages/          Home, Library, Recent, Bookmarks, Settings, Reader, Listen
  services/
    epub/         EPUB parser (JSZip + DOMParser)
    pdf/          PDF.js loader, text reconstruction, cover rendering
    player/       narration engine (queue, sync, speed, sleep, persistence)
    storage/      IndexedDB (idb)
    summary/      extractive summariser and worker client
    tts/          Kokoro client, Web Speech fallback, WAV encoder
  workers/        kokoro.worker.ts, summary.worker.ts
  types/  utils/  styles/
tests/            browser tests (e2e.py, e2e_features.py) and sample-file generator
```

Parsing, speech, storage and UI are kept separate: pages call services, and services never import components.

### A note on EPUB rendering

The brief suggested epub.js. PageFlow uses its own EPUB parser instead (JSZip + the browser's XML parser), so EPUBs and PDFs share one reading view. That shared view is what makes sentence-level narration sync, highlights, search and typography identical for both formats. The trade-off is that publisher CSS and inline images aren't shown (see Known limitations).

## Testing

`TESTING.md` has the full acceptance checklist and which items were verified automatically.

The browser test (`tests/e2e.py`, Python + Playwright) imports sample files, exercises the reader, search, bookmarks, highlights, original PDF mode, narration (using a simulated browser voice), persistence after refresh, EPUB parsing, scanned-PDF detection and mobile layout:

```bash
python3 tests/make_samples.py /tmp/pageflow-samples
npm run build && npm run preview -- --port 4173 &
PAGEFLOW_URL=http://localhost:4173/ PAGEFLOW_SAMPLES=/tmp/pageflow-samples python3 tests/e2e.py
PAGEFLOW_URL=http://localhost:4173/ PAGEFLOW_SAMPLES=/tmp/pageflow-samples python3 tests/e2e_features.py

PAGEFLOW_URL=http://localhost:4173/ PAGEFLOW_SAMPLES=/tmp/pageflow-samples python3 tests/e2e_loading.py
PAGEFLOW_URL=http://localhost:4173/ PAGEFLOW_SAMPLES=/tmp/pageflow-samples python3 tests/e2e_kokoro_mobile.py
PAGEFLOW_URL=http://localhost:4173/ python3 tests/e2e_kokoro_preview.py

# Offline test: serve dist/ under a subpath, as GitHub Pages does
mkdir -p /tmp/site && ln -sfn "$PWD/dist" /tmp/site/PDF-Flow && (cd /tmp/site && python3 -m http.server 4174 &)
PAGEFLOW_URL=http://localhost:4174/PDF-Flow/ PAGEFLOW_SAMPLES=/tmp/pageflow-samples python3 tests/e2e_offline.py
```

## Known limitations

- **Kokoro download size.** The first narration downloads about 92 MB (WebAssembly) or 326 MB (WebGPU on desktops).
- **Kokoro on iOS** runs on WebAssembly, single-threaded, so generating speech is slower than on a desktop; the player prepares the next sentences ahead to hide this. The fix for the iOS crash was checked in an emulated iPhone 13 profile in Chrome, not on a real iPhone, because the model download is blocked in the build environment.
- **Generation speed.** On WebAssembly, each sentence can take longer to generate than to play on slower devices, which causes short pauses between sentences.
- **±10 s with browser voices** moves by whole sentences, because the Web Speech API can't seek inside an utterance.
- **PDF reading order.** Reconstruction handles typical single-column books and reports well. Complex multi-column layouts, tables, footnotes and equations may come out in an imperfect order. Original PDF mode is always available.
- **PDF chapters.** These come from the outline when the PDF has one, otherwise from large headings or page ranges.
- **EPUB.** Publisher styling and images aren't shown in the reading view. Fixed-layout EPUBs aren't supported, and a chapter split across several table-of-contents anchors in one file shows as one chapter.
- **Highlights and notes** cover whole sentences. Selecting part of a sentence highlights the full sentence. Notes and highlights are anchored to Reading mode text, so they don't appear as marks on Original PDF pages, although notes can still open the matching page.
- **Summaries** are extractive. Quality depends on the text: well-structured non-fiction summarises best, and dialogue-heavy fiction less well.
- **Storage** is per browser and per device, with no sync. Browsers may evict data under storage pressure; PageFlow asks for persistent storage to reduce this.
- **Offline** needs one online visit first, and Kokoro needs one online narration to download. A new version appears after you choose Reload; until then the cached version keeps running.
- **Scanned PDFs** need **Read the pages** (OCR) before they can be narrated or searched. OCR is English only, reads clean printed pages best, and finds headings only when they're printed noticeably larger than the body text.
- **Background playback** is built for iOS's rules but can't be reproduced in Playwright; it needs checking on the iPhone (lock the screen across a chapter boundary, use the lock-screen controls, take a call). Browser voices are not expected to play in the background.
- **Piper and Kitten** have been checked with the real models in Chrome and in Playwright's WebKit (iPhone 13 profile) on GitHub, not on a real iPhone. In Playwright's WebKit their saved downloads were not found after a reload; this needs checking on the iPhone (the status card says "Loaded from this device" when the saved copy is used).
- **Piper voice licences** vary by voice (each voice keeps the licence of its recordings). Check each voice's MODEL_CARD on Hugging Face before redistributing.

## Future enhancements

OCR in more languages, optional abstractive (rewritten) summaries from a small on-device language model, Markdown export of notes, word-level highlighting from model timestamps, EPUB images, export/import of notes, more Kokoro languages, and audio export of chapters.

## Dependencies and licences

PageFlow itself is MIT licensed (see `LICENSE`).

| Package | Version | Licence | Used for |
| --- | --- | --- | --- |
| react, react-dom | 18.3 | MIT | UI |
| react-router-dom | 6.30 | MIT | Hash routing |
| pdfjs-dist | 4.10.38 | Apache-2.0 | PDF rendering and text extraction |
| jszip | 3.10 | MIT or GPL-3.0 (dual) | Reading EPUB archives (used under MIT) |
| idb | 8.0 | ISC | IndexedDB wrapper |
| kokoro-js | 1.2.1 | Apache-2.0 | Kokoro TTS in JavaScript |
| vite-plugin-pwa (dev) | 1.3.0 | MIT | Service worker and manifest (Workbox, MIT) |
| @huggingface/transformers | 3.8 | Apache-2.0 | Model loading and inference |
| onnxruntime-web | 1.22 | MIT | WebGPU and WebAssembly runtime |
| phonemizer | 1.2.1 | Apache-2.0 (package); bundles eSpeak NG, which is GPL-3.0 | Text-to-phoneme conversion for Kokoro and Kitten |
| onnxruntime-web | 1.18.0 (pinned) | MIT | Runtime for Piper and Kitten (its WebAssembly files load from jsDelivr and must match this version) |
| @mintplex-labs/piper-tts-web | 1.0.5 | MIT; its phonemizer (piper-phonemize, loaded from jsDelivr) includes eSpeak NG, GPL-3.0 | Piper voices |
| kitten-tts-js (copied files) | 0.1.2 | Apache-2.0 (LICENSE and NOTICE in `src/services/tts/kitten/`) | Kitten text preparation |
| lucide-react | 0.460 | ISC | Icons |
| @fontsource/inter, literata, lora | 5.x | SIL OFL 1.1 | Self-hosted fonts |

The Kokoro-82M model weights are Apache-2.0 and are downloaded at runtime from Hugging Face; they are not stored in this repository. Kitten TTS 0.8 is tagged Apache-2.0 on its model card. Piper voices are downloaded from Hugging Face (`diffusionstudio/piper-voices`, a copy of `rhasspy/piper-voices`); each keeps the licence of its recordings.

**Licence note:** the `phonemizer` package bundles a WebAssembly build of eSpeak NG, which is licensed under GPL-3.0. If you redistribute PageFlow builds, review whether this affects your distribution terms, or replace the phonemizer with a differently licensed one.

Dev tools: Vite, TypeScript, Tailwind CSS, PostCSS, Autoprefixer (all MIT).
