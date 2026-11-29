import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LayerSpecification, MapGeoJSONFeature, StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FeatureCollection } from 'geojson';
import {
  ANCHOR_BASEMAP,
  ANCHOR_LABELS,
  ANCHOR_OVERLAY,
  BUNDLED_GLYPH_RANGES,
  buildStyle,
  cityDotLayers,
  cityLabelLayers,
  tentImage,
} from './style';
import {
  citiesGeoJSON,
  labelPoints,
  loadCities,
  loadCounties,
  loadLakes,
  loadParks,
  loadWorld,
  parksGeoJSON,
} from '../data/loader';
import { BASEMAP_RASTER, OFM_FONTS_URL, OFM_SPRITE_URL, RASTER_SOURCES, type BasemapId, type OverlayId } from '../config/sources';
import type { LayerId } from '../db/types';
import { cacheProtocol, toCacheUrl, trimRuntimeCache } from '../offline/tileProtocol';

maplibregl.setWorkerUrl(workerUrl);
// Online tiles go through a cache-aware protocol so saved areas work offline (web and Android app).
maplibregl.addProtocol('cache', cacheProtocol);
void trimRuntimeCache().catch(() => undefined);

export type PolyLayer = 'country' | 'admin1' | 'county' | 'park';
export const SOURCE_OF: Record<LayerId, string> = { country: 'countries', admin1: 'admin1', county: 'counties', city: 'cities', park: 'parks' };
const FILL_LAYER: Record<'country' | 'admin1' | 'county', string> = { country: 'country-fill', admin1: 'admin1-fill', county: 'county-fill' };

export type TapResult =
  | { kind: 'spot'; id: string }
  | { kind: 'place'; layer: LayerId; id: string; name: string }
  | { kind: 'none' };

export interface ControllerOptions {
  center: [number, number];
  zoom: number;
  onTap: (hit: TapResult, lngLat: { lng: number; lat: number }) => void;
  onLongPress: (lngLat: { lng: number; lat: number }) => void;
  onMove?: (view: { lng: number; lat: number; zoom: number }) => void;
  /** Which polygon layer a tap fills at the current zoom. */
  fillTarget: (zoom: number) => 'country' | 'admin1' | 'county';
  /** Off-screen map used to render a shareable image: no controls, no gestures, readable pixels. */
  capture?: boolean;
}

export type FeatureStates = Map<string, { s: number; i: number }>;

const BASE = import.meta.env.BASE_URL;

export class MapController {
  map: maplibregl.Map;
  ready: Promise<void>;
  private applied = new Map<string, FeatureStates>();
  private wanted = new Map<string, FeatureStates>();
  private loadedSources = new Set<string>();
  private countiesPromise: Promise<void> | null = null;
  private basemap: BasemapId = 'offline';
  private overlay: OverlayId = 'none';
  private overlayOpacity = 0.55;
  private ofmStyle: StyleSpecification | null = null;
  private selected: { source: string; id: string } | null = null;
  private suppressClickUntil = 0;
  private geolocate: maplibregl.GeolocateControl | null = null;
  dataVersion = 0;
  onData?: () => void;

