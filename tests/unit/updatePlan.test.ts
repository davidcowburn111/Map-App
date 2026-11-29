import { describe, expect, it } from 'vitest';
import { planUpdate, type LatestUpdate } from '../../src/native/updatePlan';

const latest = (over: Partial<LatestUpdate> = {}): LatestUpdate => ({
  version: '1.2.0+200',
  appVersion: '1.2.0',
  webBuild: 200,
  nativeHash: 'aaaa',
  manifest: [{ file_name: 'index.html', file_hash: 'x', download_url: 'https://example.com/index.html' }],
  ...over,
});

describe('automatic app updates', () => {
  it('updates web code by itself when the Android side is the same', () => {
    expect(planUpdate(latest(), { webBuild: 100, nativeHash: 'aaaa' }).kind).toBe('live');
  });
  it('asks for the new APK when the Android side changed', () => {
    expect(planUpdate(latest({ nativeHash: 'bbbb' }), { webBuild: 100, nativeHash: 'aaaa' }).kind).toBe('native');
    // Older APKs without the fingerprint also need the new APK once.
    expect(planUpdate(latest(), { webBuild: 100, nativeHash: 'none' }).kind).toBe('native');
  });
  it('never goes backwards or re-installs the same version', () => {
    expect(planUpdate(latest(), { webBuild: 200, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest(), { webBuild: 300, nativeHash: 'aaaa' }).kind).toBe('none');
  });
  it('ignores broken update info and builds made on a computer', () => {
    expect(planUpdate(null, { webBuild: 0, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest({ manifest: [] }), { webBuild: 0, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest(), { webBuild: 0, nativeHash: 'dev' }).kind).toBe('none');
  });
});
