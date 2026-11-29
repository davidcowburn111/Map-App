import { useState } from 'preact/hooks';
import { BottomSheet } from '../components/BottomSheet';
import { Icon } from '../components/Icon';
import { Stars } from '../components/common';
import { StayCard, useStayEval } from '../components/StayCard';
import { settings, spots, stays, trips } from '../../state/store';
import { mapRef, sheet, showToast } from '../../state/ui';
import { addStay, checkIn, checkOut, deleteSpot, deleteStay } from '../../db/repo';
import { MediaGallery } from '../media/MediaGallery';
import { JournalCard } from '../journal/Journal';
import { ACCESS_LABEL, KIND_LABEL, LAND_LABEL, LEVEL, SHADE, SPOT_STATUS_LABEL } from '../labels';
import { formatCoords } from '../../domain/geo';
import { addDays, formatDate, formatRange, todayISO } from '../../domain/dates';
import { nightCount } from '../../domain/stayRules';
import { SPOT_COLORS } from '../../map/style';
import { SunCard, WeatherCard } from '../components/SunWeather';
import { shareText, shareOrSaveFile } from '../../platform';
import { spotsToGpx } from '../../data/gpx';

export function SpotSheet({ id }: { id: string }) {
  const spot = spots.value.find((s) => s.id === id);
  const spotStays = stays.value.filter((s) => s.spotId === id).sort((a, b) => b.arrive.localeCompare(a.arrive));
  const ongoing = spotStays.find((s) => !s.depart);
  const ev = useStayEval(id);
  const [addingStay, setAddingStay] = useState(false);
  const [arrive, setArrive] = useState(addDays(todayISO(), -2));
  const [depart, setDepart] = useState(todayISO());

  if (!spot) return null;
  const title = spot.name || spot.autoLabel;
  const close = () => (sheet.value = null);

  const doCheckIn = async () => {
    if (ev && (ev.level === 'limit' || ev.level === 'over')) {
      if (!confirm(`You've used ${ev.areaNights} of ${settings.value.stayRules.limitNights} nights within ${settings.value.stayRules.radiusMi} mi. Check in anyway?`)) return;
    }
    await checkIn(id);
    showToast('Checked in for tonight');
  };

  const share = async () => {
    try {
      const shared = await shareText({ title, text: `${title}\n${formatCoords(spot.lat, spot.lng)}`, url: `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lng}` });
      if (!shared) showToast('Copied to clipboard');
    } catch {
      /* cancelled */
    }
  };
  const shareGpx = async () => {
    const name = (spot.name || spot.autoLabel).replace(/[^\w\- ]+/g, '').trim().slice(0, 40) || 'spot';
    const file = new File([spotsToGpx([spot], { stays: spotStays, name: title })], `${name}.gpx`, { type: 'application/gpx+xml' });
    try {
      await shareOrSaveFile(file, { title });
    } catch {
      /* cancelled */
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(formatCoords(spot.lat, spot.lng));
      showToast('Coordinates copied');
    } catch {
      showToast(formatCoords(spot.lat, spot.lng));
    }
  };

  const remove = async () => {
    if (!confirm('Delete this spot, its stays and photos?')) return;
    await deleteSpot(id);
    close();
  };

  const trip = trips.value.find((t) => t.id === spot.tripId);
  const geoLink = `geo:${spot.lat},${spot.lng}?q=${spot.lat},${spot.lng}(${encodeURIComponent(title)})`;

  return (
    <BottomSheet
      title={title}
      subtitle={
        <>
          <i class="dot" style={{ background: SPOT_COLORS[spot.status] }} /> {SPOT_STATUS_LABEL[spot.status]} · {KIND_LABEL[spot.kind]} · {LAND_LABEL[spot.landManager]}
        </>
      }
      onClose={close}
      initial="half"
      testId="spot-sheet"
    >
      {spot.name && <p class="muted small">{spot.autoLabel}</p>}
      <button class="coords" onClick={copy} aria-label="Copy coordinates">
        <Icon name="copy" size={16} /> {formatCoords(spot.lat, spot.lng)}
        {spot.altitudeM != null && <span class="muted"> · {Math.round(spot.altitudeM * 3.281).toLocaleString()} ft</span>}
      </button>

      <div class="action-row">
        {ongoing ? (
          <button class="btn primary" onClick={() => checkOut(ongoing.id)}>
            <Icon name="check" size={18} /> Check out
          </button>
        ) : (
          <button class="btn primary" onClick={doCheckIn} data-testid="check-in">
            <Icon name="tent" size={18} /> Check in tonight
          </button>
        )}
        <a class="btn" href={geoLink}>
          <Icon name="nav" size={18} /> Navigate
        </a>
        <button class="btn" onClick={share}>
          <Icon name="share" size={18} /> Share
        </button>
        <button class="btn" onClick={() => (sheet.value = { type: 'spotForm', id, lng: spot.lng, lat: spot.lat })}>
          <Icon name="edit" size={18} /> Edit
        </button>
      </div>

      {(spotStays.length > 0 || (ev && ev.areaNights > 0)) && <StayCard spotId={id} />}

      <WeatherCard lat={spot.lat} lng={spot.lng} />
      <SunCard lat={spot.lat} lng={spot.lng} />

      <MediaGallery
        target={{ spotId: id }}
        ranges={[
          ...spotStays.map((st) => ({ from: st.arrive, to: st.depart ?? todayISO(), label: st.depart ? formatRange(st.arrive, st.depart) : `Since ${formatDate(st.arrive)}` })),
          { from: todayISO(new Date(spot.createdAt)), to: todayISO(new Date(spot.createdAt)), label: `Day you added it (${formatDate(todayISO(new Date(spot.createdAt)))})` },
        ]}
      />
      <JournalCard target={{ spotId: id }} defaultRange={spotStays[0] ? { from: spotStays[0].arrive, to: spotStays[0].depart ? addDays(spotStays[0].depart, -1) : todayISO() } : undefined} />

      <section class="card">
        <dl class="facts">
          <dt>Access</dt>
          <dd>{ACCESS_LABEL[spot.access]}</dd>
          {spot.maxRigFt != null && (
            <>
              <dt>Max rig</dt>
              <dd>{spot.maxRigFt} ft</dd>
            </>
          )}
          <dt>Water</dt>
          <dd>{spot.water ? 'Yes, nearby' : 'No'}</dd>
          <dt>Shade</dt>
          <dd>{SHADE[spot.shade]}</dd>
          <dt>Ground</dt>
          <dd>{LEVEL[spot.level]}</dd>
          {spot.signal.length > 0 && (
            <>
              <dt>Signal</dt>
              <dd>
                {spot.signal.map((s) => (
                  <span class="tag">
                    {s.carrier}: {'▮'.repeat(s.bars)}
                    {'▯'.repeat(4 - s.bars)}
                    {s.data === false ? ' no data' : ''}
                  </span>
                ))}
              </dd>
            </>
          )}
          {spot.rating ? (
            <>
              <dt>Rating</dt>
              <dd>
                <Stars value={spot.rating} />
              </dd>
            </>
          ) : null}
          {trip && (
            <>
              <dt>Trip</dt>
              <dd>{trip.name}</dd>
            </>
          )}
        </dl>
        {spot.tags.length > 0 && (
          <p>
            {spot.tags.map((t) => (
              <span class="tag">#{t}</span>
            ))}
          </p>
        )}
        {spot.notes && <p class="notes">{spot.notes}</p>}
      </section>

      <section class="card">
        <div class="row-between">
          <h3>Nights here</h3>
          <button class="btn small" onClick={() => setAddingStay(!addingStay)}>
            Add past stay
          </button>
        </div>
        {addingStay && (
          <div class="row gap wrap">
            <label class="mini">
              Arrived
              <input type="date" value={arrive} max={todayISO()} onInput={(e) => setArrive((e.currentTarget as HTMLInputElement).value)} />
            </label>
            <label class="mini">
              Left
              <input type="date" value={depart} min={arrive} onInput={(e) => setDepart((e.currentTarget as HTMLInputElement).value)} />
            </label>
            <button
              class="btn primary small"
              onClick={async () => {
                if (!arrive || !depart || depart <= arrive) return showToast('Leave date must be after arrival');
                await addStay(id, arrive, depart);
                setAddingStay(false);
              }}
            >
              Save
            </button>
          </div>
        )}
        {spotStays.length === 0 && <p class="muted small">No stays logged yet.</p>}
        <ul class="list">
          {spotStays.map((s) => (
            <li class="row-between">
              <span>
                {s.depart ? formatRange(s.arrive, addDays(s.depart, -1)) : `Since ${formatDate(s.arrive)} (now)`}
                <span class="muted small"> · {nightCount(s, todayISO())} night{nightCount(s, todayISO()) === 1 ? '' : 's'}</span>
              </span>
              <button class="icon-btn small" aria-label="Delete stay" onClick={() => confirm('Delete this stay?') && deleteStay(s.id)}>
                <Icon name="trash" size={16} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <div class="row gap">
        <button class="btn ghost" onClick={() => mapRef.current?.flyTo(spot.lng, spot.lat, 14)}>
          <Icon name="pin" size={18} /> Zoom to
        </button>
        <button class="btn ghost" onClick={shareGpx}>
          <Icon name="download" size={18} /> GPX
        </button>
        <button class="btn ghost danger" onClick={remove}>
          <Icon name="trash" size={18} /> Delete spot
        </button>
      </div>
    </BottomSheet>
  );
}
