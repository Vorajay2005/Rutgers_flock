"""Validate events.csv against buildings.csv.
Usage: python3 -I check_events.py events.csv buildings.csv"""
import csv, re, sys
COLS = "event_id,title,date_start,date_end,category,summary,building_name,campus,source_title,source_url,source_type,notes".split(",")
CATEGORIES = {"fire","protest","athletics","war","construction","demolition","renovation","rename","academic","other"}
SOURCE_TYPES = {"targum","chronicling_america","rutgers","rutgers_timeline","other"}
CAMPUS = {"College Ave","Busch","Livingston","Cook-Douglass","Downtown"}
DATE = re.compile(r"^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$")
ev_path = sys.argv[1] if len(sys.argv) > 1 else "events.csv"
b_path = sys.argv[2] if len(sys.argv) > 2 else "buildings.csv"
_b = list(csv.DictReader(open(b_path, encoding="utf-8")))
names = {r["name"] for r in _b}
featured = {r["name"] for r in _b if r.get("featured") == "yes"}
errs, warns = [], []
with open(ev_path, newline="", encoding="utf-8") as f:
    rd = csv.DictReader(f)
    if rd.fieldnames != COLS: errs.append(f"header mismatch: {rd.fieldnames}")
    rows = list(rd)
seen = set()
for i, r in enumerate(rows, start=2):
    tag = f"line {i} [{r.get('event_id') or '?'}]"
    E = lambda m: errs.append(f"{tag}: {m}")
    if None in r or any(v is None for v in r.values()): E("wrong number of fields"); continue
    if not r["event_id"]: E("event_id empty")
    elif r["event_id"] in seen: E("duplicate event_id")
    seen.add(r["event_id"])
    if not r["title"].strip(): E("title empty")
    if not r["summary"].strip(): E("summary empty")
    if not DATE.match(r["date_start"]): E(f"date_start '{r['date_start']}' is not YYYY, YYYY-MM or YYYY-MM-DD")
    if r["date_end"] and not DATE.match(r["date_end"]): E(f"date_end '{r['date_end']}' is not YYYY, YYYY-MM or YYYY-MM-DD")
    if r["date_end"] and DATE.match(r["date_start"]) and DATE.match(r["date_end"]) and r["date_end"] < r["date_start"][:len(r["date_end"])]:
        E("date_end is before date_start")
    if r["category"] not in CATEGORIES: E(f"bad category '{r['category']}'")
    if r["building_name"] and r["building_name"] not in names: E(f"building_name '{r['building_name']}' not found in {b_path}")
    if r["campus"] and r["campus"] not in CAMPUS: E(f"bad campus '{r['campus']}'")
    if not r["source_url"].startswith("http"): E("source_url missing")
    if r["source_type"] not in SOURCE_TYPES: E(f"bad source_type '{r['source_type']}'")
    if not r["building_name"]: warns.append(f"{tag}: no building (campus-wide)")
per_site = {}
for r in rows: per_site[r.get("building_name")] = per_site.get(r.get("building_name"), 0) + 1
for n in sorted(featured):
    if per_site.get(n, 0) < 2: errs.append(f"featured site '{n}' has {per_site.get(n, 0)} event(s); needs at least 2")
for e in errs: print("ERROR", e)
for w in warns: print("warn ", w)
print(f"{len(rows)} events, {len(errs)} errors, {len(warns)} warnings")
sys.exit(1 if errs else 0)
