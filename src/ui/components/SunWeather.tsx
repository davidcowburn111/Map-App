import { useEffect, useMemo, useState } from 'preact/hooks';
import { formatDuration, formatTime, sunMoon, tzAbbrev } from '../../domain/sun';
import { formatDate, todayISO } from '../../domain/dates';
import { getForecast, weatherLabel, type Forecast } from '../../data/weather';
import { settings } from '../../state/store';
import { Icon } from './Icon';

export function SunCard({ lat, lng }: { lat: number; lng: number }) {
  const [date, setDate] = useState(todayISO());
  const s = useMemo(() => sunMoon(lat, lng, date), [lat, lng, date]);
  const deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const f = (d: Date | null) => formatTime(d, s.timeZone);
  const daysTo = (d: string) => Math.round((Date.parse(d) - Date.parse(date)) / 864e5);
  const newIn = daysTo(s.nextNewMoon);
  return (
    <section class="card" data-testid="sun-card">
      <div class="row-between">
        <h3>Sun & moon</h3>
        <input type="date" class="compact-date" value={date} onInput={(e) => setDate((e.currentTarget as HTMLInputElement).value || todayISO())} aria-label="Date" />
      </div>
      {s.polar ? (
        <p>{s.polar === 'day' ? 'The sun does not set on this date.' : 'The sun does not rise on this date.'}</p>
      ) : (
        <div class="sun-grid">
          <div>
            <span class="muted small">Sunrise</span>
            <strong>{f(s.sunrise)}</strong>
          </div>
          <div>
            <span class="muted small">Sunset</span>
            <strong>{f(s.sunset)}</strong>
          </div>
          <div>
            <span class="muted small">First light</span>
            <span>{f(s.dawn)}</span>
          </div>
          <div>
            <span class="muted small">Last light</span>
            <span>{f(s.dusk)}</span>
          </div>
          <div>
            <span class="muted small">Golden hour</span>
            <span>{f(s.goldenHour)}</span>
          </div>
          <div>
            <span class="muted small">Daylight</span>
            <span>{s.dayLengthMin != null ? formatDuration(s.dayLengthMin) : '—'}</span>
          </div>
        </div>
      )}
      <div class="moon-row">
        <span class="moon-emoji" aria-hidden="true">
          {s.moon.emoji}
        </span>
        <span>
          <strong>{s.moon.name}</strong> · {Math.round(s.moon.fraction * 100)}% lit
          <small class="block muted">
            Moonrise {f(s.moon.rise)} · moonset {f(s.moon.set)}
          </small>
          <small class="block muted">
            {newIn === 0 ? 'New moon tonight — darkest skies for stargazing' : `Darkest skies: new moon ${formatDate(s.nextNewMoon, 'weekday')}${newIn > 0 ? ` (in ${newIn} days)` : ''}`}
            {s.nightStart && ` · fully dark from ${f(s.nightStart)}`}
          </small>
        </span>
      </div>
      {s.timeZone !== deviceTz && <p class="hint">Times are in the spot's time zone ({tzAbbrev(s.timeZone)}).</p>}
    </section>
  );
}

export function WeatherCard({ lat, lng }: { lat: number; lng: number }) {
  const units = settings.value.units;
  const [state, setState] = useState<{ forecast?: Forecast; fetchedAt?: number; stale?: boolean; error?: string; loading: boolean }>({ loading: true });
  const load = (force = false) => {
    setState((s) => ({ ...s, loading: true }));
    getForecast(lat, lng, units, force)
      .then((r) => setState({ loading: false, ...(r ?? {}) }))
      .catch((e: Error) => setState({ loading: false, error: navigator.onLine ? e.message : 'offline' }));
  };
  useEffect(() => load(false), [lat, lng, units]);
  const tU = units === 'mi' ? '°' : '°';
  const wU = units === 'mi' ? 'mph' : 'km/h';
  const ago = state.fetchedAt ? Math.round((Date.now() - state.fetchedAt) / 3600e3) : null;
  return (
    <section class="card" data-testid="weather-card">
      <div class="row-between">
        <h3>Weather</h3>
        <button class="icon-btn small" aria-label="Refresh forecast" onClick={() => load(true)} disabled={state.loading}>
          <Icon name="undo" size={16} />
        </button>
      </div>
      {state.loading && !state.forecast && <p class="muted small">Getting the forecast…</p>}
      {!state.forecast && !state.loading && (
        <p class="muted small">{state.error === 'offline' ? 'No signal — the forecast will load next time you are online.' : `Couldn't load the forecast (${state.error}).`}</p>
      )}
      {state.forecast && (
        <>
          <div class="wx-strip">
            {state.forecast.days.map((d) => {
              const w = weatherLabel(d.code);
              const day = new Date(`${d.date}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
              return (
                <div class="wx-day" title={w.label}>
                  <span class="small muted">{day}</span>
                  <span class="wx-emoji">{w.emoji}</span>
                  <span>
                    <strong>{Math.round(d.tMax)}{tU}</strong> <span class="muted">{Math.round(d.tMin)}{tU}</span>
                  </span>
                  {d.rainChance != null && <span class="small">💧{d.rainChance}%</span>}
                  {d.gusts != null && <span class="small">💨{Math.round(d.gusts)}</span>}
                </div>
              );
            })}
          </div>
          <p class="hint">
            Wind gusts in {wU}. {ago != null && (ago < 1 ? 'Updated just now' : `Updated ${ago} h ago`)}
            {state.stale && ' (offline copy)'} · Open-Meteo
          </p>
        </>
      )}
    </section>
  );
}
