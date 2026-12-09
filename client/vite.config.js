import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * The API proxy.
 *
 * Defined once and used by BOTH `server` and `preview`. That duplication is
 * the point: `vite preview` does not inherit `server.proxy`, it reads
 * `preview.proxy`, and without this the production build 404s every /api
 * call. CI runs the Playwright checks against `vite preview` precisely
 * because it is the real build, so this is load-bearing there.
 */
const apiProxy = {
  // The API key lives only on the server; the browser never sees it.
  '/api': {
    target: process.env.VITE_PROXY_TARGET || 'http://localhost:5000',
    changeOrigin: true,
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],

  server: {
    port: 5173,
    proxy: apiProxy,
  },

  preview: {
    port: 5173,
    proxy: apiProxy,
  },
});
