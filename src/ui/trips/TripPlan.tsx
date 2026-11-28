import { useEffect, useState } from 'preact/hooks';
import type { PlanDay, PlanStop, Trip } from '../../db/types';
import { newPlanDay, newStop, savePlan } from '../../db/repo';
import { marks, settings, spots } from '../../state/store';
import { mapRef, planTripId, tab } from '../../state/ui';
import { addDays, diffDays, formatDate } from '../../domain/dates';
import { formatDistance, haversineKm } from '../../domain/geo';
import { search, type SearchHit } from '../../data/search';
import { reverseGeocode } from '../../data/reverseGeocode';
import { placeInfo } from '../places';
import { Icon } from '../components/Icon';
import { Empty } from '../components/common';

function tripDays(trip: Trip): number {
  return trip.end ? Math.max(1, diffDays(trip.start, trip.end) + 1) : 0;
}

export function directionsUrl(stops: { lat: number; lng: number }[]): string {
  const p = (s: { lat: number; lng: number }) => `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
  const q = new URLSearchParams({ api: '1', origin: p(stops[0]), destination: p(stops[stops.length - 1]), travelmode: 'driving' });
  if (stops.length > 2) q.set('waypoints', stops.slice(1, -1).slice(0, 9).map(p).join('|'));
  return `https://www.google.com/maps/dir/?${q}`;
}

