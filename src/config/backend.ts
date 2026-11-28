/**
 * Account + sync backend (Supabase). These are public client values: the URL and the
 * publishable key are meant to ship inside the app; row-level security keeps each account's
 * data private. Override at build time with VITE_SUPABASE_URL / VITE_SUPABASE_KEY.
 */
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL || 'https://mnyyixprcboanzqaltgn.supabase.co';
export const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_KEY || 'sb_publishable_RBRunuBiYJmzWHufaoFcBg_e9HOfMt2';
export const syncConfigured = !!(SUPABASE_URL && SUPABASE_KEY);

/** Public website, used for share links and email links (the Android app has no web address of its own). */
export const SITE_URL: string = import.meta.env.VITE_SITE_URL || 'https://davidcowburn111.github.io/Map-App/';

/** Where the Android app downloads updates from. */
export const GITHUB_REPO = 'davidcowburn111/Map-App';
export const APK_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/roamlog.apk`;
