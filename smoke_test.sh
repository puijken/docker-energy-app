#!/usr/bin/env bash
# Smoke test: run IMAGE against a throwaway Postgres holding stand-in views (tests/fixture.sql)
# and check that the page, the API, the live stream and the empty state all work.
#
# Building proves nothing about runtime: a Starlette, uvicorn or psycopg bump can still build and
# then fail on the first request. This drives the real code path end to end.
#
# Usage: ./smoke_test.sh IMAGE   (needs docker and curl; about 20 s, plus about two minutes for the browser check)
set -euo pipefail
IMAGE="${1:?usage: smoke_test.sh IMAGE}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ID="energyapp-smoke-$$"
PORT="${SMOKE_PORT:-18080}"

cleanup() {
  docker rm -fv "$ID-app" "$ID-db" >/dev/null 2>&1 || true  # -v: also the database's anonymous volume
  docker network rm "$ID" >/dev/null 2>&1 || true
}
trap cleanup EXIT
fail() { echo "FAIL: $*"; echo "--- app log ---"; docker logs "$ID-app" 2>&1 | tail -30 || true; exit 1; }

docker network create "$ID" >/dev/null
# Dutch time, as the browser's page has it: on UTC the new day has no data yet just after local midnight.
docker run -d --name "$ID-db" --network "$ID" -e POSTGRES_PASSWORD=owner -e POSTGRES_DB=energy \
  -v "$HERE/tests/fixture.sql:/docker-entrypoint-initdb.d/fixture.sql:ro" postgres:17-alpine -c timezone=Europe/Amsterdam >/dev/null
for _ in $(seq 60); do
  docker exec "$ID-db" psql -U postgres -d energy -tAc "SELECT 1 FROM pg_roles WHERE rolname='energy_app'" 2>/dev/null | grep -q 1 && break
  sleep 1
done
# The init script runs on a temporary server first; wait for the real one to accept TCP.
for _ in $(seq 30); do docker exec "$ID-db" pg_isready -h 127.0.0.1 -q && break; sleep 1; done

docker run -d --name "$ID-app" --network "$ID" -p "127.0.0.1:$PORT:8080" \
  -e DB_HOST="$ID-db" -e DB_PASSWORD=smoke -e LIVE_INTERVAL=1 -e TODAY_INTERVAL=2 -e MONEY_INTERVAL=1 -e SAVINGS_INTERVAL=1 -e BATTERY_INTERVAL=2 -e SOLAR_INTERVAL=1 -e DETAIL_INTERVAL=1 \
  -e PLUG_LABELS="tv=TV,router=Router" -e LINK_DAY="https://grafana.example/d/day" "$IMAGE" >/dev/null
BASE="http://127.0.0.1:$PORT"
for _ in $(seq 30); do curl -fsS "$BASE/healthz" >/dev/null 2>&1 && break; sleep 1; done

