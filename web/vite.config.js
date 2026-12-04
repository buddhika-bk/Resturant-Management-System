import { defineConfig } from 'vite';

const proxy = { '/api': process.env.MINTPOS_API_ORIGIN || 'http://127.0.0.1:8000' };
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  server: { host: '127.0.0.1', port: 5173, proxy },
  preview: { host: '127.0.0.1', port: 4173, proxy },
});
