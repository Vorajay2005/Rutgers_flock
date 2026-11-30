"""Put rows from a removed_YYYYMMDD.csv backup back into their data files (and move their images back).
Usage: python3 data/removed/restore.py data/removed/removed_YYYYMMDD.csv
Rows already present (same values) are skipped. Run the validators afterwards."""
import csv, json, os, shutil, sys

D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if len(sys.argv) != 2: sys.exit(__doc__)
by_file = {}
for r in csv.DictReader(open(sys.argv[1], encoding="utf-8")):
    by_file.setdefault(r["source_file"], []).append(json.loads(r["row_json"]))
for fn, rows in by_file.items():
    p = os.path.join(D, fn)
    rd = csv.DictReader(open(p, newline="", encoding="utf-8")); header = rd.fieldnames; cur = list(rd)
    have = {json.dumps(x, sort_keys=True) for x in cur}
    add = [{c: r.get(c, "") for c in header} for r in rows if json.dumps({c: r.get(c, "") for c in header}, sort_keys=True) not in have]
    with open(p + ".tmp", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=header); w.writeheader(); w.writerows(cur + add)
    os.replace(p + ".tmp", p)
    for r in add:
        img = r.get("image_file") if fn == "site_images.csv" else None
        src = os.path.join(D, "removed", "images", img or "")
        if img and os.path.isfile(src): shutil.move(src, os.path.join(D, "images", img))
    print(f"{fn}: restored {len(add)}")
