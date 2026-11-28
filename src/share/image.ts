/** Renders a shareable picture of your filled-in map with your stats (1080×1350 PNG). */
import type { FeatureCollection } from 'geojson';
import { MapController } from '../map/controller';
import { featureStatesFor, rollups } from '../map/sync';
import { settings, spots, stays, trips } from '../state/store';
import { STATUSES } from '../domain/status';
import { SPOT_COLORS } from '../map/style';

export type ImageExtent = 'world' | 'usa' | 'view' | 'trip';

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

async function renderMap(o: ImageOptions): Promise<HTMLCanvasElement> {
  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${MAP.w / 2}px;height:${MAP.h / 2}px;`;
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
    const b = o.bounds ?? (o.extent === 'world' || o.extent === 'usa' ? EXTENTS[o.extent] : EXTENTS.usa);
    ctl.map.fitBounds(b, { padding: 12, duration: 0, maxZoom: 13 });
    await waitIdle(ctl.map);
    await new Promise((r) => setTimeout(r, 150));
    const src = ctl.map.getCanvas();
    const copy = document.createElement('canvas');
    copy.width = MAP.w;
    copy.height = MAP.h;
    copy.getContext('2d')!.drawImage(src, 0, 0, MAP.w, MAP.h);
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

export async function renderShareImage(o: ImageOptions): Promise<Blob> {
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