  constructor(container: HTMLElement, private opts: ControllerOptions) {
    const origin = location.origin;
    const glyphs = `${origin}${BASE}fonts/{fontstack}/{range}.pbf`;
    this.map = new maplibregl.Map({
      container,
      style: buildStyle(glyphs),
      center: opts.center,
      zoom: opts.zoom,
      minZoom: opts.capture ? -1 : 0.6,
      maxZoom: 18,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      fadeDuration: 0,
      pixelRatio: opts.capture ? 2 : Math.min(window.devicePixelRatio || 1, 2),
      attributionControl: opts.capture ? false : { compact: true },
      interactive: !opts.capture,
      ...(opts.capture ? { canvasContextAttributes: { preserveDrawingBuffer: true } } : {}),
      transformRequest: (url, type) => {
        if ((type as unknown as string) === 'Glyphs') return { url: rewriteGlyphUrl(url, origin) };
        return undefined;
      },
    });
    if (!opts.capture) {
      this.map.touchZoomRotate.disableRotation();
      this.map.keyboard.disableRotation();
      this.map.addControl(new maplibregl.ScaleControl({ unit: 'imperial', maxWidth: 90 }), 'bottom-left');
      this.geolocate = new maplibregl.GeolocateControl({
        positionOptions: { enableHighAccuracy: true, timeout: 20000 },
        trackUserLocation: true,
        showAccuracyCircle: true,
        fitBoundsOptions: { maxZoom: 13 },
      });
      this.map.addControl(this.geolocate, 'top-right');
    }

    this.ready = new Promise((resolve) => {
      this.map.once('load', () => {
        const t = tentImage();
        this.map.addImage('tent', t, { pixelRatio: 2 });
        this.collapseAttribution();
        resolve();
      });
    });
    if (!opts.capture) this.bindInteractions();
    this.dataLoaded = this.loadData();
  }

  /** Resolves when the bundled boundary, city and park layers have been added. */
  dataLoaded: Promise<void>;

  /** Keep the credits as a small (i) button instead of a banner over the map. */
  collapseAttribution() {
    setTimeout(() => this.map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 50);
  }

