/** Local calendar dates as 'YYYY-MM-DD' strings. All math is done on whole UTC days so DST never shifts a date. */
export type ISODate = string;

const pad = (n: number) => String(n).padStart(2, '0');

export function todayISO(d: Date = new Date()): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function isISODate(s: unknown): s is ISODate {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Days since 1970-01-01 for an ISO date. */
export function dayNum(s: ISODate): number {
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 864e5);
}

export function fromDayNum(n: number): ISODate {
  const d = new Date(n * 864e5);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export const addDays = (s: ISODate, n: number): ISODate => fromDayNum(dayNum(s) + n);
export const diffDays = (from: ISODate, to: ISODate): number => dayNum(to) - dayNum(from);
export const yearOf = (s: ISODate): number => Number(s.slice(0, 4));

export function formatDate(s: ISODate, style: 'short' | 'long' | 'weekday' = 'short'): string {
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const opts: Intl.DateTimeFormatOptions =
    style === 'weekday'
      ? { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }
      : style === 'long'
        ? { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }
        : { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' };
  return date.toLocaleDateString(undefined, opts);
}

export function formatRange(a: ISODate, b?: ISODate | null): string {
  if (!b || a === b) return formatDate(a);
  return `${formatDate(a)} – ${formatDate(b)}`;
}
