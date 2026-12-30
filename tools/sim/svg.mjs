// SVG to PNG with the installed browser: node tools/sim/svg.mjs in.svg out.png
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1650, height: 880 } });
await p.setContent(`<body style="margin:0">${readFileSync(process.argv[2], 'utf8')}`);
await p.screenshot({ path: process.argv[3] });
await b.close();
