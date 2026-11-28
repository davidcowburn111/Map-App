import { useEffect, useMemo, useState } from 'preact/hooks';
import { computeStats, pct, type Count } from '../../domain/stats';
import { rollups, manifest } from '../../map/sync';
import { index, loadCities, loadCounties, loadParks, loadWorld } from '../../data/loader';
import { spots, stays } from '../../state/store';
import { dataVersion, shareImageReq } from '../../state/ui';
import { Icon } from '../components/Icon';
import { ShareLinkButton } from '../account/ShareLinks';
import { Progress, Segmented } from '../components/common';
import { todayISO } from '../../domain/dates';
import { LAND_LABEL } from '../labels';
import type { LandManager } from '../../db/types';

export function StatsScreen() {
  const [ready, setReady] = useState(index.counties.size > 0);
  const [year, setYear] = useState<string>('all');
  void dataVersion.value;

  useEffect(() => {
    void Promise.all([loadWorld(), loadCounties(), loadParks(), loadCities()]).then(() => setReady(true));
  }, []);

  const stats = useMemo(() => {
    if (!ready || !manifest.value) return null;
    const usStateIds = [...index.admin1.values()].filter((a) => a.c === 'USA').map((a) => a.id);
    const stateFips = new Set(Object.keys(manifest.value.fipsToAdmin1));
    const countyIds50 = new Set([...index.counties.values()].filter((c) => stateFips.has(c.s)).map((c) => c.id));
    return computeStats({
      rollups: rollups.value,
      countries: [...index.countries.values()],
      usStateIds,
      admin1Total: manifest.value.totals.admin1,
      countyIds50,
      parkIds: [...index.parks.keys()],
      stays: stays.value,
      spotLand: new Map(spots.value.map((s) => [s.id, s.landManager])),
      today: todayISO(),
      year: year === 'all' ? null : Number(year),
    });
  }, [ready, rollups.value, stays.value, spots.value, year, manifest.value]);

  if (!stats) return <div class="screen"><p class="muted">Crunching numbers…</p></div>;

  const Row = ({ label, c, color }: { label: string; c: Count; color?: string }) => (
    <div class="stat-row">
      <div class="row-between">
        <span>{label}</span>
        <span>
          <strong>{c.been.toLocaleString()}</strong>
          {c.total ? <span class="muted"> / {c.total.toLocaleString()} · {c.been > 0 && pct(c) === 0 ? '<0.1' : pct(c)}%</span> : null}
        </span>
      </div>
      {c.total ? <Progress value={c.been} total={c.total} color={color} /> : null}
      {c.want > 0 && <span class="small muted">{c.want} on your want-to-go list</span>}
    </div>
  );

  return (
    <div class="screen" data-testid="stats-screen">
      <div class="row-between wrap">
        <h1>Your stats</h1>
        <div class="row gap">
          <button class="btn" onClick={() => (shareImageReq.value = { extent: 'world' })} data-testid="share-image-btn">
            <Icon name="camera" size={16} /> Image
          </button>
          <ShareLinkButton kind="map" />
        </div>
      </div>
      {stats.years.length > 0 && (
        <div class="scroll-x">
          <Segmented value={year} onChange={setYear} options={[{ value: 'all', label: 'All time' }, ...stats.years.map((y) => ({ value: String(y), label: String(y) }))]} />
        </div>
      )}
      {year !== 'all' && <p class="hint">Places with a dated visit (or a camp stay) in {year}.</p>}
      <section class="card">
        <Row label="Countries" c={stats.countries} color="#c4512b" />
        <Row label="Territories & other areas" c={stats.territories} />
        <Row label="US states (incl. DC)" c={stats.usStates} color="#e7962a" />
        <Row label="US counties" c={stats.counties} color="#7a3e8f" />
        <Row label="US national parks" c={stats.parks} color="#5f8f4e" />
        <Row label="States & provinces worldwide" c={stats.admin1} />
        <Row label="Cities" c={stats.cities} />
      </section>
      <section class="card">
        <h3>By continent</h3>
        {stats.continents.map((c) => (
          <div class="stat-row">
            <div class="row-between">
              <span>{c.name}</span>
              <span>
                <strong>{c.been}</strong>
                <span class="muted"> / {c.total}</span>
              </span>
            </div>
            <Progress value={c.been} total={c.total} />
          </div>
        ))}
      </section>
      <section class="card">
        <h3>Camping</h3>
        <p>
          <strong>{stats.nights}</strong> nights camped · <strong>{spots.value.length}</strong> spots logged
        </p>
        {stats.nightsByLand.map((l) => (
          <div class="stat-row">
            <div class="row-between">
              <span>{LAND_LABEL[l.land as LandManager] ?? l.land}</span>
              <strong>{l.nights}</strong>
            </div>
            <Progress value={l.nights} total={Math.max(1, stats.nights)} color="#2f6f5e" />
          </div>
        ))}
      </section>
      {stats.newByYear.length > 0 && year === 'all' && (
        <section class="card">
          <h3>New each year</h3>
          <table class="table">
            <thead>
              <tr>
                <th>Year</th>
                <th>Countries</th>
                <th>States</th>
                <th>Counties</th>
                <th>Parks</th>
                <th>Nights</th>
              </tr>
            </thead>
            <tbody>
              {stats.newByYear.map((y) => (
                <tr>
                  <td>{y.year}</td>
                  <td>{y.countries}</td>
                  <td>{y.states}</td>
                  <td>{y.counties}</td>
                  <td>{y.parks}</td>
                  <td>{y.nights}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="hint">Uses the first date you added for each place. Places without dates count toward totals only.</p>
        </section>
      )}
    </div>
  );
}
