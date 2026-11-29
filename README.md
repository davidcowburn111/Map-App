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
| **Android phone** | Download **[roamlog.apk](https://github.com/davidcowburn111/Map-App/releases/latest/download/roamlog.apk)**, open it, and allow installing from your browser if Android asks. After that the app **updates itself**. Occasionally it shows a banner asking you to install a new version; that installs over the old one and keeps your data. |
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
- Record land manager, road access, rig length, cell signal per carrier, water, shade, rating, tags and notes.
- **Secret** spots never appear in share links or shared images.
- **Navigate** opens Google Maps at the exact coordinates.

**Photos & videos at full quality**
- Add photos and videos to any camp spot or place, each with its own caption. Originals are never shrunk.
- **Suggest:** in the Android app, Roamlog looks in your phone's gallery for photos and videos taken on the days you were there and preselects them. Nothing is copied: they stay in your gallery. On a computer, pick a batch of files and the ones taken on those dates are selected for you (from the photo's EXIF date).
- **Stored where you choose, never on Roamlog's server:** on the device, in a folder on your computer (Chrome/Edge), and in your **own** cloud: Google Photos, Google Drive, Dropbox, OneDrive, or your own Nextcloud/Synology/WebDAV server. Connect once in More → Photos & videos and every new photo uploads by itself, from every device signed in to your account. You can then let the app drop its local copies to save space.
- Apple iCloud can't be used: Apple offers no way for Android or web apps to save to iCloud.

**Notes tied to the time you were there:** write dated notes (one day or a range, optionally a time) on a spot, a place or a trip. Each note can have its own photos.

**Timeline: where you were, when**
- Visits to places take **date ranges** (e.g. Utah, May 2–6). Together with camp stays, notes and photos they build one timeline.
- Pick **all time, this year, last year, the last 30 days, a trip, or any dates**, or ask "where was I on…?".
- Show the route on the map, export it as GPX, make a **timeline image** (a 1080×1920 picture with the numbered route, totals, the list and up to four photos), or share a **timeline link**.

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

**Shareable images:** a 1080×1350 picture of your filled-in map (world, USA, the current view, or one trip) with your stats, or the 1080×1920 timeline picture above.

**Accounts and sync**
- Sign up with email and password. Each account has its own data.
- Places, spots, trips, notes, lists, costs and photo details (captions, dates, where each file is) sync between all your devices: changes appear on your other devices within seconds when online, and changes made offline sync later. Photo and video files themselves go to your own storage, not to the sync server.
- On a shared device, each person signs in to their own account.

**Share links:** send a read-only web link to your whole map, one trip, or your timeline for a period (say, "2025"). Whoever opens it can pick any dates on the timeline and the list and route on the map follow. Links stay up to date as you sync, never include secret spots or photos, include notes only if you allow it, and can be turned off at any time.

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

## Photo storage: connecting people's own clouds

Roamlog never stores photos or videos in Supabase. Each person keeps them on their device and, if they like, in their own cloud account. The **storage-auth** Edge Function ([`supabase/functions/storage-auth`](supabase/functions/storage-auth/index.ts)) handles the one-time "Connect" sign-in and keeps each person's long-lived login on the server. The app then gets a short-lived access token whenever it needs one, on any of that person's devices, and uploads straight to their cloud.

**Your own server (WebDAV)** works right away. Each of the other services needs a free developer app that you, as the owner of Roamlog, register once. Until a service is registered, its Connect button says "Not set up yet". It turns on by itself after you add the keys; no app update is needed.

Every service asks for the same **redirect URL**:

```
https://mnyyixprcboanzqaltgn.supabase.co/functions/v1/storage-auth/callback
```

The keys go in **Supabase dashboard → Edge Functions → Secrets** (project `mnyyixprcboanzqaltgn`).

