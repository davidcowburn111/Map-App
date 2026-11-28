import { index } from '../data/loader';
import type { LayerId } from '../db/types';

export const LAYER_LABEL: Record<LayerId, string> = {
  country: 'Country',
  admin1: 'State / province',
  county: 'County',
  city: 'City',
  park: 'National park',
};

export function placeInfo(layer: LayerId, id: string, fallbackName = ''): { name: string; subtitle: string; lng?: number; lat?: number } {
  switch (layer) {
    case 'country': {
      const c = index.countries.get(id);
      const kind = c?.t === 's' ? 'Country' : c?.t === 'd' ? 'Territory' : 'Disputed area';
      return { name: c?.n ?? fallbackName, subtitle: c ? `${kind} · ${c.sr}` : 'Country', lng: c?.lx, lat: c?.ly };
    }
    case 'admin1': {
      const a = index.admin1.get(id);
      const cn = a ? index.countries.get(a.c)?.n : undefined;
      return { name: a?.n ?? fallbackName, subtitle: [a?.t ?? 'Region', cn].filter(Boolean).join(' · '), lng: a?.lx, lat: a?.ly };
    }
    case 'county': {
      const c = index.counties.get(id);
      let st = '';
      for (const a of index.admin1.values()) if (a.c === 'USA' && a.fips === c?.s) st = a.n;
      return { name: c?.n ?? fallbackName, subtitle: ['County', st].filter(Boolean).join(' · ') };
    }
    case 'city': {
      const c = index.cities.get(id);
      const a1 = c ? index.admin1.get(c.a1)?.n : undefined;
      const cn = c ? index.countries.get(c.c)?.n : undefined;
      return { name: c?.n ?? fallbackName, subtitle: ['City', [a1, cn].filter(Boolean).join(', ')].filter(Boolean).join(' · '), lng: c?.lng, lat: c?.lat };
    }
    case 'park': {
      const p = index.parks.get(id);
      return { name: p ? `${p.n} National Park` : fallbackName, subtitle: p ? `National park · ${p.st.join(', ')} · est. ${p.y}` : 'National park', lng: p?.lng, lat: p?.lat };
    }
  }
}