check() { # name, path, expected substring
  local body; body="$(curl -fsS --max-time 10 "$BASE$2")" || fail "$1: request failed"
  grep -qF -- "$3" <<<"$body" || fail "$1: missing '$3'"
  echo "ok   $1"
}
check "health"     /healthz '"ok":true'
check "page"       /         '<html lang="nl">'
check "script"     /static/app.js 'EventSource'
check "modules"    /static/sheets.js 'Hoe berekend'
check "imports"    /static/app.js 'from "./sheets.js"'
check "styles"     /static/app.css '--zon'
check "manifest"   /manifest.webmanifest '"start_url"'
check "worker"     /sw.js    'energie-shell'
ctype="$(curl -fsS -o /dev/null -w '%{content_type}' "$BASE/static/icons/icon-192.png")" || fail "icon: request failed"
[ "$ctype" = "image/png" ] || fail "icon: content type $ctype"
echo "ok   icon"
check "config"     /api/config '"tv":"TV"'
check "live"       /api/live '"solar_w":1410.0'
check "live ok"    /api/live '"ok":true'
check "outdoor"    /api/live '"outdoor_c":8.0'
check "bat temp"   /api/live '"battery_temp_c":24.0'
check "flows"      /api/live '"flow_sun_house_w":240.0'
check "zelf benut" /api/today '"self_consumption":1.0'
check "today"      /api/today '"net_eur":2.47'
check "savings"    /api/today '"savings_eur":0.4'
check "forecast"   /api/today '"tomorrow_kwh":3.5'
check "battery"    /api/battery '"ok":true'
check "soc today"  /api/battery '"charge_limit_soc":100.0'
check "bat counts" /api/battery '"full_cycles":1.48'
check "efficiency" /api/battery '"label":"< 250 W"'
check "day axis"   /api/battery '"day_end":'
check "bat days"   /api/battery '"discharged":2.25'
check "history"    "/api/history?unit=month" '"generated_kwh":56.0'
check "hist week"  "/api/history?unit=week&date=2026-11-11" '"unit":"week"'
check "hist day"   "/api/history?unit=day&date=2026-11-11" '"bucket":"hour"'
check "soc month"  "/api/history?unit=month" '"ranges":[{'
check "soc day"    "/api/history?unit=day&date=2026-11-11" '"charge_limit_soc":100'
check "hist car"   "/api/history?unit=month" '"ly_net_eur":5.0'
check "hist plugs" "/api/history?unit=month" '"kwh":19.65'
check "hist 3 back" "/api/history?unit=month&date=2026-11-11&back=3" '"ly_start":"2023-11-01'
code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/history?unit=month&back=x")"
[ "$code" = "400" ] || fail "history with a bad year: expected 400, got $code"
code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/history?unit=decade")"
[ "$code" = "400" ] || fail "history with a bad unit: expected 400, got $code"
echo "ok   hist unit"
check "money"      /api/money '"net_eur":1730.5'
check "save total" /api/money '"total_eur":1.41'
check "price cfg"  /api/config '"batteryPriceEur":null'
check "contracts"  /api/contracts '"net_eur":1905.5'
check "discount"   /api/contracts '"discount_counted_eur":100.0'
check "meer base"  /api/meer '"median_30":390'
check "meer car"   /api/meer '"net_eur":130.5'
check "uploads"    /api/meer '"last_error":"made-up timeout"'
check "strings"    /api/live '"east_stuck":true'
check "solar day"  /api/solar '"east_low_min":90'
check "solar hrs"  /api/solar '"west_fc_wh":'
check "detail"     /api/detail '"usual_kwh":1.1'
check "exp full"   /api/detail '"full_hours":2'

# The stream must deliver a live event (the cache) and a fresh one from the background reader.
stream="$(curl -sN --max-time 4 "$BASE/api/stream" || true)"
[ "$(grep -c '^event: live' <<<"$stream")" -ge 2 ] || fail "stream: expected at least 2 live events, got: ${stream:0:300}"
grep -q '^event: today' <<<"$stream" || fail "stream: no today event"
echo "ok   stream"

# Real browser: every screen, every pop-up and the wall view must load without a JavaScript error.
# Pinned public image (puppeteer + Chromium); it joins the app's network, so no port is needed.
PUPPETEER_IMAGE="ghcr.io/puppeteer/puppeteer:25.15.0"
out="$(docker run --rm --network "$ID" -v "$HERE/tests/browser_check.js:/home/pptruser/browser_check.js:ro" \
  "$PUPPETEER_IMAGE" node browser_check.js "http://$ID-app:8080" 2>&1)" || { echo "$out"; fail "browser check"; }
echo "ok   $(tail -1 <<<"$out")"

# The app's role must not be able to write.
docker exec -e PGPASSWORD=smoke "$ID-db" psql -h 127.0.0.1 -U energy_app -d energy -c "CREATE TABLE x (i int)" >/dev/null 2>&1 \
  && fail "read-only role could create a table"
echo "ok   read-only role"

# Empty database: no measurements must give nulls, not an error.
docker exec "$ID-db" psql -U postgres -d energy -qc "UPDATE smoke_mode SET empty = true"
sleep 5
check "empty live"  /api/live '"flow_time":null'
check "empty today" /api/today '"data":null'
check "empty fcast" /api/today '"forecast":null'
check "empty bat"   /api/battery '"soc":[]'
check "empty days"  /api/battery '"days":[]'
check "empty soh"   /api/battery '"soh":null'
check "empty meer"  /api/meer '"nights":[]'
check "empty strs"  /api/live '"strings_time":null'
check "empty dtl"   /api/detail '"plugs":[]'
check "empty hist"  "/api/history?unit=year&date=2026-01-01" '"buckets":[]'

# Database gone: the app keeps answering with ok:false and the last values.
docker stop "$ID-db" >/dev/null
sleep 6
check "db down"     /api/live '"ok":false'
code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/healthz")"
[ "$code" = "503" ] || fail "healthz with the database down: expected 503, got $code"
echo "ok   healthz 503"
echo "PASS"
