// Renders public/icons/icon.svg to the PNG sizes the web app manifest needs.
// Uses the Playwright that ships with the dev environment (not a project dependency).
const path = require('node:path');
const fs = require('node:fs');
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/opt/node-tools/node_modules/playwright'));
}
const dir = path.join(__dirname, '..', 'public', 'icons');
const svg = fs.readFileSync(path.join(dir, 'icon.svg'), 'utf8');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const render = async (size, file, maskable) => {
    await page.setViewportSize({ width: size, height: size });
    const pad = maskable ? Math.round(size * 0.12) : 0;
    const inner = maskable ? svg.replace('rx="112"', 'rx="0"') : svg;
    await page.setContent(
      `<html><body style="margin:0;background:${maskable ? '#2f5d50' : 'transparent'}"><div style="padding:${pad}px;width:${size}px;height:${size}px;box-sizing:border-box">${inner.replace('<svg ', '<svg width="100%" height="100%" ')}</div></body></html>`,
    );
    await page.screenshot({ path: path.join(dir, file), omitBackground: !maskable });
    console.log('wrote', file);
  };
  await render(192, 'icon-192.png', false);
  await render(512, 'icon-512.png', false);
  await render(512, 'icon-maskable-512.png', true);
  await browser.close();
})();
