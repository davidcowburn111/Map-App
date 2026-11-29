import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const meta: Record<string, Record<string, unknown>> = { gdrive: { folderId: 'F1' }, gphotos: {}, dropbox: {}, onedrive: {} };
const saved: { p: string; meta: Record<string, unknown> }[] = [];
vi.mock('../../src/media/connections', () => ({
  accessToken: async (p: string) => ({ token: `tok-${p}`, meta: meta[p] ?? {} }),
  saveMeta: async (p: string, m: Record<string, unknown>) => void saved.push({ p, meta: m }),
  webdavLogin: async () => ({ url: 'https://dav.example.com/files/me/', username: 'me', password: 'pw' }),
}));

const { CLOUD } = await import('../../src/media/providers');

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
let calls: Call[] = [];
let respond: (c: Call) => Response;

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const c = { url: String(url), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body };
    calls.push(c);
    return respond(c);
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const file = (n: number) => new Blob([new Uint8Array(n)], { type: 'image/jpeg' });

describe('cloud storage providers', () => {
  it('Dropbox: small files in one request into the app folder', async () => {
    respond = () => json({ id: 'id:abc', path_lower: '/2026/2026-05-03_x.jpg' });
    const loc = await CLOUD.dropbox.upload(file(1000), '2026/2026-05-03_x.jpg', { mime: 'image/jpeg' });
    expect(loc).toEqual({ id: 'id:abc', path: '/2026/2026-05-03_x.jpg' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://content.dropboxapi.com/2/files/upload');
    expect(calls[0].headers.Authorization).toBe('Bearer tok-dropbox');
    expect(JSON.parse(calls[0].headers['Dropbox-API-Arg'])).toMatchObject({ path: '/2026/2026-05-03_x.jpg', mode: 'add', autorename: true });
  });

  it('Dropbox: escapes non-ASCII names in the header', async () => {
    respond = () => json({ id: 'id:é', path_lower: '/é.jpg' });
    await CLOUD.dropbox.upload(file(10), 'café.jpg', { mime: 'image/jpeg' });
    expect(calls[0].headers['Dropbox-API-Arg']).toContain('caf\\u00e9');
  });

  it('Google Drive: resumable upload into the Roamlog folder', async () => {
    respond = (c) => (c.url.includes('uploadType=resumable') ? new Response('', { status: 200, headers: { Location: 'https://upload.example/session1' } }) : json({ id: 'D1' }));
    const loc = await CLOUD.gdrive.upload(file(500), '2026/a.jpg', { mime: 'image/jpeg', caption: 'Sunset' });
    expect(loc).toEqual({ id: 'D1' });
    expect(JSON.parse(calls[0].body as string)).toMatchObject({ name: '2026_a.jpg', parents: ['F1'], description: 'Sunset' });
    expect(calls[1]).toMatchObject({ url: 'https://upload.example/session1', method: 'PUT' });
  });

  it('Google Photos: creates the album once, uploads bytes, then adds the item with its caption', async () => {
    respond = (c) =>
      c.url.endsWith('/albums')
        ? json({ id: 'ALB' })
        : c.url.endsWith('/uploads')
          ? new Response('UPLOAD-TOKEN')
          : json({ newMediaItemResults: [{ status: { message: 'Success' }, mediaItem: { id: 'M1' } }] });
    const loc = await CLOUD.gphotos.upload(file(300), '2026/b.jpg', { mime: 'image/jpeg', caption: 'Camp' });
    expect(loc).toEqual({ id: 'M1' });
    expect(saved).toContainEqual({ p: 'gphotos', meta: { albumId: 'ALB' } });
    const create = JSON.parse(calls[2].body as string);
    expect(create).toMatchObject({ albumId: 'ALB', newMediaItems: [{ description: 'Camp', simpleMediaItem: { uploadToken: 'UPLOAD-TOKEN', fileName: 'b.jpg' } }] });
  });

  it('Google Photos: gives sized links for thumbnails and full views', async () => {
    respond = () => json({ baseUrl: 'https://lh3.example/abc' });
    expect(await CLOUD.gphotos.url({ id: 'M9' }, 'thumb', 'photo')).toBe('https://lh3.example/abc=w480-h480-c');
    expect(await CLOUD.gphotos.url({ id: 'M9' }, 'full', 'video')).toBe('https://lh3.example/abc=dv');
    expect(calls).toHaveLength(1); // cached
  });

  it('OneDrive: big videos go up in chunks through an upload session', async () => {
    const size = 320 * 1024 * 20 + 1000; // just over one chunk
    respond = (c) => (c.url.endsWith('createUploadSession') ? json({ uploadUrl: 'https://up.example/s' }) : c.headers['Content-Range']?.endsWith(`/${size}`) && (c.body as Blob).size === 1000 ? json({ id: 'OD1' }) : json({}, 202));
    const loc = await CLOUD.onedrive.upload(new Blob([new Uint8Array(size)]), '2026/v.mp4', { mime: 'video/mp4' });
    expect(loc).toEqual({ id: 'OD1' });
    expect(calls.map((c) => c.headers['Content-Range']).filter(Boolean)).toEqual([`bytes 0-${320 * 1024 * 20 - 1}/${size}`, `bytes ${320 * 1024 * 20}-${size - 1}/${size}`]);
  });

  it('OneDrive: small files with one PUT', async () => {
    respond = () => json({ id: 'OD2' });
    await CLOUD.onedrive.upload(file(100), '2026/x y.jpg', { mime: 'image/jpeg' });
    expect(calls[0].url).toBe('https://graph.microsoft.com/v1.0/me/drive/special/approot:/2026/x%20y.jpg:/content?@microsoft.graph.conflictBehavior=rename');
  });

  it('WebDAV: makes folders, then PUTs with basic auth', async () => {
    respond = (c) => (c.method === 'MKCOL' ? new Response('', { status: 201 }) : new Response('', { status: 201 }));
    const loc = await CLOUD.webdav.upload(file(10), '2026/c.jpg', { mime: 'image/jpeg' });
    expect(loc).toEqual({ path: '2026/c.jpg' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'MKCOL https://dav.example.com/files/me/Roamlog/',
      'MKCOL https://dav.example.com/files/me/Roamlog/2026/',
      'PUT https://dav.example.com/files/me/Roamlog/2026/c.jpg',
    ]);
    expect(calls[2].headers.Authorization).toBe(`Basic ${btoa('me:pw')}`);
  });

  it('explains expired logins and full storage', async () => {
    respond = () => new Response('nope', { status: 401 });
    await expect(CLOUD.dropbox.upload(file(1), 'a.jpg', { mime: 'image/jpeg' })).rejects.toThrow(/reconnect/);
    respond = () => new Response('{"error_summary":"path/insufficient_space/"}', { status: 409 });
    await expect(CLOUD.dropbox.upload(file(1), 'a.jpg', { mime: 'image/jpeg' })).rejects.toThrow(/full/);
  });
});
