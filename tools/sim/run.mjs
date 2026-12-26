// Runs a TypeScript entry through Vite's module pipeline, headless. Usage: node tools/sim/run.mjs [entry.ts] [args]
import { createServer } from 'vite';
const entry = process.argv[2]?.endsWith('.ts') ? process.argv[2] : 'tools/sim/batch.ts';
const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
try {
  const mod = await server.ssrLoadModule('/' + entry.replace(/^\.?\//, ''));
  await mod.main(process.argv.slice(2).filter((a) => a !== entry));
} finally {
  await server.close();
}
