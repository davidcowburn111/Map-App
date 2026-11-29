/**
 * Uploading to and reading from each person's own cloud storage, straight from the app.
 * Files never pass through Supabase; only a short-lived access token comes from the storage-auth function.
 */
import type { MediaRef, ProviderId } from '../db/types';
import { accessToken, saveMeta, webdavLogin } from './connections';

export interface UploadOpts {
  mime: string;
  caption?: string;
  onProgress?: (fraction: number) => void;
}
type Loc = Pick<MediaRef, 'id' | 'path'>;

export interface CloudProvider {
  id: ProviderId;
  /** Whether we upload our own small thumbnail next to each file (Google Photos makes its own). */
  ownThumbs: boolean;
  upload(file: Blob, name: string, opts: UploadOpts): Promise<Loc>;
  /** A temporary link usable directly in <img>/<video>, or null if the file must be downloaded with a login. */
  url(loc: Loc, size: 'thumb' | 'full', kind: 'photo' | 'video'): Promise<string | null>;
  download(loc: Loc): Promise<Blob>;
  remove(loc: Loc): Promise<void>;
}

async function ok(res: Response, what: string): Promise<Response> {
  if (res.ok) return res;
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 200);
  } catch {
    /* ignore */
  }
  if (res.status === 401) throw new Error(`${what}: your login expired — reconnect the service in More → Photos & videos.`);
  if (res.status === 507 || /insufficient_space|quota/i.test(detail)) throw new Error(`${what}: your cloud storage is full.`);
  throw new Error(`${what} failed (${res.status}) ${detail}`);
}

/** Header-safe JSON (Dropbox wants non-ASCII escaped). */
const asciiJson = (o: unknown) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// ---------------- Dropbox ----------------
const DBX_CHUNK = 8 * 1024 * 1024;
const dropbox: CloudProvider = {
  id: 'dropbox',
  ownThumbs: true,
  async upload(file, name, opts) {
    const { token } = await accessToken('dropbox');
    const path = `/${name}`;
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' };
    if (file.size <= 140 * 1024 * 1024) {
      const res = await ok(
        await fetch('https://content.dropboxapi.com/2/files/upload', {
          method: 'POST',
          headers: { ...auth, 'Dropbox-API-Arg': asciiJson({ path, mode: 'add', autorename: true, mute: true }) },
          body: file,
        }),
        'Dropbox upload',
      );
      opts.onProgress?.(1);
      const meta = (await res.json()) as { id: string; path_lower: string };
      return { id: meta.id, path: meta.path_lower };
    }
    // Large videos: upload in 8 MB pieces.
    let res = await ok(
      await fetch('https://content.dropboxapi.com/2/files/upload_session/start', { method: 'POST', headers: { ...auth, 'Dropbox-API-Arg': asciiJson({ close: false }) }, body: file.slice(0, DBX_CHUNK) }),
      'Dropbox upload',
    );
    const { session_id } = (await res.json()) as { session_id: string };
    let offset = Math.min(DBX_CHUNK, file.size);
    while (file.size - offset > DBX_CHUNK) {
      await ok(
        await fetch('https://content.dropboxapi.com/2/files/upload_session/append_v2', {
          method: 'POST',
          headers: { ...auth, 'Dropbox-API-Arg': asciiJson({ cursor: { session_id, offset }, close: false }) },
          body: file.slice(offset, offset + DBX_CHUNK),
        }),
        'Dropbox upload',
      );
      offset += DBX_CHUNK;
      opts.onProgress?.(offset / file.size);
    }
    res = await ok(
      await fetch('https://content.dropboxapi.com/2/files/upload_session/finish', {
        method: 'POST',
        headers: { ...auth, 'Dropbox-API-Arg': asciiJson({ cursor: { session_id, offset }, commit: { path, mode: 'add', autorename: true, mute: true } }) },
        body: file.slice(offset),
      }),
      'Dropbox upload',
    );
    opts.onProgress?.(1);
    const meta = (await res.json()) as { id: string; path_lower: string };
    return { id: meta.id, path: meta.path_lower };
  },
  async url(loc) {
    const { token } = await accessToken('dropbox');
    const res = await ok(
      await fetch('https://api.dropboxapi.com/2/files/get_temporary_link', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: loc.id ?? loc.path }),
      }),
      'Dropbox link',
    );
    return ((await res.json()) as { link: string }).link;
  },
  async download(loc) {
    const { token } = await accessToken('dropbox');
    const res = await ok(
      await fetch('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Dropbox-API-Arg': asciiJson({ path: loc.id ?? loc.path }) } }),
      'Dropbox download',
    );
    return res.blob();
  },
  async remove(loc) {
    const { token } = await accessToken('dropbox');
    await fetch('https://api.dropboxapi.com/2/files/delete_v2', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: loc.id ?? loc.path }),
    });
  },
};

