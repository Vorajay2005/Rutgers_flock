"""Remove sites (and every row that references them by name) from the data, with a restorable backup.

Usage:  python3 data/removed/remove_sites.py "Site A" "Site B" ...
Backup: data/removed/removed_YYYYMMDD.csv  (source_file, row_json) and data/removed/images/
Restore with: python3 data/removed/restore.py data/removed/removed_YYYYMMDD.csv
The site never loads anything in data/removed/."""
import csv, datetime, json, os, shutil, sys

D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(D, "removed")
# file -> columns that hold a site name
NAME_COLS = {
    "buildings.csv": ["name"], "events.csv": ["building_name"], "news.csv": ["building_name"],
    "site_history.csv": ["site_name"], "site_images.csv": ["site_name"], "perspectives.csv": ["site_name"],
    "tips.csv": ["site_name"], "site_links.csv": ["from_site", "to_site"],
}
names = set(sys.argv[1:])
if not names: sys.exit(__doc__)
stamp = datetime.date.today().strftime("%Y%m%d")
backup = os.path.join(OUT, f"removed_{stamp}.csv")
removed, images = [], []
for fn, cols in NAME_COLS.items():
    p = os.path.join(D, fn)
    if not os.path.isfile(p): continue
    rd = csv.DictReader(open(p, newline="", encoding="utf-8")); header = rd.fieldnames; rows = list(rd)
    keep = []
    for r in rows:
        if any(r.get(c) in names for c in cols):
            removed.append({"source_file": fn, "row_json": json.dumps(r, ensure_ascii=False)})
            if fn == "site_images.csv" and r["image_file"]: images.append(r["image_file"])
        else: keep.append(r)
    if len(keep) != len(rows):
        with open(p + ".tmp", "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=header); w.writeheader(); w.writerows(keep)
        os.replace(p + ".tmp", p)
    print(f"{fn}: removed {len(rows) - len(keep)}")
old = list(csv.DictReader(open(backup, encoding="utf-8"))) if os.path.isfile(backup) else []
with open(backup + ".tmp", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["source_file", "row_json"]); w.writeheader(); w.writerows(old + removed)
os.replace(backup + ".tmp", backup)
os.makedirs(os.path.join(OUT, "images"), exist_ok=True)
for img in images:
    src = os.path.join(D, "images", img)
    if os.path.isfile(src): shutil.move(src, os.path.join(OUT, "images", img)); print("moved image", img)
print(f"backup: {backup} ({len(removed)} rows)")
