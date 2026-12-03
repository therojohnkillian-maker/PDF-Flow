# Releasing PageFlow

1. **Branch.** Start every change from `main` on a new branch named for the next version: `git checkout -b release/v1.4.1`. Bump `version` in `package.json` and add a CHANGELOG entry.
2. **Push the branch.** GitHub Actions runs:
   - **Tests** (`ci.yml`): type-check, build, worker-size check and every browser suite. Must pass.
   - **Real Kokoro** (`kokoro-real.yml`): downloads the real model and generates speech in WebKit (iPhone 13 profile) and Chrome. Read its result before merging any voice change.
   The live site is untouched.
3. **Open a pull request** from the release branch to `main`. The owner reviews it and merges it on GitHub when Tests are green (Claude prepares and tests releases but doesn't merge them). The deploy workflow runs the tests again and then publishes.
4. **Keep the branch.** It is the restore point for that version.

## Rolling back
Actions → "Build and deploy to GitHub Pages" → Run workflow → `ref` = the release branch to restore (for example `release/v1.3.3`). The site is rebuilt from that branch after its tests pass. Then fix forward on a new release branch.

Tags aren't used because the build environment can't push them; release branches serve the same purpose.
