#!/usr/bin/env bash
# Run every data validator; exit non-zero if any reports an error. Usage: data/run_checks.sh
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
run() { local out; out="$(python3 -I "$@" 2>&1)"; local rc=$?; echo "$out" | grep '^ERROR' ; echo "$(basename "$1"): $(echo "$out" | tail -1)"; [ $rc -eq 0 ] || fail=1; }
run data/check_buildings.py data/buildings.csv data/images
run data/check_events.py data/events.csv data/buildings.csv
run data/check_site_history.py data/site_history.csv data/buildings.csv data/site_images.csv
run data/check_news.py data/news.csv data/buildings.csv
run data/check_site_extras.py data
exit $fail
