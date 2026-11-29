#!/usr/bin/env node
// Publishes the Android app's web code as a live update next to the website (GitHub Pages):
//   dist/app-update/latest.json            what the newest web code is and which Android build it needs
//   dist/app-update/<webBuild>/<files…>    the files, listed with SHA-256 so phones only fetch what changed
// Run after `vite build --mode app` (dist-app) and the website build (dist). Env: WEB_BUILD, SITE_URL.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'dist-app');
const webBuild = Number(process.env.WEB_BUILD || execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: root, encoding: 'utf8' }).trim());
const site = (process.env.SITE_URL || 'https://davidcowburn111.github.io/Map-App/').replace(/\/?$/, '/');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const nativeHash = execFileSync('node', [path.join(root, 'scripts/native-hash.mjs')], { encoding: 'utf8' }).trim();

const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(path.join(dir, n)).isDirectory() ? walk(path.join(dir, n)) : [path.join(dir, n)]));
const out = path.join(root, 'dist', 'app-update');
const filesDir = path.join(out, String(webBuild));
mkdirSync(filesDir, { recursive: true });
cpSync(app, filesDir, { recursive: true });

const manifest = walk(app)
  .map((f) => path.relative(app, f).split(path.sep).join('/'))
  .sort()
  .map((rel) => ({
    file_name: rel,
    file_hash: createHash('sha256').update(readFileSync(path.join(app, rel))).digest('hex'),
    download_url: `${site}app-update/${webBuild}/${rel.split('/').map(encodeURIComponent).join('/')}`,
  }));
if (!manifest.some((m) => m.file_name === 'index.html')) throw new Error('dist-app has no index.html');

const latest = { version: `${pkg.version}+${webBuild}`, appVersion: pkg.version, webBuild, nativeHash, createdAt: new Date().toISOString(), manifest };
writeFileSync(path.join(out, 'latest.json'), JSON.stringify(latest));
console.log(`app-update: ${latest.version}, native ${nativeHash}, ${manifest.length} files`);
