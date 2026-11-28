/**
 * "Save this area for offline": fetches map tiles for a bounding box into Cache Storage
 * (one cache per area: `area:<id>`). The service worker serves them back when there is no signal.
 */
import { signal } from '@preact/signals';
import { db, uid } from '../db/db';
import type { SavedArea } from '../db/types';
import { countTiles, enumerateTiles, fillTemplate, type BBox } from './tiles';
import { AREA_CACHE_PREFIX, OFM_ASSETS_CACHE, normalizeTileUrl } from './cacheKeys';
import { MAX_TILES_PER_AREA, OFM_FONTS_URL, OFM_SAVE, OFM_SPRITE_URL, OFM_TILEJSON_URL, RASTER_SOURCES } from '../config/sources';

export type SaveSourceId = 'ofm' | 'blm-sma' | 'usgs-topo' | 'usgs-imagery';

export const SAVE_SOURCES: { id: SaveSourceId; label: string }[] = [
  { id: 'ofm', label: 'Streets & trails (OpenFreeMap)' },
  { id: 'blm-sma', label: 'Public lands (BLM)' },
  { id: 'usgs-topo', label: 'Topo (USGS)' },
  { id: 'usgs-imagery', label: 'Satellite (USGS)' },
];

const cfg = (id: SaveSourceId) =>
  id === 'ofm'
    ? { maxSaveZoom: OFM_SAVE.maxSaveZoom, avgTileKB: OFM_SAVE.avgTileKB, concurrency: OFM_SAVE.concurrency }
    : { maxSaveZoom: RASTER_SOURCES[id].maxSaveZoom, avgTileKB: RASTER_SOURCES[id].avgTileKB, concurrency: RASTER_SOURCES[id].concurrency };

export function estimate(bbox: BBox, sources: SaveSourceId[], maxZoom: number) {
  const per = sources.map((id) => {
    const c = cfg(id);
    const z = Math.min(maxZoom, c.maxSaveZoom);
    const tiles = countTiles(bbox, 0, z);
    return { id, tiles, maxZoom: z, bytes: tiles * c.avgTileKB * 1024 };
  });
  const tiles = per.reduce((a, p) => a + p.tiles, 0);
  return { per, tiles, bytes: per.reduce((a, p) => a + p.bytes, 0), tooBig: tiles > MAX_TILES_PER_AREA };
}

export interface Progress { done: number; failed: number; total: number; bytes: number; running: boolean; phase: string }
export const progress = signal<Record<string, Progress>>({});
const controllers = new Map<string, AbortController>();

const setProgress = (id: string, p: Partial<Progress>) => {
  const cur = progress.value[id] ?? { done: 0, failed: 0, total: 0, bytes: 0, running: false, phase: '' };
  progress.value = { ...progress.value, [id]: { ...cur, ...p } };
};

async function ofmTemplate(signal: AbortSignal): Promise<string> {
  const res = await fetch(OFM_TILEJSON_URL, { mode: 'cors', signal });
  if (!res.ok) throw new Error(`OpenFreeMap TileJSON: HTTP ${res.status}`);
  const assets = await caches.open(OFM_ASSETS_CACHE);
  await assets.put(OFM_TILEJSON_URL, res.clone());
  const tj = (await res.json()) as { tiles: string[] };
  return tj.tiles[0];
}

/** Sprites and the label fonts the street map needs that are not bundled with the app. */
async function fetchOfmEssentials(signal: AbortSignal) {
  const assets = await caches.open(OFM_ASSETS_CACHE);
  const urls = [`${OFM_SPRITE_URL}.json`, `${OFM_SPRITE_URL}.png`, `${OFM_SPRITE_URL}@2x.json`, `${OFM_SPRITE_URL}@2x.png`];
  for (const stack of ['Noto Sans Bold', 'Noto Sans Italic'])
    for (const range of ['0-255', '256-511', '8192-8447'])
      urls.push(OFM_FONTS_URL.replace('{fontstack}', encodeURIComponent(stack)).replace('{range}', range));
  await Promise.all(
    urls.map(async (u) => {
      if (await assets.match(u)) return;
      try {
        const r = await fetch(u, { mode: 'cors', signal, cache: 'no-store' });
        if (r.ok) await assets.put(u, r);
      } catch {
        /* non-fatal */
      }
    }),
  );
}

