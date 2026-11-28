/**
 * Serves online map resources (tiles, TileJSON, sprites, remote fonts) through a `cache://`
 * MapLibre protocol: saved offline areas first, then the network (keeping a rolling cache of
 * what you have viewed). Runs in the page, so it works on the website and inside the Android
 * app, where there is no service worker.
 */
import type { AddProtocolAction } from 'maplibre-gl';
import { isTileRequest, isVectorTile, normalizeTileUrl, OFM_ASSETS_CACHE, RUNTIME_TILE_CACHE } from './cacheKeys';

export const toCacheUrl = (url: string) => url.replace(/^https:\/\//, 'cache://');
export const fromCacheUrl = (url: string) => url.replace(/^cache:\/\//, 'https://');

const MAX_RUNTIME_TILES = 3000;
let writesSinceTrim = 0;

const hasCaches = () => typeof caches !== 'undefined';

async function cachePut(cacheName: string, key: string, res: Response) {
  if (!hasCaches()) return;
  try {
    const c = await caches.open(cacheName);
    await c.put(key, res);
    if (cacheName === RUNTIME_TILE_CACHE && ++writesSinceTrim > 200) {
      writesSinceTrim = 0;
      void trimRuntimeCache();
    }
  } catch {
    /* quota or private mode: just skip caching */
  }
}

/** Keep the "recently viewed" tile cache bounded (oldest entries first). */
export async function trimRuntimeCache(max = MAX_RUNTIME_TILES) {
  if (!hasCaches()) return;
  const c = await caches.open(RUNTIME_TILE_CACHE);
  const keys = await c.keys();
  const extra = keys.length - max;
  for (let i = 0; i < extra; i++) await c.delete(keys[i]);
}

function withTimeout(signal: AbortSignal, ms: number): AbortSignal {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  signal.addEventListener('abort', () => ac.abort());
  ac.signal.addEventListener('abort', () => clearTimeout(t));
  return ac.signal;
}

export const cacheProtocol: AddProtocolAction = async (params, abort) => {
  const url = fromCacheUrl(params.url);
  const u = new URL(url);
  const key = normalizeTileUrl(url);
  const tile = isTileRequest(u);
  const metadata = params.type === 'json'; // TileJSON, sprite index: prefer fresh copies

  let res: Response | undefined;
  if (!metadata && hasCaches()) res = await caches.match(key);
  if (!res) {
    try {
      const net = await fetch(url, { mode: 'cors', signal: metadata ? withTimeout(abort.signal, 4000) : abort.signal });
      if (net.ok) {
        void cachePut(tile ? RUNTIME_TILE_CACHE : OFM_ASSETS_CACHE, key, net.clone());
        res = net;
      } else if ((net.status === 404 || net.status === 204) && tile && isVectorTile(u)) {
        return { data: new ArrayBuffer(0) };
      } else throw new Error(`HTTP ${net.status}`);
    } catch (e) {
      if (abort.signal.aborted && !metadata) throw e;
      if (hasCaches()) res = await caches.match(key);
      if (!res) {
        if (tile && isVectorTile(u)) return { data: new ArrayBuffer(0) }; // offline, not saved: empty tile
        throw e instanceof Error ? e : new Error(String(e));
      }
    }
  }

  if (params.type === 'json') {
    const json = (await res.json()) as { tiles?: string[] };
    if (Array.isArray(json.tiles)) json.tiles = json.tiles.map(toCacheUrl);
    return { data: json };
  }
  if (params.type === 'string') return { data: await res.text() };
  return { data: await res.arrayBuffer() };
};
