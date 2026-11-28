import { useEffect, useState } from 'preact/hooks';
import { BottomSheet } from '../components/BottomSheet';
import { Field, Segmented, Stars, Toggle } from '../components/common';
import { Icon } from '../components/Icon';
import { settings, spots, requestPersistence } from '../../state/store';
import { mapRef, pinPlacing, sheet, showToast } from '../../state/ui';
import { checkIn, createSpot, updateSpot } from '../../db/repo';
import type { Access, LandManager, SignalReport, Spot, SpotKind, SpotStatus } from '../../db/types';
import { ACCESS_LABEL, KIND_LABEL, LAND_LABEL, LEVEL, SHADE, SPOT_STATUS_LABEL } from '../labels';
import { reverseGeocode } from '../../data/reverseGeocode';
import { formatCoords } from '../../domain/geo';
import type { SpotGeo } from '../../db/types';

const QUICK_LAND: LandManager[] = ['BLM', 'USFS', 'State', 'NPS', 'Private', 'Unknown'];

export function SpotForm(props: { id?: string; lng: number; lat: number; accuracyM?: number; altitudeM?: number; fromGps?: boolean }) {
  const existing = props.id ? spots.value.find((s) => s.id === props.id) : undefined;
  const [pos, setPos] = useState({ lng: props.lng, lat: props.lat, accuracyM: props.accuracyM, altitudeM: props.altitudeM });
  const [label, setLabel] = useState(existing?.autoLabel ?? '');
  const [geo, setGeo] = useState<SpotGeo>(existing?.geo ?? {});
  const [name, setName] = useState(existing?.name ?? '');
  const [status, setStatus] = useState<SpotStatus>(existing?.status ?? (props.fromGps ? 'stayed' : 'scouted'));
  const [kind, setKind] = useState<SpotKind>(existing?.kind ?? 'dispersed');
  const [land, setLand] = useState<LandManager>(existing?.landManager ?? 'Unknown');
  const [access, setAccess] = useState<Access>(existing?.access ?? 'unknown');
  const [rig, setRig] = useState(existing?.maxRigFt != null ? String(existing.maxRigFt) : '');
  const [water, setWater] = useState(existing?.water ?? false);
  const [shade, setShade] = useState(existing?.shade ?? 0);
  const [level, setLevel] = useState(existing?.level ?? 1);
  const [rating, setRating] = useState(existing?.rating ?? 0);
  const [tags, setTags] = useState(existing?.tags.join(', ') ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [signal, setSignal] = useState<SignalReport[]>(existing?.signal ?? []);
  const [stayTonight, setStayTonight] = useState(!existing && !!props.fromGps);
  const [secret, setSecret] = useState(existing?.secret ?? false);
  const [saving, setSaving] = useState(false);

  // Long-press: the spot follows the map center (fixed pin) so it can be fine-tuned.
  useEffect(() => {
    pinPlacing.value = !existing && !props.fromGps;
    return () => (pinPlacing.value = false);
  }, []);

  useEffect(() => {
    if (!pinPlacing.value) return;
    const map = mapRef.current?.map;
    if (!map) return;
    mapRef.current!.flyTo(pos.lng, pos.lat, Math.max(map.getZoom(), 12));
    const onMove = () => {
      const c = map.getCenter();
      setPos((p) => ({ ...p, lng: c.lng, lat: c.lat, accuracyM: undefined, altitudeM: undefined }));
    };
    map.on('moveend', onMove);
    return () => map.off('moveend', onMove);
  }, [pinPlacing.value]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      void reverseGeocode(pos.lng, pos.lat, settings.value.units).then((r) => {
        if (!alive) return;
        setLabel(r.label);
        setGeo(r.geo);
      });
    }, 150);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [pos.lng, pos.lat]);

  const setBars = (carrier: string, bars: number | null) => {
    setSignal((cur) => {
      const rest = cur.filter((s) => s.carrier !== carrier);
      return bars == null ? rest : [...rest, { carrier, bars }];
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const data: Omit<Spot, 'id' | 'createdAt' | 'updatedAt' | 'photoIds'> = {
        lat: round(pos.lat),
        lng: round(pos.lng),
        ...(pos.accuracyM != null ? { accuracyM: Math.round(pos.accuracyM) } : {}),
        ...(pos.altitudeM != null ? { altitudeM: Math.round(pos.altitudeM) } : {}),
        ...(name.trim() ? { name: name.trim() } : { name: undefined }),
        autoLabel: label || formatCoords(pos.lat, pos.lng, 4),
        geo,
        kind,
        status,
        landManager: land,
        access,
        ...(rig ? { maxRigFt: Number(rig) } : {}),
        signal,
        water,
        shade,
        level,
        ...(rating ? { rating } : {}),
        tags: tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean),
        notes,
        secret,
      };
      let id = existing?.id;
      if (existing) await updateSpot(existing.id, data);
      else id = (await createSpot(data)).id;
      if (stayTonight && id) await checkIn(id);
      void requestPersistence();
      pinPlacing.value = false;
      sheet.value = { type: 'spot', id: id! };
      showToast(existing ? 'Spot updated' : 'Spot saved');
    } catch (e) {
      showToast(`Couldn't save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      title={existing ? 'Edit spot' : 'New camp spot'}
      subtitle={pinPlacing.value ? 'Drag the map to put the pin exactly on the spot' : formatCoords(pos.lat, pos.lng)}
      onClose={() => {
        pinPlacing.value = false;
        sheet.value = existing ? { type: 'spot', id: existing.id } : null;
      }}
      initial={pinPlacing.value ? 'peek' : 'half'}
      testId="spot-form"
    >
      <p class="auto-label" data-testid="auto-label">
        <Icon name="pin" size={16} /> {label || 'Finding the nearest town…'}
      </p>
      {pos.accuracyM != null && (
        <p class={`small ${pos.accuracyM > 100 ? 'warn' : 'muted'}`}>
          GPS accuracy ±{Math.round(pos.accuracyM * 3.281)} ft{pos.accuracyM > 100 ? ' — weak fix, you can adjust the pin' : ''}
        </p>
      )}
      <div class="row gap">
        {!pinPlacing.value ? (
          <button class="btn small" onClick={() => (pinPlacing.value = true)}>
            <Icon name="pin" size={16} /> Adjust on map
          </button>
        ) : (
          <button class="btn small" onClick={() => (pinPlacing.value = false)}>
            <Icon name="check" size={16} /> Pin is right
          </button>
        )}
        <button class="btn primary" onClick={save} disabled={saving} data-testid="save-spot">
          <Icon name="check" size={18} /> Save
        </button>
      </div>

      <Field label="Name (optional)" hint="Leave blank for spots with no name — the description above is used.">
        <input value={name} placeholder={label} onInput={(e) => setName((e.currentTarget as HTMLInputElement).value)} />
      </Field>
      <Field label="Status">
        <Segmented
          value={status}
          onChange={setStatus}
          options={(Object.keys(SPOT_STATUS_LABEL) as SpotStatus[]).map((v) => ({ value: v, label: SPOT_STATUS_LABEL[v] }))}
        />
      </Field>
      {!existing && <Toggle checked={stayTonight} onChange={setStayTonight} label="I'm camping here tonight" hint="Starts the 14-day stay tracker." />}
      <Field label="Type">
        <select value={kind} onChange={(e) => setKind((e.currentTarget as HTMLSelectElement).value as SpotKind)}>
          {(Object.keys(KIND_LABEL) as SpotKind[]).map((k) => (
            <option value={k}>{KIND_LABEL[k]}</option>
          ))}
        </select>
      </Field>
      <Field label="Land manager" hint="Turn on the public-lands layer to check.">
        <div class="chips">
          {QUICK_LAND.map((l) => (
            <button class={`chip ${land === l ? 'on' : ''}`} onClick={() => setLand(l)}>
              {LAND_LABEL[l]}
            </button>
          ))}
          <select value={QUICK_LAND.includes(land) ? '' : land} onChange={(e) => setLand(((e.currentTarget as HTMLSelectElement).value || 'Unknown') as LandManager)}>
            <option value="">More…</option>
            {(Object.keys(LAND_LABEL) as LandManager[])
              .filter((l) => !QUICK_LAND.includes(l))
              .map((l) => (
                <option value={l}>{LAND_LABEL[l]}</option>
              ))}
          </select>
        </div>
      </Field>
      <Field label="Road access">
        <select value={access} onChange={(e) => setAccess((e.currentTarget as HTMLSelectElement).value as Access)}>
          {(Object.keys(ACCESS_LABEL) as Access[]).map((a) => (
            <option value={a}>{ACCESS_LABEL[a]}</option>
          ))}
        </select>
      </Field>
      <div class="grid2">
        <Field label="Max rig length (ft)">
          <input type="number" inputMode="numeric" min={0} max={80} value={rig} onInput={(e) => setRig((e.currentTarget as HTMLInputElement).value)} />
        </Field>
        <Field label="Rating">
          <Stars value={rating} onChange={setRating} />
        </Field>
      </div>
      <Toggle checked={water} onChange={setWater} label="Water nearby" />
      <Field label="Shade">
        <Segmented small value={String(shade)} onChange={(v) => setShade(Number(v))} options={SHADE.map((l, i) => ({ value: String(i), label: l }))} />
      </Field>
      <Field label="Ground">
        <Segmented small value={String(level)} onChange={(v) => setLevel(Number(v))} options={LEVEL.map((l, i) => ({ value: String(i), label: l }))} />
      </Field>
      <Field label="Cell signal">
        <div class="signal-grid">
          {settings.value.carriers.map((c) => {
            const cur = signal.find((s) => s.carrier === c);
            return (
              <div class="row-between">
                <span>{c}</span>
                <Segmented
                  small
                  value={cur ? String(cur.bars) : ''}
                  onChange={(v) => setBars(c, v === '' ? null : Number(v))}
                  options={[
                    { value: '', label: '?' },
                    { value: '0', label: 'None' },
                    { value: '1', label: '1' },
                    { value: '2', label: '2' },
                    { value: '3', label: '3' },
                    { value: '4', label: '4' },
                  ]}
                />
              </div>
            );
          })}
        </div>
      </Field>
      <Field label="Tags" hint="Comma separated, e.g. river, quiet, views">
        <input value={tags} onInput={(e) => setTags((e.currentTarget as HTMLInputElement).value)} />
      </Field>
      <Toggle checked={secret} onChange={setSecret} label="Secret spot" hint="Never included in share links or shared images." />
      <Field label="Notes">
        <textarea rows={4} value={notes} placeholder="Directions, road conditions, neighbors, wind…" onInput={(e) => setNotes((e.currentTarget as HTMLTextAreaElement).value)} />
      </Field>
      <button class="btn primary block" onClick={save} disabled={saving}>
        Save spot
      </button>
    </BottomSheet>
  );
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;
