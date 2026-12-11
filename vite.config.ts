import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { copyFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// GitHub Pages serves the site from /<repo>/. A relative base works there and on any other static host,
// because routing uses the URL hash.
const base = process.env.VITE_BASE || './';

/**
 * OCR runs Tesseract on the device. Its worker, one engine build and the English language data are served from
 * the app's own folder (ocr/) so no page text or scan ever goes to a third party. They're loaded only when the
 * user runs OCR, so the precache skips them (see globIgnores below).
 */
const here = dirname(fileURLToPath(import.meta.url));
const OCR_FILES: { from: string; to: string }[] = [
  { from: 'node_modules/tesseract.js/dist/worker.min.js', to: 'worker.min.js' },
  // The browser picks the build its CPU supports: relaxed SIMD, SIMD, or plain.
  { from: 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', to: 'tesseract-core-relaxedsimd-lstm.wasm.js' },
  { from: 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', to: 'tesseract-core-simd-lstm.wasm.js' },
  { from: 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', to: 'tesseract-core-lstm.wasm.js' },
  { from: 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', to: 'lang/eng.traineddata.gz' },
];
const ocrAssets = (): Plugin => ({
  name: 'pageflow-ocr-assets',
  writeBundle(options) {
    const out = resolve(options.dir ?? 'dist', 'ocr');
    mkdirSync(join(out, 'lang'), { recursive: true });
    for (const f of OCR_FILES) copyFileSync(join(here, f.from), join(out, f.to));
  },
  configureServer(server) {
    // In development, serve the same files straight from node_modules.
    server.middlewares.use((req, res, next) => {
      const name = (req.url ?? '').split('?')[0].replace(/^\/+/, '');
      if (!name.startsWith('ocr/')) return next();
      const file = OCR_FILES.find((f) => `ocr/${f.to}` === name);
      if (!file || !existsSync(join(here, file.from))) return next();
      res.setHeader('Content-Length', statSync(join(here, file.from)).size);
      res.setHeader('Content-Type', file.to.endsWith('.js') ? 'application/javascript' : 'application/octet-stream');
      createReadStream(join(here, file.from)).pipe(res);
    });
  },
});

export default defineConfig({
  base,
  // APP_VERSION overrides the version (used by tests to build a 'newer' copy).
  define: { __APP_VERSION__: JSON.stringify(process.env.APP_VERSION || pkg.version) },
  plugins: [
    react(),
    ocrAssets(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        id: './',
        name: 'PageFlow',
        short_name: 'PageFlow',
        description: 'Read PDFs and EPUBs and listen to them with natural AI narration. Your books never leave your device.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: '#F7F4EC',
        theme_color: '#183C32',
        categories: ['books', 'education', 'productivity'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        // The whole app shell, both workers and the fonts are precached so the app opens with no connection.
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}'],
        // The bundled ONNX .wasm is not used at runtime (Transformers.js loads the runtime from its CDN,
        // cached below), so it is left out of the precache to save 21 MB.
        globIgnores: ['**/*.wasm', 'ocr/**'],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // ONNX Runtime files for Kokoro, fetched once from jsDelivr on first use of the AI voice.
            urlPattern: ({ url }) => url.hostname === 'cdn.jsdelivr.net',
            handler: 'CacheFirst',
            options: {
              cacheName: 'onnx-runtime',
              expiration: { maxEntries: 16 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
        // Model weights and voices are cached by Transformers.js and kokoro-js themselves.
      },
    }),
  ],
  worker: { format: 'es' },
  // COI=1 serves the preview with cross-origin isolation headers, to measure multi-threaded speech (benchmarks only).
  preview: process.env.COI === '1' ? { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } } : undefined,
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
  optimizeDeps: {
    exclude: ['kokoro-js'],
  },
});
