import { useState } from 'preact/hooks';
import { settings, spots, stays, updateSettings } from '../../state/store';
import { showToast } from '../../state/ui';
import { findDuplicates, guessKind, guessLand, parseImportFile, type ImportedPoint } from '../../data/importer';
import { safeFileName, spotsToGpx, spotsToKml } from '../../data/gpx';
import { shareOrSaveFile } from '../../platform';
import { createSpots, type NewSpot } from '../../db/repo';
import { reverseGeocode } from '../../data/reverseGeocode';
import type { SpotStatus } from '../../db/types';
import { Segmented, Toggle } from '../components/common';
import { Icon } from '../components/Icon';
import { SPOT_STATUS_LABEL } from '../labels';

export async function exportSpots(format: 'gpx' | 'kml', list = spots.value, name = 'Roamlog camp spots', extra: Parameters<typeof spotsToGpx>[1] = {}) {
  const opts = { name, stays: stays.value, ...extra };
  const text = format === 'gpx' ? spotsToGpx(list, opts) : spotsToKml(list, opts);
  const file = new File([text], `${safeFileName(name)}.${format}`, { type: format === 'gpx' ? 'application/gpx+xml' : 'application/vnd.google-earth.kml+xml' });
  await shareOrSaveFile(file, { title: name });
}

export function ExportImportCard() {
  const st = settings.value;
  const [preview, setPreview] = useState<{ file: string; points: ImportedPoint[]; dup: boolean[] } | null>(null);
  const [status, setStatus] = useState<SpotStatus>('want');
  const [secret, setSecret] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const exportAll = async (format: 'gpx' | 'kml') => {
    const list = st.exportSkipSecret ? spots.value.filter((s) => !s.secret) : spots.value;
    if (!list.length) return showToast('No camp spots to export yet');
    try {
      await exportSpots(format, list);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') showToast(`Export failed: ${(e as Error).message}`);
    }
  };

  const pick = async (file: File) => {
    try {
      const points = await parseImportFile(file);
      if (!points.length) return showToast('No places with coordinates found in that file', undefined, 5000);
      setPreview({ file: file.name, points, dup: findDuplicates(points, spots.value) });
    } catch (e) {
      showToast(`Couldn't read the file: ${(e as Error).message}`, undefined, 6000);
    }
  };

  const doImport = async () => {
    if (!preview) return;
    const fresh = preview.points.filter((_, i) => !preview.dup[i]);
    setBusy(`Adding ${fresh.length} spots…`);
    try {
      const rows: NewSpot[] = [];
      for (const p of fresh) {
        const rg = await reverseGeocode(p.lng, p.lat, st.units);
        rows.push({
          lat: Math.round(p.lat * 1e6) / 1e6,
          lng: Math.round(p.lng * 1e6) / 1e6,
          ...(p.ele != null && Number.isFinite(p.ele) ? { altitudeM: Math.round(p.ele) } : {}),
          ...(p.name ? { name: p.name.slice(0, 120) } : {}),
          autoLabel: rg.label,
          geo: rg.geo,
          kind: guessKind(p),
          status,
          landManager: guessLand(p),
          access: 'unknown',
          signal: [],
          water: p.water ?? false,
          shade: 0,
          level: 1,
          tags: ['imported'],
          notes: [p.desc, p.category ? `Category: ${p.category}` : '', `Imported from ${preview.file}`].filter(Boolean).join('\n\n').slice(0, 4000),
          ...(secret ? { secret: true } : {}),
        });
      }
      const n = await createSpots(rows);
      showToast(`Imported ${n} spot${n === 1 ? '' : 's'}`);
      setPreview(null);
    } catch (e) {
      showToast(`Import failed: ${(e as Error).message}`);
    }
    setBusy(null);
  };

  const dupCount = preview ? preview.dup.filter(Boolean).length : 0;
  return (
    <section class="card" data-testid="export-import">
      <h3>Export & import spots</h3>
      <p class="small muted">Send your camp spots to Gaia, onX, Google Earth or a GPS as GPX or KML. Import spots from GPX, KML, KMZ (Google My Maps) or CSV files (iOverlander).</p>
      <div class="row gap wrap">
        <button class="btn" onClick={() => exportAll('gpx')} data-testid="export-gpx">
          <Icon name="share" size={16} /> Export GPX
        </button>
        <button class="btn" onClick={() => exportAll('kml')}>
          <Icon name="share" size={16} /> Export KML
        </button>
        <label class="btn">
          <Icon name="download" size={16} /> Import…
          <input
            type="file"
            accept=".gpx,.kml,.kmz,.csv,application/gpx+xml,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz,text/csv"
            hidden
            data-testid="import-file"
            onChange={(e) => {
              const f = (e.currentTarget as HTMLInputElement).files?.[0];
              if (f) void pick(f);
              (e.currentTarget as HTMLInputElement).value = '';
            }}
          />
        </label>
      </div>
      <Toggle checked={st.exportSkipSecret} onChange={(v) => updateSettings({ exportSkipSecret: v })} label="Leave secret spots out of exports" />

      {preview && (
        <div class="import-preview" data-testid="import-preview">
          <p>
            <strong>{preview.points.length - dupCount}</strong> new spot{preview.points.length - dupCount === 1 ? '' : 's'} in <em>{preview.file}</em>
            {dupCount > 0 && <span class="muted"> · {dupCount} already in your spots (skipped)</span>}
          </p>
          <ul class="list compact">
            {preview.points.slice(0, 6).map((p, i) => (
              <li class={preview.dup[i] ? 'muted' : ''}>
                {p.name || `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`}
                {preview.dup[i] && ' (duplicate)'}
              </li>
            ))}
            {preview.points.length > 6 && <li class="muted">…and {preview.points.length - 6} more</li>}
          </ul>
          <span class="field-label">Add them as</span>
          <Segmented value={status} onChange={setStatus} options={(Object.keys(SPOT_STATUS_LABEL) as SpotStatus[]).map((v) => ({ value: v, label: SPOT_STATUS_LABEL[v] }))} />
          <Toggle checked={secret} onChange={setSecret} label="Mark as secret" hint="Secret spots never appear in share links or shared images." />
          <div class="row gap">
            <button class="btn primary" disabled={!!busy || preview.points.length === dupCount} onClick={doImport} data-testid="do-import">
              {busy ?? 'Import'}
            </button>
            <button class="btn ghost" onClick={() => setPreview(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
