import { BottomSheet } from '../components/BottomSheet';
import { Toggle } from '../components/common';
import { Icon } from '../components/Icon';
import { settings, updateSettings } from '../../state/store';
import { sheet } from '../../state/ui';
import { BASEMAPS, SMA_LEGEND } from '../../config/sources';
import { STATUSES } from '../../domain/status';
import { SPOT_COLORS } from '../../map/style';

export function LayersSheet() {
  const st = settings.value;
  const setLayer = (k: keyof typeof st.layers, v: boolean) => updateSettings({ layers: { ...st.layers, [k]: v } });
  const online = navigator.onLine;
  return (
    <BottomSheet title="Map layers" onClose={() => (sheet.value = null)} initial="full" testId="layers-sheet">
      <section class="card">
        <h3>Base map</h3>
        {!online && <p class="hint warn">You're offline. Online maps only show areas you've saved or viewed before.</p>}
        <div class="radio-list">
          {BASEMAPS.map((b) => (
            <label class={`radio ${st.basemap === b.id ? 'on' : ''}`}>
              <input type="radio" name="basemap" checked={st.basemap === b.id} onChange={() => updateSettings({ basemap: b.id })} />
              <span>
                <strong>{b.label}</strong>
                <small class="block muted">{b.note}</small>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section class="card">
        <Toggle
          checked={st.overlay === 'blm'}
          onChange={(v) => updateSettings({ overlay: v ? 'blm' : 'none' })}
          label={<strong>Public lands (BLM, Forest Service…)</strong>}
          hint="BLM surface management map. Needs signal unless you saved the area."
          testId="toggle-blm"
        />
        {st.overlay === 'blm' && (
          <>
            <label class="slider">
              Opacity
              <input type="range" min={0.15} max={1} step={0.05} value={st.overlayOpacity} onInput={(e) => updateSettings({ overlayOpacity: Number((e.currentTarget as HTMLInputElement).value) })} />
            </label>
            <div class="legend-grid">
              {SMA_LEGEND.map((l) => (
                <span>
                  <i class="swatch" style={{ background: l.color }} /> {l.label}
                </span>
              ))}
            </div>
          </>
        )}
      </section>

      <section class="card">
        <h3>Fill-in layers</h3>
        <Toggle checked={st.layers.country} onChange={(v) => setLayer('country', v)} label="Countries" />
        <Toggle checked={st.layers.admin1} onChange={(v) => setLayer('admin1', v)} label="States & provinces" />
        <Toggle checked={st.layers.county} onChange={(v) => setLayer('county', v)} label="US counties" hint="Zoom in to see them." testId="toggle-counties" />
        <Toggle checked={st.layers.city} onChange={(v) => setLayer('city', v)} label="Cities" />
        <Toggle checked={st.layers.park} onChange={(v) => setLayer('park', v)} label="US national parks" />
        <Toggle checked={st.layers.spots} onChange={(v) => setLayer('spots', v)} label="Camp spots" />
        <Toggle checked={st.implied} onChange={(v) => updateSettings({ implied: v })} label="Shade parents" hint="A visited county lightly fills its state and country." />
      </section>

      <section class="card">
        <h3>Legend</h3>
        <div class="legend-grid">
          {STATUSES.map((s) => (
            <span>
              <i class="swatch" style={{ background: s.color }} /> {s.label}
            </span>
          ))}
          <span>
            <i class="swatch round" style={{ background: SPOT_COLORS.stayed }} /> Spot: stayed
          </span>
          <span>
            <i class="swatch round" style={{ background: SPOT_COLORS.scouted }} /> Spot: scouted
          </span>
          <span>
            <i class="swatch round" style={{ background: SPOT_COLORS.want }} /> Spot: want to try
          </span>
        </div>
      </section>

      <button class="btn primary block" onClick={() => (sheet.value = { type: 'saveArea' })}>
        <Icon name="download" size={18} /> Save an area for offline
      </button>
    </BottomSheet>
  );
}
