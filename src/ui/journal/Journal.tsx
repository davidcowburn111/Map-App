import { useState } from 'preact/hooks';
import type { Entry } from '../../db/types';
import { deleteEntry, saveEntry } from '../../db/repo';
import { entries } from '../../state/store';
import { formatDate, formatRange, todayISO, type ISODate } from '../../domain/dates';
import { Icon } from '../components/Icon';
import { MediaGallery } from '../media/MediaGallery';

export interface JournalTarget {
  spotId?: string;
  placeKey?: string;
  tripId?: string;
}

export const entryDates = (e: Pick<Entry, 'start' | 'end' | 'time'>) => `${formatRange(e.start, e.end && e.end !== e.start ? e.end : undefined)}${e.time ? ` · ${e.time}` : ''}`;

function matches(e: Entry, t: JournalTarget) {
  if (t.spotId) return e.spotId === t.spotId;
  if (t.placeKey) return e.placeKey === t.placeKey;
  if (t.tripId) return e.tripId === t.tripId;
  return false;
}

/** Notes tied to when you were somewhere — a day or a range of days, optionally a time. */
export function JournalCard({ target, defaultRange, title = 'Notes' }: { target: JournalTarget; defaultRange?: { from: ISODate; to: ISODate }; title?: string }) {
  const list = entries.value.filter((e) => matches(e, target)).sort((a, b) => b.start.localeCompare(a.start) || (b.time ?? '').localeCompare(a.time ?? ''));
  const [editing, setEditing] = useState<Partial<Entry> | null>(null);
  return (
    <section class="card" data-testid="journal">
      <div class="row-between">
        <h3>{title}</h3>
        <button class="btn small" onClick={() => setEditing({ start: defaultRange?.from ?? todayISO(), end: defaultRange && defaultRange.to !== defaultRange.from ? defaultRange.to : undefined, text: '' })} data-testid="add-note">
          <Icon name="edit" size={16} /> Add note
        </button>
      </div>
      {editing && !editing.id && <EntryForm entry={editing} target={target} onDone={() => setEditing(null)} />}
      {list.length === 0 && !editing && <p class="muted small">Write what happened, tied to the day (or days) you were here. Notes show up in your timeline.</p>}
      <ul class="journal-list">
        {list.map((e) =>
          editing?.id === e.id ? (
            <li>
              <EntryForm entry={editing} target={target} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li>
              <div class="row-between">
                <strong class="small">{entryDates(e)}</strong>
                <span class="row">
                  <button class="icon-btn small" aria-label="Edit note" onClick={() => setEditing(e)}>
                    <Icon name="edit" size={14} />
                  </button>
                  <button class="icon-btn small" aria-label="Delete note" onClick={() => confirm('Delete this note? Its photos stay.') && deleteEntry(e.id)}>
                    <Icon name="trash" size={14} />
                  </button>
                </span>
              </div>
              <p class="notes">{e.text}</p>
              <MediaGallery target={{ entryId: e.id, spotId: e.spotId, placeKey: e.placeKey }} title="Photos for this note" ranges={[{ from: e.start, to: e.end ?? e.start }]} testId="note-media" />
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

function EntryForm({ entry, target, onDone }: { entry: Partial<Entry>; target: JournalTarget; onDone: () => void }) {
  const [start, setStart] = useState(entry.start ?? todayISO());
  const [end, setEnd] = useState(entry.end ?? '');
  const [time, setTime] = useState(entry.time ?? '');
  const [text, setText] = useState(entry.text ?? '');
  const save = async () => {
    if (!text.trim()) return;
    await saveEntry({ ...(entry.id ? { id: entry.id } : {}), ...target, start, end: end && end > start ? end : null, time: time || undefined, text: text.trim() });
    onDone();
  };
  return (
    <div class="entry-form" data-testid="note-form">
      <div class="row gap wrap">
        <label class="mini">
          From
          <input type="date" value={start} onInput={(e) => setStart((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="mini">
          To (optional)
          <input type="date" value={end} min={start} onInput={(e) => setEnd((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <label class="mini">
          Time
          <input type="time" value={time} onInput={(e) => setTime((e.currentTarget as HTMLInputElement).value)} />
        </label>
      </div>
      <textarea rows={4} placeholder="What happened? Who was there? What would you tell a friend?" value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} data-testid="note-text" />
      <div class="row gap">
        <button class="btn primary small" onClick={save} disabled={!text.trim()} data-testid="save-note">
          Save note
        </button>
        <button class="btn ghost small" onClick={onDone}>
          Cancel
        </button>
        {!entry.id && start && (
          <span class="muted small">
            {end && end > start ? `${Math.round((Date.parse(end) - Date.parse(start)) / 864e5) + 1} days` : formatDate(start, 'weekday')}
          </span>
        )}
      </div>
    </div>
  );
}

