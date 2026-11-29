import { useState } from 'preact/hooks';
import { BottomSheet } from '../components/BottomSheet';
import { Chip, Progress } from '../components/common';
import { Icon } from '../components/Icon';
import { STATUSES, type Status } from '../../domain/status';
import { marks, trips } from '../../state/store';
import { dataVersion, mapRef, sheet } from '../../state/ui';
import { addVisitRange, markKey, removeVisit, setMarkNotes, setMarkStatus } from '../../db/repo';
import { MediaGallery } from '../media/MediaGallery';
import { JournalCard } from '../journal/Journal';
import type { LayerId } from '../../db/types';
import { placeInfo } from '../places';
import { rollups, manifest } from '../../map/sync';
import { formatRange, todayISO } from '../../domain/dates';
import { index } from '../../data/loader';
import { requestPersistence } from '../../state/store';

export function PlaceSheet({ layer, id, name }: { layer: LayerId; id: string; name: string }) {
  void dataVersion.value;
  const key = markKey(layer, id);
  const mark = marks.value.find((m) => m.key === key);
  const info = placeInfo(layer, id, name);
  const roll = rollups.value.get(key);
  const [date, setDate] = useState(todayISO());
  const [endDate, setEndDate] = useState('');

  const set = async (s: Status) => {
    await setMarkStatus(layer, id, info.name, mark?.status === s ? null : s);
    void requestPersistence();
  };

  const progress = useProgress(layer, id);
  const close = () => {
    sheet.value = null;
    mapRef.current?.select(null, null);
  };

  return (
    <BottomSheet title={info.name} subtitle={info.subtitle} onClose={close} initial="half" testId="place-sheet">
      <div class="status-grid" role="group" aria-label="Status">
        {STATUSES.map((s) => (
          <Chip on={mark?.status === s.id} color={s.color} onClick={() => set(s.id)} testId={`status-${s.id}`}>
            {s.label}
          </Chip>
        ))}
      </div>
      {!mark && roll && roll.implied > 1 && <p class="hint">Lightly shaded because you've been to places inside it.</p>}

      {progress && (
        <section class="card">
          <div class="row-between">
            <strong>{progress.label}</strong>
            <span class="muted">
              {progress.been} of {progress.total}
            </span>
          </div>
          <Progress value={progress.been} total={progress.total} />
        </section>
      )}

      {mark && (
        <>
          <section class="card">
            <h3>Visits</h3>
            {mark.visits.length === 0 && <p class="muted small">No dates yet. Add when you were here to see it in your timeline and yearly stats.</p>}
            <ul class="list">
              {mark.visits.map((v, i) => (
                <li class="row-between">
                  <span>
                    <Icon name="calendar" size={16} /> {formatRange(v.date, v.end)}
                    {v.tripId && <span class="tag">{trips.value.find((t) => t.id === v.tripId)?.name ?? 'Trip'}</span>}
                  </span>
                  <button class="icon-btn small" aria-label="Remove date" onClick={() => removeVisit(key, i)}>
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ul>
            <div class="row gap wrap">
              <label class="mini">
                From
                <input type="date" value={date} onInput={(e) => setDate((e.currentTarget as HTMLInputElement).value)} data-testid="visit-from" />
              </label>
              <label class="mini">
                To (optional)
                <input type="date" value={endDate} min={date} onInput={(e) => setEndDate((e.currentTarget as HTMLInputElement).value)} data-testid="visit-to" />
              </label>
              <button
                class="btn"
                onClick={async () => {
                  if (!date) return;
                  await addVisitRange(key, date, endDate || undefined);
                  setEndDate('');
                }}
                data-testid="add-visit"
              >
                Add dates
              </button>
            </div>
          </section>
          <section class="card">
            <h3>About this place</h3>
            <textarea rows={2} placeholder="General notes (for notes tied to a date, use the journal below)" value={mark.notes} onBlur={(e) => setMarkNotes(key, (e.currentTarget as HTMLTextAreaElement).value)} />
          </section>
          <MediaGallery target={{ placeKey: key }} ranges={mark.visits.map((v) => ({ from: v.date, to: v.end ?? v.date }))} />
          <JournalCard target={{ placeKey: key }} defaultRange={mark.visits.length ? { from: mark.visits[mark.visits.length - 1].date, to: mark.visits[mark.visits.length - 1].end ?? mark.visits[mark.visits.length - 1].date } : undefined} />
        </>
      )}
      {info.lng != null && info.lat != null && (
        <button class="btn ghost" onClick={() => mapRef.current?.flyTo(info.lng!, info.lat!, layer === 'country' ? 4 : layer === 'admin1' ? 5.5 : 9)}>
          <Icon name="pin" size={18} /> Zoom to
        </button>
      )}
    </BottomSheet>
  );
}

function useProgress(layer: LayerId, id: string): { label: string; been: number; total: number } | null {
  const m = manifest.value;
  const r = rollups.value;
  if (!m) return null;
  const beenKey = (k: string) => {
    const v = r.get(k);
    return v ? Math.max(v.explicit, v.implied) >= 2 : false;
  };
  if (layer === 'country') {
    const total = m.admin1ByCountry[id] ?? 0;
    if (total < 2) return null;
    let been = 0;
    for (const a of index.admin1.values()) if (a.c === id && beenKey(`admin1:${a.id}`)) been++;
    return { label: id === 'USA' ? 'States' : 'States / provinces', been, total };
  }
  if (layer === 'admin1') {
    const a = index.admin1.get(id);
    if (!a || a.c !== 'USA' || !a.fips) return null;
    const total = m.countiesByState[a.fips] ?? 0;
    let been = 0;
    for (const k of r.keys()) if (k.startsWith(`county:${a.fips}`) && beenKey(k)) been++;
    return { label: 'Counties', been, total };
  }
  return null;
}
