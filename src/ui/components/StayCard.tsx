import { useMemo, useState } from 'preact/hooks';
import { evaluateStay, whatIf } from '../../domain/stayRules';
import { addDays, formatDate, todayISO } from '../../domain/dates';
import { settings, spots, stays } from '../../state/store';
import { Progress } from './common';

export function useStayEval(spotId: string | null) {
  const spot = spots.value.find((s) => s.id === spotId);
  const all = spots.value;
  const st = stays.value;
  const rules = settings.value.stayRules;
  return useMemo(() => {
    if (!spot) return null;
    return evaluateStay({ spot, spots: all, stays: st, settings: rules, today: todayISO() });
  }, [spot, all, st, rules]);
}

export const LEVEL_COLOR = { ok: '#2f6f5e', warn: '#c98a12', limit: '#c4512b', over: '#a4262c' };

export function StayCard({ spotId }: { spotId: string }) {
  const ev = useStayEval(spotId);
  const rules = settings.value.stayRules;
  const [until, setUntil] = useState(addDays(todayISO(), 3));
  const spot = spots.value.find((s) => s.id === spotId);
  if (!ev || !spot) return null;
  const nearbyNames = ev.contributing.filter((c) => c.spotId !== spotId);
  const ongoing = stays.value.find((s) => s.spotId === spotId && !s.depart);
  const wi = whatIf({ spot, spots: spots.value, stays: stays.value, settings: rules, today: todayISO(), arrive: ongoing?.arrive ?? todayISO(), until });

  return (
    <section class="card stay-card" data-testid="stay-card">
      <div class="row-between">
        <h3>Stay limit</h3>
        <span class="muted small">
          {rules.limitNights} nights / {rules.windowDays} days / {rules.radiusMi} mi
        </span>
      </div>
      <div class="row-between">
        <strong style={{ color: LEVEL_COLOR[ev.level] }}>
          {ev.areaNights} of {rules.limitNights} nights used in this area
        </strong>
        <span class="muted small">since {formatDate(ev.windowStart)}</span>
      </div>
      <Progress value={ev.areaNights} total={rules.limitNights} color={LEVEL_COLOR[ev.level]} />
      {ev.checkedIn && ev.moveBy && (
        <p>
          Move at least {rules.radiusMi} mi by <strong>{formatDate(ev.moveBy, 'weekday')}</strong> morning.
        </p>
      )}
      {ev.earliestReturn && <p>You can camp in this area again from {formatDate(ev.earliestReturn, 'weekday')}.</p>}
      {nearbyNames.length > 0 && (
        <p class="small muted">
          Includes {nearbyNames.reduce((a, c) => a + c.nights, 0)} nights at {nearbyNames.length} other spot{nearbyNames.length > 1 ? 's' : ''} within {rules.radiusMi} mi.
        </p>
      )}
      <details>
        <summary>What if I stay until…</summary>
        <div class="row gap">
          <input type="date" value={until} min={addDays(todayISO(), 1)} onInput={(e) => setUntil((e.currentTarget as HTMLInputElement).value)} />
          <span style={{ color: wi.ok ? LEVEL_COLOR.ok : LEVEL_COLOR.over }}>
            {wi.ok ? `OK — ${wi.nightsAtEnd} nights used` : `Over the limit on ${formatDate(wi.firstBadNight!, 'weekday')}`}
          </span>
        </div>
      </details>
      <p class="hint">Limits vary by field office and forest; check posted rules.</p>
    </section>
  );
}