  // ---------------- data ----------------
  private async loadData() {
    await this.ready;
    const world = await loadWorld();
    this.setSourceData('countries', world.countries);
    this.setSourceData('country-labels', labelPoints(world.countries, (p) => ({ ml: p.ml ?? 3 })));
    this.bump();
    if (!this.opts.capture) await new Promise<void>((r) => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 800 }) : setTimeout(r, 50)));
    this.setSourceData('admin1', world.admin1);
    this.setSourceData('admin1-labels', labelPoints(world.admin1));
    const [lakes, parks, cities] = await Promise.all([loadLakes(), loadParks(), loadCities()]);
    this.setSourceData('lakes', lakes);
    this.setSourceData('parks', parksGeoJSON(parks.parks));
    this.setSourceData('parks-poly', parks.polys);
    this.setSourceData('cities', citiesGeoJSON(cities));
    this.bump();
  }

  private bump() {
    this.dataVersion++;
    this.onData?.();
  }

  ensureCounties(): Promise<void> {
    return (this.countiesPromise ??= (async () => {
      const counties = await loadCounties();
      await this.ready;
      this.setSourceData('counties', counties);
      this.bump();
    })());
  }

  private setSourceData(source: string, data: FeatureCollection) {
    (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data);
    this.loadedSources.add(source);
    this.flushStates(source);
  }

  setGeoJSON(source: 'spots' | 'route' | 'plan' | 'timeline' | 'areas' | 'marked-cities', data: FeatureCollection) {
    void this.ready.then(() => (this.map.getSource(source) as GeoJSONSource | undefined)?.setData(data));
  }

  // ---------------- feature state ----------------
  setStates(source: string, states: FeatureStates) {
    this.wanted.set(source, states);
    this.flushStates(source);
  }

  private flushStates(source: string) {
    if (!this.loadedSources.has(source) || !this.map.getSource(source)) return;
    const want = this.wanted.get(source);
    if (!want) return;
    const prev = this.applied.get(source) ?? new Map();
    for (const [id] of prev) if (!want.has(id)) this.map.setFeatureState({ source, id }, { s: 0, i: 0 });
    for (const [id, st] of want) {
      const p = prev.get(id);
      if (!p || p.s !== st.s || p.i !== st.i) this.map.setFeatureState({ source, id }, st);
    }
    this.applied.set(source, new Map(want));
  }

  select(layer: LayerId | null, id: string | null) {
    if (this.selected && this.map.getSource(this.selected.source))
      this.map.setFeatureState({ source: this.selected.source, id: this.selected.id }, { sel: false });
    this.selected = null;
    if (!layer || !id) return;
    const source = layer === 'park' ? 'parks-poly' : SOURCE_OF[layer];
    if (layer === 'city') return;
    this.selected = { source, id };
    this.map.setFeatureState({ source, id }, { sel: true });
  }

  // ---------------- visibility ----------------
  setLayerVisibility(v: Record<'country' | 'admin1' | 'county' | 'city' | 'park' | 'spots', boolean>) {
    void this.ready.then(() => {
      const vis = (ids: string[], on: boolean) => ids.forEach((id) => this.map.getLayer(id) && this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'));
      vis(['country-fill'], v.country);
      vis(['admin1-fill', 'admin1-line', 'admin1-label'], v.admin1);
      vis(['county-fill', 'county-line'], v.county);
      vis([...cityDotLayers, ...(this.basemap === 'streets' ? [] : cityLabelLayers), 'marked-city'], v.city);
      vis(['park-fill', 'park-line', 'park-dot', 'park-label'], v.park);
      vis(['spot-circle', 'spot-icon', 'spot-label'], v.spots);
      if (v.county) void this.ensureCounties();
    });
  }

  // ---------------- basemaps & overlay ----------------
  async setBasemap(id: BasemapId) {
    await this.ready;
    if (id === this.basemap) return;
    this.removeBasemap();
    this.basemap = id;
    const ownLabels = ['country-label', 'country-label-minor', 'admin1-label', ...cityLabelLayers];
    if (id === 'streets') {
      try {
        await this.addOfm();
        ownLabels.forEach((l) => this.map.setLayoutProperty(l, 'visibility', 'none'));
        this.collapseAttribution();
      } catch (e) {
        console.warn('Streets basemap unavailable', e);
        this.basemap = 'offline';
        throw e;
      }
      return;
    }
    ownLabels.forEach((l) => this.map.getLayer(l) && this.map.setLayoutProperty(l, 'visibility', 'visible'));
    const rasterId = BASEMAP_RASTER[id];
    if (rasterId) {
      const def = RASTER_SOURCES[rasterId];
      this.map.addSource('bm-raster', {
        type: 'raster',
        tiles: [toCacheUrl(def.tiles)],
        tileSize: def.tileSize,
        minzoom: def.minzoom,
        maxzoom: def.maxzoom,
        ...(def.bounds ? { bounds: def.bounds } : {}),
        attribution: def.attribution,
      });
      this.map.addLayer({ id: 'bm-raster', type: 'raster', source: 'bm-raster', paint: { 'raster-fade-duration': 0 } }, ANCHOR_BASEMAP);
    }
    this.collapseAttribution();
  }

  private removeBasemap() {
    const style = this.map.getStyle();
    for (const l of style.layers) if (l.id.startsWith('bm-')) this.map.removeLayer(l.id);
    for (const s of Object.keys(style.sources)) if (s.startsWith('bm-')) this.map.removeSource(s);
  }

  private async addOfm() {
    if (!this.ofmStyle) {
      const res = await fetch(`${BASE}styles/ofm-liberty.json`);
      this.ofmStyle = (await res.json()) as StyleSpecification;
    }
    const s = this.ofmStyle;
    this.map.setSprite(toCacheUrl(OFM_SPRITE_URL));
    for (const [sid, src] of Object.entries(s.sources)) {
      const copy = { ...src } as typeof src & { url?: string; tiles?: string[] };
      if (copy.url) copy.url = toCacheUrl(copy.url);
      if (copy.tiles) copy.tiles = copy.tiles.map(toCacheUrl);
      this.map.addSource(`bm-${sid}`, copy);
    }
    for (const layer of s.layers) {
      const l = { ...layer, id: `bm-${layer.id}` } as LayerSpecification & { source?: string };
      if ('source' in layer && layer.source) l.source = `bm-${layer.source}`;
      this.map.addLayer(l as LayerSpecification, layer.type === 'symbol' ? ANCHOR_LABELS : ANCHOR_BASEMAP);
    }
  }

  async setOverlay(id: OverlayId, opacity: number) {
    await this.ready;
    this.overlayOpacity = opacity;
    if (id !== this.overlay) {
      if (this.map.getLayer('ov-blm')) this.map.removeLayer('ov-blm');
      if (this.map.getSource('ov-blm')) this.map.removeSource('ov-blm');
      this.overlay = id;
      if (id === 'blm') {
        const def = RASTER_SOURCES['blm-sma'];
        this.map.addSource('ov-blm', {
          type: 'raster',
          tiles: [toCacheUrl(def.tiles)],
          tileSize: def.tileSize,
          maxzoom: def.maxzoom,
          bounds: def.bounds,
          attribution: def.attribution,
        });
        this.map.addLayer({ id: 'ov-blm', type: 'raster', source: 'ov-blm', paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 } }, ANCHOR_OVERLAY);
        this.collapseAttribution();
      }
    } else if (this.map.getLayer('ov-blm')) {
      this.map.setPaintProperty('ov-blm', 'raster-opacity', this.overlayOpacity);
    }
  }

  // ---------------- camera ----------------
  flyTo(lng: number, lat: number, zoom?: number) {
    this.map.flyTo({ center: [lng, lat], zoom: zoom ?? Math.max(this.map.getZoom(), 10), speed: 1.6, essential: true });
  }
  fitBounds(b: [number, number, number, number], maxZoom = 12) {
    this.map.fitBounds(b, { padding: 60, maxZoom, duration: 800 });
  }
  locate() {
    this.geolocate?.trigger();
  }
  getCenter() {
    const c = this.map.getCenter();
    return { lng: c.lng, lat: c.lat };
  }
  getBounds(): [number, number, number, number] {
    const b = this.map.getBounds();
    return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  }
  resize() {
    this.map.resize();
  }

  // ---------------- interactions ----------------
  private bindInteractions() {
    const map = this.map;
    map.on('click', (e) => {
      if (Date.now() < this.suppressClickUntil) return;
      this.opts.onTap(this.hitTest(e.point), e.lngLat);
    });
    map.on('moveend', () => {
      const c = map.getCenter();
      this.opts.onMove?.({ lng: c.lng, lat: c.lat, zoom: map.getZoom() });
    });
    map.on('error', (e) => {
      // Tile/glyph failures while offline are expected; keep the console readable.
      const msg = String((e as unknown as { error?: { message?: string } }).error?.message ?? '');
      if (!/Failed to fetch|NetworkError|AJAXError|Load failed/.test(msg)) console.warn('map error', e.error ?? e);
    });

    // Long-press (touch) to drop a pin; right-click on desktop.
    const canvas = map.getCanvasContainer();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      start = null;
    };
    canvas.addEventListener(
      'touchstart',
      (ev) => {
        if (ev.touches.length !== 1) return cancel();
        const t = ev.touches[0];
        const rect = canvas.getBoundingClientRect();
        start = { x: t.clientX - rect.left, y: t.clientY - rect.top };
        const p = start;
        timer = setTimeout(() => {
          timer = null;
          this.suppressClickUntil = Date.now() + 600;
          navigator.vibrate?.(25);
          const ll = map.unproject([p.x, p.y]);
          this.opts.onLongPress({ lng: ll.lng, lat: ll.lat });
        }, 550);
      },
      { passive: true },
    );
    canvas.addEventListener(
      'touchmove',
      (ev) => {
        if (!start || !timer) return;
        const t = ev.touches[0];
        const rect = canvas.getBoundingClientRect();
        if (Math.hypot(t.clientX - rect.left - start.x, t.clientY - rect.top - start.y) > 10) cancel();
      },
      { passive: true },
    );
    canvas.addEventListener('touchend', cancel, { passive: true });
    canvas.addEventListener('touchcancel', cancel, { passive: true });
    map.on('movestart', (e) => {
      if ((e as { originalEvent?: Event }).originalEvent) cancel();
    });
    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      if ((ev as PointerEvent).pointerType === 'touch') return; // handled by the touch timer
      const rect = canvas.getBoundingClientRect();
      const ll = map.unproject([ev.clientX - rect.left, ev.clientY - rect.top]);
      this.opts.onLongPress({ lng: ll.lng, lat: ll.lat });
    });
  }

  hitTest(point: { x: number; y: number }): TapResult {
    const map = this.map;
    // Fingers are less precise than a mouse: give points a bigger tap target on touch screens.
    const pad = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 22 : 12;
    const box: [[number, number], [number, number]] = [
      [point.x - pad, point.y - pad],
      [point.x + pad, point.y + pad],
    ];
    const has = (ids: string[]) => ids.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
    const dist = (f: MapGeoJSONFeature) => {
      if (f.geometry.type !== 'Point') return Infinity;
      const p = map.project(f.geometry.coordinates as [number, number]);
      return Math.hypot(p.x - point.x, p.y - point.y);
    };
    const nearest = (fs: MapGeoJSONFeature[]) => {
      let best: MapGeoJSONFeature | null = null;
      let bd = Infinity;
      for (const f of fs) {
        const d = dist(f);
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      return best ? { f: best, d: bd } : null;
    };
    const asPlace = (f: MapGeoJSONFeature): TapResult => ({
      kind: 'place',
      layer: f.layer.id.startsWith('park') ? 'park' : 'city',
      id: String(f.properties.id),
      name: String(f.properties.n ?? ''),
    });

    // 1. A camp spot right under the finger wins.
    const spot = nearest(map.queryRenderedFeatures(box, { layers: has(['spot-circle']) }));
    if (spot && spot.d <= pad * 0.6) return { kind: 'spot', id: String(spot.f.properties.id) };
    // 2. Tapping a city or park name counts as tapping that place.
    const slop = Math.round(pad / 3);
    const label = nearest(
      map.queryRenderedFeatures(
        [
          [point.x - slop, point.y - slop],
          [point.x + slop, point.y + slop],
        ],
        { layers: has([...cityLabelLayers, 'park-label']) },
      ),
    );
    if (label) return asPlace(label.f);
    // 3. Otherwise the closest spot, park or city dot within reach.
    const dot = nearest(map.queryRenderedFeatures(box, { layers: has(['park-dot', 'marked-city', ...cityDotLayers]) }));
    if (spot && (!dot || spot.d <= dot.d)) return { kind: 'spot', id: String(spot.f.properties.id) };
    if (dot) return asPlace(dot.f);
    const target = this.opts.fillTarget(map.getZoom());
    const order: ('country' | 'admin1' | 'county')[] = target === 'county' ? ['county', 'admin1', 'country'] : target === 'admin1' ? ['admin1', 'country'] : ['country'];
    for (const layer of order) {
      const lid = FILL_LAYER[layer];
      if (!has([lid]).length) continue;
      const f = map.queryRenderedFeatures([point.x, point.y], { layers: [lid] })[0];
      if (f) return { kind: 'place', layer, id: String(f.properties.id), name: String(f.properties.n ?? '') };
    }
    const park = map.queryRenderedFeatures([point.x, point.y], { layers: has(['park-fill']) })[0];
    if (park) return { kind: 'place', layer: 'park', id: String(park.properties.id), name: '' };
    return { kind: 'none' };
  }

  destroy() {
    this.map.remove();
  }
}

function rewriteGlyphUrl(url: string, origin: string): string {
  const prefix = `${origin}${BASE}fonts/`;
  if (!url.startsWith(prefix)) return url;
  const rest = url.slice(prefix.length); // "<fontstack>/<range>.pbf"
  const slash = rest.lastIndexOf('/');
  const stack = decodeURIComponent(rest.slice(0, slash));
  const range = rest.slice(slash + 1).replace('.pbf', '');
  if (stack === 'Noto Sans Regular' && BUNDLED_GLYPH_RANGES.has(range)) return `${prefix}noto-sans-regular/${range}.pbf`;
  return toCacheUrl(OFM_FONTS_URL.replace('{fontstack}', encodeURIComponent(stack)).replace('{range}', range));
}
