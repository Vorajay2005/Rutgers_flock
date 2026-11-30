#!/usr/bin/env python3
"""Copy the project data into the static site.

Copies data/buildings.csv, data/events.csv, data/memories.json and data/images/
into site/data/ (only needed when serving site/ without the Node server).
site/data/ is generated output: it is deleted and recreated on every run, so
never edit files there by hand. Edit data/ and re-run this script instead.

Usage (from the project root):
    python3 build_site.py
"""
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "data"
OUT = ROOT / "site" / "data"
FILES = ["buildings.csv", "events.csv", "site_images.csv", "site_history.csv", "news.csv", "perspectives.csv", "tips.csv", "site_links.csv", "memories.json"]


def main() -> int:
    missing = [f for f in FILES if not (SRC / f).is_file()]
    if missing:
        print(f"error: missing {', '.join(missing)} in {SRC}", file=sys.stderr)
        return 1
    if not (ROOT / "site").is_dir():
        print(f"error: {ROOT / 'site'} does not exist", file=sys.stderr)
        return 1

    # Safety: only ever delete the generated folder inside site/.
    if OUT.exists():
        assert OUT.resolve().parent == (ROOT / "site").resolve(), OUT
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)

    for f in FILES:
        shutil.copy2(SRC / f, OUT / f)
    # Static hosting has no memories API; the page reads this and skips /api/memories.
    # (The Node server answers data/mode.json itself with {"api": true}.)
    (OUT / "mode.json").write_text('{"api": false}\n', encoding="utf-8")

    n_images = 0
    if (SRC / "images").is_dir():
        shutil.copytree(SRC / "images", OUT / "images")
        n_images = sum(1 for p in (OUT / "images").iterdir() if p.is_file())
    else:
        print("warning: data/images/ not found; photos will show placeholders", file=sys.stderr)

    print(f"Copied {', '.join(FILES)} and {n_images} images to {OUT.relative_to(ROOT)}/")
    return 0


if __name__ == "__main__":
    sys.exit(main())
