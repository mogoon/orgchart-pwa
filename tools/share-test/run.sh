#!/bin/sh
# PC 공유 E2E — 로컬 전용(운영 중계 안 씀). 중계 8792 · 페이지 8831~8833(출처가 달라 PC 3대 노릇) · 크롬 9361.
#   중계 코드는 ../rezber/relay 를 그대로 띄운다(DEV_ORIGINS 로 시험 출처만 더함). 시험 데이터는 저장소의 가상 샘플뿐.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd); RELAY="$ROOT/../rezber/relay"; TMP=${TMPDIR:-/tmp}/dir-share-test.$$; mkdir -p "$TMP"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
(cd "$RELAY" && npx wrangler dev --port 8792 --ip 127.0.0.1 --persist-to "$TMP/state" --var DEV_ORIGINS:http://127.0.0.1:8831,http://127.0.0.1:8832,http://127.0.0.1:8833 --var CONTROL_TTL_MS:0 --var INIT_PER_HOUR:20 >"$TMP/relay.log" 2>&1 & echo $! >"$TMP/relay.pid")
PIDS=""
for p in 8831 8832 8833; do (cd "$ROOT" && exec python3 -m http.server $p --bind 127.0.0.1 >/dev/null 2>&1) & PIDS="$PIDS $!"; done
until grep -q "Ready on" "$TMP/relay.log" 2>/dev/null; do sleep 1; done
"$CHROME" --headless=new --user-data-dir="$TMP/prof" --remote-debugging-port=9361 about:blank >/dev/null 2>&1 & CPID=$!
for i in $(seq 20); do curl -s localhost:9361/json/version >/dev/null && break; sleep 1; done
RC=0; node "$ROOT/tools/share-test/test.mjs" || RC=1
kill $CPID $PIDS 2>/dev/null || true
pkill -f "wrangler dev --port 8792" 2>/dev/null || true
exit $RC
