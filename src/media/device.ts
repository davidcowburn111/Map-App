/** A stable id and friendly name for this device, so other devices can say "on David's Android phone". */
import { isNative, platform } from '../platform';

const KEY = 'roamlog.device';

export interface DeviceInfo {
  id: string;
  name: string;
}

function guessName(): string {
  const ua = navigator.userAgent;
  if (isNative && platform === 'android') return 'Android app';
  if (/Android/i.test(ua)) return 'Android phone (browser)';
  if (/iPhone|iPad/i.test(ua)) return /iPad/i.test(ua) ? 'iPad' : 'iPhone';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/i.test(ua) ? 'Windows' : /Mac OS X/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'computer';
  return `${browser} on ${os}`;
}

let cached: DeviceInfo | null = null;
export function thisDevice(): DeviceInfo {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return (cached = JSON.parse(raw) as DeviceInfo);
  } catch {
    /* ignore */
  }
  cached = { id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`, name: guessName() };
  try {
    localStorage.setItem(KEY, JSON.stringify(cached));
  } catch {
    /* ignore */
  }
  return cached;
}

export function renameDevice(name: string) {
  cached = { ...thisDevice(), name: name.trim() || guessName() };
  try {
    localStorage.setItem(KEY, JSON.stringify(cached));
  } catch {
    /* ignore */
  }
}