// ---------------- Google Drive ----------------
async function driveFolder(): Promise<{ token: string; folderId: string }> {
  const { token, meta } = await accessToken('gdrive');
  if (typeof meta.folderId === 'string') return { token, folderId: meta.folderId };
  const res = await ok(
    await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Roamlog', mimeType: 'application/vnd.google-apps.folder' }),
    }),
    'Google Drive folder',
  );
  const { id } = (await res.json()) as { id: string };
  await saveMeta('gdrive', { ...meta, folderId: id });
  return { token, folderId: id };
}

const gdrive: CloudProvider = {
  id: 'gdrive',
  ownThumbs: true,
  async upload(file, name, opts) {
    const { token, folderId } = await driveFolder();
    const metadata = { name: name.replace(/\//g, '_'), parents: [folderId], mimeType: opts.mime, description: opts.caption };
    const start = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': opts.mime, 'X-Upload-Content-Length': String(file.size) },
      body: JSON.stringify(metadata),
    });
    const session = start.ok ? start.headers.get('Location') : null;
    if (session) {
      const res = await ok(await fetch(session, { method: 'PUT', headers: { 'Content-Type': opts.mime }, body: file }), 'Google Drive upload');
      opts.onProgress?.(1);
      return { id: ((await res.json()) as { id: string }).id };
    }
    // Fallback: one-request multipart upload.
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', file);
    const res = await ok(
      await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }),
      'Google Drive upload',
    );
    opts.onProgress?.(1);
    return { id: ((await res.json()) as { id: string }).id };
  },
  async url() {
    return null; // Drive files need the login header, so they are downloaded instead
  },
  async download(loc) {
    const { token } = await accessToken('gdrive');
    const res = await ok(await fetch(`https://www.googleapis.com/drive/v3/files/${loc.id}?alt=media`, { headers: { Authorization: `Bearer ${token}` } }), 'Google Drive download');
    return res.blob();
  },
  async remove(loc) {
    const { token } = await accessToken('gdrive');
    await fetch(`https://www.googleapis.com/drive/v3/files/${loc.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  },
};

// ---------------- Google Photos ----------------
async function photosAlbum(): Promise<{ token: string; albumId: string }> {
  const { token, meta } = await accessToken('gphotos');
  if (typeof meta.albumId === 'string') return { token, albumId: meta.albumId };
  const res = await ok(
    await fetch('https://photoslibrary.googleapis.com/v1/albums', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ album: { title: 'Roamlog' } }),
    }),
    'Google Photos album',
  );
  const { id } = (await res.json()) as { id: string };
  await saveMeta('gphotos', { ...meta, albumId: id });
  return { token, albumId: id };
}

const baseUrls = new Map<string, { url: string; until: number }>();
async function photosBaseUrl(id: string): Promise<string> {
  const c = baseUrls.get(id);
  if (c && c.until > Date.now()) return c.url;
  const { token } = await accessToken('gphotos');
  const res = await ok(await fetch(`https://photoslibrary.googleapis.com/v1/mediaItems/${id}`, { headers: { Authorization: `Bearer ${token}` } }), 'Google Photos');
  const { baseUrl } = (await res.json()) as { baseUrl: string };
  baseUrls.set(id, { url: baseUrl, until: Date.now() + 50 * 60 * 1000 }); // Google's links last 60 minutes
  return baseUrl;
}

const gphotos: CloudProvider = {
  id: 'gphotos',
  ownThumbs: false,
  async upload(file, name, opts) {
    const { token, albumId } = await photosAlbum();
    const fileName = name.split('/').pop() ?? name;
    const up = await ok(
      await fetch('https://photoslibrary.googleapis.com/v1/uploads', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'X-Goog-Upload-Content-Type': opts.mime, 'X-Goog-Upload-Protocol': 'raw', 'X-Goog-Upload-File-Name': encodeURIComponent(fileName) },
        body: file,
      }),
      'Google Photos upload',
    );
    const uploadToken = await up.text();
    const res = await ok(
      await fetch('https://photoslibrary.googleapis.com/v1/mediaItems:batchCreate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ albumId, newMediaItems: [{ description: (opts.caption ?? '').slice(0, 990), simpleMediaItem: { uploadToken, fileName } }] }),
      }),
      'Google Photos upload',
    );
    const out = (await res.json()) as { newMediaItemResults: { status: { message?: string }; mediaItem?: { id: string } }[] };
    const item = out.newMediaItemResults?.[0];
    if (!item?.mediaItem) throw new Error(`Google Photos upload: ${item?.status?.message ?? 'failed'}`);
    opts.onProgress?.(1);
    return { id: item.mediaItem.id };
  },
  async url(loc, size, kind) {
    const base = await photosBaseUrl(loc.id!);
    if (size === 'thumb') return `${base}=w480-h480-c`;
    return kind === 'video' ? `${base}=dv` : `${base}=w4096-h4096`;
  },
  async download(loc) {
    const base = await photosBaseUrl(loc.id!);
    return (await ok(await fetch(`${base}=d`), 'Google Photos download')).blob();
  },
  async remove(loc) {
    // Google only lets apps take items out of their album (not delete them from your library).
    try {
      const { token, albumId } = await photosAlbum();
      await fetch(`https://photoslibrary.googleapis.com/v1/albums/${albumId}:batchRemoveMediaItems`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mediaItemIds: [loc.id] }),
      });
    } catch {
      /* best effort */
    }
  },
};

