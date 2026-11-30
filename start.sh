#!/usr/bin/env bash
# One command to run the whole app (Node backend + map frontend):
#
#   ./start.sh            # http://localhost:8000
#   PORT=3000 ./start.sh  # another port
#   SKIP_CHECKS=1 ./start.sh   # skip the data validators
#   NO_OPEN=1 ./start.sh       # don't open the browser
#
# Stop it with Ctrl+C.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(pwd)"
PORT="${PORT:-8000}"
URL="http://localhost:${PORT}"

say()  { printf '\033[1;32m▸\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# 1. Node 22.5+ (the server uses the built-in node:sqlite module)
command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Get it from https://nodejs.org (version 22 or newer)."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 5 ]; }; then
  fail "Node $(node -v) is too old. Please install Node 22.5 or newer."
fi
say "Node $(node -v)"

# 2. Dependencies (only the first time, or after package.json changes)
if [ ! -d backend/node_modules ] || [ backend/package.json -nt backend/node_modules ]; then
  say "Installing backend dependencies…"
  (cd backend && npm install --no-fund --no-audit)
fi

# 3. Validate the data (errors stop the start; warnings are fine)
if [ "${SKIP_CHECKS:-0}" != "1" ]; then
  if command -v python3 >/dev/null 2>&1; then
    say "Checking data…"
    python3 -I data/check_buildings.py data/buildings.csv data/images | tail -1 \
      || fail "buildings.csv has errors. Run: python3 data/check_buildings.py data/buildings.csv data/images"
    python3 -I data/check_events.py data/events.csv data/buildings.csv | tail -1 \
      || fail "events.csv has errors. Run: python3 data/check_events.py data/events.csv data/buildings.csv"
    python3 -I data/check_site_history.py data/site_history.csv data/buildings.csv data/site_images.csv | tail -1 \
      || fail "site_history.csv has errors. Run: python3 data/check_site_history.py"
    python3 -I data/check_news.py data/news.csv data/buildings.csv | tail -1 \
      || fail "news.csv has errors. Run: python3 data/check_news.py data/news.csv data/buildings.csv"
    python3 -I data/check_site_extras.py data | tail -1 \
      || fail "perspectives/tips/site_links have errors. Run: python3 data/check_site_extras.py"
  else
    say "python3 not found, skipping data checks"
  fi
fi

# 4. Free the port if an old copy of THIS app is still running; refuse to kill anything else
PIDS="$(lsof -ti "tcp:${PORT}" -sTCP:LISTEN 2>/dev/null || true)"
for pid in $PIDS; do
  cmd="$(ps -o command= -p "$pid" 2>/dev/null || true)"
  if [[ "$cmd" == *server.js* || "$cmd" == *http.server* ]]; then
    say "Stopping an old server on port ${PORT} (pid ${pid})"
    kill "$pid" 2>/dev/null || true
  else
    fail "Port ${PORT} is used by another program: ${cmd}. Try: PORT=3000 ./start.sh"
  fi
done
for _ in $(seq 1 20); do lsof -ti "tcp:${PORT}" -sTCP:LISTEN >/dev/null 2>&1 || break; sleep 0.2; done

# 5. Start the server and stop it cleanly on Ctrl+C
say "Starting the app…"
(cd backend && PORT="$PORT" exec node --no-warnings server.js) &
SERVER_PID=$!
trap 'echo; say "Stopping…"; kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; exit 0' INT TERM

# 6. Wait until it answers, then open the browser
for _ in $(seq 1 50); do
  if curl -fs -o /dev/null "$URL/" && curl -fs -o /dev/null "$URL/api/memories"; then break; fi
  kill -0 "$SERVER_PID" 2>/dev/null || fail "The server stopped while starting. See the error above."
  sleep 0.2
done
curl -fs -o /dev/null "$URL/" || fail "The server did not respond at $URL"

echo
say "Running at $URL  (press Ctrl+C to stop)"
echo "   Map + history + memories all on one page. Data is read live from data/ (restart after editing it)."
if [ "${NO_OPEN:-0}" != "1" ]; then
  if command -v open >/dev/null 2>&1; then open "$URL"
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 || true
  fi
fi

wait "$SERVER_PID"
