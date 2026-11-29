// End-to-end check of the built app in an emulated Android phone (Pixel 7).
// Usage: npm run build && npm run e2e
// Uses the Playwright that ships with the dev environment (not a project dependency).
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/opt/node-tools/node_modules/playwright');
}
const { chromium, devices } = pw;

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'test-results');
const PORT = 4173;
const URL_BASE = `http://localhost:${PORT}/Map-App/`;
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? '✔' : '✘'} ${msg}`);
  if (!cond) failures++;
};

function startServer() {
  const proc = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'pipe', detached: true });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('preview server did not start')), 20000);
    const check = async () => {
      try {
        const r = await fetch(URL_BASE);
        if (r.ok) {
          clearTimeout(t);
          return resolve(proc);
        }
      } catch {}
      setTimeout(check, 300);
    };
    check();
  });
}
const stopServer = (proc) => {
  try {
    process.kill(-proc.pid, 'SIGTERM');
  } catch {}
};

async function waitMap(page) {
  await page.waitForFunction(() => window.__app && window.__app.map && window.__app.map.loaded(), null, { timeout: 30000 });
  // admin1/cities load on idle
  await page.waitForFunction(() => window.__app.ctl.dataVersion >= 2, null, { timeout: 30000 });
  await page.waitForTimeout(500);
}

/** Poll an async in-page value until it passes (page.waitForFunction does not await promises). */
async function waitFor(page, fn, test, timeout) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await page.evaluate(fn);
    if (test(v)) return v;
    if (Date.now() > end) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 1000));
  }
}

async function mapCenter(page) {
  const box = await page.locator('[data-testid=map]').boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function longPress(page, cdp, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}


/** A JPEG APP1 segment with just an EXIF "date taken" ("YYYY:MM:DD HH:MM:SS"). */
function exifSegment(date) {
  const t = Buffer.alloc(64);
  t.write('MM', 0, 'latin1');
  t.writeUInt16BE(42, 2);
  t.writeUInt32BE(8, 4);
  t.writeUInt16BE(1, 8); // IFD0: one entry, the Exif pointer
  t.writeUInt16BE(0x8769, 10), t.writeUInt16BE(4, 12), t.writeUInt32BE(1, 14), t.writeUInt32BE(26, 18), t.writeUInt32BE(0, 22);
  t.writeUInt16BE(1, 26); // Exif IFD: DateTimeOriginal
  t.writeUInt16BE(0x9003, 28), t.writeUInt16BE(2, 30), t.writeUInt32BE(20, 32), t.writeUInt32BE(44, 36), t.writeUInt32BE(0, 40);
  t.write(`${date}\0`, 44, 'latin1');
  const head = Buffer.from([0xff, 0xe1, 0, 0, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  head.writeUInt16BE(2 + 6 + t.length, 2);
  return Buffer.concat([head, t]);
}

/** Draw a test photo in the page and save it as a JPEG with an EXIF date. */
async function makeJpeg(page, name, exifDate) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 600;
    const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 800, 600);
    gr.addColorStop(0, '#e7962a');
    gr.addColorStop(1, '#2f5d50');
    g.fillStyle = gr;
    g.fillRect(0, 0, 800, 600);
    g.fillStyle = '#fff';
    g.font = 'bold 60px sans-serif';
    g.fillText('Roamlog test', 180, 320);
    return c.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  const raw = Buffer.from(b64, 'base64');
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.concat([raw.subarray(0, 2), exifSegment(exifDate), raw.subarray(2)]));
  return file;
}

(async () => {
  // Make sure there is a build to test.
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('Run `npm run build` first');
  let server = await startServer();
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'allow', permissions: ['geolocation'], geolocation: { latitude: 38.62, longitude: -109.68 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to fetch|ERR_|net::|404|429|AJAXError/.test(m.text()) && errors.push(m.text()));
  const cdp = await ctx.newCDPSession(page);

  try {
    // 1. Offline base map renders
    await page.goto(`${URL_BASE}?e2e=1#3/39/-98`);
    await waitMap(page);
    const countries = await page.evaluate(() => window.__app.map.querySourceFeatures('countries').length);
    ok(countries > 30, `offline base map renders countries (${countries} features in view)`);
    await page.screenshot({ path: `${OUT}/01-map.png` });

    // 2. Tap Utah in State mode and mark it visited
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-111.7, 39.3], zoom: 5.5 }));
    await page.waitForTimeout(800);
    await page.getByRole('radio', { name: 'State', exact: true }).click();
    let c = await mapCenter(page);
    await page.touchscreen.tap(c.x, c.y);
    await page.waitForSelector('[data-testid=place-sheet]', { timeout: 5000 });
    const title = await page.locator('[data-testid=place-sheet] h2').textContent();
    ok(title === 'Utah', `tapping the map opens the place sheet (${title})`);
    await page.click('[data-testid=status-visited]');
    await page.waitForTimeout(600);
    const st = await page.evaluate(() => window.__app.map.getFeatureState({ source: 'admin1', id: 'USA-3526' }));
    ok(st.s === 3, `Utah fill feature-state is Visited (s=${st.s})`);
    const mark = await page.evaluate(() => window.__app.db.marks.get('admin1:USA-3526'));
    ok(mark && mark.status === 'visited', 'Utah mark saved in IndexedDB');
    const usaImplied = await page.evaluate(() => window.__app.map.getFeatureState({ source: 'countries', id: 'USA' }));
    ok(usaImplied.i === 3, `United States lightly shaded from Utah (i=${usaImplied.i})`);
    await page.screenshot({ path: `${OUT}/02-place-sheet.png` });
    // Date ranges for a visit
    await page.fill('[data-testid=visit-from]', '2026-05-02');
    await page.fill('[data-testid=visit-to]', '2026-05-06');
    await page.click('[data-testid=add-visit]');
    await page.waitForTimeout(400);
    const utahVisits = await page.evaluate(async () => (await window.__app.db.marks.get('admin1:USA-3526')).visits);
    ok(utahVisits.some((v) => v.date === '2026-05-02' && v.end === '2026-05-06'), `visit saved as a date range (${JSON.stringify(utahVisits)})`);
    await page.click('[data-testid=place-sheet] [aria-label=Close]');

    // 2b. City names are easy to tap (the label, not only the tiny dot)
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-108.6, 39.1], zoom: 7.2 }));
    await page.evaluate(() => new Promise((r) => { window.__app.map.once('idle', r); setTimeout(r, 8000); }));
    const labelTap = await page.evaluate(() => {
      const map = window.__app.map;
      const ids = map.getStyle().layers.map((l) => l.id).filter((id) => id.startsWith('city-label-'));
      const r = document.querySelector('[data-testid=map]').getBoundingClientRect();
      for (const f of map.queryRenderedFeatures({ layers: ids })) {
        const p = map.project(f.geometry.coordinates);
        // Walk sideways from the dot to find a spot on the label's text, well away from the dot itself.
        for (const dx of [40, -40, 32, -32, 48, -48]) {
          const hit = map.queryRenderedFeatures([p.x + dx, p.y], { layers: ids }).find((g) => g.properties.id === f.properties.id);
          // Only a label you can actually see (not under the search bar or buttons).
          const top = document.elementFromPoint(r.left + p.x + dx, r.top + p.y);
          if (hit && top && top.tagName === 'CANVAS') return { name: f.properties.n, x: r.left + p.x + dx, y: r.top + p.y };
        }
      }
      return null;
    });
    if (labelTap) {
      await page.touchscreen.tap(labelTap.x, labelTap.y);
      await page.waitForSelector('[data-testid=place-sheet]', { timeout: 5000 }).catch(() => null);
      const got = await page.locator('[data-testid=place-sheet] h2').textContent().catch(() => '');
      ok(got === labelTap.name, `tapping a city's name opens it (${labelTap.name} → ${got})`);
      await page.click('[data-testid=place-sheet] [aria-label=Close]').catch(() => {});
    } else ok(false, 'found a city label to tap');

    // 3. Paint mode: tap Colorado
    await page.click('[data-testid=paint-mode]');
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-105.5, 39], zoom: 5.5 }));
    await page.waitForTimeout(800);
    c = await mapCenter(page);
    await page.touchscreen.tap(c.x, c.y);
    await page.waitForTimeout(600);
    const co = await page.evaluate(() => window.__app.db.marks.toArray());
    ok(co.some((m) => m.name === 'Colorado' && m.status === 'visited'), 'paint mode marks Colorado with one tap');
    await page.screenshot({ path: `${OUT}/03-paint.png` });
    await page.getByRole('button', { name: 'Done' }).click();

    // 4. Long-press drops an unnamed camp spot near Moab
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-109.68, 38.62], zoom: 11 }));
    await page.waitForTimeout(800);
    c = await mapCenter(page);
    await longPress(page, cdp, c.x, c.y);
    await page.waitForSelector('[data-testid=spot-form]', { timeout: 5000 });
    await page.waitForFunction(() => /UT/.test(document.querySelector('[data-testid=auto-label]')?.textContent ?? ''), null, { timeout: 8000 });
    const label = await page.locator('[data-testid=auto-label]').textContent();
    ok(/Moab/.test(label) && /UT/.test(label), `auto description for a spot with no name: "${label.trim()}"`);
    await page.screenshot({ path: `${OUT}/04-new-spot.png` });
    await page.click('[data-testid=save-spot]');
    await page.waitForSelector('[data-testid=spot-sheet]', { timeout: 5000 });
    ok((await page.evaluate(() => window.__app.db.spots.count())) === 1, 'camp spot saved');

    // 5. Check in -> stay tracker
    await page.click('[data-testid=check-in]');
    await page.waitForSelector('[data-testid=stay-banner]', { timeout: 5000 });
    const banner = await page.locator('[data-testid=stay-banner]').textContent();
    ok(/Night 1 of 14/.test(banner), `14-day tracker banner: "${banner.trim()}"`);
    await page.screenshot({ path: `${OUT}/05-spot-sheet.png` });

    // 5b. Photos at full quality with captions, suggestions from the dates you were there, dated notes
    const pad = (n) => String(n).padStart(2, '0');
    const now = new Date();
    const todayExif = `${now.getFullYear()}:${pad(now.getMonth() + 1)}:${pad(now.getDate())} 09:15:00`;
    const photo1 = await makeJpeg(page, 'camp-today.jpg', todayExif);
    await page.setInputFiles('[data-testid=spot-sheet] [data-testid=add-media]', photo1);
    await waitFor(page, () => window.__app.db.photos.count(), (n) => n === 1, 15000);
    const ph = await page.evaluate(async () => {
      const p = (await window.__app.db.photos.toArray())[0];
      return { size: p.original && p.original.size, thumb: !!p.thumb, w: p.w, h: p.h, takenAt: p.takenAt, spotId: p.spotId, where: p.origin && p.origin.where };
    });
    ok(ph.size === fs.statSync(photo1).size && ph.thumb && ph.w === 800 && ph.h === 600, `photo kept at full quality on the device (${ph.size} bytes, ${ph.w}×${ph.h}, ${ph.where})`);
    ok(new Date(ph.takenAt).getHours() === 9 && new Date(ph.takenAt).getMinutes() === 15, 'photo date read from EXIF');
    await page.locator('[data-testid=spot-sheet] .photo-grid .thumb').first().click();
    await page.waitForSelector('[data-testid=media-viewer] img', { timeout: 10000 });
    await page.fill('[data-testid=caption]', 'Morning light at camp');
    await page.screenshot({ path: `${OUT}/18-photo-viewer.png` });
    await page.click('[data-testid=media-viewer] [aria-label=Close]');
    await page.waitForTimeout(300);
    const cap = await page.evaluate(async () => (await window.__app.db.photos.toArray())[0].caption);
    ok(cap === 'Morning light at camp', `caption saved (${cap})`);
    // Web: pick from the gallery, the ones from these dates are preselected
    await page.click('[data-testid=spot-sheet] [data-testid=suggest-photos]');
    const photo2 = await makeJpeg(page, 'camp-today-2.jpg', todayExif.replace('09:15', '18:40'));
    const photoOld = await makeJpeg(page, 'old-trip.jpg', '2019:03:01 12:00:00');
    await page.setInputFiles('[data-testid=suggest-pick]', [photo2, photoOld]);
    await page.waitForSelector('[data-testid=suggest-add]');
    const sugg = await page.locator('[data-testid=suggest-panel]').textContent();
    ok(/1 of 2 were taken/.test(sugg), 'photo suggestions preselect the one taken while you were there');
    await page.screenshot({ path: `${OUT}/19-suggest.png` });
    await page.click('[data-testid=suggest-add]');
    await waitFor(page, () => window.__app.db.photos.count(), (n) => n === 2, 15000);
    ok(true, 'suggested photo added');
    // A note tied to the day
    await page.click('[data-testid=spot-sheet] [data-testid=add-note]');
    await page.fill('[data-testid=note-text]', 'Coyotes singing after sunset. Road in was rough but fine.');
    await page.click('[data-testid=save-note]');
    await waitFor(page, () => window.__app.db.entries.toArray(), (a) => a.length === 1, 5000);
    const note = (await page.evaluate(() => window.__app.db.entries.toArray()))[0];
    ok(note.spotId && note.start, `note saved for the day (${note.start})`);
    await page.locator('[data-testid=spot-sheet] [data-testid=media-gallery]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}/20-spot-photos-notes.png` });

    // 6. Data persists across reload
    await page.reload();
    await waitMap(page);
    await page.waitForTimeout(800);
    const after = await page.evaluate(async () => ({
      spots: await window.__app.db.spots.count(),
      utah: window.__app.map.getFeatureState({ source: 'admin1', id: 'USA-3526' }).s,
      spotFeatures: window.__app.map.querySourceFeatures('spots').length,
    }));
    ok(after.spots === 1 && after.utah === 3 && after.spotFeatures >= 1, `data persists after reload (${JSON.stringify(after)})`);

    // 6b. Timeline: where was I, when
    await page.click('[data-testid=tab-timeline]');
    await page.waitForSelector('[data-testid=timeline-screen]');
    await page.waitForTimeout(500);
    const tlText = await page.locator('[data-testid=timeline-screen]').textContent();
    const tlCount = await page.locator('[data-testid=timeline-item]').count();
    ok(tlCount >= 3 && /Utah/.test(tlText) && /Coyotes singing/.test(tlText) && /night/.test(tlText), `timeline lists stays, visits and notes (${tlCount} items)`);
    ok((await page.locator('[data-testid=timeline-screen] .tl-photos .thumb').count()) === 2, 'timeline shows the photos from the stay');
    await page.screenshot({ path: `${OUT}/21-timeline.png` });
    await page.click('[data-testid=period-custom]');
    await page.fill('[data-testid=period-from]', '2026-05-01');
    await page.fill('[data-testid=period-to]', '2026-05-31');
    await page.click('[data-testid=period-apply]');
    await page.waitForTimeout(300);
    const may = await page.locator('[data-testid=timeline-summary]').textContent();
    const mayItems = await page.locator('[data-testid=timeline-item]').count();
    ok(/5 days/.test(may) && mayItems === 1, `pull out a period: May 2026 (${may.trim()})`);
    await page.locator('.period-chips .chip', { hasText: 'All time' }).click();
    await page.click('[data-testid=timeline-map]');
    await page.waitForSelector('[data-testid=timeline-chip]');
    await page.waitForTimeout(900);
    const tlFeatures = await page.evaluate(async () => {
      const src = window.__app.map.getSource('timeline');
      const data = src.getData ? await src.getData() : src.serialize().data;
      return data.features.length;
    });
    ok(tlFeatures >= 2, `"where I went" route drawn on the map (${tlFeatures} features)`);
    await page.screenshot({ path: `${OUT}/22-timeline-map.png` });
    await page.click('[data-testid=timeline-chip] [aria-label="Hide the timeline route"]');
    await page.click('[data-testid=tab-timeline]');
    await page.click('[data-testid=timeline-image]');
    await page.waitForSelector('[data-testid=share-image] .share-preview img', { timeout: 30000 });
    const tlImg = await page.evaluate(() => {
      const i = document.querySelector('[data-testid=share-image] .share-preview img');
      return [i.naturalWidth, i.naturalHeight];
    });
    ok(tlImg[0] === 1080 && tlImg[1] === 1920, `timeline share image rendered (${tlImg.join('×')})`);
    await page.screenshot({ path: `${OUT}/23-timeline-image.png` });
    await page.click('[data-testid=share-image] [aria-label=Close]');

    // 7. Stats, trips, layers, more screens
    await page.click('[data-testid=tab-stats]');
    await page.waitForSelector('[data-testid=stats-screen] .card');
    const statsText = await page.locator('[data-testid=stats-screen]').textContent();
    ok(/US states/.test(statsText), 'stats screen renders');
    await page.screenshot({ path: `${OUT}/06-stats.png` });
    // Share image from Stats
    await page.click('[data-testid=share-image-btn]');
    await page.waitForSelector('[data-testid=share-image] .share-preview img', { timeout: 30000 });
    const imgW = await page.evaluate(() => document.querySelector('[data-testid=share-image] .share-preview img').naturalWidth);
    ok(imgW === 1080, `shareable image rendered (${imgW}px wide)`);
    await page.screenshot({ path: `${OUT}/13-share-image.png` });
    await page.click('[data-testid=share-image] [aria-label=Close]');

    // Trips: create, plan, checklist, costs
    await page.click('[data-testid=tab-trips]');
    await page.click('[data-testid=new-trip]');
    await page.fill('[data-testid=trip-name]', 'Canyon country');
    await page.click('[data-testid=save-trip]');
    await page.waitForSelector('[data-testid=trip-detail]');
    const tl = await page.locator('[data-testid=trip-detail]').textContent();
    ok(/Canyon country/.test(tl) && /night/.test(tl), 'trip created and shows timeline');
    await page.screenshot({ path: `${OUT}/07-trip.png` });
    await page.click('[data-testid=trip-tab-plan]');
    await page.click('[data-testid=add-day]');
    await page.locator('[data-testid=add-stop]').first().click();
    await page.locator('.stop-picker .chip', { hasText: 'My spots' }).click();
    await page.locator('.stop-picker .results button').first().click();
    await page.waitForTimeout(400);
    const planStops = await page.evaluate(async () => (await window.__app.db.trips.toArray())[0].plan.flatMap((d) => d.stops).length);
    ok(planStops === 1, `trip planner adds a stop (${planStops})`);
    await page.click('[data-testid=trip-tab-lists]');
    await page.selectOption('[data-testid=trip-checklists] select', { index: 1 });
    await page.click('[data-testid=use-template]');
    await page.waitForSelector('[data-testid=checklist] .check-items li');
    const items = await page.locator('[data-testid=checklist] .check-items li').count();
    ok(items >= 10, `packing list from template (${items} items)`);
    await page.click('[data-testid=trip-tab-costs]');
    await page.fill('[data-testid=expense-amount]', '42.50');
    await page.click('[data-testid=add-expense]');
    await page.waitForSelector('[data-testid=trip-expenses] .big-number');
    const total = await page.locator('[data-testid=trip-expenses] .big-number').textContent();
    ok(/42\.50/.test(total), `trip costs total (${total})`);
    await page.screenshot({ path: `${OUT}/14-trip-costs.png` });

    // More: export GPX, import GPX (one new + one duplicate)
    await page.click('[data-testid=tab-more]');
    await page.waitForSelector('[data-testid=more-screen]');
    await page.screenshot({ path: `${OUT}/08-more.png` });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), page.click('[data-testid=export-gpx]')]);
    const gpxText = fs.readFileSync(await dl.path(), 'utf8');
    ok(/<wpt lat="38\.6/.test(gpxText) && /<sym>Campground<\/sym>/.test(gpxText), `GPX export has the camp spot (${dl.suggestedFilename()})`);
    const fixture = path.join(OUT, 'import-fixture.gpx');
    fs.writeFileSync(
      fixture,
      `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="38.62" lon="-109.68"><name>Duplicate</name></wpt><wpt lat="37.2702" lon="-112.9471"><name>Wild camping near Zion</name><desc>BLM, quiet</desc><type>Wild Camping</type></wpt></gpx>`,
    );
    await page.setInputFiles('[data-testid=import-file]', fixture);
    await page.waitForSelector('[data-testid=import-preview]');
    const prev = await page.locator('[data-testid=import-preview]').textContent();
    ok(/1\s*new spot/.test(prev) && /1 already/.test(prev), 'import preview finds 1 new spot and skips the duplicate');
    await page.click('[data-testid=do-import]');
    await waitFor(page, () => window.__app.db.spots.count(), (n) => n === 2, 10000);
    const imported = await page.evaluate(async () => (await window.__app.db.spots.toArray()).find((s) => s.name === 'Wild camping near Zion'));
    ok(imported && imported.kind === 'dispersed' && imported.landManager === 'BLM' && /UT/.test(imported.autoLabel), `imported spot classified (${imported?.kind}, ${imported?.landManager}, "${imported?.autoLabel}")`);

    await page.click('[data-testid=tab-map]');
    await page.click('[data-testid=open-layers]');
    await page.waitForSelector('[data-testid=layers-sheet]');
    await page.screenshot({ path: `${OUT}/09-layers.png` });
    await page.click('[data-testid=layers-sheet] [aria-label=Close]');

    // Spot sheet: sun & weather cards
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-109.68, 38.62], zoom: 12 }));
    await page.waitForTimeout(800);
    const sp = await page.evaluate(() => {
      const p = window.__app.map.project([-109.68, 38.62]);
      const r = document.querySelector('[data-testid=map]').getBoundingClientRect();
      return { x: r.left + p.x, y: r.top + p.y };
    });
    await page.touchscreen.tap(sp.x, sp.y);
    await page.waitForSelector('[data-testid=spot-sheet] [data-testid=sun-card]', { timeout: 5000 });
    const sun = await page.locator('[data-testid=sun-card]').textContent();
    ok(/Sunrise/.test(sun) && /lit/.test(sun), 'spot shows sunrise/sunset and moon');
    ok(await page.locator('[data-testid=weather-card]').count() === 1, 'spot shows the weather card');
    await page.locator('[data-testid=spot-sheet] .sheet-body').evaluate((el) => (el.scrollTop = 600));
    await page.screenshot({ path: `${OUT}/15-spot-sun.png` });
    await page.click('[data-testid=spot-sheet] [aria-label=Close]');

    // 8. Search works offline
    await page.click('[data-testid=open-search]');
    await page.fill('[data-testid=search-sheet] input', 'zion');
    await page.waitForSelector('.results li', { timeout: 10000 });
    const first = await page.locator('.results li').first().textContent();
    ok(/Zion National Park/.test(first), `offline search finds "${first}"`);
    await page.click('[data-testid=search-sheet] [aria-label=Close]');

    // 8b. Online maps: streets + BLM public lands render real tiles, and fills survive switching
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-109.75, 38.6], zoom: 10 }));
    await page.click('[data-testid=open-layers]');
    for (const name of ['Topo (US)', 'Satellite (world)', 'Streets']) {
      await page.locator('.radio', { hasText: name }).click();
      await page.waitForTimeout(700);
    }
    await page.locator('[data-testid=layers-sheet] .toggle', { hasText: 'Public lands' }).click();
    await page.click('[data-testid=layers-sheet] [aria-label=Close]');
    await page.evaluate(() => new Promise((r) => { window.__app.map.once('idle', r); setTimeout(r, 15000); }));
    const online = await page.evaluate(() => ({
      layers: window.__app.map.getStyle().layers.map((l) => l.id),
      roads: window.__app.map.querySourceFeatures('bm-openmaptiles', { sourceLayer: 'transportation' }).length,
      blm: window.__app.map.isSourceLoaded('ov-blm'),
    }));
    ok(online.layers.includes('ov-blm') && online.layers.some((l) => l.startsWith('bm-')), 'streets basemap and BLM overlay layers added');
    ok(online.roads > 0, `street map tiles loaded (${online.roads} road features)`);
    ok(online.blm, 'BLM public-lands tiles loaded');
    const utahAfterSwap = await page.evaluate(() => window.__app.map.getFeatureState({ source: 'admin1', id: 'USA-3526' }).s);
    ok(utahAfterSwap === 3, 'fills survive basemap switching');
    await page.screenshot({ path: `${OUT}/11-streets-blm.png` });

    // 8c. Save the area for offline and wait for the download
    await page.click('[data-testid=open-layers]');
    await page.getByRole('button', { name: 'Save an area for offline' }).click();
    await page.waitForSelector('[data-testid=save-area-sheet]');
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-109.75, 38.6], zoom: 11 }));
    await page.waitForTimeout(800);
    const est = await page.locator('.save-summary').textContent();
    ok(/tiles/.test(est), `area estimate shown: "${est.trim()}"`);
    await page.screenshot({ path: `${OUT}/12-save-area.png` });
    await page.click('[data-testid=start-download]');
    await waitFor(page, () => window.__app.db.areas.toArray(), (a) => a.length === 1 && a[0].status !== 'downloading', 180000);
    const areaRow = (await page.evaluate(() => window.__app.db.areas.toArray()))[0];
    ok(areaRow.status === 'complete' && areaRow.done === areaRow.tileCount, `offline area downloaded (${areaRow.done}/${areaRow.tileCount} tiles, ${(areaRow.bytes / 1e6).toFixed(1)} MB, ${areaRow.status})`);

    // 9. Offline: service worker serves the app with no network, then with no server at all
    await page.waitForFunction(() => navigator.serviceWorker.controller || null, null, { timeout: 15000 }).catch(async () => {
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller || null, null, { timeout: 15000 });
    });
    const cacheNames = await page.evaluate(() => caches.keys());
    ok(cacheNames.some((n) => n.includes('precache')), `precache present (${cacheNames.join(', ')})`);
    await ctx.setOffline(true);
    await page.reload();
    await waitMap(page);
    const offlineCountries = await page.evaluate(() => window.__app.map.querySourceFeatures('countries').length);
    ok(offlineCountries > 0, 'app + bundled map load in airplane mode');
    // Saved street + public-land tiles render with no connection (basemap setting persisted as Streets).
    await page.evaluate(() => window.__app.map.jumpTo({ center: [-109.75, 38.6], zoom: 11.5 }));
    await page.evaluate(() => new Promise((r) => { window.__app.map.once('idle', r); setTimeout(r, 15000); }));
    const offlineRoads = await page.evaluate(() => window.__app.map.querySourceFeatures('bm-openmaptiles', { sourceLayer: 'transportation' }).length);
    ok(offlineRoads > 0, `saved street map works in airplane mode (${offlineRoads} road features)`);
    await page.screenshot({ path: `${OUT}/16-offline-saved-area.png` });
    stopServer(server);
    server = null;
    await new Promise((r) => setTimeout(r, 500));
    const p2 = await ctx.newPage();
    await p2.goto(`${URL_BASE}?e2e=1#6/38.6/-109.6`);
    await waitMap(p2);
    const s2 = await p2.evaluate(() => window.__app.db.spots.count());
    ok(s2 === 2, 'app opens from cache with the server stopped, data intact');
    await p2.screenshot({ path: `${OUT}/10-offline.png` });
    await ctx.setOffline(false);

    // 10. Installable
    const inst = await cdp.send('Page.getInstallabilityErrors').catch(() => ({ installabilityErrors: ['cdp failed'] }));
    ok(inst.installabilityErrors.length === 0, `installable as an app (${JSON.stringify(inst.installabilityErrors)})`);

    ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);

    // Computer layout
    server = await startServer();
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const dp = await desk.newPage();
    await dp.goto(`${URL_BASE}?e2e=1#4/39/-100`);
    await waitMap(dp);
    await dp.click('[data-testid=tab-stats]');
    await dp.waitForSelector('[data-testid=stats-screen] .card');
    const mapVisible = await dp.evaluate(() => getComputedStyle(document.querySelector('.map-wrap')).visibility === 'visible');
    ok(mapVisible, 'computer layout keeps the map visible next to the Stats panel');
    await dp.screenshot({ path: `${OUT}/17-desktop.png` });
    await desk.close();
  } catch (e) {
    failures++;
    console.error('✘ e2e crashed:', e);
    await page.screenshot({ path: `${OUT}/crash.png` }).catch(() => {});
  } finally {
    await browser.close();
    if (server) stopServer(server);
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll e2e checks passed');
  process.exit(failures ? 1 : 0);
})();
