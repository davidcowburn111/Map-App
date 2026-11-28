# Roamlog: travel map & camp log

An offline-first travel map. You fill in the countries, states and provinces, US counties, cities and US national parks you've been to, and log camp spots anywhere, including dispersed spots on BLM land that have no name.

It comes in three forms, all signed in to the same account:

- **Android app:** a downloadable APK.
- **Website:** for your computer.
- **Installable web app:** for any phone.

Everything works **without signal**.

## Get it

| Where | How |
|---|---|
| **Android phone** | Download **[roamlog.apk](https://github.com/davidcowburn111/Map-App/releases/latest/download/roamlog.apk)**, open it, and allow installing from your browser if Android asks. New versions install over the old one, and the app tells you when one is out. |
| **Computer** | Open **https://davidcowburn111.github.io/Map-App/**. On a big screen the Trips, Stats and More panels open beside the map. More → "Get the Android app" shows a QR code for your phone. |
| **Any phone, no APK** | Open the website in Chrome and choose ⋮ → **Install app**. |

## Features

**Fill-in map**
- Covers 258 countries and territories, 3,701 states and provinces, 3,231 US counties, 7,342 cities and all 63 US national parks.
- Five statuses: Lived, Stayed overnight, Visited, Passed through, Want to go.
- **Paint mode** for fast fill-in.
- **Parent shading:** a visited county lightly fills its state and country.

**Camp spots, named or not**
- Long-press the map anywhere, or tap **I'm here** to use GPS.
- Spots with no name get an automatic offline description such as *"7.8 mi NW of Moab · Grand Co., UT"*.
- Record land manager, road access, rig length, cell signal per carrier, water, shade, rating, tags, notes and photos.
- **Secret** spots never appear in share links or shared images.
- **Navigate** opens Google Maps at the exact coordinates.

**Sunrise, sunset and moon** for every spot, in the spot's own time zone:
- first and last light, golden hour, and when it gets fully dark
- moon phase, moonrise and moonset, and the next new moon for stargazing

**Weather:** a 7-day forecast (temperatures, rain chance, wind gusts) for each spot. The last forecast stays available offline.

**14-day stay tracker**
- Check in at a spot. The app counts nights at every spot within 25 miles in a rolling 28-day window (BLM's usual rule) and shows "Night 9 of 14 · move by Sat".
- It tells you when you can return, and has a "what if I stay until…" check.
- Forest Service and custom rules are available.

**Trips**
- **Timeline** of visits and stays.
- **Day-by-day plan:** add stops from your want-to-go list, your spots, search or the map; see distances; open driving directions in Google Maps.
- **Packing checklists** with reusable templates.
- **Trip costs:** gas, food, fees, lodging and more, with totals per day and per night camped.

**GPX/KML export and import**
- Export spots, or a whole trip with its route, to Gaia, onX, Google Earth or a GPS. One spot can also be shared as GPX.
- Import GPX, KML, KMZ (Google My Maps) or CSV (iOverlander). Duplicates are skipped, and each spot's type and land manager are guessed.

**Shareable image:** a 1080×1350 picture of your filled-in map (world, USA, the current view, or one trip) with your stats.

**Accounts and sync**
- Sign up with email and password. Each account has its own data.
- Places, spots, trips, photos, lists and costs sync between all your devices: changes appear on your other devices within seconds when online, and changes made offline sync later.
- On a shared device, each person signs in to their own account.

**Share links:** send a read-only web link to your whole map or one trip. It stays up to date as you sync, and you can turn it off at any time.

**Offline maps**
- Borders, labels, cities and parks are built in.
- **Save an area for offline** before a trip: streets and trails (OpenFreeMap), the **BLM public-lands map**, USGS topo and US satellite.

**Backup and restore:** one file you can keep in Google Drive or email to yourself, plus offline search.

## Account server (Supabase)

Sync uses the Supabase project **roamlog** (`mnyyixprcboanzqaltgn`, US West, free plan). The schema is in [`supabase/schema.sql`](supabase/schema.sql), and every table is protected so each account can only read its own data. The URL and publishable key in `src/config/backend.ts` are meant to be public.

Two settings still need to be changed in the Supabase dashboard. They can't be set from code:

1. **Email links:** in **Authentication → URL Configuration**, set **Site URL** to `https://davidcowburn111.github.io/Map-App/` and add the same address under **Redirect URLs**. Confirmation and password-reset emails then open the website.
2. **Email sending for other people:** Supabase's built-in email only sends to members of your Supabase organization, a few emails per hour. Other people can't confirm new accounts or reset passwords until you either:
   - set up custom SMTP in **Authentication → Emails → SMTP Settings** (for example [Resend's free plan](https://resend.com/docs/send-with-supabase-smtp)), or
   - turn off **Confirm email** under **Authentication → Sign In / Providers**. That's simpler, but anyone could then sign up with an address they don't own.

Free Supabase projects pause after a week without activity. The **Keep sync server awake** workflow pings the project twice a week to prevent that.

## Android app

- The APK is a [Capacitor](https://capacitorjs.com) wrapper around the same web app, with all map data bundled inside so it works offline from the very first launch.
- The **Android app (APK)** workflow builds a signed APK on every push and publishes it as the latest GitHub Release.

**Signing:**
- For easy setup, the release key is in the repo (`android/app/roamlog-release.p12`, password `roamlog-sideload`). Every build can therefore update the previous one.
- The catch: anyone with the repo could build an APK that installs as an update to yours. Only install updates from this repo's Releases page.
- To use a private key, create a new `.p12` with `keytool` and add two repository secrets: `ANDROID_KEYSTORE_BASE64` (the base64 of the file) and `ANDROID_KEYSTORE_PASSWORD`. The workflow will use them.
- Changing keys means uninstalling and reinstalling the app once. Sign in afterwards and your synced data comes back.

**Building locally** needs the Android SDK and JDK 21:

```bash
npm run build:app                          # web build for the app + copies it into android/
cd android && ./gradlew assembleRelease    # → android/app/build/outputs/apk/release/app-release.apk
```

## Website deploy (GitHub Pages)

1. **Settings → General → Change visibility → Public**. Pages is free for public repos, and your data is never in the repo.
2. **Settings → Pages → Source → GitHub Actions**.
3. Push, or run **Actions → Deploy to GitHub Pages**.
   - If deploy says the branch isn't allowed, add it under **Settings → Environments → github-pages**.

## Development

```bash
npm ci                 # .npmrc sets legacy-peer-deps (works around an npm peer-resolution bug)
npm run dev            # http://localhost:5173/Map-App/
npm test               # unit tests: stay rules, tile math, sync engine, GPX/KML, sun/moon, stats, backup
npm run typecheck
npm run build && npm run e2e          # end-to-end in an emulated Pixel 7 (needs Playwright + Chromium)
E2E_EMAIL=… E2E_PASSWORD=… node scripts/e2e-account.cjs                 # accounts/sync/share links (live server)
E2E_EMAIL_A=… E2E_EMAIL_B=… E2E_PASSWORD=… npx vitest run tests/integration   # sync engine + privacy against the live server
```

- `npm run data` rebuilds the offline map data from pinned Natural Earth and us-atlas sources. The build fails if any place ID disappears, because saved places are keyed off those IDs.
- `npm run icons` and `node scripts/make-android-assets.cjs` re-render the app icons.

### Layout

| Path | What |
|---|---|
| `scripts/build-data.mjs` | Builds the offline map data |
| `src/map/` | MapLibre style, controller (taps, long-press, basemaps, capture), DB→map sync |
| `src/domain/` | Pure logic: stay rules, roll-ups, stats, sun & moon, dates, geo |
| `src/data/` | Data loading, reverse geocoding, search, weather, GPX/KML export, importer |
| `src/db/` | Dexie schema (one database per account), repository functions, backup |
| `src/sync/` | Sync engine (last write wins, tombstones, photos), Supabase backend, accounts, share links |
| `src/offline/` | Tile math, the `cache://` tile protocol (saved areas, works in the app too), area downloader |
| `src/share/` | Shareable image renderer |
| `src/ui/` | Preact screens, sheets, trips (planner, checklists, costs), account and share link UI, share viewer |
| `android/` | Capacitor Android project |
| `supabase/schema.sql` | Backend schema |

## Credits

- **Borders and places:** [Natural Earth](https://www.naturalearthdata.com/) (public domain)
- **US counties:** US Census Bureau via us-atlas
- **Street maps:** [OpenFreeMap](https://openfreemap.org), © OpenStreetMap contributors
- **Public lands:** Bureau of Land Management
- **Topo and US imagery:** USGS
- **World imagery:** Esri
- **Weather:** [Open-Meteo](https://open-meteo.com)
- **Time zones:** tz-lookup
- **Sun and moon:** SunCalc
- **Map engine:** MapLibre GL JS
- **Font:** Noto Sans (SIL OFL)

Stay-limit numbers are a planning aid, not legal advice. Always check the local field office's rules.
