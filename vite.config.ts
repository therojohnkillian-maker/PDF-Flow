import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves the site from /<repo>/. The deploy workflow sets VITE_BASE to that path.
// Locally, and for any other static host, a relative base works because routing uses the URL hash.
const base = process.env.VITE_BASE || './';

export default defineConfig({
  base,
  plugins: [react()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
  optimizeDeps: {
    exclude: ['kokoro-js'],
  },
});