export function TripPlan({ trip }: { trip: Trip }) {
  const units = settings.value.units;
  const [plan, setPlan] = useState<PlanDay[]>(trip.plan ?? []);
  const [adding, setAdding] = useState<string | null>(null); // day id

  useEffect(() => setPlan(trip.plan ?? []), [trip.id, trip.updatedAt]);
  // Make sure there is one day per trip day.
  useEffect(() => {
    const want = tripDays(trip);
    if (want && (trip.plan?.length ?? 0) < want) {
      const next = [...(trip.plan ?? [])];
      while (next.length < want) next.push(newPlanDay());
      void savePlan(trip.id, next);
    }
  }, [trip.id, trip.start, trip.end]);

  const save = (next: PlanDay[]) => {
    setPlan(next);
    void savePlan(trip.id, next);
  };
  const updateDay = (dayId: string, fn: (d: PlanDay) => PlanDay) => save(plan.map((d) => (d.id === dayId ? fn(d) : d)));
  const move = (dayId: string, i: number, dir: -1 | 1) =>
    updateDay(dayId, (d) => {
      const stops = [...d.stops];
      const j = i + dir;
      if (j < 0 || j >= stops.length) return d;
      [stops[i], stops[j]] = [stops[j], stops[i]];
      return { ...d, stops };
    });
  const moveToDay = (fromDay: string, stop: PlanStop, toDay: string) => {
    if (fromDay === toDay) return;
    save(plan.map((d) => (d.id === fromDay ? { ...d, stops: d.stops.filter((s) => s.id !== stop.id) } : d.id === toDay ? { ...d, stops: [...d.stops, stop] } : d)));
  };
  const remove = (dayId: string, stopId: string) => updateDay(dayId, (d) => ({ ...d, stops: d.stops.filter((s) => s.id !== stopId) }));
  const addStop = (dayId: string, s: Omit<PlanStop, 'id'>) => {
    updateDay(dayId, (d) => ({ ...d, stops: [...d.stops, newStop(s)] }));
    setAdding(null);
  };

  const all = plan.flatMap((d) => d.stops);
  let total = 0;
  for (let i = 1; i < all.length; i++) total += haversineKm(all[i - 1].lat, all[i - 1].lng, all[i].lat, all[i].lng);

  const showOnMap = () => {
    planTripId.value = trip.id;
    tab.value = 'map';
    if (all.length) {
      const lngs = all.map((s) => s.lng), lats = all.map((s) => s.lat);
      setTimeout(() => mapRef.current?.fitBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], 11), 50);
    }
  };

  let prev: PlanStop | null = null;
  return (
    <div data-testid="trip-plan">
      <div class="row-between wrap">
        <span class="muted small">
          {all.length} stop{all.length === 1 ? '' : 's'}
          {all.length > 1 && ` · ${formatDistance(total, units)} straight-line`}
        </span>
        <div class="row gap">
          <button class="btn small" onClick={showOnMap} disabled={!all.length}>
            <Icon name="map" size={16} /> On map
          </button>
          <button class="btn small" onClick={() => save([...plan, newPlanDay()])} data-testid="add-day">
            <Icon name="plus" size={16} /> Day
          </button>
        </div>
      </div>
      {plan.length === 0 && <Empty>Add days, then add stops from your want-to-go list, your spots, a search, or the map.</Empty>}
      {plan.map((day, di) => {
        const date = addDays(trip.start, di);
        let dayKm = 0;
        const startPrev = prev;
        const body = day.stops.map((s, i) => {
          const from = i === 0 ? startPrev : day.stops[i - 1];
          const km = from ? haversineKm(from.lat, from.lng, s.lat, s.lng) : 0;
          dayKm += km;
          return (
            <li class="plan-stop">
              <div class="row-between">
                <span class="grow">
                  <span class="stop-num">{all.indexOf(s) + 1}</span> <strong>{s.name}</strong>
                  {from && <small class="block muted">↳ {formatDistance(km, units)} from {from.name}</small>}
                </span>
                <span class="row">
                  <button class="icon-btn small" aria-label="Move up" onClick={() => move(day.id, i, -1)} disabled={i === 0}>
                    ▲
                  </button>
                  <button class="icon-btn small" aria-label="Move down" onClick={() => move(day.id, i, 1)} disabled={i === day.stops.length - 1}>
                    ▼
                  </button>
                  <select class="tiny-select" aria-label="Move to day" value={day.id} onChange={(e) => moveToDay(day.id, s, (e.currentTarget as HTMLSelectElement).value)}>
                    {plan.map((d, k) => (
                      <option value={d.id}>Day {k + 1}</option>
                    ))}
                  </select>
                  <button class="icon-btn small" aria-label="Remove stop" onClick={() => remove(day.id, s.id)}>
                    <Icon name="close" size={14} />
                  </button>
                </span>
              </div>
            </li>
          );
        });
        if (day.stops.length) prev = day.stops[day.stops.length - 1];
        const dirStops = [...(startPrev ? [startPrev] : []), ...day.stops];
        return (
          <section class="card plan-day">
            <div class="row-between">
              <strong>
                Day {di + 1} <span class="muted small">· {formatDate(date, 'weekday')}</span>
              </strong>
              <span class="row gap">
                {dayKm > 0 && <span class="muted small">{formatDistance(dayKm, units)}</span>}
                {dirStops.length >= 2 && (
                  <a class="btn small" href={directionsUrl(dirStops)} target="_blank" rel="noopener">
                    <Icon name="nav" size={14} /> Directions
                  </a>
                )}
                {day.stops.length === 0 && plan.length > tripDays(trip) && (
                  <button class="icon-btn small" aria-label="Remove day" onClick={() => save(plan.filter((d) => d.id !== day.id))}>
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </span>
            </div>
            <input class="day-title" placeholder="Day notes (e.g. Moab → Canyonlands)" value={day.title ?? ''} onChange={(e) => updateDay(day.id, (d) => ({ ...d, title: (e.currentTarget as HTMLInputElement).value }))} />
            <ol class="plan-stops">{body}</ol>
            {adding === day.id ? (
              <StopPicker onPick={(s) => addStop(day.id, s)} onCancel={() => setAdding(null)} />
            ) : (
              <button class="btn small ghost" onClick={() => setAdding(day.id)} data-testid="add-stop">
                <Icon name="plus" size={14} /> Add stop
              </button>
            )}
          </section>
        );
      })}
      {all.length > 1 && <p class="hint">Distances are straight-line. Use Directions for driving routes in Google Maps.</p>}
    </div>
  );
}

function StopPicker({ onPick, onCancel }: { onPick: (s: Omit<PlanStop, 'id'>) => void; onCancel: () => void }) {
  const [mode, setMode] = useState<'want' | 'spots' | 'search' | 'map'>('want');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  useEffect(() => {
    if (mode !== 'search') return;
    let alive = true;
    void search(q, spots.value, 12).then((h) => alive && setHits(h));
    return () => {
      alive = false;
    };
  }, [q, mode]);

  const wantPlaces = marks.value
    .filter((m) => m.status === 'want')
    .map((m) => {
      const info = placeInfo(m.layer, m.placeId, m.name);
      const c = m.layer === 'county' ? undefined : info;
      return c?.lat != null && c.lng != null ? { kind: 'place' as const, ref: m.key, name: info.name, lat: c.lat, lng: c.lng } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const wantSpots = spots.value.filter((s) => s.status === 'want').map((s) => ({ kind: 'spot' as const, ref: s.id, name: s.name || s.autoLabel, lat: s.lat, lng: s.lng }));

  const fromMap = async () => {
    const c = mapRef.current?.getCenter();
    if (!c) return;
    const rg = await reverseGeocode(c.lng, c.lat, settings.value.units);
    onPick({ kind: 'pin', name: rg.label, lat: c.lat, lng: c.lng });
  };

  const list =
    mode === 'want'
      ? [...wantSpots, ...wantPlaces]
      : mode === 'spots'
        ? spots.value.map((s) => ({ kind: 'spot' as const, ref: s.id, name: s.name || s.autoLabel, lat: s.lat, lng: s.lng }))
        : mode === 'search'
          ? hits.map((h) => ({ kind: h.kind === 'spot' ? ('spot' as const) : ('place' as const), ref: h.kind === 'spot' ? h.id : `${h.kind}:${h.id}`, name: h.name, lat: h.lat, lng: h.lng }))
          : [];

  return (
    <div class="stop-picker">
      <div class="chips scroll">
        {(
          [
            ['want', 'Want to go'],
            ['spots', 'My spots'],
            ['search', 'Search'],
            ['map', 'Map center'],
          ] as const
        ).map(([m, label]) => (
          <button class={`chip ${mode === m ? 'on' : ''}`} onClick={() => setMode(m)}>
            {label}
          </button>
        ))}
        <button class="chip" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {mode === 'search' && <input autoFocus placeholder="Town, park, spot…" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />}
      {mode === 'map' && (
        <p class="small">
          Go to the Map tab, center the spot you want, come back and tap{' '}
          <button class="btn small" onClick={fromMap}>
            Add map center
          </button>
        </p>
      )}
      <ul class="results compact">
        {list.slice(0, 30).map((s) => (
          <li>
            <button onClick={() => onPick(s)}>{s.name}</button>
          </li>
        ))}
        {mode !== 'map' && list.length === 0 && (
          <li class="muted small">{mode === 'want' ? 'Nothing on your want-to-go list yet. Mark places or spots as "Want".' : mode === 'search' ? 'Type to search.' : 'No spots yet.'}</li>
        )}
      </ul>
    </div>
  );
}
