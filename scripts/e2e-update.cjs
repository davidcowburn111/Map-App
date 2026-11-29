// Checks that the website/installed web app switches to a new version by itself.
// Builds the app twice (two versions) and serves it with `vite preview`.
const { spawn, execSync } = require('node:child_process');
const path = require('node:path');
let pw;
try {
  pw = require('playwright');
} catch {
  pw = require('/opt/node-tools/node_modules/playwright');
}
const ROOT = path.join(__dirname, '..');
const PORT = 4175;
const URL = `http://localhost:${PORT}/Map-App/?e2e=1`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (c, m) => (console.log(`${c ? '✔' : '✘'} ${m}`), c || failures++);
const build = (marker) => execSync(`npx vite build`, { cwd: ROOT, stdio: 'ignore', env: { ...process.env, VITE_E2E_MARKER: marker } });

(async () => {
  build('one');
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(URL)).ok) break;
    } catch {}
    await sleep(300);
  }
  const browser = await pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const ctx = await browser.newContext({ ...pw.devices['Pixel 7'], serviceWorkers: 'allow' });
    const page = await ctx.newPage();
    await page.goto(URL);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 }).catch(async () => {
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 30000 });
    });
    const before = await page.evaluate(() => document.querySelector('script[type=module]')?.getAttribute('src'));
    ok(!!before, `version one is running (${before})`);
    // Publish version two, then open the app again (like opening it from the home screen).
    build('two');
    await page.reload();
    let after = before;
    for (let i = 0; i < 30 && after === before; i++) {
      await sleep(1000);
      after = await page.evaluate(() => document.querySelector('script[type=module]')?.getAttribute('src')).catch(() => before);
    }
    ok(after !== before, `switched to version two by itself (${after})`);
    const toast = await page.waitForSelector('.toast', { timeout: 8000 }).then((t) => t.textContent()).catch(() => '');
    ok(/updated/i.test(toast), `says it updated ("${toast.trim()}")`);
  } catch (e) {
    failures++;
    console.error('✘ crashed:', e);
  } finally {
    await browser.close();
    try {
      process.kill(-server.pid, 'SIGTERM');
    } catch {}
  }
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll update checks passed');
  process.exit(failures ? 1 : 0);
})();