### Google Photos and Google Drive (one Google app covers both)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project called "Roamlog".
2. **APIs & Services → Library:** enable **Google Drive API** and **Photos Library API**.
3. **Google Auth Platform → Branding / Audience:** app name Roamlog, user type **External**. Under **Data access**, add the scopes `.../auth/drive.file`, `.../auth/photoslibrary.appendonly`, `.../auth/photoslibrary.readonly.appcreateddata` and `.../auth/photoslibrary.edit.appcreateddata`.
4. **Clients → Create client → Web application.** Add the redirect URL above under **Authorized redirect URIs**.
5. Add secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. **Publish the app** (Audience → Publish app). While it is in *Testing*, only test users you add can connect, and Google makes them reconnect every 7 days. Google Drive (`drive.file`) needs no review. Google Photos scopes need Google's verification before people outside your test-user list can use them; until then, Google Drive is the better choice for other people.

Roamlog only sees photos it uploaded itself: it creates a "Roamlog" album in Google Photos or a "Roamlog" folder in Drive.

### Dropbox

1. At [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps), choose **Create app → Scoped access → App folder**, named "Roamlog".
2. **Permissions:** tick `files.content.write`, `files.content.read`, `files.metadata.read` and `account_info.read`, then **Submit**.
3. **Settings → OAuth 2 → Redirect URIs:** add the redirect URL above.
4. Add secrets `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET`.
5. A new Dropbox app can be connected by up to 500 people. Click **Apply for production** when you need more.

Files go into each person's **Apps/Roamlog** folder.

### Microsoft OneDrive

1. In the [Azure portal](https://portal.azure.com/), open **Microsoft Entra ID → App registrations → New registration**. Name it "Roamlog", choose **Accounts in any organizational directory and personal Microsoft accounts**, and set **Redirect URI → Web** to the URL above.
2. **Certificates & secrets → New client secret.** Copy the *value*. It expires (24 months at most), so put a reminder in your calendar to make a new one.
3. **API permissions → Microsoft Graph → Delegated:** add `Files.ReadWrite.AppFolder`, `offline_access`, `openid`, `email` and `User.Read`.
4. Add secrets `MICROSOFT_CLIENT_ID` (the *Application (client) ID*) and `MICROSOFT_CLIENT_SECRET`.

Files go into each person's **Apps/Roamlog** folder in OneDrive.

## Android app

- The APK is a [Capacitor](https://capacitorjs.com) wrapper around the same web app, with all map data bundled inside so it works offline from the very first launch.
- The **Android app (APK)** workflow builds a signed APK on every push and publishes it as the latest GitHub Release.

**Automatic updates.** Pushing to the repo is all it takes to update everyone:
- **Website and installed web app:** the new version downloads in the background and switches over when the app is opened or next goes to the background. It never switches while an offline map is downloading or a form is open.
- **Android app, most changes:** the **Deploy to GitHub Pages** workflow also publishes the app's web code under `app-update/` with a list of files and checksums ([`scripts/app-update.mjs`](scripts/app-update.mjs)). The app ([`src/native.ts`](src/native.ts), using [Capacitor Updater](https://github.com/Cap-go/capacitor-updater) in self-hosted mode) checks when it starts, when it comes back to the screen, and hourly. It downloads only the files that changed and switches to them when that can't interrupt anything. If a new version fails to start, it rolls back on its own. No data is sent to Capgo's servers.
- **Android app, when the Android side changed** (Android code, Capacitor config or native plugins; fingerprinted by [`scripts/native-hash.mjs`](scripts/native-hash.mjs)): web updates pause for that phone, and a banner offers the new APK once it's published. Android always needs one tap to install an APK.
- Builds made on your own computer never update themselves.
- A small built-in plugin (`PhotoLibraryPlugin.java`) reads the phone's gallery by date so the app can suggest photos from when you were somewhere. Android asks for photo access the first time; choosing "selected photos only" also works.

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
| `src/sync/` | Sync engine (last write wins, tombstones), Supabase backend, accounts, share links |
| `src/media/` | Photos & videos: reading dates, thumbnails, device/folder storage, cloud providers, background uploads |
| `src/domain/timeline.ts` | Builds the "where was I, when" timeline (pure, unit tested) |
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
