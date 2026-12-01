import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath, URL } from 'node:url';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Version shown in Settings: short git commit + build time (UTC).
let commit = 'dev';
try { commit = execSync('git rev-parse --short HEAD').toString().trim(); } catch { /* not a git checkout */ }
const VERSION: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const BUILD =`${commit} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`;

export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD), __VERSION__: JSON.stringify(VERSION) },
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../supabase/functions/_shared', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { fs: { allow: ['..'] } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // A new version takes over as soon as it is downloaded (see main.tsx), instead of waiting
      // until every open copy of the app has been closed.
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'MiGaffer',
        short_name: 'MiGaffer',
        description: 'My Fantasy Premier League assistant',
        theme_color: '#37003c',
        background_color: '#1a0020',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html', globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        skipWaiting: true, clientsClaim: true, cleanupOutdatedCaches: true,
        importScripts: ['push-sw.js'],   // push + notification-click handlers (public/push-sw.js)
      },
    }),
  ],
  test: { include: ['src/**/*.test.ts', '../supabase/functions/_shared/**/*.test.ts'] },
});
