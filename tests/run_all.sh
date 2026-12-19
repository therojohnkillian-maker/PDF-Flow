#!/usr/bin/env bash
# Builds nothing: expects dist/ to exist. Serves it, runs every browser suite, and fails if any check fails.
set -u
cd "$(dirname "$0")/.."
export PAGEFLOW_SAMPLES=${PAGEFLOW_SAMPLES:-/tmp/pageflow-samples}
export PAGEFLOW_SHOTS=${PAGEFLOW_SHOTS:-/tmp/pageflow-shots}
python3 tests/make_samples.py "$PAGEFLOW_SAMPLES" >/dev/null

npx vite preview --port 4173 --strictPort >/tmp/preview.log 2>&1 &
PREVIEW=$!
mkdir -p /tmp/site && ln -sfn "$PWD/dist" /tmp/site/PDF-Flow
(cd /tmp/site && python3 -m http.server 4174 >/tmp/site.log 2>&1) &
SITE=$!
# A "newer" copy for the update test, served with the current build under /PDF-Flow/ on port 4175.
APP_VERSION=9.9.9 npx vite build --outDir dist-next >/tmp/build-next.log 2>&1
mkdir -p /tmp/site-upd && ln -sfn "$PWD/dist" /tmp/site-upd/PDF-Flow
(cd /tmp/site-upd && python3 -m http.server 4175 >/tmp/site-upd.log 2>&1) &
UPD=$!
trap 'kill $PREVIEW $SITE $UPD 2>/dev/null' EXIT
for i in $(seq 1 30); do curl -s -o /dev/null http://localhost:4173/ && curl -s -o /dev/null http://localhost:4174/PDF-Flow/ && break; sleep 1; done

status=0
for t in e2e e2e_features e2e_loading e2e_kokoro_mobile e2e_kokoro_preview e2e_iphone e2e_listen_smooth e2e_kokoro_stall e2e_engines e2e_background e2e_skip e2e_skip_rapid e2e_engine_recovery e2e_slow_engine e2e_ocr e2e_ocr_layout e2e_slow_kokoro_hint; do
  echo "::group::$t"
  PAGEFLOW_URL=http://localhost:4173/ python3 tests/$t.py || status=1
  echo "::endgroup::"
done
echo "::group::e2e_offline"
PAGEFLOW_URL=http://localhost:4174/PDF-Flow/ python3 tests/e2e_offline.py || status=1
echo "::endgroup::"
exit $status
