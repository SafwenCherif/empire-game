import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  envDir: '../..',
  plugins: [react()],
  // MapLibre is lazy-loaded; its renderer is ~1 MB minified but ~280 KB gzipped.
  build: { chunkSizeWarningLimit: 1100 },
});
