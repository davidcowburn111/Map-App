/// <reference types="vite/client" />
declare const __APP_VERSION__: string;
declare const __BUILD_NUMBER__: string;
declare const __WEB_BUILD__: number;

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_KEY?: string;
  readonly VITE_SITE_URL?: string;
  readonly VITE_E2E_MARKER?: string;
}
