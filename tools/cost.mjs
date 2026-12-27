// What a frame costs: draw calls, triangles, textures, and script time without the GPU.
// node tools/cost.mjs [weather]   (a machine with no GPU says nothing about frame rate)
import { chromium } from 'playwright';
const weather = process.argv[2] ?? 'dry';
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const q of ['low', 'medium', 'high', 'ultra']) {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto(`${process.env.URL ?? 'http://localhost:5173'}/?debug&mode=practice&seed=4&nointro&noreplay&quality=${q}&weather=${weather}`);
  await p.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
  const r = await p.evaluate(async () => {
    const g = window.game;
    const pipe = g.stage.pipeline;
    const { info } = pipe.renderer;
    pipe.renderer.setAnimationLoop(null);
    pipe.dynamic = false;
    let now = performance.now();
    const draw = pipe.render;
    const mirror = g.stage.mirror;
    pipe.render = () => undefined;
    g.stage.mirror = null;
    const run = async (s, done = () => false) => { for (let t = 0; t < s && !done(); t += 1 / 60) { g.frame((now += 1000 / 60)); while (g.casting) await new Promise((r) => setTimeout(r, 5)); } };
    await run(9, () => g.match.state === 'PLAYER_SELECTION');
    g.devices.touchButton('confirm', true, now); await run(0.1); g.devices.touchButton('confirm', false, now);
    await run(9, () => g.match.penalty?.canShoot);
    await run(1);
    // Script time through a whole kick, worst case for cloth, feet, net and debris.
    g.devices.touchButton('kick', true, now); await run(0.5); g.devices.touchButton('kick', false, now);
    const times = [];
    for (let i = 0; i < 260; i++) { const t = performance.now(); g.frame((now += 1000 / 60)); times.push(performance.now() - t); }
    times.sort((a, b) => a - b);
    pipe.render = draw;
    g.stage.mirror = mirror;
    info.autoReset = false;
    info.reset();
    g.frame((now += 1000 / 60));
    return { draws: info.render.calls, tris: info.render.triangles, textures: info.memory.textures, geometries: info.memory.geometries, median: times[130], p95: times[247] };
  });
  console.log(`${q.padEnd(7)} ${weather}: ${r.draws} draws, ${(r.tris / 1e6).toFixed(2)} M triangles, ${r.textures} textures, ${r.geometries} geometries, script ${r.median.toFixed(1)} ms median, ${r.p95.toFixed(1)} ms worst 5%`);
  await p.close();
}
await b.close();