export async function createArea(name: string, bbox: BBox, sources: SaveSourceId[], maxZoom: number): Promise<SavedArea> {
  const est = estimate(bbox, sources, maxZoom);
  const t = Date.now();
  const area: SavedArea = {
    id: uid(),
    name,
    bbox,
    sources,
    minZoom: 0,
    maxZoom,
    tileCount: est.tiles,
    done: 0,
    failed: 0,
    bytes: 0,
    status: 'downloading',
    createdAt: t,
    updatedAt: t,
  };
  await db.areas.add(area);
  void runDownload(area.id);
  return area;
}

export async function runDownload(id: string) {
  const area = await db.areas.get(id);
  if (!area || controllers.has(id)) return;
  const ac = new AbortController();
  controllers.set(id, ac);
  let wake: WakeLockSentinel | null = null;
  try {
    wake = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
  } catch {
    wake = null;
  }
  const cache = await caches.open(AREA_CACHE_PREFIX + id);
  let done = 0, failed = 0, bytes = 0;
  setProgress(id, { done, failed, bytes, total: area.tileCount, running: true, phase: 'Starting' });
  await db.areas.update(id, { status: 'downloading', updatedAt: Date.now() });
  let lastSave = Date.now();
  const persist = async (final = false) => {
    if (!final && Date.now() - lastSave < 2000) return;
    lastSave = Date.now();
    await db.areas.update(id, { done, failed, bytes, updatedAt: Date.now() });
  };

  try {
    for (const src of area.sources as SaveSourceId[]) {
      if (ac.signal.aborted) break;
      const c = cfg(src);
      const z = Math.min(area.maxZoom, c.maxSaveZoom);
      let template: string;
      if (src === 'ofm') {
        setProgress(id, { phase: 'Streets: map style' });
        template = await ofmTemplate(ac.signal);
        await fetchOfmEssentials(ac.signal);
      } else template = RASTER_SOURCES[src].tiles;
      setProgress(id, { phase: SAVE_SOURCES.find((s) => s.id === src)?.label ?? src });

      const it = enumerateTiles(area.bbox, 0, z);
      const worker = async () => {
        for (;;) {
          if (ac.signal.aborted) return;
          const next = it.next();
          if (next.done) return;
          const url = fillTemplate(template, next.value);
          const key = normalizeTileUrl(url);
          if (await cache.match(key)) {
            done++;
            continue;
          }
          let ok = false;
          for (let attempt = 0; attempt < 3 && !ok && !ac.signal.aborted; attempt++) {
            try {
              const existing = await caches.match(key);
              const res = existing ?? (await fetch(url, { mode: 'cors', cache: 'no-store', signal: ac.signal }));
              if (res.ok || res.status === 204) {
                const blob = await res.clone().blob();
                bytes += blob.size;
                await cache.put(key, res);
                ok = true;
              } else if (res.status === 404) {
                ok = true; // empty tile (e.g. outside coverage)
              } else await sleep(400 * (attempt + 1));
            } catch (e) {
              if (ac.signal.aborted) return;
              if (attempt === 2) console.warn('tile failed', url, e);
              await sleep(400 * (attempt + 1));
            }
          }
          if (ok) done++;
          else failed++;
          setProgress(id, { done, failed, bytes });
          await persist();
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, c.concurrency) }, worker));
    }
  } catch (e) {
    console.warn('area download stopped', e);
    failed = Math.max(failed, 1);
  } finally {
    controllers.delete(id);
    void wake?.release().catch(() => undefined);
    const aborted = ac.signal.aborted;
    await persist(true);
    await db.areas.update(id, {
      status: aborted ? 'paused' : failed > 0 || done < area.tileCount ? 'partial' : 'complete',
      updatedAt: Date.now(),
    });
    setProgress(id, { running: false, phase: aborted ? 'Paused' : failed ? `${failed} tiles failed` : 'Done' });
  }
}

export function pauseDownload(id: string) {
  controllers.get(id)?.abort();
}

export async function deleteArea(id: string) {
  pauseDownload(id);
  await caches.delete(AREA_CACHE_PREFIX + id);
  await db.areas.delete(id);
  const { [id]: _drop, ...rest } = progress.value;
  progress.value = rest;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function formatBytes(b: number): string {
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}
