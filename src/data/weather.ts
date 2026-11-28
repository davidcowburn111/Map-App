/** 7-day forecast from Open-Meteo (free, no key). Cached so the last forecast is still there without signal. */
import { db } from '../db/db';
import type { Units } from '../domain/geo';

export interface DailyForecast {
  date: string;
  code: number;
  tMax: number;
  tMin: number;
  rainChance: number | null;
  rain: number | null;
  wind: number | null;
  gusts: number | null;
}
export interface Forecast {
  units: Units;
  timezone: string;
  days: DailyForecast[];
  current?: { temp: number; wind: number; code: number };
}

export const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const FRESH_MS = 3 * 3600e3;

export function forecastUrl(lat: number, lng: number, units: Units): string {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lng.toFixed(4),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,wind_gusts_10m_max',
    current: 'temperature_2m,wind_speed_10m,weather_code',
    timezone: 'auto',
    forecast_days: '7',
  });
  if (units === 'mi') {
    q.set('temperature_unit', 'fahrenheit');
    q.set('wind_speed_unit', 'mph');
    q.set('precipitation_unit', 'inch');
  }
  return `${WEATHER_URL}?${q}`;
}

interface OpenMeteo {
  timezone: string;
  current?: { temperature_2m: number; wind_speed_10m: number; weather_code: number };
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max?: (number | null)[];
    precipitation_sum?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
    wind_gusts_10m_max?: (number | null)[];
  };
  error?: boolean;
  reason?: string;
}

export function parseForecast(j: OpenMeteo, units: Units): Forecast {
  if (j.error) throw new Error(j.reason ?? 'Weather service error');
  const d = j.daily;
  return {
    units,
    timezone: j.timezone,
    current: j.current ? { temp: j.current.temperature_2m, wind: j.current.wind_speed_10m, code: j.current.weather_code } : undefined,
    days: d.time.map((date, i) => ({
      date,
      code: d.weather_code[i],
      tMax: d.temperature_2m_max[i],
      tMin: d.temperature_2m_min[i],
      rainChance: d.precipitation_probability_max?.[i] ?? null,
      rain: d.precipitation_sum?.[i] ?? null,
      wind: d.wind_speed_10m_max?.[i] ?? null,
      gusts: d.wind_gusts_10m_max?.[i] ?? null,
    })),
  };
}

export async function getForecast(lat: number, lng: number, units: Units, force = false): Promise<{ forecast: Forecast; fetchedAt: number; stale: boolean; error?: string } | null> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)},${units}`;
  const cached = await db.weather.get(key);
  if (cached && !force && Date.now() - cached.fetchedAt < FRESH_MS) return { forecast: cached.data as Forecast, fetchedAt: cached.fetchedAt, stale: false };
  try {
    const res = await fetch(forecastUrl(lat, lng, units));
    const j = (await res.json()) as OpenMeteo;
    const forecast = parseForecast(j, units);
    const fetchedAt = Date.now();
    await db.weather.put({ key, lat, lng, fetchedAt, data: forecast });
    return { forecast, fetchedAt, stale: false };
  } catch (e) {
    if (cached) return { forecast: cached.data as Forecast, fetchedAt: cached.fetchedAt, stale: true, error: (e as Error).message };
    throw e;
  }
}

/** WMO weather codes → short label + emoji. */
export function weatherLabel(code: number): { label: string; emoji: string } {
  if (code === 0) return { label: 'Clear', emoji: '☀️' };
  if (code <= 2) return { label: 'Partly cloudy', emoji: '⛅' };
  if (code === 3) return { label: 'Cloudy', emoji: '☁️' };
  if (code === 45 || code === 48) return { label: 'Fog', emoji: '🌫️' };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', emoji: '🌦️' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { label: 'Rain', emoji: '🌧️' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { label: 'Snow', emoji: '🌨️' };
  if (code >= 95) return { label: 'Thunderstorms', emoji: '⛈️' };
  return { label: 'Mixed', emoji: '🌤️' };
}
