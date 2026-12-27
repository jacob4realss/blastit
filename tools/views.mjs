// Same moments, same cameras, every time: node tools/views.mjs <outdir> "<query>" [view,view]
// Used to compare the picture before and after a change to the graphics.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
const [out, query = '', only = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [w, h] = (process.env.SIZE ?? '1280x720').split('x').map(Number);
// name: [camera, look, fov, moment]
const VIEWS = {
  shooter: [[0.75, 2.35, 20.8], [-0.12, 0.8, 0], 28.5, 'ready'],
  grass: [[0.9, 0.32, 12.1], [0, 0.05, 10.7], 38, 'ready'],
  boots: [[1.9, 0.35, 11.9], [0, 0.22, 11.15], 30, 'contact'],
  body: [[3.0, 1.1, 9.4], [0, 0.95, 11.6], 34, 'plant'],
  follow: [[-2.8, 0.9, 8.6], [0, 0.9, 11], 38, 'follow'],
  dive: [[0.6, 1.3, 6.4], [1.3, 1.1, 0.2], 46, 'reach'],
  net: [[-1.6, 1.5, -4.6], [2.2, 1.4, 0], 52, 'net'],
  netfront: [[1.2, 1.4, 5.5], [2.9, 1.5, -1], 36, 'net'],
  landed: [[1.6, 0.8, 4.6], [1.6, 0.35, 0.2], 44, 'landed'],
  wide: [[-15.5, 5.2, 20], [0, 1.6, 4], 40, 'landed'],
  turf: [[1.0, 0.55, 12.0], [-0.05, 0, 10.75], 30, 'net'],
  pieces: [[0.75, 0.22, 11.7], [-0.02, 0.08, 10.7], 34, 'flying'],
  storm: [[4, 1.7, 30], [1, 20, -10], 80, 'storm'],
  face: [[0.3, 1.62, 11.0], [-1.55, 1.55, 14.0], 17, 'ready'],
  arena: [[14, 7, 34], [0, 8, -14], 62, 'landed'],
};
const ORDER = ['ready', 'plant', 'contact', 'flying', 'follow', 'reach', 'net', 'landed', 'storm'];
const names = Object.keys(VIEWS).filter((v) => !only || only.split(',').includes(v));
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
p.setDefaultTimeout(180000);
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text()) && console.log(m.type(), m.text().slice(0, 1500)));
p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 700)));
await p.goto(`${process.env.URL ?? 'http://localhost:5173'}/?debug&mode=practice&seed=4&nointro&noreplay&${query}`);
await p.waitForFunction(() => document.title === 'ready', null, { timeout: 170000 });
await p.evaluate(async () => {
  const g = window.game;
  document.getElementById('ui').style.display = 'none';
  g.stage.pipeline.renderer.setAnimationLoop(null);
  g.stage.pipeline.dynamic = false;
  let now = performance.now();
  const draw = g.stage.pipeline.render;
  const skip = () => undefined;
  window.until = async (done, max = 20) => {
    g.stage.pipeline.render = skip;
    // Nobody sees the frames in between, so do not draw their reflections.
    const mirror = g.stage.mirror;
    g.stage.mirror = null;
    for (let t = 0; t < max && !done(); t += 1 / 120) {
      g.frame((now += 1000 / 120));
      while (g.casting) await new Promise((r) => setTimeout(r, 10));
    }
    g.stage.mirror = mirror;
  };
  const direct = g.director.update.bind(g.director);
  window.look = (pos, at, fov) => {
    g.director.update = (s, x) => {
      const c = g.stage.camera;
      c.position.set(...pos);
      c.lookAt(...at);
      c.fov = fov;
      c.updateProjectionMatrix();
      g.director.focus = Math.hypot(pos[0] - at[0], pos[1] - at[1], pos[2] - at[2]);
      g.director.blur = 0;
    };
    g.stage.pipeline.render = draw;
    const t = performance.now();
    g.frame((now += 0.01));
    g.stage.pipeline.renderer.getContext().finish();
    g.stage.pipeline.render = skip;
    // Nobody sees the frames in between, so do not draw their reflections.
    const mirror = g.stage.mirror;
    g.stage.mirror = null;
    return `${Math.round(performance.now() - t)} ms, ${g.stage.pipeline.renderer.info.render.calls} calls in the last pass`;
  };
  // A hard strike at the top corner by a scripted taker; the keeper is told where to dive so both meet.
  await window.until(() => g.match.state === 'PLAYER_SELECTION');
  g.devices.touchButton('confirm', true, now); await window.until(() => false, 0.1); g.devices.touchButton('confirm', false, now);
  await window.until(() => g.match.penalty?.canShoot);
  await window.until(() => false, 1);
});
const go = {
  ready: 'null',
  plant: `(async()=>{const g=game,p=g.match.penalty; p.aim.update=()=>Object.assign(p.aim.point,{x:3.05,y:1.75});
    g.devices.touchButton('kick',true,g.last); await until(()=>p.power>0.8); g.devices.touchButton('kick',false,g.last);
    await until(()=>p.shooter.tau>=-0.06);})()`,
  contact: 'until(()=>game.match.penalty.sinceStrike>=0)',
  flying: 'until(()=>game.match.penalty.sinceStrike>=0.07)',
  // Only with weather=storm: bring the next strike forward.
  storm: '(async()=>{const w=game.stage.weather.storm;await until(()=>!game.stage.critical);w.wait=0;await until(()=>w.flash(false)>0.9,2)})()',
  follow: 'until(()=>game.match.penalty.sinceStrike>=0.16)',
  reach: 'until(()=>{const p=game.match.penalty,k=p.keeper;if(!k.dive&&p.sinceStrike>=0.17)k.startDive(2.1,1.35,4.6);return k.dive&&k.diveTime>=k.dive.reach})',
  net: 'until(()=>game.world.net.maxDisplacement>0.33||game.match.penalty.sinceStrike>1.1)',
  landed: 'until(()=>game.match.penalty.keeper.diveTime>(game.match.penalty.keeper.dive?.land??0)+0.3)',
};
const last = Math.max(...names.map((n) => ORDER.indexOf(VIEWS[n][3])));
for (const m of ORDER.slice(0, last + 1)) {
  await p.evaluate(go[m]);
  for (const n of names.filter((v) => VIEWS[v][3] === m)) {
    const [a, l, f] = VIEWS[n];
    const r = await p.evaluate(([a, l, f]) => window.look(a, l, f), [a, l, f]);
    await p.screenshot({ path: `${out}/${n}.png` });
    console.log(n, r);
  }
}
await b.close();
