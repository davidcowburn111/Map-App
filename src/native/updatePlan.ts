/** Decides what to do with the newest published app code (pure, unit tested). */
export interface LatestUpdate {
  version: string;
  appVersion: string;
  webBuild: number;
  nativeHash: string;
  manifest: { file_name: string; file_hash: string; download_url: string }[];
}

export type UpdatePlan = { kind: 'none' } | { kind: 'live'; latest: LatestUpdate } | { kind: 'native'; latest: LatestUpdate };

export function planUpdate(latest: LatestUpdate | null | undefined, current: { webBuild: number; nativeHash: string }): UpdatePlan {
  if (!latest || !Array.isArray(latest.manifest) || !latest.manifest.length || typeof latest.webBuild !== 'number') return { kind: 'none' };
  if (!(latest.webBuild > current.webBuild)) return { kind: 'none' };
  // Builds made on a computer (not by GitHub Actions) never update themselves.
  if (!current.nativeHash || current.nativeHash === 'dev') return { kind: 'none' };
  if (latest.nativeHash !== current.nativeHash) return { kind: 'native', latest };
  return { kind: 'live', latest };
}