// ---------------- OneDrive ----------------
const GRAPH = 'https://graph.microsoft.com/v1.0';
const ONEDRIVE_CHUNK = 320 * 1024 * 20; // must be a multiple of 320 KiB
const odUrls = new Map<string, { url: string; until: number }>();
const onedrive: CloudProvider = {
  id: 'onedrive',
  ownThumbs: true,
  async upload(file, name, opts) {
    const { token } = await accessToken('onedrive');
    const path = name.split('/').map(encodeURIComponent).join('/');
    if (file.size <= 4 * 1024 * 1024) {
      const res = await ok(
        await fetch(`${GRAPH}/me/drive/special/approot:/${path}:/content?@microsoft.graph.conflictBehavior=rename`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': opts.mime }, body: file }),
        'OneDrive upload',
      );
      opts.onProgress?.(1);
      return { id: ((await res.json()) as { id: string }).id };
    }
    const sess = await ok(
      await fetch(`${GRAPH}/me/drive/special/approot:/${path}:/createUploadSession`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
      }),
      'OneDrive upload',
    );
    const { uploadUrl } = (await sess.json()) as { uploadUrl: string };
    let offset = 0;
    let last: Response | null = null;
    while (offset < file.size) {
      const end = Math.min(offset + ONEDRIVE_CHUNK, file.size);
      last = await ok(await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${offset}-${end - 1}/${file.size}` }, body: file.slice(offset, end) }), 'OneDrive upload');
      offset = end;
      opts.onProgress?.(offset / file.size);
    }
    return { id: ((await last!.json()) as { id: string }).id };
  },
  async url(loc) {
    const c = odUrls.get(loc.id!);
    if (c && c.until > Date.now()) return c.url;
    const { token } = await accessToken('onedrive');
    const res = await ok(await fetch(`${GRAPH}/me/drive/items/${loc.id}?select=id,@microsoft.graph.downloadUrl`, { headers: { Authorization: `Bearer ${token}` } }), 'OneDrive link');
    const url = ((await res.json()) as Record<string, string>)['@microsoft.graph.downloadUrl'];
    odUrls.set(loc.id!, { url, until: Date.now() + 30 * 60 * 1000 });
    return url;
  },
  async download(loc) {
    const url = await onedrive.url(loc, 'full', 'photo');
    return (await ok(await fetch(url!), 'OneDrive download')).blob();
  },
  async remove(loc) {
    const { token } = await accessToken('onedrive');
    await fetch(`${GRAPH}/me/drive/items/${loc.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  },
};

// ---------------- WebDAV (Nextcloud, Synology, ownCloud…) ----------------
const madeDirs = new Set<string>();
async function davBase() {
  const c = await webdavLogin();
  return { root: `${c.url.replace(/\/+$/, '')}/Roamlog`, auth: `Basic ${btoa(unescape(encodeURIComponent(`${c.username}:${c.password}`)))}` };
}
async function davMkdirs(root: string, auth: string, name: string) {
  const parts = name.split('/').slice(0, -1);
  let cur = root;
  for (const part of ['', ...parts]) {
    cur = part ? `${cur}/${encodeURIComponent(part)}` : cur;
    if (madeDirs.has(cur)) continue;
    const r = await fetch(`${cur}/`, { method: 'MKCOL', headers: { Authorization: auth } });
    if (r.ok || r.status === 405 || r.status === 301) madeDirs.add(cur);
  }
}
const webdav: CloudProvider = {
  id: 'webdav',
  ownThumbs: true,
  async upload(file, name, opts) {
    const { root, auth } = await davBase();
    await davMkdirs(root, auth, name);
    const path = name.split('/').map(encodeURIComponent).join('/');
    await ok(await fetch(`${root}/${path}`, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': opts.mime }, body: file }), 'Upload to your server');
    opts.onProgress?.(1);
    return { path };
  },
  async url() {
    return null;
  },
  async download(loc) {
    const { root, auth } = await davBase();
    return (await ok(await fetch(`${root}/${loc.path}`, { headers: { Authorization: auth } }), 'Download from your server')).blob();
  },
  async remove(loc) {
    const { root, auth } = await davBase();
    await fetch(`${root}/${loc.path}`, { method: 'DELETE', headers: { Authorization: auth } });
  },
};

export const CLOUD: Record<ProviderId, CloudProvider> = { dropbox, gdrive, gphotos, onedrive, webdav };
