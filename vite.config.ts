import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // legacy/ holds the untouched original BlastIt game; it is not part of this build.
  server: { watch: { ignored: ['**/legacy/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 3500 },
});
