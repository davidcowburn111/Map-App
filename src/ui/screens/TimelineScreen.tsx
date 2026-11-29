import { useMemo, useState } from 'preact/hooks';
import { db } from '../../db/db';
import type { LayerId, Photo } from '../../db/types';
import { entries, marks, mediaIndex, settings, spots, stays, trips } from '../../state/store';
import { dataVersion, mapRef, sheet, shareImageReq, showToast, tab, timelineOnMap, timelinePeriod } from '../../state/ui';
import { currentTimeline } from '../timelineData';
import { timelineRoute, type TimelineItem } from '../../domain/timeline';
import { addDays, formatDate, formatRange, todayISO, type ISODate } from '../../domain/dates';
import { Icon } from '../components/Icon';
import { Empty } from '../components/common';
import { MediaThumb, MediaViewer } from '../media/MediaGallery';
import { useLive } from '../media/useLive';
import { ShareLinkButton } from '../account/ShareLinks';
import { exportSpots } from './ExportImportCard';

const KIND_ICON: Record<TimelineItem['kind'], string> = { stay: 'tent', visit: 'flag', note: 'edit', photos: 'camera', spot: 'pin' };

function presets(): { label: string; from: ISODate | null; to: ISODate | null }[] {
  const t = todayISO();
  const y = Number(t.slice(0, 4));
  return [
    { label: 'All time', from: null, to: null },
    { label: 'This year', from: `${y}-01-01`, to: `${y}-12-31` },
    { label: `${y - 1}`, from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
    { label: 'Last 30 days', from: addDays(t, -29), to: t },
  ];
}

export function TimelineScreen() {
  void dataVersion.value;
  const p = timelinePeriod.value;
  const [custom, setCustom] = useState(false);
  const [from, setFrom] = useState(p.from ?? addDays(todayISO(), -30));
  const [to, setTo] = useState(p.to ?? todayISO());
  const [when, setWhen] = useState('');
  const tl = useMemo(() => currentTimeline(p.from, p.to), [p, marks.value, stays.value, spots.value, entries.value, mediaIndex.value]);

  const setPeriod = (from: ISODate | null, to: ISODate | null, label: string) => (timelinePeriod.value = { from, to, label });
  const groups = useMemo(() => {
    const out: { month: string; items: TimelineItem[] }[] = [];
    for (const it of [...tl.items].reverse()) {
      const month = new Date(`${it.start}T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
      if (out[out.length - 1]?.month !== month) out.push({ month, items: [] });
      out[out.length - 1].items.push(it);
    }
    return out;
  }, [tl]);

  const showOnMap = () => {
    const { coords } = timelineRoute(tl.items);
    if (!coords.length) return showToast('Nothing with a location in this period');
    timelineOnMap.value = true;
    tab.value = 'map';
    const lngs = coords.map((c) => c[0]), lats = coords.map((c) => c[1]);
    setTimeout(() => mapRef.current?.fitBounds([Math.min(...lngs) - 0.2, Math.min(...lats) - 0.2, Math.max(...lngs) + 0.2, Math.max(...lats) + 0.2], 11), 60);
  };

  const exportGpx = async () => {
    const ids = new Set(tl.items.filter((i) => i.spotId && (i.kind === 'stay' || i.kind === 'spot')).map((i) => i.spotId!));
    const list = spots.value.filter((s) => ids.has(s.id) && !(settings.value.exportSkipSecret && s.secret));
    try {
      await exportSpots('gpx', list, `Roamlog ${p.label}`, { route: [{ name: `Where I went — ${p.label}`, coords: timelineRoute(tl.items, !settings.value.exportSkipSecret).coords }] });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') showToast((e as Error).message);
    }
  };

  const open = (it: TimelineItem) => {
    if (it.spotId) {
      const s = spots.value.find((x) => x.id === it.spotId);
      tab.value = 'map';
      if (s) setTimeout(() => mapRef.current?.flyTo(s.lng, s.lat, 12), 60);
      sheet.value = { type: 'spot', id: it.spotId };
    } else if (it.placeKey) {
      const i = it.placeKey.indexOf(':');
      tab.value = 'map';
      if (it.lng != null && it.lat != null) setTimeout(() => mapRef.current?.flyTo(it.lng!, it.lat!, 6), 60);
      sheet.value = { type: 'place', layer: it.placeKey.slice(0, i) as LayerId, id: it.placeKey.slice(i + 1), name: it.title };
    }
  };

  return (
    <div class="screen" data-testid="timeline-screen">
      <div class="row-between wrap">
        <h1>Timeline</h1>
        <div class="row gap">
          <button class="btn small" onClick={showOnMap} data-testid="timeline-map">
            <Icon name="map" size={16} /> Map
          </button>
          <button class="btn small" onClick={() => (shareImageReq.value = { extent: 'timeline', from: p.from, to: p.to })} data-testid="timeline-image">
            <Icon name="camera" size={16} /> Image
          </button>
          <ShareLinkButton small kind="period" period={{ from: p.from, to: p.to, label: p.label }} />
        </div>
      </div>

      <div class="chips scroll period-chips">
        {presets().map((x) => (
          <button class={`chip ${!custom && p.label === x.label ? 'on' : ''}`} onClick={() => (setCustom(false), setPeriod(x.from, x.to, x.label))}>
            {x.label}
          </button>
        ))}
        {trips.value.slice(0, 6).map((t) => (
          <button class={`chip ${p.label === t.name ? 'on' : ''}`} onClick={() => (setCustom(false), setPeriod(t.start, t.end ?? todayISO(), t.name))}>
            <i class="dot" style={{ background: t.color }} /> {t.name}
          </button>
        ))}
        <button class={`chip ${custom ? 'on' : ''}`} onClick={() => setCustom(true)} data-testid="period-custom">
          Custom…
        </button>
      </div>
      {custom && (
        <div class="row gap wrap card">
          <label class="mini">
            From
            <input type="date" value={from} onInput={(e) => setFrom((e.currentTarget as HTMLInputElement).value)} data-testid="period-from" />
          </label>
          <label class="mini">
            To
            <input type="date" value={to} min={from} onInput={(e) => setTo((e.currentTarget as HTMLInputElement).value)} data-testid="period-to" />
          </label>
          <button class="btn primary small" onClick={() => from && to && setPeriod(from, to, formatRange(from, to))} data-testid="period-apply">
            Show
          </button>
        </div>
      )}
      <div class="row gap where-was-i">
        <label class="mini grow">
          Where was I on…
          <input type="date" value={when} onInput={(e) => setWhen((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <button class="btn small" disabled={!when} onClick={() => when && (setCustom(false), setPeriod(when, when, formatDate(when, 'long')))}>
          Look up
        </button>
      </div>

      <div class="timeline-summary" data-testid="timeline-summary">
        <div class="grow">
          <strong>{p.label}</strong>
          <small class="block muted">
            {(() => {
              if (!tl.first) return '';
              const a0 = p.from ?? tl.first;
              const b0 = p.to ?? tl.last ?? a0;
              const span = formatRange(a0, b0 !== a0 ? b0 : undefined);
              return span === p.label ? '' : `${span} · `;
            })()}
            {tl.days} day{tl.days === 1 ? '' : 's'} · {tl.nights} night{tl.nights === 1 ? '' : 's'} camped · {tl.places} place{tl.places === 1 ? '' : 's'}
          </small>
        </div>
        <button class="btn ghost small" onClick={exportGpx} disabled={!tl.items.length}>
          <Icon name="download" size={16} /> GPX
        </button>
      </div>

      {tl.items.length === 0 && (
        <Empty>
          Nothing here yet. Add dates to places you've been, check in at camp spots, write notes or add photos — they all build your timeline.
        </Empty>
      )}
      {groups.map((g) => (
        <section>
          <h3 class="month">{g.month}</h3>
          <ol class="tl">
            {g.items.map((it) => (
              <li class={`tl-row kind-${it.kind}`} data-testid="timeline-item">
                <span class="tl-icon">
                  <Icon name={KIND_ICON[it.kind]} size={16} />
                </span>
                <div class="tl-body">
                  <button class="tl-head" onClick={() => open(it)}>
                    <span class="tl-dates">{formatRange(it.start, it.end !== it.start ? it.end : undefined)}</span>
                    <strong>{it.title}</strong>
                    <small class="muted">{it.subtitle}</small>
                  </button>
                  {it.text && <p class="notes small">{it.text}</p>}
                  {it.photoIds.length > 0 && <TimelinePhotos ids={it.photoIds} />}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function TimelinePhotos({ ids }: { ids: string[] }) {
  const rows = useLive(async () => (await db.photos.bulkGet(ids)).filter((p): p is Photo => !!p), [ids.join(',')], [] as Photo[]);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div class="tl-photos">
      {rows.slice(0, 6).map((p, i) => (
        <MediaThumb p={p} size={72} onClick={() => setOpen(i)} />
      ))}
      {rows.length > 6 && <span class="more-count">+{rows.length - 6}</span>}
      {open != null && rows[open] && <MediaViewer items={rows} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}
