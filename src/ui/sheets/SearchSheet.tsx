import { useEffect, useRef, useState } from 'preact/hooks';
import { BottomSheet } from '../components/BottomSheet';
import { Icon } from '../components/Icon';
import { search, warmSearch, type SearchHit } from '../../data/search';
import { spots } from '../../state/store';
import { mapRef, sheet } from '../../state/ui';
import { LAYER_LABEL } from '../places';

export function SearchSheet() {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(true);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    void warmSearch().then(() => setLoading(false));
  }, []);
  useEffect(() => {
    let alive = true;
    void search(q, spots.value).then((h) => alive && setHits(h));
    return () => {
      alive = false;
    };
  }, [q, loading]);

  const go = (h: SearchHit) => {
    mapRef.current?.flyTo(h.lng, h.lat, h.zoom);
    if (h.kind === 'spot') sheet.value = { type: 'spot', id: h.id };
    else {
      sheet.value = { type: 'place', layer: h.kind, id: h.id, name: h.name };
      mapRef.current?.select(h.kind, h.id);
    }
  };

  return (
    <BottomSheet onClose={() => (sheet.value = null)} initial="full" testId="search-sheet">
      <div class="search-box">
        <Icon name="search" size={18} />
        <input ref={input} type="search" placeholder="Search places and camp spots" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
        <button class="icon-btn" aria-label="Close" onClick={() => (sheet.value = null)}>
          <Icon name="close" />
        </button>
      </div>
      {loading && <p class="muted small">Loading place names…</p>}
      <ul class="results">
        {hits.map((h) => (
          <li>
            <button onClick={() => go(h)}>
              <strong>{h.name}</strong>
              <span class="muted small">
                {h.kind === 'spot' ? 'Camp spot' : LAYER_LABEL[h.kind]} · {h.detail}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {q && !loading && hits.length === 0 && <p class="muted">No matches. Search works offline for countries, states, counties, cities, parks and your spots.</p>}
    </BottomSheet>
  );
}
