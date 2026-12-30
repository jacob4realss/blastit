// What a frame of the eleven-a-side match costs without the GPU: node tools/cost_football.mjs [quality ...]
import { chromium } from 'playwright';
const list = process.argv.length > 2 ? process.argv.slice(2) : ['low', 'high'];
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
await Promise.all(list.map(async (q) => {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto(`${process.env.URL ?? 'http://localhost:5173'}/?debug&football=watch&seed=4&nointro&noreplay&quality=${q}`);
  await p.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
  const r = await p.evaluate(async () => {
    const g = window.game;
    const pipe = g.stage.pipeline;
    const { info } = pipe.renderer;
    pipe.renderer.setAnimationLoop(null);
    pipe.dynamic = false;
    const draw = pipe.render;
    const mirror = g.stage.mirror;
    pipe.render = () => undefined;
    g.stage.mirror = null;
    let now = performance.now();
    const step = () => g.frame((now += 1000 / 60));
    for (let i = 0; i < 240; i++) step();
    const m = g.kick.match;
    const times = [], ai = [], sim = [], pic = [];
    for (let i = 0; i < 900; i++) { const t = performance.now(); step(); times.push(performance.now() - t); ai.push(m.aiMs); sim.push(g.simMs); pic.push(g.kick.drawMs); }
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    times.sort((a, b) => a - b);
    pipe.render = draw;
    g.stage.mirror = mirror;
    info.autoReset = false;
    info.reset();
    step();
    return { draws: info.render.calls, tris: info.render.triangles, textures: info.memory.textures, median: times[450], p95: times[855], ai: mean(ai), sim: mean(sim), pic: mean(pic), heap: performance.memory.usedJSHeapSize / 1048576 };
  });
  console.log(`${q.padEnd(7)} ${r.draws} draws, ${(r.tris / 1e6).toFixed(2)} M triangles, ${r.textures} textures, script ${r.median.toFixed(2)} ms median, ${r.p95.toFixed(2)} ms worst 5%, simulation ${r.sim.toFixed(2)} ms per frame, computer players ${r.ai.toFixed(3)} ms per step, bodies and camera ${r.pic.toFixed(2)} ms, heap ${r.heap.toFixed(0)} MB`);
  await p.close();
}));
await b.close();
