/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';
import { CacheExpiration } from 'workbox-expiration';
import { isTileRequest, isVectorTile, normalizeTileUrl, OFM_ASSETS_CACHE, RUNTIME_TILE_CACHE } from './offline/cacheKeys';

declare const self: ServiceWorkerGlobalScope;

// App shell + bundled map data (borders, cities, parks, fonts) — everything needed offline.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL(`${import.meta.env.BASE_URL}index.html`)));

self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

// OpenFreeMap TileJSON: prefer fresh, fall back to the copy saved with an offline area.
registerRoute(
  ({ url }) => url.hostname === 'tiles.openfreemap.org' && url.pathname === '/planet',
  new NetworkFirst({ cacheName: OFM_ASSETS_CACHE, networkTimeoutSeconds: 4 }),
);
// Sprites and remote fonts rarely change.
registerRoute(
  ({ url }) => url.hostname === 'tiles.openfreemap.org' && (url.pathname.startsWith('/sprites/') || url.pathname.startsWith('/fonts/')),
  new CacheFirst({ cacheName: OFM_ASSETS_CACHE }),
);

const runtimeExpiry = new CacheExpiration(RUNTIME_TILE_CACHE, { maxEntries: 3000, maxAgeSeconds: 30 * 24 * 3600 });

// Map tiles: saved areas first (any cache), then network (keeping a rolling cache of what you viewed).
registerRoute(
  ({ url, request }) => isTileRequest(url) && request.cache !== 'no-store',
  async ({ request, url }) => {
    const key = normalizeTileUrl(url.href);
    const hit = await caches.match(key);
    if (hit) return hit;
    try {
      const res = await fetch(request);
      if (res.ok) {
        const cache = await caches.open(RUNTIME_TILE_CACHE);
        await cache.put(key, res.clone());
        void runtimeExpiry.updateTimestamp(key).then(() => runtimeExpiry.expireEntries());
      }
      return res;
    } catch {
      // No signal and not saved: an empty tile keeps the map quiet instead of erroring.
      return isVectorTile(url) ? new Response(null, { status: 204 }) : new Response(null, { status: 404 });
    }
  },
);
