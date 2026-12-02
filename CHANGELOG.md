# Changelog

Each version lives on its own branch, `release/vX.Y.Z`. Restore any version by deploying its branch (see RELEASING.md).

## 1.4.0 (in progress, `release/v1.4.0`)
- Kokoro reports each loading and generation step ("Step: Running the model · 41 s") in Settings, to locate stalls on phones.
- Real-model test on GitHub Actions in Chrome and WebKit (Safari's engine) with an iPhone 13 profile.
- Every release branch and pull request runs the full browser test suite; the live site deploys only from `main` after the suite passes.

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
