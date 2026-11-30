"""Validate site_history.csv against buildings.csv and site_images.csv.
Usage: python3 check_site_history.py [site_history.csv] [buildings.csv] [site_images.csv]

Rules
- site_name must match a site in buildings.csv
- year_start (and year_end if given) are plain years, year_end >= year_start, nothing after 2026
- a chapter must start inside the site's lifespan: from year_built (if known) up to
  year_demolished (or 2026). A demolished site may end with a chapter that starts in its
  demolition year and describes what replaced it.
- chapters for a site are listed in year order
- source_url is required (http/https)
- image_file, if given, must be listed in site_images.csv (warning if it belongs to another site)
"""
import csv, os, re, sys

COLS = "history_id,site_name,year_start,year_end,title,description,image_file,source_title,source_url,notes".split(",")
LAST = 2026
here = os.path.dirname(os.path.abspath(__file__))
h_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(here, "site_history.csv")
b_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, "buildings.csv")
i_path = sys.argv[3] if len(sys.argv) > 3 else os.path.join(here, "site_images.csv")

sites = {r["name"]: r for r in csv.DictReader(open(b_path, encoding="utf-8"))}
images = {r["image_file"]: r["site_name"] for r in csv.DictReader(open(i_path, encoding="utf-8"))}
errs, warns = [], []
with open(h_path, newline="", encoding="utf-8") as f:
    rd = csv.DictReader(f)
    if rd.fieldnames != COLS: errs.append(f"header mismatch: {rd.fieldnames}")
    rows = list(rd)

Y = re.compile(r"^\d{4}$")
seen, last_start = set(), {}
for i, r in enumerate(rows, start=2):
    tag = f"line {i} [{r.get('history_id') or '?'} {r.get('site_name')}]"
    E = lambda m: errs.append(f"{tag}: {m}")
    if None in r or any(v is None for v in r.values()): E("wrong number of fields"); continue
    if not r["history_id"]: E("history_id empty")
    elif r["history_id"] in seen: E("duplicate history_id")
    seen.add(r["history_id"])
    s = sites.get(r["site_name"])
    if not s: E("site_name not found in buildings.csv"); continue
    if not r["title"].strip(): E("title empty")
    if not r["description"].strip(): E("description empty")
    if not r["source_url"].startswith("http"): E("source_url missing")
    if not Y.match(r["year_start"]): E(f"year_start '{r['year_start']}' must be a 4-digit year"); continue
    y0 = int(r["year_start"])
    if r["year_end"]:
        if not Y.match(r["year_end"]): E(f"year_end '{r['year_end']}' must be a 4-digit year")
        elif int(r["year_end"]) < y0: E("year_end is before year_start")
        elif int(r["year_end"]) > LAST: E(f"year_end after {LAST}")
    lo = int(s["year_built"]) if s["year_built"].isdigit() else None
    hi = int(s["year_demolished"]) if s["year_demolished"].isdigit() else LAST
    if lo and y0 < lo: E(f"starts in {y0}, before the site existed ({lo})")
    if y0 > hi: E(f"starts in {y0}, after the site's end year ({hi})")
    if r["site_name"] in last_start and y0 < last_start[r["site_name"]]: E("chapters for this site are not in year order")
    last_start[r["site_name"]] = y0
    if r["image_file"]:
        if r["image_file"] not in images: E(f"image_file '{r['image_file']}' not listed in site_images.csv")
        elif images[r["image_file"]] != r["site_name"]: warns.append(f"{tag}: image belongs to '{images[r['image_file']]}'")
    if len(r["description"]) > 400: warns.append(f"{tag}: description is long ({len(r['description'])} chars); keep chapters to 1-3 sentences")

counts = {}
for r in rows: counts[r["site_name"]] = counts.get(r["site_name"], 0) + 1
for n in sites:
    c = counts.get(n, 0)
    if c < 3 and sites[n].get("featured") == "yes": errs.append(f"featured site '{n}' has {c} chapter(s); needs at least 3")
    elif c < 3: warns.append(f"[{n}]: {c} chapter(s) (target is 3 where sources exist)")
for e in errs: print("ERROR", e)
for w in warns: print("warn ", w)
print(f"{len(rows)} chapters for {len(counts)} sites, {len(errs)} errors, {len(warns)} warnings")
sys.exit(1 if errs else 0)
