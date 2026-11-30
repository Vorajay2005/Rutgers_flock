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
python3 data/check_site_extras.py      # perspectives.csv, tips.csv, site_links.csv
python3 build_site.py    # only needed for the python3 http.server option
```

`./start.sh` runs all five validators before starting and stops if any of them reports an error.

### Data files

| File | One row per | Notes |
|---|---|---|
| `buildings.csv` | site | `site_type` (building, mural, monument, marker, field, landmark), `coord_source` and `coord_confidence` (verified = two sources within 100 m; approximate = one source, or a site placed from a description; none = not mapped). The image columns repeat each site's earliest photo for compatibility. |
| `site_images.csv` | photo | file, year, credit, license (public domain, CC0, CC BY or CC BY-SA only), source page, caption |
| `site_history.csv` | chapter | `year_start`/`year_end`, title, 1–3 sentence description, optional photo, source |
| `events.csv` | event | `building_name` must match a site name exactly; empty = campus-wide |
| `news.csv` | news item | `ongoing_group` ties multi-year stories together |
| `perspectives.csv` | public article, blog, video, reflection or oral history about a site | link and summary in our own words only; never copied text |
| `tips.csv` | one-sentence visitor tip | `contributor_type` (student, local, visitor, staff); `source_url` blank only if unsourced |
| `site_links.csv` | connection between two sites | `link_type` (replaced_by, renamed_to, funded_with, same_project, influenced, same_event); "influenced" links are marked "Possible connection" |

`featured` (yes/no) in `buildings.csv` marks the featured sites. The validators require each one to have coordinates, a photo, at least 2 events, 3 chapters and 1 perspective.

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
- **Featured sites:** these have a gold star on their pin.
- **Locate me and nearby tour:** "Locate me" shows where you are and lists the 5 nearest sites. Each one shows its straight-line distance and a walking estimate at about 80 m a minute; real routes are longer.
  - "Start tour" steps through them in order and opens each site's panel.
  - If location is denied or unavailable, the box says so and lets you pick a starting site instead.
  - "In person" keeps your position updated as you walk.
- **Perspectives, tips and connections:** these appear at the bottom of each site's panel. Selecting a site also draws lines to the sites it's connected to; "possible connection" lines are dashed.
- **Trends** (`trends.html`): charts built from the CSVs, each with a plain-language reading and a table view.
- **Sources** (`sources.html`): every domain cited and the rows that cite it, plus a completeness note for each decade.
- **Phones:** on screens narrower than 700px, the side panel becomes a bottom sheet.

## Notes

- CSV and memory text is always written to the page as plain text, never as HTML.
- If an image file is missing, a placeholder appears and the browser console shows a warning.
- Summaries are written in our own words. Many dates come from a single source, so check the `notes` column in the CSVs before relying on a date.
- The old `Frontend/` folder is no longer used by the server. Its memories list was copied to `data/memories.json`.

## Memories: sharing, storage and moderation

People can add a memory with:
- a place (a map click or a site picked from a list);
- where and when;
- a description of up to 1000 characters;
- up to 3 photos (shrunk on the device before upload);
- an optional display name (shown as "Anonymous" if left blank);
- a required consent box.

No email, phone or account is collected.

**Visitor photos of a site:** each site's panel has a "+ Add your photo or memory of this place" button, which opens the form with that site picked. Once a memory tied to a site is approved, its photos appear in that site's panel under "Photos shared by visitors". They're labelled with the year, the display name and "shared by a visitor (not openly licensed)", and each has a Report button.

### Approval (`AUTO_APPROVE=false` is the default and the production setting)
- Every new memory and photo is saved as **pending**. Nothing is public until you approve it in `/admin`.
- The person who posted it sees it marked **"Pending review"** in their own browser, which keeps a private token for it. Its photos aren't shown even to them; the popup just says how many are waiting.
- The public API (`/api/memories`) returns approved, unreported memories only.
- `AUTO_APPROVE=true` publishes posts that pass the OpenAI checks without review. It's meant only for local experiments.

### Checks before anything is saved (server side)
- **Rate limit:** 3 posts per hour per visitor (`RATE_LIMIT_PER_HOUR`). Visitors are counted by a hashed IP address kept in memory only, never on disk. On Vercel each running function instance keeps its own count.
- **Honeypot field.**
- **Cloudflare Turnstile** "I am human" check, when its keys are set.
- **Text:**
  - Emails and phone numbers are rejected.
  - Profanity and slurs are rejected, using the maintained `obscenity` list plus `backend/moderation/blocklist.txt`.
  - Threat phrases are rejected.
  - With `OPENAI_API_KEY` set, the OpenAI moderation endpoint also checks hate, harassment, sexual, violence and self-harm content.
  - Borderline posts are kept pending with a flag for you.
  - Rejection messages name the guideline and never repeat the text.
- **Photos:**
  - The file type is checked from the file's contents, not its name.
  - The image is decoded and re-encoded as WebP at 1600 px wide or less, with all EXIF/GPS metadata removed. The server keeps each stored photo near 400 KB, lowering quality first and then size, with 600 KB as the hard ceiling.
  - With `OPENAI_API_KEY` set, photos flagged for sexual, violent, hateful or self-harm content are rejected. With no key, or if the service is down, photos are held as pending and flagged "not machine-checked".
- **Timeouts:** each OpenAI call has a hard timeout (8 s for text, 15 s per photo), and Turnstile gets 8 s. A slow or failed check never publishes or fails a post; it is saved as pending, and the visitor sees: "Our automatic check was slow to answer, so your memory is saved and waiting for a quick review by a person."
- **Report button:** "Report this memory" (and "Report this photo") hides the memory for everyone right away, until you review it.
- **Moderation log:** records the time, action, reason and who did it (`auto`, `admin` or `public`). It never records IP addresses.

### Storage
- **On Vercel: Upstash Redis**, connected from the Vercel Marketplace. Vercel sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
  - Each memory is stored as JSON.
  - Each photo is a separate private record.
  - The moderation log keeps the latest 2000 entries.
  - The server talks to Redis over HTTPS with the token, which never reaches the browser.
  - On Vercel the app refuses to start without Redis, because the server's disk is read-only there.
- **Locally:** `backend/memories.db` (SQLite) plus `backend/uploads/`, used when no Redis variables are set.
- **The 16 original memories** (`data/memories.json`) are added as *approved* the first time the app talks to an empty database. Each one is guarded by its own `SET … NX` key, so running it again, or two servers starting at once, never duplicates them.

### Photo privacy
- Photos have **no public URLs**. Each one is a private Redis record named with a random UUID.
- `/api/photos/:id/:n` sends a photo only when its memory is **approved and not reported**; everything else is a 404.
- Pending, flagged, rejected and reported photos can only be read through **`/api/admin/photos/:id/:n`**, which requires the admin login.
- Rejected photos stay stored, and still private, until you press **Delete** in `/admin`; that frees their space.

### Photo size and the storage cap
- **In the browser,** every photo is decoded and re-encoded as JPEG before upload: at most 1600 px wide, quality 0.8, then lower quality or size until it's under **400 KB**. Up to 3 photos means about 1.2 MB per post, well under Vercel's 4.5 MB request limit.
  - The form shows each photo's size before and after.
  - Originals up to 30 MB are accepted for shrinking.
  - HEIC works only in browsers that can open it (Safari); elsewhere people are asked for JPG or PNG.
- **Upstash free plan** ([pricing](https://upstash.com/pricing/redis)): 250 MB of data, 500K commands per month, 10 GB of bandwidth per month, 10 MB per request.
- **Cap:** photos are stored as base64, so a 400 KB photo takes about 535 KB.
  - The default cap of **300 photos / 180 MB** (`MAX_STORED_PHOTOS`, `MAX_PHOTO_STORAGE_MB`) uses at most about 160 MB, leaving room for memories and the log. At a typical 200 to 300 KB per photo it uses about 80 to 120 MB.
  - When the cap is reached, new photos are refused with: "The shared photo album is full right now… You can still share your memory without photos."
  - `/admin` shows how much of the cap is in use. Deleting photos frees space.
- **Bandwidth:** every photo view is served from Redis through the function. 10 GB a month is roughly 30,000 to 50,000 photo views.

### Settings (environment variables)
Locally, copy `.env.example` to `backend/.env`. On Vercel, add them under Settings → Environment Variables. Secrets stay on the server; only `TURNSTILE_SITE_KEY` reaches the browser.

| Variable | Needed for |
|---|---|
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Redis storage (set automatically by the Upstash integration) |
| `ADMIN_PASSWORD` | `/admin` (off when unset) |
| `SESSION_SECRET` | signing the admin login cookie |
| `AUTO_APPROVE` | `false` in production: nothing is public until approved |
| `TRUST_PROXY` | `1` on Vercel, so rate limits see real visitors |
| `OPENAI_API_KEY` | automated text and photo moderation |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | the bot check (skipped when the secret is unset) |
| `RATE_LIMIT_PER_HOUR` | posts per visitor per hour (default 3) |
| `MAX_STORED_PHOTOS`, `MAX_PHOTO_STORAGE_MB` | the photo storage cap (defaults 300 and 180) |

### Reviewing
Open `/admin`, log in with `ADMIN_PASSWORD` (5 tries per 15 minutes), and use the tabs:
- **All waiting**, **Flagged** and **Reported** list items to decide on. Each has **Approve**, **Reject** and **Delete**, plus **Remove this photo** for single photos.
- **Recently decided** and **Log** show past decisions.

The page works on a phone and is marked `noindex`.

### Secrets and cookies
- `KV_REST_API_TOKEN`, `OPENAI_API_KEY`, `TURNSTILE_SECRET_KEY`, `ADMIN_PASSWORD` and `SESSION_SECRET` are read only on the server. They are never sent to the browser or written to logs; `/api/config` returns only the Turnstile site key and form limits.
- The admin cookie is `HttpOnly; SameSite=Strict; Secure` on Vercel, signed with `SESSION_SECRET`, and expires after 8 hours. Admin actions also need a same-origin header.

## How this folder is set up for Vercel
- `public/` is the static site, served by Vercel's CDN.
- `api/index.js` runs the Express app in `backend/` as one function; `vercel.json` sends `/api/*` and `/admin` to it and sets the security headers.
- **Settings** (already in `vercel.json`): framework Other, no build command, output directory `public`, Node 22.x, `maxDuration` 300 s. 300 s is the Hobby maximum with Fluid compute, which new projects have by default. Hobby memory is fixed at 2 GB and can't be set.
- The test suite and data validators live on the `main` branch.
