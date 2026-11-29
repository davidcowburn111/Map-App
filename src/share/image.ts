/** Renders a shareable picture of your filled-in map with your stats (1080×1350 PNG). */
import type { FeatureCollection } from 'geojson';
import { MapController } from '../map/controller';
import { featureStatesFor, rollups } from '../map/sync';
import { settings, spots, stays, trips } from '../state/store';
import { STATUSES } from '../domain/status';
import { SPOT_COLORS } from '../map/style';
import { formatRange } from '../domain/dates';
import { timelineRoute, type TimelineItem } from '../domain/timeline';

export type ImageExtent = 'world' | 'usa' | 'view' | 'trip' | 'timeline';

export interface ImageStat {
  label: string;
  value: string;
}

export interface ImageOptions {
  extent: ImageExtent;
  bounds?: [number, number, number, number];
  title: string;
  subtitle: string;
  stats: ImageStat[];
  showSpots: boolean;
  tripId?: string;
  /** Timeline layout: numbered route, dated list and photos. */
  timeline?: { items: TimelineItem[]; photos: string[] };
}

const W = 1080, H = 1350;
const MAP = { x: 40, y: 200, w: 1000, h: 820 };
const EXTENTS: Record<'world' | 'usa', [number, number, number, number]> = {
  world: [-170, -56, 190, 78],
  usa: [-125, 24.2, -66.6, 49.6],
};

function waitIdle(map: MapController['map']): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    map.once('idle', finish);
    setTimeout(finish, 8000);
  });
}

