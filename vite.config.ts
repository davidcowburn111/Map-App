import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

// `vite build` → website for GitHub Pages (/Map-App/, with a service worker for offline use).
// `vite build --mode app` → files bundled into the Android app (served from the app itself, no service worker).
export default defineConfig(({ mode }) => {
  const app = mode === 'app';
  const BASE = app ? '/' : '/Map-App/';
  return {
    base: BASE,
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_NUMBER__: JSON.stringify(process.env.BUILD_NUMBER ?? ''),
      // When this web code was made (commit time); live updates only move forward.
      __WEB_BUILD__: JSON.stringify(Number(process.env.WEB_BUILD ?? 0)),
    },
    plugins: [
      preact(),
      VitePWA({
        disable: app,
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'prompt',
        injectRegister: false,
        injectManifest: {
          globPatterns: ['**/*.{js,mjs,css,html,json,pbf,png,svg,webmanifest,txt}'],
          maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        },
        manifest: {
          name: 'Roamlog — travel map & camp log',
          short_name: 'Roamlog',
          description: 'Fill in where you have been and log camp spots, even ones with no name. Works offline.',
          start_url: BASE,
          scope: BASE,
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#e9e4d8',
          theme_color: '#2f5d50',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
    build: {
      target: 'es2022',
      outDir: app ? 'dist-app' : 'dist',
      chunkSizeWarningLimit: 1600,
    },
  };
});
