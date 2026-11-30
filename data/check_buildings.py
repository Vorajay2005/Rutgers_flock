"""Validate buildings.csv (one row per site) and site_images.csv.
Usage: python3 check_buildings.py [buildings.csv] [images_dir] [site_images.csv]"""
import csv, os, re, sys

COLS = ("name,lat,lng,year_built,year_demolished,campus,description,image_file,image_year,image_credit,"
        "image_license,source_url,notes,site_type,coord_source,coord_confidence,featured").split(",")
IMG_COLS = "site_name,image_file,image_year,image_credit,image_license,source_url,caption".split(",")
CAMPUS = {"College Ave", "Busch", "Livingston", "Cook-Douglass", "Downtown"}
SITE_TYPES = {"building", "mural", "monument", "marker", "field", "landmark"}
CONFIDENCE = {"verified", "approximate", "none"}
# Only these licenses are allowed for photos (public domain, CC0, CC BY, CC BY-SA).
LICENSE = re.compile(r"^(Public domain|CC0|CC BY(-SA)? \d\.\d)$")
BOX = (40.46, 40.54, -74.49, -74.41)  # lat_min, lat_max, lng_min, lng_max (New Brunswick + Piscataway campuses)

path = sys.argv[1] if len(sys.argv) > 1 else "buildings.csv"
imgdir = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(path) or ".", "images")
img_path = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(path) or ".", "site_images.csv")
errs, warns = [], []

def year(v): return bool(re.fullmatch(r"\d{3,4}", v))

with open(path, newline="", encoding="utf-8") as f:
    r = csv.DictReader(f)
    if r.fieldnames != COLS: errs.append(f"header mismatch: {r.fieldnames}")
    rows = list(r)

names = set()
for i, row in enumerate(rows, start=2):
    n = row.get("name") or f"row{i}"
    E = lambda m: errs.append(f"line {i} [{n}]: {m}")
    W = lambda m: warns.append(f"line {i} [{n}]: {m}")
    if None in row or any(v is None for v in row.values()): E("wrong number of fields"); continue
    if not row["name"].strip(): E("name empty")
    if row["name"] in names: E("duplicate site name (buildings.csv is one row per site)")
    names.add(row["name"])
    if row["campus"] not in CAMPUS: E(f"bad campus '{row['campus']}'")
    if row["site_type"] not in SITE_TYPES: E(f"bad site_type '{row['site_type']}' (use one of {sorted(SITE_TYPES)})")
    for c in ("year_built", "year_demolished", "image_year"):
        if row[c] and not year(row[c]): E(f"{c} must be a plain number")
    if year(row["year_built"]) and year(row["year_demolished"]) and int(row["year_demolished"]) < int(row["year_built"]):
        E("demolished before built")
    if (row["lat"] == "") != (row["lng"] == ""): E("lat/lng must both be set or both blank")
    if row["lat"] and row["lng"]:
        try:
            la, ln = float(row["lat"]), float(row["lng"])
            if not (BOX[0] <= la <= BOX[1] and BOX[2] <= ln <= BOX[3]): E(f"coordinates outside campus box {BOX}")
        except ValueError: E("lat/lng not a number")
    cc = row["coord_confidence"]
    if cc not in CONFIDENCE: E(f"bad coord_confidence '{cc}' (verified / approximate / none)")
    if row["lat"] and cc == "none": E("coordinates present but coord_confidence is 'none'")
    if not row["lat"] and cc in ("verified", "approximate"): E(f"coord_confidence '{cc}' but no coordinates")
    if not row["coord_source"].strip(): E("coord_source empty (say where the point came from, or why it is blank)")
    if row["featured"] not in ("yes", "no"): E(f"featured must be yes or no, not '{row['featured']}'")
    if row["featured"] == "yes" and not row["lat"]: E("featured site needs coordinates")
    if not row["description"].strip(): E("description empty")
    if not row["source_url"].startswith("http"): E("source_url missing")
    if row["image_file"]:
        for c in ("image_credit", "image_license"):
            if not row[c]: E(f"image present but {c} empty")
    if not row["lat"]: W("no coordinates")
    elif cc == "approximate": W("coordinates approximate")

# ---- site_images.csv ----
imgs = []
if os.path.isfile(img_path):
    with open(img_path, newline="", encoding="utf-8") as f:
        r = csv.DictReader(f)
        if r.fieldnames != IMG_COLS: errs.append(f"{img_path}: header mismatch: {r.fieldnames}")
        imgs = list(r)
else:
    errs.append(f"{img_path} not found")
seen_files, per_site = set(), {}
for i, im in enumerate(imgs, start=2):
    tag = f"{os.path.basename(img_path)} line {i} [{im.get('image_file')}]"
    E = lambda m: errs.append(f"{tag}: {m}")
    if None in im or any(v is None for v in im.values()): E("wrong number of fields"); continue
    if im["site_name"] not in names: E(f"site_name '{im['site_name']}' not in {os.path.basename(path)}")
    if not im["image_file"]: E("image_file empty"); continue
    if im["image_file"] in seen_files: E("same image_file listed twice")
    seen_files.add(im["image_file"])
    if not os.path.isfile(os.path.join(imgdir, im["image_file"])): E("image file not found in images/")
    if not im["image_credit"].strip(): E("image_credit empty")
    if not LICENSE.match(im["image_license"]): E(f"license '{im['image_license']}' not allowed (Public domain, CC0, CC BY x.x, CC BY-SA x.x)")
    if not im["source_url"].startswith("http"): E("source_url missing")
    if im["image_year"] and not year(im["image_year"]): E("image_year must be a plain number")
    if not im["image_year"]: warns.append(f"{tag}: image_year blank (photo year not stated)")
    per_site.setdefault(im["site_name"], []).append(im)

# buildings.csv image columns must mirror the earliest photo in site_images.csv
def ykey(i): return (0, int(i["image_year"])) if i["image_year"] else (1, 0)
for row in rows:
    mine = sorted(per_site.get(row["name"], []), key=ykey)
    if not mine and row["featured"] == "yes": errs.append(f"[{row['name']}]: featured site needs at least one photo")
    if not mine:
        if row["image_file"]: errs.append(f"[{row['name']}]: image_file '{row['image_file']}' not listed in site_images.csv")
        warns.append(f"[{row['name']}]: no photo")
        continue
    if mine[0]["image_file"] != row["image_file"] and ykey(mine[0]) != ykey({"image_year": row["image_year"]}):
        errs.append(f"[{row['name']}]: image columns should hold the earliest photo ({mine[0]['image_file']})")

for e in errs: print("ERROR", e)
for w in warns: print("warn ", w)
print(f"{len(rows)} sites, {len(imgs)} photos, {len(errs)} errors, {len(warns)} warnings")
sys.exit(1 if errs else 0)
