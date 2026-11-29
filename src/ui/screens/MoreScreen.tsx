import { useEffect, useState } from 'preact/hooks';
import { areas, marks, settings, updateSettings, requestPersistence } from '../../state/store';
import { mapRef, sheet, showAreas, showToast, tab } from '../../state/ui';
import { exportBackup, parseBackup, restoreBackup } from '../../db/backup';
import { deleteArea, formatBytes, pauseDownload, progress, runDownload } from '../../offline/downloader';
import { RULE_PRESETS, type StayRuleSettings } from '../../domain/stayRules';
import { BLM_SMA_URL, ESRI_IMAGERY_URL, OFM_TILEJSON_URL, USGS_TOPO_URL } from '../../config/sources';
import { fillTemplate } from '../../offline/tiles';
import { index, loadCities, loadCounties, loadParks, loadWorld } from '../../data/loader';
import { Field, Progress, Segmented, Toggle } from '../components/common';
import { Icon } from '../components/Icon';
import { formatDate } from '../../domain/dates';
import { installPrompt, isStandalone } from '../../pwa';
import { isNative } from '../../platform';
import { ExportImportCard } from './ExportImportCard';
import { AccountCard } from '../account/AccountCard';
import { ManageSharesCard } from '../account/ShareLinks';
import { TemplatesCard } from '../trips/Checklists';
import { GetTheAppCard } from '../GetTheApp';
import { MediaStorageCard } from '../media/StorageSettings';

export function MoreScreen() {
  return (
    <div class="screen" data-testid="more-screen">
      <h1>More</h1>
      <AccountCard />
      <MediaStorageCard />
      <GetTheAppCard />
      <InstallCard />
      <ManageSharesCard />
      <BackupCard />
      <ExportImportCard />
      <AreasCard />
      <TemplatesCard />
      <RulesCard />
      <PrefsCard />
      <StorageCard />
      <UnmatchedCard />
      <DiagnosticsCard />
      <AboutCard />
    </div>
  );
}

function InstallCard() {
  if (isStandalone() || isNative) return null;
  const p = installPrompt.value;
  return (
    <section class="card highlight">
      <h3>Install on your phone</h3>
      <p class="small">Installing keeps the app and its offline data available without signal, and makes Android much less likely to clear your data.</p>
      {p ? (
        <button class="btn primary" onClick={() => void p.prompt()}>
          <Icon name="download" size={16} /> Install app
        </button>
      ) : (
        <p class="small">In Chrome, open the ⋮ menu and choose <strong>Add to Home screen</strong> (or <strong>Install app</strong>).</p>
      )}
    </section>
  );
}

function BackupCard() {
  const [busy, setBusy] = useState(false);
  const last = settings.value.lastBackupAt;
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  const doExport = async (photos: boolean) => {
    setBusy(true);
    try {
      await exportBackup(photos);
      await updateSettings({ lastBackupAt: Date.now() });
      showToast('Backup ready');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') showToast(`Backup failed: ${(e as Error).message}`);
    }
    setBusy(false);
  };
  const doImport = async (file: File) => {
    try {
      const data = parseBackup(await file.text());
      const replace = confirm(
        `Backup from ${new Date(data.exportedAt).toLocaleString()} with ${data.marks.length} places, ${data.spots.length} spots and ${data.trips.length} trips.\n\nOK = replace everything on this phone\nCancel = merge (keep the newest of each)`,
      );
      const r = await restoreBackup(data, replace ? 'replace' : 'merge');
      showToast(replace ? 'Backup restored' : `Merged: ${r.added} added, ${r.updated} updated`);
    } catch (e) {
      showToast(`Restore failed: ${(e as Error).message}`, undefined, 6000);
    }
  };
  return (
    <section class="card">
      <h3>Backup & restore</h3>
      <p class={`small ${days == null || days > settings.value.backupReminderDays ? 'warn' : 'muted'}`}>
        {last ? `Last backup ${formatDate(new Date(last).toISOString().slice(0, 10))} (${days} day${days === 1 ? '' : 's'} ago).` : 'No backup yet.'} Your data lives only on this phone — save a backup to Google Drive or email it to yourself.
      </p>
      <div class="row gap wrap">
        <button class="btn primary" disabled={busy} onClick={() => doExport(false)} data-testid="backup">
          <Icon name="share" size={16} /> Back up
        </button>
        <button class="btn" disabled={busy} onClick={() => doExport(true)}>
          <Icon name="camera" size={16} /> Back up with photos
        </button>
        <label class="btn">
          <Icon name="download" size={16} /> Restore…
          <input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; if (f) void doImport(f); }} />
        </label>
      </div>
    </section>
  );
}

