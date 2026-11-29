# Topology of Memory

A single app with a map of Rutgers–New Brunswick. It does two things:

- **Campus history:** historical buildings, monuments, murals, markers, fields and landmarks, with a 1766–2026 year slider, a history slider for each site, photos, events and sources.
- **Memories:** daffodil pins left by people. You can add your own.

The frontend is plain HTML, CSS and JavaScript in this folder, with no build step. Leaflet loads from a CDN, and the map uses OpenStreetMap tiles, so you need an internet connection.

## Run it: one command

From the project root:

```bash
./start.sh
```

This checks Node, installs dependencies the first time, validates the data, starts the server and opens http://localhost:8000. Stop it with Ctrl+C. You can also set options:

```bash
PORT=3000 ./start.sh
NO_OPEN=1 ./start.sh
SKIP_CHECKS=1 ./start.sh
```

`PORT` changes the port, `NO_OPEN=1` stops the browser from opening, and `SKIP_CHECKS=1` skips the data validators.

## Run it by hand

```bash
cd backend
npm install      # first time only
npm start
```

Open http://localhost:8000.

The Node server serves this `site/` folder and reads `data/buildings.csv`, `site_images.csv`, `site_history.csv`, `events.csv`, `news.csv`, `memories.json` and `data/images/` live, so a data edit only needs a server restart. It also saves new memories in `backend/memories.db`.

## Run without Node (read-only)

```bash
python3 build_site.py          # from the project root: copies data/ into site/data/
cd site
python3 -m http.server 8000
```

Everything works except saving memories. A new memory shows up until you reload, and the form tells you it wasn't saved. Opening `index.html` directly with `file://` won't work, because the browser blocks loading the CSV files that way.

## After editing the data

```bash
python3 data/check_buildings.py        # buildings.csv + site_images.csv (licenses, credits, files)
python3 data/check_events.py data/events.csv data/buildings.csv
python3 data/check_site_history.py     # chapters: site names, year order, lifespan, sources, images
python3 data/check_news.py data/news.csv data/buildings.csv
python3 build_site.py    # only needed for the python3 http.server option
```

`./start.sh` runs all four validators before starting and stops if any of them reports an error.

### Data files

| File | One row per | Notes |
|---|---|---|
| `buildings.csv` | site | `site_type` (building, mural, monument, marker, field, landmark), `coord_source` and `coord_confidence` (verified = two sources within 100 m; approximate = one source, or a site placed from a description; none = not mapped). The image columns repeat each site's earliest photo for compatibility. |
| `site_images.csv` | photo | file, year, credit, license (public domain, CC0, CC BY or CC BY-SA only), source page, caption |
| `site_history.csv` | chapter | `year_start`/`year_end`, title, 1–3 sentence description, optional photo, source |
| `events.csv` | event | `building_name` must match a site name exactly; empty = campus-wide |
| `news.csv` | news item | `ongoing_group` ties multi-year stories together |

Then restart `npm start` (or reload the page in the static option). `build_site.py` deletes and recreates `site/data/` every time, so don't edit files there by hand.

## What's on the page

- **Pins:**
  - One pin per site with coordinates. Each site type has its own shape and colour (the swatches in the Site type filter match). Sites that share one point, like Old Queens and its bell, are drawn side by side.
  - The "Missing coordinates" box lists the buildings that don't have coordinates yet.
  - Daffodils are memories, and the "Memories" checkbox hides or shows them.
- **Year slider:**
  - A building shows once it is built and until the year it is demolished.
  - Buildings with no build year get a grey pin that shows at every year.
  - Demolished buildings show as a dashed pin only when "Show demolished" is on.
- **Event ticks:** the gold ticks above the slider mark years with events. Hover a tick for the event titles, and click it to jump to that year.
- **Side panel:** click a pin for the site's description, sources and location confidence, then its **history slider**. The slider runs from the site's first year to its demolition year (or 2026). As you drag it, the panel shows:
  - the chapter in force that year, with its source;
  - the closest photo at or before that year, with year, credit and license. If none exists yet, it shows the earliest one, marked "Earliest known photo".
  - the events up to that year.
  Gold ticks mark chapters and red ticks mark events. Previous/Next buttons jump between chapters. On the keyboard, ← → moves one year and Shift+← → (or Page Up/Down) jumps a chapter. All photos are under "All photos".
- **Campus-wide events:** events with no site, for the selected year only. The box is hidden when there are none.
- **Filters:** campus, site type and event category.
- **Add a memory:** this opens a form in the side panel. Click the map to pin the spot, then submit.
- **Locate me / In person:** these show where you are on the map. Your browser will ask for permission.
- **Phones:** on screens narrower than 700px, the side panel becomes a bottom sheet.

## Notes

- CSV and memory text is always written to the page as plain text, never as HTML.
- If an image file is missing, a placeholder appears and the browser console shows a warning.
- Summaries are written in our own words. Many dates come from a single source, so check the `notes` column in the CSVs before relying on a date.
- The old `Frontend/` folder is no longer used by the server. Its memories list was copied to `data/memories.json`.
