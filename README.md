# Roamlog: travel map & camp log

An offline-first travel map for your phone. You fill in the countries, states and provinces, US counties, cities and US national parks you've been to. You can also log camp spots anywhere, including dispersed spots on BLM land that have no name.

It is a web app you install from Chrome (a "PWA"). After the first load, everything runs **without signal**. Your data stays on your phone.

## Features

- **Fill-in map:** 258 countries and territories, 3,701 states and provinces worldwide, 3,231 US counties, 7,342 cities and all 63 US national parks. Every place can have one of five statuses:
  - Lived here
  - Stayed overnight
  - Visited
  - Passed through
  - Want to go
- **Paint mode:** pick a status, then tap place after place to fill them in quickly. Undo is one tap.
- **Parent shading:** a visited county lightly shades its state and country.
- **Camp spots, named or not:**
  - Long-press the map anywhere, or tap **I'm here** to use GPS.
  - Spots with no name get an automatic offline description such as *"7.8 mi NW of Moab · Grand Co., UT"*.
  - You can record land manager (BLM, Forest Service, State…), road access, max rig length, cell signal per carrier, water, shade, level ground, rating, tags, notes and photos.
  - **Navigate** opens Google Maps at the exact coordinates.
- **14-day stay tracker:**
  - Check in at a spot.
  - The app counts nights at every spot within 25 miles in a rolling 28-day window (BLM's usual rule) and shows "Night 9 of 14 · move by Sat".
  - It also tells you when you can come back, and has a "what if I stay until…" check.
  - Forest Service and custom rules are available.
- **Trips and timeline:** group visits and stays into trips. Everything dated inside the active trip is linked automatically, and you can show a trip's route on the map.
- **Stats:** countries, US states, counties, parks, continents, nights camped by land manager, and new places per year.
- **Offline maps:**
  - Borders, labels, cities and parks are built in and always work.
  - Before a trip, use **Save area for offline** for streets & trails (OpenFreeMap), the **BLM public-lands map**, USGS topo, and US satellite.
- **Backup and restore:** a single JSON file you can share to Google Drive, email and so on. A reminder shows when a backup is overdue.
- **Offline search:** find any place or any of your spots.

## Put it on your Android phone

You only need to set this up once:

1. In GitHub, open **Settings → General → Danger zone → Change visibility** and make the repo **public**. GitHub Pages is free for public repos. Your travel data is never in the repo; it lives only on your phone.
2. Open **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Push to the default branch, or open **Actions → Deploy to GitHub Pages → Run workflow**. When it finishes, the app is at `https://<your-username>.github.io/Map-App/`.
   - If the deploy step says the branch is not allowed, go to **Settings → Environments → github-pages → Deployment branches** and add the branch.

Then, on the phone:

1. Open that link in **Chrome**.
2. Tap **Install app** (or ⋮ → **Add to Home screen**).
3. Open it once with signal so it can finish caching. A "Ready to work offline ✓" message appears.
4. Before a trip, frame the area on the map and use **Layers → Save an area for offline**.
5. Back up regularly from **More → Backup**.

The first time you open the app on the phone, also run **More → Diagnostics → Check map sources**. It checks that the BLM, USGS and OpenFreeMap map services respond from your phone. Those sources could not be tested from the machine that built this app.

## Development

```bash
npm ci              # .npmrc sets legacy-peer-deps (works around an npm peer-resolution bug)
npm run dev         # http://localhost:5173/Map-App/
npm test            # unit tests (stay rules, tile math, roll-ups, stats, backup)
npm run typecheck
npm run build && npm run e2e   # end-to-end in an emulated Pixel 7 (needs Playwright + Chromium installed)
```

- **Map data:** run `npm run data` to rebuild `public/data/` from pinned Natural Earth and us-atlas sources. The outputs are committed, so you only need this to change the data. The build fails if any place ID disappears (your saved places are keyed off them) or if a file goes over its size budget.
- **Icons:** `npm run icons` re-renders `public/icons/*.png` from `icon.svg`.
- **Map services:** every online source is a single constant in `src/config/sources.ts`.

### Layout

| Path | What |
|---|---|
| `scripts/build-data.mjs` | Builds the offline map data (mapshaper → TopoJSON) |
| `scripts/sources/us-national-parks.json` | The 63 national parks (Natural Earth only has polygons for 39) |
| `src/map/` | MapLibre style, controller (taps, long-press, basemaps), DB→map sync |
| `src/domain/` | Pure logic: stay rules, roll-ups, stats, dates, geo |
| `src/data/` | Data loading, offline reverse geocoding, search |
| `src/db/` | Dexie (IndexedDB) schema, repository functions, backup |
| `src/offline/` | Tile math, cache keys, area downloader |
| `src/sw.ts` | Service worker: precache plus offline tile serving |
| `src/ui/` | Preact screens and bottom sheets |

## Ideas for later

- GPX/KML export to Gaia, onX and Google Earth; import from iOverlander and Gaia
- Sunrise and sunset times at each spot
- Detecting the land manager offline from a saved BLM map tile
- Creating spots from the GPS data in old photos
- A finer US towns layer, and custom regions you draw yourself
- A shareable image of your map
- Optional sync between devices

## Credits

- **Borders and places:** [Natural Earth](https://www.naturalearthdata.com/) (public domain)
- **US counties:** US Census Bureau via [us-atlas](https://github.com/topojson/us-atlas)
- **Street maps:** [OpenFreeMap](https://openfreemap.org), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- **Public lands:** Bureau of Land Management
- **Topo and US imagery:** USGS The National Map
- **World imagery:** Esri
- **Map engine:** [MapLibre GL JS](https://maplibre.org)
- **Font:** Noto Sans (SIL Open Font License)

Stay-limit numbers are a planning aid, not legal advice. Always check the local field office's rules.
