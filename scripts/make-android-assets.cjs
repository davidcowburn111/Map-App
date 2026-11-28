// Renders Android launcher icons and splash screens from public/icons/icon.svg into android/app/src/main/res.
// Uses the Playwright that ships with the dev environment (not a project dependency).
const path = require('node:path');
const fs = require('node:fs');
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  ({ chromium } = require('/opt/node-tools/node_modules/playwright'));
}
const ROOT = path.join(__dirname, '..');
const RES = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');
const svg = fs.readFileSync(path.join(ROOT, 'public', 'icons', 'icon.svg'), 'utf8');
const BG = '#2f5d50';
// Artwork without the rounded background, for adaptive icon foregrounds and splash screens.
const art = svg.replace(/<rect[^>]*\/>/, '');
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const shot = async (w, h, html, file, transparent = false) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;background:${transparent ? 'transparent' : 'none'}">${html}</body></html>`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, omitBackground: transparent });
  };
  const sized = (s, size) => s.replace('<svg ', `<svg width="${size}" height="${size}" `);
  for (const [d, k] of Object.entries(DENS)) {
    const legacy = Math.round(48 * k);
    await shot(legacy, legacy, sized(svg, legacy), path.join(RES, `mipmap-${d}`, 'ic_launcher.png'), true);
    await shot(legacy, legacy, `<div style="width:${legacy}px;height:${legacy}px;border-radius:50%;overflow:hidden;background:${BG}">${sized(svg.replace('rx="112"', 'rx="0"'), legacy)}</div>`, path.join(RES, `mipmap-${d}`, 'ic_launcher_round.png'), true);
    const fg = Math.round(108 * k);
    const inner = Math.round(fg * 0.62);
    await shot(fg, fg, `<div style="width:${fg}px;height:${fg}px;display:grid;place-items:center">${sized(art, inner)}</div>`, path.join(RES, `mipmap-${d}`, 'ic_launcher_foreground.png'), true);
  }
  const splash = async (w, h, file) => {
    const s = Math.round(Math.min(w, h) * 0.32);
    await shot(w, h, `<div style="width:${w}px;height:${h}px;background:#f6f3ec;display:grid;place-items:center">${sized(svg, s)}</div>`, file);
  };
  for (const [d, k] of Object.entries(DENS)) {
    const pw = { mdpi: 320, hdpi: 480, xhdpi: 720, xxhdpi: 960, xxxhdpi: 1280 }[d];
    const ph = { mdpi: 480, hdpi: 800, xhdpi: 1280, xxhdpi: 1600, xxxhdpi: 1920 }[d];
    void k;
    await splash(pw, ph, path.join(RES, `drawable-port-${d}`, 'splash.png'));
    await splash(ph, pw, path.join(RES, `drawable-land-${d}`, 'splash.png'));
  }
  await splash(480, 320, path.join(RES, 'drawable', 'splash.png'));
  fs.writeFileSync(path.join(RES, 'values', 'ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG}</color>\n</resources>\n`);
  await browser.close();
  console.log('Android icons and splash screens written');
})();
