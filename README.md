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
- up to 3 photos (JPG, PNG or WebP, 5 MB each);
- an optional display name (shown as "Anonymous" if left blank);
- a required consent box.

No email, phone or account is collected.

**Visitor photos of a site:** each site's panel has a "+ Add your photo or memory of this place" button, which opens the form with that site picked. Once a memory tied to a site is approved, its photos appear in that site's panel under "Photos shared by visitors". They're labelled with the year, the display name and "shared by a visitor (not openly licensed)", and each has a Report button. Archival photos stay in "All photos".

**Approval: `AUTO_APPROVE=false` (the default, and the production setting).** Nothing is public until you approve it in `/admin`. Every new memory and photo is saved as *pending*. Only the person who posted it sees it, marked "Pending review" in their own browser.

(`AUTO_APPROVE=true` exists for local experiments. It publishes posts that pass the OpenAI checks without review, so don't use it in production.) Every new memory is saved as *pending*. The person who posted it sees it marked "Pending review", because their browser keeps a private token for it. Nobody else sees it until you approve it at `/admin`.

### Checks before anything is saved (server side)
- **Rate limit:** 3 posts per hour per visitor (`RATE_LIMIT_PER_HOUR`). Visitors are counted by a hashed IP address that's kept in memory only, never on disk.
- **Honeypot field.**
- **Cloudflare Turnstile** "I am human" check, when its keys are set.
- **Text:**
  - Emails and phone numbers are rejected.
  - Profanity and slurs are rejected, using the maintained `obscenity` list plus `backend/moderation/blocklist.txt`.
  - Threat phrases are rejected.
  - With `OPENAI_API_KEY` set, the OpenAI moderation endpoint also checks hate, harassment, sexual, violence and self-harm content.
  - Borderline posts (links, street addresses, sensitive words, possible minors, lower-confidence API scores) are kept as pending with a flag for you.
  - Rejection messages name the guideline and never repeat the text.
- **Photos:**
  - The file type is checked from the file's contents, not its name.
  - The image is decoded, re-encoded as WebP, resized to at most 1600 px wide, and stripped of all EXIF/GPS metadata. Anything else is rejected.
  - With `OPENAI_API_KEY` set, photos flagged for sexual, violent, hateful or self-harm content are rejected.
  - With no key, or if the service is down, photos are kept pending and flagged "not machine-checked".
- **Report button:** "Report this memory" is on every public memory. It hides the memory right away until you review it.
- **Moderation log:** records the time, action, reason and who did it (`auto`, `admin` or `public`). It never records IP addresses.

### Storage
- **Locally** (the default): `backend/memories.db` (SQLite) holds the memories and log, and `backend/uploads/` holds the photos. Both are git-ignored.
  - The original memories were kept as they were and marked *approved*.
  - The memories that used to come straight from `data/memories.json` were imported once (duplicates skipped).
  - The static read-only copy still shows `data/memories.json`.
- **Hosted:** Supabase (Postgres plus a private Storage bucket) is used when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set.
  - The tables are in `backend/supabase/schema.sql`.
  - `backend/scripts/migrate-to-supabase.js` copies local memories and photos across.
  - Photos are never public files. The server checks the approval status before sending one.

### Settings (environment variables)
Copy `backend/.env.example` to `backend/.env`; `start.sh` and `npm start` load it. Secrets stay on the server, and only `TURNSTILE_SITE_KEY` reaches the browser.

| Variable | Needed for |
|---|---|
| `ADMIN_PASSWORD` | `/admin` (off when unset) |
| `SESSION_SECRET` | signing the admin login cookie (if unset, a random one means logins end on restart) |
| `OPENAI_API_KEY` | automated text and photo moderation (optional; without it, local text checks only and every photo flagged) |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | the bot check (skipped when the secret is unset) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET` | hosted storage (local files when unset) |
| `AUTO_APPROVE` | leave `false` in production (nothing public until approved); `true` publishes posts that pass the AI checks |
| `RATE_LIMIT_PER_HOUR` | posts per visitor per hour (default 3) |
| `TRUST_PROXY` | real client addresses behind a proxy |

### Reviewing
Open `/admin`, log in with `ADMIN_PASSWORD` (5 tries per 15 minutes), and use the tabs:
- **All waiting**, **Flagged** and **Reported** list items to decide on. Each has **Approve**, **Reject** and **Delete**, plus **Remove this photo** for single photos.
- **Recently decided** and **Log** show past decisions.

The page works on a phone and is marked `noindex`.

### Tests
The test suite (`backend/tests/`) and the data validators live on the `main` branch, not in this deploy branch.
```bash
cd backend
# throwaway copy of the database, so tests never touch the real one
mkdir -p /tmp/tom-test && cp memories.db /tmp/tom-test/
LOCAL_STORE_DIR=/tmp/tom-test PORT=8020 ADMIN_PASSWORD=test-pass SESSION_SECRET=x RATE_LIMIT_PER_HOUR=50 npm start &
BASE=http://localhost:8020 ADMIN_PASSWORD=test-pass node tests/api-test.mjs
# rate limit (needs a server with RATE_LIMIT_PER_HOUR=3)
BASE=http://localhost:8021 node tests/api-test.mjs ratelimit
```

### Removed sites

Sites taken out of the data are backed up in `data/removed/` (a `removed_YYYYMMDD.csv` with every removed row, plus their photos), which the site never loads. Run `python3 data/removed/restore.py data/removed/removed_YYYYMMDD.csv` to put them back, then run the validators.


## Vercel copy: how this folder is set up

- **What runs where:**
  - `public/` is the static site, served by Vercel's CDN.
  - `api/index.js` runs the Express app in `backend/` as a single function; `vercel.json` sends `/api/*` and `/admin` to it.
  - `vercel.json` also sets the security headers for the static files.
- **Vercel settings** (already in `vercel.json`):

  | Setting | Value |
  |---|---|
  | Framework | Other |
  | Build command | none |
  | Output directory | `public` |
  | Node | 22.x |
  | `maxDuration` | 300 s |

  300 s is the Hobby maximum with Fluid compute, which is the default for new projects. Hobby memory is fixed at 2 GB and can't be set.
- **Storage:** on Vercel the app refuses to start without Supabase, because the server's disk is read-only there.

### Photos
- The browser shrinks every photo before upload: at most 1600 px wide, JPEG at quality 0.8 (lowered to 0.6 if needed), about 1.15 MB per photo and 3.5 MB per post. Vercel rejects requests over 4.5 MB. The form shows each photo's size before and after shrinking.
- Originals up to 30 MB are accepted for shrinking. HEIC photos work only in browsers that can open them (Safari); elsewhere people get a message asking for JPG or PNG.
- The server still checks the file contents, re-encodes to WebP at 1600 px or less, and strips all metadata.

### Moderation timeouts
- Each OpenAI call has a hard timeout: 8 s for text, 15 s per photo. Turnstile gets 8 s.
- If a check is slow or down, the post is **saved as pending** for a person to review; it is never published and never failed. The visitor sees: "Our automatic check was slow to answer, so your memory is saved and waiting for a quick review by a person."

### Supabase photo bucket (private)
`backend/supabase/schema.sql` creates the bucket `memory-photos` with these settings. If you make it by hand instead, use the same ones:

| Setting | Value |
|---|---|
| Public bucket | **off** |
| File size limit | 5 MB |
| Allowed MIME types | `image/webp` |
| Storage policies | **none** |

- With no policies, the anon key can't list or read anything; only the server's service_role key can.
- Photos reach visitors only through `/api/photos/:id/:n`, which checks every time that the memory is approved and not reported (or that the caller is the poster or a logged-in admin). Pending and rejected photos return 404.
- File names are random UUIDs.
- Rejected photos stay in the bucket, still private, until you press Delete in `/admin`.

### Importing the original 16 memories into Supabase
`backend/scripts/import-memories.js` reads `public/data/memories.json` and adds each memory as an *approved* row, keeping the place, text and coordinates. The file has no dates.
- Each row gets an `import_key`, so running the script again adds nothing.
- It prints counts only, never keys.

```bash
# from this folder, after running schema.sql in Supabase
npm install
printf 'SUPABASE_URL=https://YOUR-PROJECT.supabase.co\nSUPABASE_SERVICE_ROLE_KEY=PASTE-KEY\n' > .env.import   # git- and vercel-ignored
node --env-file=.env.import backend/scripts/import-memories.js
rm .env.import
```

### Secrets
- `SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `TURNSTILE_SECRET_KEY`, `ADMIN_PASSWORD` and `SESSION_SECRET` are read only on the server. They are never sent to the browser or written to logs; `/api/config` returns only the Turnstile site key and form limits.
- The admin cookie is `HttpOnly; SameSite=Strict; Secure` on Vercel, is signed with `SESSION_SECRET`, and expires after 8 hours. Admin actions also need a same-origin header, and login allows 5 attempts per 15 minutes.
