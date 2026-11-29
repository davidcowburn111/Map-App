import { useState } from 'preact/hooks';
import { marks, settings, spots, stays, trips, updateSettings } from '../../state/store';
import { mapRef, routeTripId, sheet, shareImageReq, showToast, tab, timelinePeriod } from '../../state/ui';
import { JournalCard } from '../journal/Journal';
import { TripPlan } from '../trips/TripPlan';
import { TripChecklists } from '../trips/Checklists';
import { TripExpenses } from '../trips/Expenses';
import { exportSpots } from './ExportImportCard';
import { ShareLinkButton } from '../account/ShareLinks';
import { deleteTrip, saveTrip, TRIP_COLORS } from '../../db/repo';
import type { Trip } from '../../db/types';
import { addDays, formatDate, formatRange, todayISO, type ISODate } from '../../domain/dates';
import { nightCount } from '../../domain/stayRules';
import { Empty, Field } from '../components/common';
import { Icon } from '../components/Icon';
import { STATUS_BY_ID } from '../../domain/status';
import { LAYER_LABEL } from '../places';

export function TripsScreen() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Partial<Trip> | null>(null);
  const open = trips.value.find((t) => t.id === openId);

  if (editing) return <TripForm trip={editing} onDone={(id) => { setEditing(null); if (id) setOpenId(id); }} />;
  if (open) return <TripDetail trip={open} onBack={() => setOpenId(null)} onEdit={() => setEditing(open)} />;

  const active = settings.value.activeTripId;
  return (
    <div class="screen" data-testid="trips-screen">
      <div class="row-between">
        <h1>Trips</h1>
        <button class="btn primary" onClick={() => setEditing({ name: '', start: todayISO() })} data-testid="new-trip">
          <Icon name="plus" size={18} /> New trip
        </button>
      </div>
      {trips.value.length === 0 && (
        <Empty>
          Group your camp spots and visits into trips. While a trip is active, everything you log with a date inside it is added automatically.
        </Empty>
      )}
      <ul class="trip-list">
        {trips.value.map((t) => {
          const n = stays.value.filter((s) => s.tripId === t.id).reduce((a, s) => a + nightCount(s, todayISO()), 0);
          const places = marks.value.filter((m) => m.tripIds.includes(t.id)).length;
          return (
            <li>
              <button onClick={() => setOpenId(t.id)}>
                <i class="trip-color" style={{ background: t.color }} />
                <span class="grow">
                  <strong>{t.name}</strong>
                  {active === t.id && <span class="tag on">Active</span>}
                  <small class="block muted">
                    {formatRange(t.start, t.end)} · {n} night{n === 1 ? '' : 's'} · {places} place{places === 1 ? '' : 's'}
                  </small>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TripForm({ trip, onDone }: { trip: Partial<Trip>; onDone: (id?: string) => void }) {
  const [name, setName] = useState(trip.name ?? '');
  const [start, setStart] = useState<ISODate>(trip.start ?? todayISO());
  const [end, setEnd] = useState<string>(trip.end ?? '');
  const [color, setColor] = useState(trip.color ?? TRIP_COLORS[trips.value.length % TRIP_COLORS.length]);
  const [notes, setNotes] = useState(trip.notes ?? '');
  const [makeActive, setMakeActive] = useState(!trip.id);

  const save = async () => {
    if (!name.trim()) return;
    const t = await saveTrip({ ...(trip.id ? { id: trip.id } : {}), name: name.trim(), start, end: end || null, color, notes });
    if (makeActive) await updateSettings({ activeTripId: t.id });
    onDone(t.id);
  };

  return (
    <div class="screen">
      <div class="row-between">
        <h1>{trip.id ? 'Edit trip' : 'New trip'}</h1>
        <button class="icon-btn" aria-label="Cancel" onClick={() => onDone()}>
          <Icon name="close" />
        </button>
      </div>
      <Field label="Name">
        <input value={name} placeholder="e.g. Utah canyon loop" onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} data-testid="trip-name" />
      </Field>
      <div class="grid2">
        <Field label="Start">
          <input type="date" value={start} onInput={(e) => setStart((e.currentTarget as HTMLInputElement).value)} />
        </Field>
        <Field label="End" hint="Leave blank if ongoing">
          <input type="date" value={end} min={start} onInput={(e) => setEnd((e.currentTarget as HTMLInputElement).value)} />
        </Field>
      </div>
      <Field label="Color">
        <div class="chips">
          {TRIP_COLORS.map((c) => (
            <button class={`swatch-btn ${c === color ? 'on' : ''}`} style={{ background: c }} aria-label={c} onClick={() => setColor(c)} />
          ))}
        </div>
      </Field>
      <Field label="Notes">
        <textarea rows={3} value={notes} onInput={(e) => setNotes((e.currentTarget as HTMLTextAreaElement).value)} />
      </Field>
      {!trip.id && (
        <label class="check">
          <input type="checkbox" checked={makeActive} onChange={(e) => setMakeActive((e.currentTarget as HTMLInputElement).checked)} />
          <span>Make this the active trip</span>
        </label>
      )}
      <button class="btn primary block" onClick={save} disabled={!name.trim()} data-testid="save-trip">
        Save trip
      </button>
    </div>
  );
}

type TimelineItem =
  | { kind: 'stay'; date: ISODate; spotId: string; nights: number; label: string; ongoing: boolean }
  | { kind: 'visit'; date: ISODate; key: string; label: string; detail: string; color: string };

type TripTab = 'timeline' | 'plan' | 'lists' | 'costs';

function TripDetail({ trip, onBack, onEdit }: { trip: Trip; onBack: () => void; onEdit: () => void }) {
  const [view, setView] = useState<TripTab>('timeline');
  const today = todayISO();
  const tripStays = stays.value.filter((s) => s.tripId === trip.id);
  const spotById = new Map(spots.value.map((s) => [s.id, s]));
  const items: TimelineItem[] = [];
  for (const s of tripStays) {
    const sp = spotById.get(s.spotId);
    items.push({ kind: 'stay', date: s.arrive, spotId: s.spotId, nights: nightCount(s, today), label: sp?.name || sp?.autoLabel || 'Camp spot', ongoing: !s.depart });
  }
  for (const m of marks.value)
    for (const v of m.visits)
      if (v.tripId === trip.id)
        items.push({ kind: 'visit', date: v.date, key: m.key, label: m.name, detail: `${LAYER_LABEL[m.layer]} · ${STATUS_BY_ID[m.status].label}`, color: STATUS_BY_ID[m.status].color });
  items.sort((a, b) => a.date.localeCompare(b.date));
  const nights = tripStays.reduce((a, s) => a + nightCount(s, today), 0);
  const isActive = settings.value.activeTripId === trip.id;

  const showOnMap = () => {
    routeTripId.value = trip.id;
    const pts = tripStays.map((s) => spotById.get(s.spotId)).filter(Boolean) as { lng: number; lat: number }[];
    tab.value = 'map';
    if (pts.length) {
      const lngs = pts.map((p) => p.lng), lats = pts.map((p) => p.lat);
      setTimeout(() => mapRef.current?.fitBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], 11), 50);
    }
  };

  const days = Math.max(1, (trip.end ? Math.round((Date.parse(trip.end) - Date.parse(trip.start)) / 864e5) : Math.round((Date.parse(today) - Date.parse(trip.start)) / 864e5)) + 1);

  const exportTrip = async (format: 'gpx' | 'kml') => {
    const ids = new Set([...tripStays.map((s) => s.spotId), ...spots.value.filter((s) => s.tripId === trip.id).map((s) => s.id)]);
    const list = spots.value.filter((s) => ids.has(s.id) && !(settings.value.exportSkipSecret && s.secret));
    const stayRoute = tripStays
      .slice()
      .sort((a, b) => a.arrive.localeCompare(b.arrive))
      .map((s) => spotById.get(s.spotId))
      .filter((s): s is NonNullable<typeof s> => !!s)
      .map((s) => [s.lng, s.lat] as [number, number]);
    const planStops = (trip.plan ?? []).flatMap((d) => d.stops);
    const planned = planStops.filter((p) => p.kind !== 'spot' || !ids.has(p.ref ?? ''));
    try {
      await exportSpots(format, list, trip.name, {
        route: [
          { name: `${trip.name} — camped`, coords: stayRoute },
          { name: `${trip.name} — plan`, coords: planStops.map((p) => [p.lng, p.lat] as [number, number]) },
        ],
        extraPoints: planned.map((p) => ({ name: p.name, lat: p.lat, lng: p.lng, desc: p.note })),
      });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') showToast(`Export failed: ${(e as Error).message}`);
    }
  };

  return (
    <div class="screen" data-testid="trip-detail">
      <div class="row-between">
        <button class="icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" />
        </button>
        <div class="row gap">
          <button class="btn small" onClick={onEdit}>
            <Icon name="edit" size={16} /> Edit
          </button>
          <button
            class="btn small danger"
            onClick={async () => {
              if (confirm('Delete this trip? Spots and places stay; they are just unlinked.')) {
                await deleteTrip(trip.id);
                onBack();
              }
            }}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>
      <h1>
        <i class="trip-color" style={{ background: trip.color }} /> {trip.name}
      </h1>
      <p class="muted">
        {formatRange(trip.start, trip.end)} · {days} day{days === 1 ? '' : 's'} · {nights} night{nights === 1 ? '' : 's'} camped
      </p>
      {trip.notes && <p class="notes">{trip.notes}</p>}
      <div class="row gap wrap">
        <button class={`btn ${isActive ? '' : 'primary'}`} onClick={() => updateSettings({ activeTripId: isActive ? null : trip.id })}>
          <Icon name="flag" size={16} /> {isActive ? 'End active trip' : 'Make active'}
        </button>
        <button class="btn" onClick={showOnMap} disabled={tripStays.length === 0}>
          <Icon name="route" size={16} /> Route on map
        </button>
        <button class="btn" onClick={() => (shareImageReq.value = { extent: 'trip', tripId: trip.id })} data-testid="trip-share-image">
          <Icon name="camera" size={16} /> Image
        </button>
        <ShareLinkButton kind="trip" tripId={trip.id} />
        <button class="btn" onClick={() => exportTrip('gpx')}>
          GPX
        </button>
        <button class="btn" onClick={() => exportTrip('kml')}>
          KML
        </button>
      </div>

      <div class="tabs" role="tablist">
        {(
          [
            ['timeline', 'Timeline'],
            ['plan', 'Plan'],
            ['lists', 'Lists'],
            ['costs', 'Costs'],
          ] as [TripTab, string][]
        ).map(([v, label]) => (
          <button role="tab" aria-selected={view === v} class={view === v ? 'on' : ''} onClick={() => setView(v)} data-testid={`trip-tab-${v}`}>
            {label}
          </button>
        ))}
      </div>
      {view === 'plan' && <TripPlan trip={trip} />}
      {view === 'lists' && <TripChecklists tripId={trip.id} />}
      {view === 'costs' && <TripExpenses trip={trip} />}
      {view === 'timeline' && (
      <>
      <button class="btn small" onClick={() => ((timelinePeriod.value = { from: trip.start, to: trip.end ?? today, label: trip.name }), (tab.value = 'timeline'))} data-testid="trip-full-timeline">
        <Icon name="calendar" size={16} /> Full timeline with notes & photos
      </button>
      <JournalCard target={{ tripId: trip.id }} defaultRange={(() => {
        const d = today >= trip.start && (!trip.end || today <= trip.end) ? today : trip.start;
        return { from: d, to: d };
      })()} title="Trip notes" />
      {items.length === 0 && <Empty>Nothing yet. Check in at camp spots or add visit dates to places during {formatRange(trip.start, trip.end ?? addDays(today, 0))}.</Empty>}
      <ol class="timeline">
        {items.map((it) => (
          <li>
            <span class="tl-date">{formatDate(it.date, 'weekday')}</span>
            {it.kind === 'stay' ? (
              <button
                class="tl-item"
                onClick={() => {
                  tab.value = 'map';
                  const sp = spotById.get(it.spotId);
                  if (sp) setTimeout(() => mapRef.current?.flyTo(sp.lng, sp.lat, 13), 50);
                  sheet.value = { type: 'spot', id: it.spotId };
                }}
              >
                <Icon name="tent" size={16} /> <strong>{it.label}</strong>
                <small class="block muted">
                  {it.nights} night{it.nights === 1 ? '' : 's'}
                  {it.ongoing ? ' · here now' : ''}
                </small>
              </button>
            ) : (
              <div class="tl-item">
                <i class="dot" style={{ background: it.color }} /> <strong>{it.label}</strong>
                <small class="block muted">{it.detail}</small>
              </div>
            )}
          </li>
        ))}
      </ol>
      </>
      )}
    </div>
  );
}
