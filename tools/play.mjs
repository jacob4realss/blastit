// Drive the real game in a browser and take pictures: node tools/play.mjs "<query>" out-prefix 'js step' ...
// SIZE=740x360 TOUCH=1 is a phone. Each step is JS run in the page with `g` (the Game) and `run(seconds)` in scope; a screenshot follows every step.
import { chromium } from 'playwright';
const [query, out, ...steps] = process.argv.slice(2);
const [w, h] = (process.env.SIZE ?? '1280x720').split('x').map(Number);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const phone = process.env.TOUCH ? { hasTouch: true, isMobile: true } : {};
const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: Number(process.env.DPR ?? 1), ...phone });
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text()) && console.log(m.type(), m.text().slice(0, 400)));
p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 700)));
const t0 = Date.now();
await p.goto(`${process.env.URL ?? 'http://localhost:5173'}/?debug&${query}`);
await p.waitForFunction(() => document.title === 'ready', null, { timeout: 80000 });
console.log('loaded in', Date.now() - t0, 'ms');
// Take over the clock: simulated time no longer depends on how slowly this machine draws.
await p.evaluate(() => {
  const g = window.game;
  g.stage.pipeline.renderer.setAnimationLoop(null);
  g.stage.pipeline.dynamic = false;
  let now = performance.now();
  const draw = g.stage.pipeline.render;
  window.run = async (s, step = 1 / 30, done = () => false) => {
    g.stage.pipeline.render = () => undefined;
    for (let t = 0; t < s - 1e-6 && !done(); t += step) {
      now += step * 1000;
      g.frame(now);
      if (g.casting) await new Promise((r) => { const i = setInterval(() => g.casting || (clearInterval(i), r()), 20); });
    }
    g.stage.pipeline.render = draw;
    g.last = now;
    g.frame(now + 0.001);
  };
  window.until = (f, max = 30) => window.run(max, 1 / 120, f);
});
for (const [i, s] of steps.entries()) {
  const t = Date.now();
  const r = await p.evaluate(`(async()=>{const g=window.game,run=window.run,until=window.until;${s}})()`);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}${i}.png` });
  console.log(i, Date.now() - t, 'ms', r ?? '');
}
await b.close();
