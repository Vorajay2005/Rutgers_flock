"""Validate perspectives.csv, tips.csv and site_links.csv against buildings.csv.
Usage: python3 check_site_extras.py [data_dir]

perspectives.csv  perspective_id unique; site_name in buildings.csv; type in the allowed list;
                  title, creator, summary required; year blank or YYYY; source_url http(s) required.
tips.csv          tip_id unique; site_name in buildings.csv; tip is one sentence (warning if long);
                  contributor_type in the allowed list; source_url blank or http(s).
site_links.csv    from_site and to_site in buildings.csv and different; link_type in the allowed list;
                  year blank or YYYY; explanation and source_url required; no duplicate pairs;
                  'influenced' links must say "Possible connection".
Every featured site needs at least one perspective (error)."""
import csv, os, re, sys

D = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
P_COLS = "perspective_id,site_name,type,title,creator,year,summary,source_url,notes".split(",")
T_COLS = "tip_id,site_name,tip,contributor_type,source_url".split(",")
L_COLS = "from_site,to_site,link_type,year,explanation,source_url".split(",")
P_TYPES = {"video", "blog", "reflection", "article", "oral_history"}
T_TYPES = {"student", "local", "visitor", "staff"}
L_TYPES = {"replaced_by", "renamed_to", "funded_with", "same_project", "influenced", "same_event"}
YEAR = re.compile(r"^\d{4}$")
http = lambda u: u.startswith("http://") or u.startswith("https://")

sites = list(csv.DictReader(open(os.path.join(D, "buildings.csv"), encoding="utf-8")))
names = {s["name"] for s in sites}
featured = {s["name"] for s in sites if s.get("featured") == "yes"}
errs, warns = [], []

def load(fn, cols):
    p = os.path.join(D, fn)
    if not os.path.isfile(p): errs.append(f"{fn} not found"); return []
    rd = csv.DictReader(open(p, newline="", encoding="utf-8"))
    if rd.fieldnames != cols: errs.append(f"{fn}: header mismatch: {rd.fieldnames}")
    return list(rd)

def walk(fn, rows, check):
    for i, r in enumerate(rows, start=2):
        E = lambda m, i=i: errs.append(f"{fn} line {i}: {m}")
        if None in r or any(v is None for v in r.values()): E("wrong number of fields"); continue
        check(r, E)

P = load("perspectives.csv", P_COLS); seen = set()
def cp(r, E):
    if not r["perspective_id"] or r["perspective_id"] in seen: E("perspective_id empty or duplicate")
    seen.add(r["perspective_id"])
    if r["site_name"] not in names: E(f"site_name '{r['site_name']}' not in buildings.csv")
    if r["type"] not in P_TYPES: E(f"type '{r['type']}' not in {sorted(P_TYPES)}")
    for c in ("title", "creator", "summary"):
        if not r[c].strip(): E(f"{c} empty")
    if r["year"] and not YEAR.match(r["year"]): E("year must be YYYY or blank")
    if not http(r["source_url"]): E("source_url missing (must be a public http(s) page)")
walk("perspectives.csv", P, cp)
for n in sorted(featured):
    if not any(r["site_name"] == n for r in P): errs.append(f"featured site '{n}' has no perspective")

T = load("tips.csv", T_COLS); seen = set()
def ct(r, E):
    if not r["tip_id"] or r["tip_id"] in seen: E("tip_id empty or duplicate")
    seen.add(r["tip_id"])
    if r["site_name"] not in names: E(f"site_name '{r['site_name']}' not in buildings.csv")
    if not r["tip"].strip(): E("tip empty")
    elif r["tip"].count(". ") > 0 or len(r["tip"]) > 160: warns.append(f"tips.csv [{r['tip_id']}]: keep tips to one short sentence")
    if r["contributor_type"] not in T_TYPES: E(f"contributor_type '{r['contributor_type']}' not in {sorted(T_TYPES)}")
    if r["source_url"] and not http(r["source_url"]): E("source_url must be http(s) or blank")
    if not r["source_url"]: warns.append(f"tips.csv [{r['tip_id']}]: no source")
walk("tips.csv", T, ct)

L = load("site_links.csv", L_COLS); pairs = set()
def cl(r, E):
    for c in ("from_site", "to_site"):
        if r[c] not in names: E(f"{c} '{r[c]}' not in buildings.csv")
    if r["from_site"] == r["to_site"]: E("a site cannot link to itself")
    if r["link_type"] not in L_TYPES: E(f"link_type '{r['link_type']}' not in {sorted(L_TYPES)}")
    if r["year"] and not YEAR.match(r["year"]): E("year must be YYYY or blank")
    if not r["explanation"].strip(): E("explanation empty")
    if not http(r["source_url"]): E("source_url missing")
    if r["link_type"] == "influenced" and "possible connection" not in r["explanation"].lower():
        E("'influenced' links must be marked 'Possible connection' in the explanation")
    key = (r["from_site"], r["to_site"], r["link_type"])
    if key in pairs: E("duplicate link")
    pairs.add(key)
walk("site_links.csv", L, cl)

for e in errs: print("ERROR", e)
for w in warns: print("warn ", w)
print(f"{len(P)} perspectives, {len(T)} tips, {len(L)} links, {len(errs)} errors, {len(warns)} warnings")
sys.exit(1 if errs else 0)
