// Dev screenshots: node tools/shot.mjs out.png "/viewer.html?who=0" [WxH] ... (repeat triples)
import { chromium } from 'playwright';
const url = process.env.URL ?? 'http://localhost:5173';
const a = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await Promise.all(
  Array.from({ length: a.length / 3 }, async (_, i) => {
    const [out, path, size] = a.slice(i * 3, i * 3 + 3);
    const [width, height] = size.split('x').map(Number);
    const p = await b.newPage({ viewport: { width, height } });
    p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text()) && console.log(m.type(), m.text().slice(0, 300)));
    p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 600)));
    await p.goto(url + path);
    await p.waitForFunction(() => document.title === 'ready', null, { timeout: 90000 }).catch((e) => console.log('TIMEOUT', out));
    await p.screenshot({ path: out });
  }),
);
await b.close();
