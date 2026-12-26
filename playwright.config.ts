import { defineConfig } from '@playwright/test';

/** Runs against the production build. Software rendering here, so tests drive the clock themselves. */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  workers: 3,
  fullyParallel: true,
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 640, height: 360 },
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  webServer: { command: 'npx vite build --logLevel error && npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: false, timeout: 60_000 },
});
