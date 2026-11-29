#!/usr/bin/env node
// Fingerprint of everything that ends up in the Android app *outside* the web code: the Android project,
// the Capacitor config and the versions of native plugins. A live (web-only) update is only applied to an
// installed app with the same fingerprint; when it changes, people are asked to install the new APK.
// Usage: node scripts/native-hash.mjs   → prints 16 hex characters
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const h = createHash('sha256');
const files = execFileSync('git', ['ls-files', 'android', 'capacitor.config.json'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter((f) => f && !f.startsWith('android/app/src/main/assets/') && !/(^|\/)\.gitignore$/.test(f) && !/\/(androidTest|test)\//.test(f))
  .sort();
for (const f of files) {
  let data = readFileSync(path.join(root, f));
  // The app's version name alone doesn't change the native code.
  if (f === 'android/variables.gradle') data = Buffer.from(data.toString('utf8').replace(/^\s*appVersion\s*=.*$/m, ''));
  h.update(`${f}\0`).update(data).update('\0');
}
const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
for (const [k, v] of Object.entries(lock.packages ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
  if (/^node_modules\/@(capacitor|capgo)\/[^/]+$/.test(k) && !k.endsWith('/cli')) h.update(`${k}@${v.version}\0`);
}
process.stdout.write(h.digest('hex').slice(0, 16));