function AreasCard() {
  const list = areas.value;
  const prog = progress.value;
  return (
    <section class="card">
      <div class="row-between">
        <h3>Offline areas</h3>
        <button
          class="btn small"
          onClick={() => {
            tab.value = 'map';
            sheet.value = { type: 'saveArea' };
          }}
        >
          <Icon name="plus" size={16} /> Save area
        </button>
      </div>
      {list.length === 0 && <p class="muted small">Before a trip, save the area you're heading to so street, topo and public-land maps work with no signal. Borders, labels, your places and spots always work offline.</p>}
      <ul class="list">
        {list.map((a) => {
          const p = prog[a.id];
          const done = p?.done ?? a.done;
          const running = p?.running;
          return (
            <li class="area-item">
              <div class="row-between">
                <strong>{a.name}</strong>
                <span class="muted small">{formatBytes(p?.bytes ?? a.bytes)}</span>
              </div>
              <Progress value={done} total={a.tileCount} color={a.status === 'complete' ? '#2f6f5e' : '#c98a12'} />
              <div class="row-between small">
                <span class="muted">
                  {running ? p.phase : a.status === 'complete' ? 'Ready offline' : a.status === 'paused' ? 'Paused' : `${a.tileCount - done} tiles missing`} · {done.toLocaleString()}/{a.tileCount.toLocaleString()}
                </span>
                <span class="row gap">
                  <button
                    class="icon-btn small"
                    aria-label="Show on map"
                    onClick={() => {
                      showAreas.value = true;
                      tab.value = 'map';
                      setTimeout(() => mapRef.current?.fitBounds(a.bbox, 13), 50);
                      setTimeout(() => (showAreas.value = false), 8000);
                    }}
                  >
                    <Icon name="pin" size={16} />
                  </button>
                  {running ? (
                    <button class="btn small" onClick={() => pauseDownload(a.id)}>
                      Pause
                    </button>
                  ) : a.status !== 'complete' ? (
                    <button class="btn small" onClick={() => void runDownload(a.id)}>
                      Resume
                    </button>
                  ) : (
                    <button class="btn small" title="Re-download changed tiles" onClick={async () => { await caches.delete('area:' + a.id); void runDownload(a.id); }}>
                      Update
                    </button>
                  )}
                  <button class="icon-btn small" aria-label="Delete area" onClick={() => confirm(`Delete "${a.name}"?`) && deleteArea(a.id)}>
                    <Icon name="trash" size={16} />
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RulesCard() {
  const r = settings.value.stayRules;
  const preset = (Object.entries(RULE_PRESETS).find(([, v]) => JSON.stringify(v) === JSON.stringify(r))?.[0] ?? 'custom') as 'BLM' | 'USFS' | 'custom';
  const set = (patch: Partial<StayRuleSettings>) => updateSettings({ stayRules: { ...r, ...patch } });
  const num = (k: keyof StayRuleSettings, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <input type="number" inputMode="numeric" min={1} value={r[k]} onChange={(e) => set({ [k]: Math.max(1, Number((e.currentTarget as HTMLInputElement).value) || 1) })} />
    </Field>
  );
  return (
    <section class="card">
      <h3>Stay limit rules</h3>
      <Segmented
        value={preset}
        onChange={(v) => v !== 'custom' && updateSettings({ stayRules: RULE_PRESETS[v] })}
        options={[
          { value: 'BLM', label: 'BLM 14/28' },
          { value: 'USFS', label: 'Forest Service' },
          { value: 'custom', label: 'Custom' },
        ]}
      />
      <div class="grid2">
        {num('limitNights', 'Max nights')}
        {num('windowDays', 'In any … days')}
        {num('radiusMi', 'Then move (miles)')}
        {num('warnWithin', 'Warn when nights left ≤')}
      </div>
      <p class="hint">BLM's usual rule: 14 days in any 28-day period, then move at least 25 miles. Forest Service rules vary by forest (often 14 days, then 5 miles). Always check the local field office.</p>
    </section>
  );
}

function PrefsCard() {
  const st = settings.value;
  const [carriers, setCarriers] = useState(st.carriers.join(', '));
  return (
    <section class="card">
      <h3>Preferences</h3>
      <Field label="Distance units">
        <Segmented value={st.units} onChange={(v) => updateSettings({ units: v })} options={[{ value: 'mi', label: 'Miles' }, { value: 'km', label: 'Kilometers' }]} />
      </Field>
      <Field label="Carriers to track signal for" hint="Comma separated">
        <input value={carriers} onInput={(e) => setCarriers((e.currentTarget as HTMLInputElement).value)} onBlur={() => updateSettings({ carriers: carriers.split(',').map((c) => c.trim()).filter(Boolean) })} />
      </Field>
      <Field label="Currency for trip costs" hint="3-letter code, e.g. USD, CAD, EUR">
        <input value={st.currency} maxLength={3} onChange={(e) => { const v = (e.currentTarget as HTMLInputElement).value.trim().toUpperCase(); if (/^[A-Z]{3}$/.test(v)) void updateSettings({ currency: v }); }} />
      </Field>
      <Field label="Backup reminder (days)">
        <input type="number" min={1} value={st.backupReminderDays} onChange={(e) => updateSettings({ backupReminderDays: Math.max(1, Number((e.currentTarget as HTMLInputElement).value) || 30) })} />
      </Field>
      <Toggle checked={st.implied} onChange={(v) => updateSettings({ implied: v })} label="Shade parent regions" hint="A visited county lightly fills its state and country." />
    </section>
  );
}

function StorageCard() {
  const [info, setInfo] = useState<{ persisted: boolean; usage?: number; quota?: number } | null>(null);
  const refresh = async () => {
    const persisted = (await navigator.storage?.persisted?.()) ?? false;
    const est = await navigator.storage?.estimate?.();
    setInfo({ persisted, usage: est?.usage, quota: est?.quota });
  };
  useEffect(() => void refresh(), []);
  return (
    <section class="card">
      <h3>Storage</h3>
      {info && (
        <>
          <p class="small">
            Using <strong>{formatBytes(info.usage ?? 0)}</strong>
            {info.quota ? ` of ${formatBytes(info.quota)} available` : ''}.
          </p>
          <p class={`small ${info.persisted ? 'muted' : 'warn'}`}>
            {info.persisted ? '✓ Protected: the browser will not clear this data on its own.' : 'Not protected yet — the browser may clear data if the phone runs low on space.'}
          </p>
          {!info.persisted && (
            <button class="btn small" onClick={async () => { const ok = await requestPersistence(); showToast(ok ? 'Storage protected' : 'Chrome declined — installing the app usually fixes this'); void refresh(); }}>
              Protect my data
            </button>
          )}
        </>
      )}
    </section>
  );
}

function UnmatchedCard() {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    void Promise.all([loadWorld(), loadCounties(), loadCities(), loadParks()]).then(() => setLoaded(true));
  }, []);
  if (!loaded) return null;
  const has = (layer: string, id: string) =>
    layer === 'country' ? index.countries.has(id) : layer === 'admin1' ? index.admin1.has(id) : layer === 'county' ? index.counties.has(id) : layer === 'city' ? index.cities.has(id) : index.parks.has(id);
  const missing = marks.value.filter((m) => !has(m.layer, m.placeId));
  if (!missing.length) return null;
  return (
    <section class="card">
      <h3>Unmatched places</h3>
      <p class="small muted">These saved places no longer match the map data (it may have been updated). They are kept and still count in your backup.</p>
      <ul class="list">
        {missing.map((m) => (
          <li>
            {m.name} <span class="muted small">({m.layer})</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DiagnosticsCard() {
  const [results, setResults] = useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const run = async () => {
    setResults([]);
    const t = { z: 10, x: 200, y: 392 }; // near Moab, UT
    const checks: [string, string][] = [
      ['OpenFreeMap (streets)', OFM_TILEJSON_URL],
      ['BLM public lands', fillTemplate(BLM_SMA_URL, t)],
      ['USGS topo', fillTemplate(USGS_TOPO_URL, t)],
      ['Esri satellite', fillTemplate(ESRI_IMAGERY_URL, t)],
    ];
    const out: { name: string; ok: boolean; detail: string }[] = [];
    for (const [name, url] of checks) {
      const t0 = performance.now();
      try {
        const r = await fetch(url, { mode: 'cors', cache: 'no-store' });
        out.push({ name, ok: r.ok, detail: `HTTP ${r.status} · ${r.headers.get('content-type') ?? '?'} · ${Math.round(performance.now() - t0)} ms` });
      } catch (e) {
        out.push({ name, ok: false, detail: `${(e as Error).message} (offline, blocked, or no CORS)` });
      }
      setResults([...out]);
    }
  };
  return (
    <section class="card">
      <h3>Diagnostics</h3>
      <button class="btn small" onClick={run}>
        Check map sources
      </button>
      {results && (
        <ul class="list">
          {results.map((r) => (
            <li>
              {r.ok ? '✅' : '⚠️'} <strong>{r.name}</strong>
              <small class="block muted">{r.detail}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AboutCard() {
  return (
    <section class="card">
      <h3>About & credits</h3>
      <p class="small">
        Roamlog keeps everything on your phone. Offline borders and places: <a href="https://www.naturalearthdata.com/">Natural Earth</a> (public domain). US counties: US Census Bureau via us-atlas. Street maps: <a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Public lands: Bureau of Land Management. Topo & US imagery: USGS The National Map. World imagery: Esri. Map engine: MapLibre GL JS. Font: Noto Sans (SIL OFL).
      </p>
      <p class="small muted">Stay-limit numbers are a planning aid, not legal advice.</p>
    </section>
  );
}
