"""Validate news.csv.
Usage: python3 -I check_news.py news.csv buildings.csv"""
import csv, re, sys
from collections import defaultdict
COLS = "news_id,year,date,headline_summary,topic,building_name,campus,source_title,source_url,source_type,ongoing_group,notes".split(",")
TOPICS = {"housing","tuition","protest","athletics","war","politics","construction","student_life","safety","other"}
SOURCE_TYPES = {"targum","chronicling_america","rutgers","other"}
CAMPUS = {"College Ave","Busch","Livingston","Cook-Douglass","Downtown"}
DATE = re.compile(r"^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$")
GROUP = re.compile(r"^[A-Z0-9][^\s].*\s(\d{4})(?:-(\d{4}))?$")  # "Label 1985" or "Label 1977-1985"
news_path = sys.argv[1] if len(sys.argv) > 1 else "news.csv"
b_path = sys.argv[2] if len(sys.argv) > 2 else "buildings.csv"
names = {r["name"] for r in csv.DictReader(open(b_path, encoding="utf-8"))}
errs, warns = [], []
with open(news_path, newline="", encoding="utf-8") as f:
    rd = csv.DictReader(f)
    if rd.fieldnames != COLS: errs.append(f"header mismatch: {rd.fieldnames}")
    rows = list(rd)
seen, groups = set(), defaultdict(list)
for i, r in enumerate(rows, start=2):
    tag = f"line {i} [{r.get('news_id') or '?'}]"
    E = lambda m: errs.append(f"{tag}: {m}")
    if None in r or any(v is None for v in r.values()): E("wrong number of fields"); continue
    if not r["news_id"]: E("news_id empty")
    elif r["news_id"] in seen: E("duplicate news_id")
    seen.add(r["news_id"])
    if not re.fullmatch(r"\d{4}", r["year"]): E(f"year '{r['year']}' must be YYYY")
    if r["date"]:
        if not DATE.match(r["date"]): E(f"date '{r['date']}' is not YYYY, YYYY-MM or YYYY-MM-DD")
        elif r["date"][:4] != r["year"]: E(f"date {r['date']} does not match year {r['year']}")
    s = r["headline_summary"].strip()
    if not s: E("headline_summary empty")
    elif len(s) > 300: warns.append(f"{tag}: headline_summary is long ({len(s)} chars); keep it to one sentence")
    if r["topic"] not in TOPICS: E(f"bad topic '{r['topic']}'")
    if r["building_name"] and r["building_name"] not in names: E(f"building_name '{r['building_name']}' not found in {b_path}")
    if r["campus"] and r["campus"] not in CAMPUS: E(f"bad campus '{r['campus']}'")
    if not re.match(r"^https?://\S+$", r["source_url"]): E("source_url missing or not a URL")
    if r["source_type"] not in SOURCE_TYPES: E(f"bad source_type '{r['source_type']}'")
    g = r["ongoing_group"]
    if g:
        if g != g.strip() or "  " in g: E(f"ongoing_group '{g}' has stray spaces")
        m = GROUP.match(g)
        if not m: E(f"ongoing_group '{g}' should look like 'Label 1985' or 'Label 1977-1985'")
        else:
            lo, hi = int(m.group(1)), int(m.group(2) or m.group(1))
            if lo > hi: E(f"ongoing_group '{g}' year range is backwards")
            elif r["year"].isdigit() and not lo <= int(r["year"]) <= hi:
                E(f"year {r['year']} is outside ongoing_group range {lo}-{hi}")
        groups[g].append(r["news_id"])
# spelling: groups that differ only by case/punctuation/spacing, and single-use groups
norm = defaultdict(set)
for g in groups: norm[re.sub(r"[^a-z0-9]", "", g.lower())].add(g)
for variants in norm.values():
    if len(variants) > 1: errs.append(f"ongoing_group spelled differently: {sorted(variants)}")
for g, ids in groups.items():
    if len(ids) < 2: errs.append(f"ongoing_group '{g}' is used only once ({ids[0]}); misspelled, or should be blank")
for e in errs: print("ERROR", e)
for w in warns: print("warn ", w)
print(f"{len(rows)} items, {len(groups)} ongoing groups, {len(errs)} errors, {len(warns)} warnings")
sys.exit(1 if errs else 0)