async function renderMap(o: ImageOptions, size = MAP): Promise<HTMLCanvasElement> {
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${size.w / 2}px;height:${size.h / 2}px;`;
  document.body.appendChild(holder);
  const ctl = new MapController(holder, { center: [0, 20], zoom: 1, capture: true, onTap: () => {}, onLongPress: () => {}, fillTarget: () => 'country' });
  try {
    await ctl.ready;
    const r = rollups.value;
    const needCounties = [...r.keys()].some((k) => k.startsWith('county:'));
    if (needCounties) await ctl.ensureCounties();
    await ctl.dataLoaded;
    for (const [s, st] of Object.entries(featureStatesFor(r, settings.value.implied))) ctl.setStates(s, st);
    // Cleaner picture: no city dots/labels or park labels.
    for (const l of ctl.map.getStyle().layers) if (/^city-|^park-label|^admin1-label|^country-label-minor/.test(l.id)) ctl.map.setLayoutProperty(l.id, 'visibility', 'none');
    if (!settings.value.layers.county) ['county-fill', 'county-line'].forEach((l) => ctl.map.setLayoutProperty(l, 'visibility', 'none'));
    if (o.extent === 'world') ['admin1-line'].forEach((l) => ctl.map.setLayoutProperty(l, 'visibility', 'none'));

    const visibleSpots = o.showSpots ? spots.value.filter((s) => !s.secret && (!o.tripId || s.tripId === o.tripId || stays.value.some((x) => x.tripId === o.tripId && x.spotId === s.id))) : [];
    ctl.setGeoJSON('spots', {
      type: 'FeatureCollection',
      features: visibleSpots.map((s) => ({ type: 'Feature', properties: { id: s.id, st: s.status, lbl: '', here: 0 }, geometry: { type: 'Point', coordinates: [s.lng, s.lat] } })),
    });
    if (o.tripId) {
      const trip = trips.value.find((t) => t.id === o.tripId);
      const byId = new Map(spots.value.map((s) => [s.id, s]));
      const coords = stays.value
        .filter((x) => x.tripId === o.tripId)
        .sort((a, b) => a.arrive.localeCompare(b.arrive))
        .map((x) => byId.get(x.spotId))
        .filter((s): s is NonNullable<typeof s> => !!s && !s.secret)
        .map((s) => [s.lng, s.lat]);
      const fc: FeatureCollection = { type: 'FeatureCollection', features: [] };
      if (coords.length >= 2) fc.features.push({ type: 'Feature', properties: { color: trip?.color }, geometry: { type: 'LineString', coordinates: coords } });
      ctl.setGeoJSON('route', fc);
    }
    let tlBounds: [number, number, number, number] | undefined;
    if (o.timeline) {
      const { coords } = timelineRoute(o.timeline.items, false);
      const fc: FeatureCollection = { type: 'FeatureCollection', features: coords.map((c, i) => ({ type: 'Feature', properties: { n: String(i + 1) }, geometry: { type: 'Point', coordinates: c } })) };
      if (coords.length >= 2) fc.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
      ctl.setGeoJSON('timeline', fc);
      if (coords.length) {
        const lngs = coords.map((c) => c[0]), lats = coords.map((c) => c[1]);
        const dx = Math.max(0.4, (Math.max(...lngs) - Math.min(...lngs)) * 0.12), dy = Math.max(0.3, (Math.max(...lats) - Math.min(...lats)) * 0.12);
        tlBounds = [Math.min(...lngs) - dx, Math.min(...lats) - dy, Math.max(...lngs) + dx, Math.max(...lats) + dy];
      }
    }
    const b = o.bounds ?? tlBounds ?? (o.extent === 'world' || o.extent === 'usa' ? EXTENTS[o.extent] : EXTENTS.usa);
    ctl.map.fitBounds(b, { padding: 12, duration: 0, maxZoom: 13 });
    await waitIdle(ctl.map);
    await new Promise((r) => setTimeout(r, 150));
    const src = ctl.map.getCanvas();
    const copy = document.createElement('canvas');
    copy.width = size.w;
    copy.height = size.h;
    copy.getContext('2d')!.drawImage(src, 0, 0, size.w, size.h);
    return copy;
  } finally {
    ctl.destroy();
    holder.remove();
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((res) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = src;
  });

function drawCover(g: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.max(w / img.width, h / img.height);
  const sw = w / s, sh = h / s;
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

/** Tall (1080×1920) picture: route map, where-you-were list with dates, photos, and totals. */
async function renderTimelineImage(o: ImageOptions): Promise<Blob> {
  const TW = 1080, TH = 1920;
  const tl = o.timeline!;
  const map = { x: 40, y: 190, w: 1000, h: 640 };
  const mapCanvas = await renderMap(o, map);
  const c = document.createElement('canvas');
  c.width = TW;
  c.height = TH;
  const g = c.getContext('2d')!;
  const font = (px: number, weight = 400) => `${weight} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const fit = (text: string, max: number) => {
    let t = text;
    while (t.length > 3 && g.measureText(t).width > max) t = t.slice(0, -2);
    return t === text ? t : `${t.trimEnd()}…`;
  };
  g.fillStyle = '#f6f3ec';
  g.fillRect(0, 0, TW, TH);
  g.fillStyle = '#0f766e';
  g.fillRect(0, 0, TW, 14);
  g.fillStyle = '#24211b';
  g.font = font(58, 700);
  g.fillText(fit(o.title, TW - 80), 40, 96);
  g.fillStyle = '#6d675b';
  g.font = font(32);
  g.fillText(fit(o.subtitle, TW - 80), 40, 148);

  g.save();
  roundRect(g, map.x, map.y, map.w, map.h, 28);
  g.clip();
  g.drawImage(mapCanvas, map.x, map.y);
  g.restore();

  // Totals
  let y = map.y + map.h + 30;
  const tiles = o.stats.slice(0, 3);
  const tw = (TW - 80 - 20 * (tiles.length - 1)) / Math.max(1, tiles.length);
  tiles.forEach((t, i) => {
    const x = 40 + i * (tw + 20);
    g.fillStyle = '#ffffff';
    roundRect(g, x, y, tw, 120, 20);
    g.fill();
    g.fillStyle = '#0f766e';
    g.font = font(56, 800);
    g.fillText(t.value, x + 22, y + 66, tw - 40);
    g.fillStyle = '#6d675b';
    g.font = font(24, 500);
    g.fillText(t.label, x + 22, y + 102, tw - 40);
  });
  y += 150;

  // Where-you-were list (numbers match the map)
  const photosH = tl.photos.length ? 230 : 0;
  const listBottom = TH - 70 - photosH;
  const rowH = 66;
  const maxRows = Math.floor((listBottom - y) / rowH);
  const route = tl.items.filter((it) => !it.secret && (it.kind === 'stay' || it.kind === 'visit' || it.kind === 'spot'));
  const numbered = new Map<string, number>();
  {
    let n = 0;
    let last: string | null = null;
    for (const it of route) {
      if (it.lat == null) continue;
      const k = `${it.lng},${it.lat}`;
      if (k !== last) n++;
      last = k;
      numbered.set(it.id, n);
    }
  }
  const rows = tl.items.filter((it) => !it.secret && it.kind !== 'photos');
  const shown = rows.slice(0, rows.length > maxRows ? maxRows - 1 : maxRows);
  for (const it of shown) {
    const num = numbered.get(it.id);
    g.fillStyle = num ? '#0f766e' : '#c9c2b2';
    g.beginPath();
    g.arc(62, y + 26, 20, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = font(20, 700);
    g.textAlign = 'center';
    g.fillText(num ? String(num) : it.kind === 'note' ? '✎' : '•', 62, y + 33);
    g.textAlign = 'left';
    g.fillStyle = '#8a8374';
    g.font = font(22, 600);
    const dates = formatRange(it.start, it.end !== it.start ? it.end : undefined);
    g.fillText(dates, 100, y + 18);
    g.fillStyle = '#24211b';
    g.font = font(28, 650);
    g.fillText(fit(it.title, 600), 100, y + 52);
    g.fillStyle = '#6d675b';
    g.font = font(22);
    g.textAlign = 'right';
    g.fillText(fit(it.kind === 'note' ? (it.text ?? '').replace(/\s+/g, ' ') : it.subtitle, 330), TW - 40, y + 52);
    g.textAlign = 'left';
    y += rowH;
  }
  if (rows.length > shown.length) {
    g.fillStyle = '#6d675b';
    g.font = font(24, 600);
    g.fillText(`+ ${rows.length - shown.length} more`, 100, y + 30);
  }

  // Photos: use the room left under the list (bigger when the list is short).
  if (tl.photos.length) {
    const imgs = (await Promise.all(tl.photos.slice(0, 4).map(loadImage))).filter((x): x is HTMLImageElement => !!x);
    const n = imgs.length;
    const top = y + (rows.length > shown.length ? 60 : 20);
    const avail = TH - 60 - top;
    const gap = 15;
    const grid = n >= 3 && avail >= 2 * 240 + gap;
    const cols = grid ? 2 : Math.max(1, n);
    const nRows = grid ? Math.ceil(n / 2) : 1;
    const cellW = (TW - 80 - gap * (cols - 1)) / cols;
    const cellH = Math.max(180, Math.min(grid ? (avail - gap) / 2 : avail, grid ? 340 : n === 1 ? 560 : 460, cellW * 1.1));
    const blockH = nRows * cellH + (nRows - 1) * gap;
    const py0 = top + Math.max(0, (avail - blockH) / 2);
    imgs.forEach((img, i) => {
      const x = 40 + (i % cols) * (cellW + gap);
      const py = py0 + Math.floor(i / cols) * (cellH + gap);
      g.save();
      roundRect(g, x, py, cellW, cellH, 18);
      g.clip();
      drawCover(g, img, x, py, cellW, cellH);
      g.restore();
    });
  }

  g.fillStyle = '#8a8374';
  g.font = font(22);
  g.fillText(`Made with Roamlog · ${new Date().toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`, 40, TH - 24);
  g.textAlign = 'right';
  g.fillText('Borders: Natural Earth', TW - 40, TH - 24);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not create the image'))), 'image/png'));
}

export async function renderShareImage(o: ImageOptions): Promise<Blob> {
  if (o.timeline) return renderTimelineImage(o);
  const mapCanvas = await renderMap(o);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const font = (px: number, weight = 400) => `${weight} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

  g.fillStyle = '#f6f3ec';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#2f5d50';
  g.fillRect(0, 0, W, 14);

  g.fillStyle = '#24211b';
  g.font = font(60, 700);
  g.fillText(o.title.slice(0, 32), 40, 100, W - 80);
  g.fillStyle = '#6d675b';
  g.font = font(32);
  g.fillText(o.subtitle.slice(0, 60), 40, 152, W - 80);

  g.save();
  roundRect(g, MAP.x, MAP.y, MAP.w, MAP.h, 28);
  g.clip();
  g.drawImage(mapCanvas, MAP.x, MAP.y);
  g.restore();
  g.strokeStyle = '#e2dccf';
  g.lineWidth = 2;
  roundRect(g, MAP.x, MAP.y, MAP.w, MAP.h, 28);
  g.stroke();

  // Stat tiles
  const tiles = o.stats.slice(0, 4);
  const gap = 20;
  const tw = (W - 80 - gap * (tiles.length - 1)) / Math.max(1, tiles.length);
  tiles.forEach((t, i) => {
    const x = 40 + i * (tw + gap), y = 1048;
    g.fillStyle = '#ffffff';
    roundRect(g, x, y, tw, 150, 22);
    g.fill();
    g.fillStyle = '#2f5d50';
    g.font = font(64, 800);
    g.fillText(t.value, x + 24, y + 82, tw - 40);
    g.fillStyle = '#6d675b';
    g.font = font(26, 500);
    g.fillText(t.label, x + 24, y + 124, tw - 40);
  });

  // Legend
  let lx = 40;
  g.font = font(24);
  const legend = [...STATUSES.filter((s) => s.id !== 'want').map((s) => ({ label: s.short, color: s.color })), ...(o.showSpots ? [{ label: 'Camp spot', color: SPOT_COLORS.stayed }] : [])];
  for (const item of legend) {
    g.fillStyle = item.color;
    g.beginPath();
    g.arc(lx + 11, 1252, 11, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#4a4438';
    g.fillText(item.label, lx + 30, 1261);
    lx += 40 + g.measureText(item.label).width + 18;
  }

  g.fillStyle = '#8a8374';
  g.font = font(22);
  g.fillText(`Made with Roamlog · ${new Date().toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}`, 40, 1318);
  g.textAlign = 'right';
  g.fillText('Borders: Natural Earth', W - 40, 1318);

  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not create the image'))), 'image/png'));
}
