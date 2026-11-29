import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let bundles: { id: string; version: string; status: string }[] = [];
let nativeHash = 'aaaa';
let justOpened = false;

vi.mock('../../src/platform', () => ({ isNative: true }));
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({ info: async () => ({ versionName: '1.2.0.3', versionCode: 3, nativeHash }) }),
}));
vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    notifyAppReady: async () => void calls.push('ready'),
    list: async () => ({ bundles }),
    download: async (o: { url: string; version: string; manifest: unknown[] }) => {
      calls.push(`download ${o.version} ${o.manifest.length} files from ${o.url}`);
      return { id: 'b1', version: o.version, status: 'pending' };
    },
    next: async (o: { id: string }) => void calls.push(`next ${o.id}`),
    set: async (o: { id: string }) => void calls.push(`set ${o.id}`),
  },
}));
vi.mock('../../src/updates', () => ({
  justOpened: () => justOpened,
  safeToReload: () => true,
  markUpdated: () => void calls.push('marked'),
  announceUpdate: () => undefined,
}));

const latest = (over = {}) => ({
  version: '1.2.0+500',
  appVersion: '1.2.0',
  webBuild: 500,
  nativeHash: 'aaaa',
  manifest: [
    { file_name: 'assets/index-x.js', file_hash: 'h1', download_url: 'https://example.github.io/Map-App/app-update/500/assets/index-x.js' },
    { file_name: 'index.html', file_hash: 'h2', download_url: 'https://example.github.io/Map-App/app-update/500/index.html' },
  ],
  ...over,
});
let served = latest();
let releaseBody = '';

beforeEach(() => {
  calls.length = 0;
  bundles = [];
  nativeHash = 'aaaa';
  justOpened = false;
  served = latest();
  releaseBody = '';
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', async (url: string) =>
    String(url).includes('api.github.com') ? new Response(JSON.stringify({ body: releaseBody })) : new Response(JSON.stringify(served)),
  );
});

describe('Android app updates itself', async () => {
  const mod = await import('../../src/native');

  it('downloads only the listed files and switches the next time the app is in the background', async () => {
    expect(await mod.checkForUpdate()).toBe('live');
    expect(calls).toEqual(['download 1.2.0+500 2 files from https://example.github.io/Map-App/app-update/500/index.html', 'marked', 'next b1']);
  });

  it('switches right away when the app was just opened (or you asked)', async () => {
    justOpened = true;
    expect(await mod.checkForUpdate()).toBe('live');
    expect(calls.at(-1)).toBe('set b1');
    justOpened = false;
    calls.length = 0;
    expect(await mod.checkForUpdate(true)).toBe('live');
    expect(calls.at(-1)).toBe('set b1');
  });

  it('reuses an update it already downloaded', async () => {
    bundles = [{ id: 'old', version: '1.2.0+500', status: 'success' }];
    await mod.checkForUpdate();
    expect(calls).toEqual(['marked', 'next old']);
  });

  it('offers the new APK only once it is published, when the Android side changed', async () => {
    served = latest({ nativeHash: 'bbbb' });
    expect(await mod.checkForUpdate()).toBe('native');
    expect(mod.nativeUpdate.value).toBeNull(); // APK still building
    releaseBody = 'Android app for Roamlog…\n\nnative: bbbb';
    expect(await mod.checkForUpdate()).toBe('native');
    expect(mod.nativeUpdate.value).toEqual({ version: '1.2.0' });
    expect(calls.some((c) => c.startsWith('download'))).toBe(false);
  });
});
