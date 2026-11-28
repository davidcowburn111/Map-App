/** GPX 1.1 and KML 2.2 export of camp spots (plus an optional route/track), for Gaia, onX, Google Earth, Garmin… */
import type { Spot, Stay } from '../db/types';
import { ACCESS_LABEL, KIND_LABEL, LAND_LABEL, LEVEL, SHADE, SPOT_STATUS_LABEL } from '../ui/labels';
import { nightCount } from '../domain/stayRules';
import { todayISO } from '../domain/dates';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cdata = (s: string) => `<![CDATA[${s.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;

const GPX_SYM: Record<Spot['kind'], string> = {
  dispersed: 'Campground',
  campground: 'Campground',
  parking: 'Parking Area',
  trailhead: 'Trail Head',
  hotspring: 'Swimming Area',
  viewpoint: 'Scenic Area',
  water: 'Drinking Water',
  other: 'Flag, Blue',
};

export function spotName(s: Spot) {
  return s.name || s.autoLabel;
}

/** Human-readable details for descriptions. */
export function spotDescription(s: Spot, stays: Stay[] = []): string {
  const nights = stays.filter((x) => x.spotId === s.id).reduce((a, x) => a + nightCount(x, todayISO()), 0);
  const lines = [
    `${SPOT_STATUS_LABEL[s.status]} · ${KIND_LABEL[s.kind]} · ${LAND_LABEL[s.landManager]}`,
    s.name ? s.autoLabel : '',
    `Access: ${ACCESS_LABEL[s.access]}${s.maxRigFt ? ` · max rig ${s.maxRigFt} ft` : ''}`,
    `Water: ${s.water ? 'yes' : 'no'} · Shade: ${SHADE[s.shade]} · Ground: ${LEVEL[s.level]}`,
    s.signal.length ? `Signal: ${s.signal.map((x) => `${x.carrier} ${x.bars}/4`).join(', ')}` : '',
    s.rating ? `Rating: ${'★'.repeat(s.rating)}` : '',
    nights ? `Nights stayed: ${nights}` : '',
    s.tags.length ? `Tags: ${s.tags.map((t) => '#' + t).join(' ')}` : '',
    s.notes,
  ];
  return lines.filter(Boolean).join('\n');
}

export interface ExportOptions {
  name?: string;
  stays?: Stay[];
  /** A line through the trip, e.g. stays in date order or planned stops. */
  route?: { name: string; coords: [number, number][] }[];
  /** Extra points that are not camp spots (planned stops, places). */
  extraPoints?: { name: string; lat: number; lng: number; desc?: string }[];
}

export function spotsToGpx(spots: Spot[], opts: ExportOptions = {}): string {
  const wpts = spots
    .map((s) => {
      const time = new Date(s.createdAt).toISOString();
      return [
        `  <wpt lat="${s.lat.toFixed(6)}" lon="${s.lng.toFixed(6)}">`,
        s.altitudeM != null ? `    <ele>${s.altitudeM}</ele>` : '',
        `    <time>${time}</time>`,
        `    <name>${esc(spotName(s))}</name>`,
        `    <desc>${esc(spotDescription(s, opts.stays))}</desc>`,
        `    <sym>${GPX_SYM[s.kind]}</sym>`,
        `    <type>${esc(KIND_LABEL[s.kind])}</type>`,
        `  </wpt>`,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');
  const extra = (opts.extraPoints ?? [])
    .map(
      (p) =>
        `  <wpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">\n    <name>${esc(p.name)}</name>${p.desc ? `\n    <desc>${esc(p.desc)}</desc>` : ''}\n    <sym>Flag, Blue</sym>\n  </wpt>`,
    )
    .join('\n');
  const trks = (opts.route ?? [])
    .filter((r) => r.coords.length >= 2)
    .map(
      (r) =>
        `  <trk>\n    <name>${esc(r.name)}</name>\n    <trkseg>\n${r.coords.map(([lng, lat]) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}"></trkpt>`).join('\n')}\n    </trkseg>\n  </trk>`,
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Roamlog" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
    `  <metadata><name>${esc(opts.name ?? 'Roamlog camp spots')}</name><time>${new Date().toISOString()}</time></metadata>`,
    wpts,
    extra,
    trks,
    '</gpx>',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

// KML colors are aabbggrr
const KML_STYLE: Record<Spot['status'], { color: string; label: string }> = {
  stayed: { color: 'ff2b51c4', label: 'Stayed' },
  scouted: { color: 'ff5e6f2f', label: 'Scouted' },
  want: { color: 'ffc2863f', label: 'Want to try' },
};

export function spotsToKml(spots: Spot[], opts: ExportOptions = {}): string {
  const styles = Object.entries(KML_STYLE)
    .map(
      ([id, s]) =>
        `    <Style id="${id}"><IconStyle><color>${s.color}</color><scale>1.1</scale><Icon><href>https://maps.google.com/mapfiles/kml/shapes/campground.png</href></Icon></IconStyle></Style>`,
    )
    .join('\n');
  const folders = (Object.keys(KML_STYLE) as Spot['status'][])
    .map((status) => {
      const list = spots.filter((s) => s.status === status);
      if (!list.length) return '';
      const placemarks = list
        .map((s) => {
          const data: [string, string][] = [
            ['status', s.status],
            ['kind', s.kind],
            ['land_manager', s.landManager],
            ['access', s.access],
            ['water', String(s.water)],
            ...(s.maxRigFt ? ([['max_rig_ft', String(s.maxRigFt)]] as [string, string][]) : []),
            ...(s.rating ? ([['rating', String(s.rating)]] as [string, string][]) : []),
          ];
          return [
            '      <Placemark>',
            `        <name>${esc(spotName(s))}</name>`,
            `        <description>${cdata(spotDescription(s, opts.stays).replace(/\n/g, '<br>'))}</description>`,
            `        <styleUrl>#${s.status}</styleUrl>`,
            `        <ExtendedData>${data.map(([k, v]) => `<Data name="${k}"><value>${esc(v)}</value></Data>`).join('')}</ExtendedData>`,
            `        <Point><coordinates>${s.lng.toFixed(6)},${s.lat.toFixed(6)}${s.altitudeM != null ? `,${s.altitudeM}` : ''}</coordinates></Point>`,
            '      </Placemark>',
          ].join('\n');
        })
        .join('\n');
      return `    <Folder><name>${KML_STYLE[status].label}</name>\n${placemarks}\n    </Folder>`;
    })
    .filter(Boolean)
    .join('\n');
  const extraPlacemarks = (opts.extraPoints ?? []).length
    ? `    <Folder><name>Planned stops</name>\n${(opts.extraPoints ?? [])
        .map((p) => `      <Placemark><name>${esc(p.name)}</name>${p.desc ? `<description>${cdata(p.desc)}</description>` : ''}<Point><coordinates>${p.lng.toFixed(6)},${p.lat.toFixed(6)}</coordinates></Point></Placemark>`)
        .join('\n')}\n    </Folder>`
    : '';
  const routes = (opts.route ?? [])
    .filter((r) => r.coords.length >= 2)
    .map(
      (r) =>
        `    <Placemark><name>${esc(r.name)}</name><Style><LineStyle><color>ff3b6ea5</color><width>4</width></LineStyle></Style><LineString><tessellate>1</tessellate><coordinates>${r.coords.map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)}`).join(' ')}</coordinates></LineString></Placemark>`,
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${esc(opts.name ?? 'Roamlog camp spots')}</name>`,
    styles,
    folders,
    extraPlacemarks,
    routes,
    '  </Document>',
    '</kml>',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n');
}

export const safeFileName = (s: string) => s.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 48) || 'roamlog';
