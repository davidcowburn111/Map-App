// End-to-end test of accounts + sync + share links against the real Supabase project.
// Needs a confirmed test account:  E2E_EMAIL=… E2E_PASSWORD=… node scripts/e2e-account.cjs   (after `npm run build`)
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
const PORT = 4174;
const BASE = `http://localhost:${PORT}/Map-App/`;
const { E2E_EMAIL, E2E_PASSWORD } = process.env;
if (!E2E_EMAIL || !E2E_PASSWORD) {
  console.log('Set E2E_EMAIL and E2E_PASSWORD to run the account tests.');
  process.exit(0);
}
fs.mkdirSync(OUT, { recursive: true });

let failures = 0;
const ok = (c, m) => {
  console.log(`${c ? '✔' : '✘'} ${m}`);
  if (!c) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(page, fn, test, timeout, arg) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await page.evaluate(fn, arg);
    if (test(v)) return v;
    if (Date.now() > end) return v;
    await sleep(1000);
  }
}

(async () => {
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) break;
    } catch {}
    await sleep(300);
  }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const mk = async () => {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    page.on('dialog', (d) => d.accept());
    await page.goto(`${BASE}?e2e=1#5/39/-110`);
    await page.waitForFunction(() => window.__app && window.__app.map.loaded(), null, { timeout: 30000 });
    return { ctx, page };
  };
  const signIn = async (page) => {
    await page.click('[data-testid=tab-more]');
    await page.fill('[data-testid=auth-email]', E2E_EMAIL);
    await page.fill('[data-testid=auth-password]', E2E_PASSWORD);
    await page.click('[data-testid=auth-submit]');
    await page.waitForSelector('[data-testid=sync-status]', { timeout: 20000 });
  };

  try {
    // Phone: has guest data before signing in → it is offered and merged into the account.
    const phone = await mk();
    await phone.page.evaluate(() =>
      window.__app.db.marks.put({ key: 'admin1:USA-3526', layer: 'admin1', placeId: 'USA-3526', name: 'Utah', status: 'visited', visits: [], tripIds: [], notes: '', createdAt: Date.now(), updatedAt: Date.now() }),
    );
    await signIn(phone.page);
    ok(true, 'phone signed in');
    const phoneDb = await phone.page.evaluate(() => window.__app.db.name);
    ok(/^roamlog-u-/.test(phoneDb), `phone switched to the account's database (${phoneDb})`);
    const merged = await waitFor(phone.page, () => window.__app.db.marks.get('admin1:USA-3526'), (m) => !!m, 10000);
    ok(!!merged, 'guest data was moved into the account');
    await phone.page.screenshot({ path: `${OUT}/20-account.png` });

    // Phone adds a camp spot.
    const spotName = `Sync test ${Date.now()}`;
    await phone.page.evaluate(async (name) => {
      const t = Date.now();
      await window.__app.db.spots.put({
        id: `e2e-${t}`, lat: 38.61, lng: -109.7, name, autoLabel: 'near Moab', geo: { countryId: 'USA', admin1Id: 'USA-3526' }, kind: 'dispersed', status: 'stayed',
        landManager: 'BLM', access: 'unknown', signal: [], water: false, shade: 0, level: 1, tags: [], notes: '', photoIds: [], createdAt: t, updatedAt: t,
      });
    }, spotName);
    await phone.page.click('[data-testid=sync-now]');
    const st = await waitFor(phone.page, () => document.querySelector('[data-testid=sync-status]')?.textContent ?? '', (t) => /Synced/.test(t), 20000);
    ok(/Synced/.test(st), `phone synced ("${st.trim()}")`);

    // Laptop signs in to the same account and receives everything.
    const laptop = await mk();
    await signIn(laptop.page);
    const got = await waitFor(laptop.page, (name) => window.__app.db.spots.toArray().then((s) => s.some((x) => x.name === name)), (v) => v, 30000, spotName);
    ok(got, 'laptop received the spot from the phone');
    const utah = await waitFor(laptop.page, () => window.__app.db.marks.get('admin1:USA-3526'), (m) => !!m, 15000);
    ok(utah?.status === 'visited', 'laptop received the visited state');

    // Live update: laptop edits, phone gets it without pressing anything (realtime).
    await laptop.page.evaluate(async () => {
      const m = await window.__app.db.marks.get('admin1:USA-3526');
      await window.__app.db.marks.put({ ...m, status: 'lived', updatedAt: Date.now() });
    });
    const live = await waitFor(phone.page, () => window.__app.db.marks.get('admin1:USA-3526').then((m) => m?.status), (s) => s === 'lived', 40000);
    ok(live === 'lived', `phone got the laptop's change automatically (${live})`);

    // Share link for the whole map, opened by someone who is not signed in.
    await phone.page.click('[data-testid=tab-stats]');
    await phone.page.click('[data-testid=share-link-map]');
    const link = await waitFor(phone.page, () => navigator.clipboard.readText().catch(() => ''), (t) => /share=/.test(t), 20000);
    ok(/\?share=[A-Za-z0-9]{12,}/.test(link), `share link created (${link.replace(/share=.*/, 'share=…')})`);
    const viewerCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const viewer = await viewerCtx.newPage();
    const id = /share=([A-Za-z0-9]+)/.exec(link)?.[1];
    await viewer.goto(`${BASE}?share=${id}`);
    await viewer.waitForSelector('[data-testid=share-viewer] .viewer-stats', { timeout: 30000 });
    const vt = await viewer.locator('[data-testid=share-viewer]').textContent();
    ok(/travel map/i.test(vt) && /US states?/.test(vt), 'share link opens a read-only map for anyone');
    await viewer.waitForTimeout(3000);
    await viewer.screenshot({ path: `${OUT}/21-share-viewer.png` });

    // Timeline in a map link: anyone can pick dates, and the list + route follow.
    await phone.page.evaluate(async () => {
      const db = window.__app.db;
      const t = Date.now();
      await db.spots.put({ id: 'e2e-tl-a', lat: 37.06, lng: -111.36, name: 'Alstrom Point', autoLabel: 'near Big Water', geo: { countryId: 'USA', admin1Id: 'USA-3526' }, kind: 'dispersed', status: 'stayed', landManager: 'BLM', access: '4x4', signal: [], water: false, shade: 0, level: 2, tags: [], notes: '', photoIds: [], createdAt: t, updatedAt: t });
      await db.spots.put({ id: 'e2e-tl-secret', lat: 38.2, lng: -110.7, name: 'My secret spot', autoLabel: 'near Hanksville', geo: {}, kind: 'dispersed', status: 'stayed', landManager: 'BLM', access: '4x4', signal: [], water: false, shade: 0, level: 2, tags: [], notes: '', photoIds: [], secret: true, createdAt: t, updatedAt: t });
      await db.stays.put({ id: 'e2e-st-a', spotId: 'e2e-tl-a', arrive: '2025-09-10', depart: '2025-09-13', createdAt: t, updatedAt: t });
      await db.stays.put({ id: 'e2e-st-s', spotId: 'e2e-tl-secret', arrive: '2025-09-13', depart: '2025-09-14', createdAt: t, updatedAt: t });
      const m = await db.marks.get('admin1:USA-3526');
      await db.marks.put({ ...m, visits: [{ date: '2026-05-02', end: '2026-05-06' }], updatedAt: t });
      await db.entries.put({ id: 'e2e-note', start: '2025-09-11', text: 'Lake Powell glowing at dusk', spotId: 'e2e-tl-a', createdAt: t, updatedAt: t });
    });
    await phone.page.click('[data-testid=tab-more]');
    await phone.page.locator('[data-testid=share-notes]').uncheck({ force: true });
    await phone.page.click('[data-testid=sync-now]');
    await waitFor(phone.page, () => document.querySelector('[data-testid=sync-status]')?.textContent ?? '', (t) => /Synced/.test(t), 20000);
    await phone.page.click('[data-testid=tab-stats]');
    await phone.page.click('[data-testid=share-link-map]');
    await sleep(1500);
    await viewer.reload();
    await viewer.waitForSelector('[data-testid=viewer-timeline]', { timeout: 30000 });
    const allItems = await viewer.locator('[data-testid=viewer-item]').count();
    const vtl = await viewer.locator('[data-testid=viewer-timeline]').textContent();
    ok(allItems >= 2 && /Alstrom Point/.test(vtl) && /Utah/.test(vtl), `map link includes the timeline (${allItems} items)`);
    ok(!/secret/i.test(vtl) && !/Lake Powell/.test(vtl), 'secret spots and notes stay out of shared timelines');
    await viewer.locator('[data-testid=viewer-timeline] .chip', { hasText: '2025' }).click();
    await sleep(800);
    const y2025 = await viewer.locator('[data-testid=viewer-item]').allTextContents();
    ok(y2025.length === 1 && /Alstrom/.test(y2025[0]), `viewer picks a year: 2025 → ${y2025.length} item`);
    await viewer.click('[data-testid=viewer-custom]');
    await viewer.fill('[data-testid=viewer-from]', '2026-05-01');
    await viewer.fill('[data-testid=viewer-to]', '2026-05-03');
    await viewer.click('[data-testid=viewer-apply]');
    await sleep(800);
    const custom = await viewer.locator('[data-testid=viewer-item]').allTextContents();
    ok(custom.length === 1 && /Utah/.test(custom[0]), 'viewer picks any dates (May 1–3, 2026 → the Utah visit)');
    await viewer.screenshot({ path: `${OUT}/24-viewer-timeline.png` });

    // A link for just one period (with notes allowed).
    await phone.page.click('[data-testid=tab-more]');
    await phone.page.locator('[data-testid=share-notes]').check({ force: true });
    await phone.page.click('[data-testid=tab-timeline]');
    await phone.page.locator('.period-chips .chip', { hasText: '2025' }).click();
    await phone.page.evaluate(() => navigator.clipboard.writeText(''));
    await phone.page.click('[data-testid=share-link-period]');
    const plink = await waitFor(phone.page, () => navigator.clipboard.readText().catch(() => ''), (t) => /share=/.test(t), 20000);
    const pid = /share=([A-Za-z0-9]+)/.exec(plink)?.[1];
    ok(pid && pid !== id, 'timeline link for 2025 created');
    const pv = await viewerCtx.newPage();
    await pv.goto(`${BASE}?share=${pid}`);
    await pv.waitForSelector('[data-testid=viewer-timeline]', { timeout: 30000 });
    const pText = await pv.locator('[data-testid=share-viewer]').textContent();
    ok(/2025/.test(pText) && /Alstrom Point/.test(pText) && /Lake Powell glowing/.test(pText) && !/Utah/.test(pText), 'period link shows only 2025, with notes when allowed');
    const route = await waitFor(pv, () => {
      const s = window.__viewer && window.__viewer.map.getSource('timeline');
      return s && s.getData ? s.getData().then((d) => d.features.length) : 0;
    }, (n) => n >= 1, 15000);
    ok(route >= 1, `period link draws its route (${route} features)`);
    await pv.waitForTimeout(2000);
    await pv.screenshot({ path: `${OUT}/25-period-link.png` });

    // Own-storage connections: secrets never reach the browser.
    const storage = await phone.page.evaluate(async () => {
      const token = JSON.parse(localStorage.getItem('roamlog-auth')).access_token;
      const base = 'https://mnyyixprcboanzqaltgn.supabase.co/functions/v1/storage-auth';
      const apikey = 'sb_publishable_RBRunuBiYJmzWHufaoFcBg_e9HOfMt2';
      const h = { apikey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const post = async (route, body, auth = true) => {
        const r = await fetch(`${base}${route}`, { method: 'POST', headers: auth ? h : { apikey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { status: r.status, body: await r.json().catch(() => ({})) };
      };
      const providers = await (await fetch(`${base}/providers`, { headers: { apikey } })).json();
      const anon = await post('/begin', { provider: 'dropbox', returnUrl: location.origin + '/Map-App/' }, false);
      const badReturn = await post('/begin', { provider: 'dropbox', returnUrl: 'https://evil.example/' });
      const notConnected = await post('/token', { provider: 'onedrive' });
      const httpOnly = await post('/webdav', { url: 'http://example.com/dav', username: 'a', password: 'b' });
      const privateAddr = await post('/webdav', { url: 'https://192.168.1.10/remote.php/dav', username: 'a', password: 'b' });
      return { providers, anon, badReturn, notConnected, httpOnly, privateAddr };
    });
    ok(storage.providers.providers.includes('webdav'), `storage function lists providers (${storage.providers.providers.join(', ')})`);
    ok(storage.anon.status === 401, 'connecting storage needs a signed-in account');
    ok(storage.badReturn.status === 400 && /return address/.test(storage.badReturn.body.error), `storage sign-in refuses unknown return addresses (${storage.badReturn.body.error})`);
    ok(storage.notConnected.status === 404, 'no token for a service that is not connected');
    ok(storage.httpOnly.status === 400 && /https/.test(storage.httpOnly.body.error), 'WebDAV must use https');
    ok(storage.privateAddr.status === 400 && /public/.test(storage.privateAddr.body.error), 'WebDAV refuses private network addresses');

    // Sign out on the laptop and remove its local copy.
    await laptop.page.click('[data-testid=tab-more]');
    await laptop.page.getByRole('button', { name: 'Sign out' }).click();
    await laptop.page.waitForSelector('[data-testid=auth-submit]', { timeout: 15000 });
    const after = await laptop.page.evaluate(async () => ({ name: window.__app.db.name, spots: await window.__app.db.spots.count() }));
    ok(after.name === 'roamlog' && after.spots === 0, 'signing out returns to an empty guest map on that device');
  } catch (e) {
    failures++;
    console.error('✘ crashed:', e);
  } finally {
    await browser.close();
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {}
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll account checks passed');
  process.exit(failures ? 1 : 0);
})();
