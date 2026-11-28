import { useState } from 'preact/hooks';
import { BottomSheet } from '../components/BottomSheet';
import { Chip, Progress } from '../components/common';
import { Icon } from '../components/Icon';
import { STATUSES, type Status } from '../../domain/status';
import { marks, trips } from '../../state/store';
import { dataVersion, mapRef, sheet } from '../../state/ui';
import { addVisit, markKey, removeVisit, setMarkNotes, setMarkStatus } from '../../db/repo';
import type { LayerId } from '../../db/types';
import { placeInfo } from '../places';
import { rollups, manifest } from '../../map/sync';
import { formatDate, todayISO } from '../../domain/dates';
import { index } from '../../data/loader';
import { requestPersistence } from '../../state/store';

export function PlaceSheet({ layer, id, name }: { layer: LayerId; id: string; name: string }) {
  void dataVersion.value;
  const key = markKey(layer, id);
  const mark = marks.value.find((m) => m.key === key);
  const info = placeInfo(layer, id, name);
  const roll = rollups.value.get(key);
  const [date, setDate] = useState(todayISO());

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
                    <Icon name="calendar" size={16} /> {formatDate(v.date)}
                    {v.tripId && <span class="tag">{trips.value.find((t) => t.id === v.tripId)?.name ?? 'Trip'}</span>}
                  </span>
                  <button class="icon-btn small" aria-label="Remove date" onClick={() => removeVisit(key, i)}>
                    <Icon name="close" size={16} />
                  </button>
                </li>
              ))}
            </ul>
            <div class="row gap">
              <input type="date" value={date} max={todayISO()} onInput={(e) => setDate((e.currentTarget as HTMLInputElement).value)} />
              <button class="btn" onClick={() => date && addVisit(key, date)}>
                Add date
              </button>
            </div>
          </section>
          <section class="card">
            <h3>Notes</h3>
            <textarea rows={3} placeholder="What did you do here?" value={mark.notes} onBlur={(e) => setMarkNotes(key, (e.currentTarget as HTMLTextAreaElement).value)} />
          </section>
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
