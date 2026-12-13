import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The web UI is built into dist/web and served by the Node server.
// `npm run dev:web` proxies the API to a server started with `npm run dev`.
export default defineConfig({
  root: 'web',
  base: '/',
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'web/index.html'),
        space: resolve(import.meta.dirname, 'web/3d.html'),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/events': 'http://127.0.0.1:4317',
      '/api': 'http://127.0.0.1:4317',
    },
  },
});
