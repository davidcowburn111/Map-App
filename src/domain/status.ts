export type Status = 'lived' | 'stayed' | 'visited' | 'passed' | 'want';

export interface StatusDef {
  id: Status;
  label: string;
  short: string;
  rank: number;
  color: string;
}

/** Strongest first. `rank` is what goes into map feature-state (0 = none). */
export const STATUSES: StatusDef[] = [
  { id: 'lived', label: 'Lived here', short: 'Lived', rank: 5, color: '#7a3e8f' },
  { id: 'stayed', label: 'Stayed overnight', short: 'Stayed', rank: 4, color: '#c4512b' },
  { id: 'visited', label: 'Visited', short: 'Visited', rank: 3, color: '#e7962a' },
  { id: 'passed', label: 'Passed through', short: 'Passed', rank: 2, color: '#d9c25e' },
  { id: 'want', label: 'Want to go', short: 'Want', rank: 1, color: '#3f86c2' },
];

export const STATUS_BY_ID: Record<Status, StatusDef> = Object.fromEntries(STATUSES.map((s) => [s.id, s])) as Record<Status, StatusDef>;
export const STATUS_BY_RANK: Record<number, StatusDef> = Object.fromEntries(STATUSES.map((s) => [s.rank, s]));

export const rankOf = (s: Status | null | undefined) => (s ? STATUS_BY_ID[s].rank : 0);
export const isBeen = (s: Status | null | undefined) => !!s && s !== 'want';
export const strongest = (a: Status | null, b: Status | null): Status | null => (rankOf(a) >= rankOf(b) ? a : b);
