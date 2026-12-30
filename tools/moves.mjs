// Film the same movements close up, on any build, for before-and-after comparison.
// node tools/moves.mjs <out dir> [names,...]   env: URL (default the dev server), FRAMES (8), CELL (300x360), QUALITY (high)
// Each movement is staged in a free kick-about with a scripted stick and buttons; the pictures go into one strip per movement.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const [out, only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const FRAMES = Number(process.env.FRAMES ?? 8);
const [W, H] = (process.env.CELL ?? '300x360').split('x').map(Number);
// from/to in seconds after the set-up; stick(t) is world x,z; hold(t) buttons; side: where the camera stands, radians from the player's front.
const S = {
  stand: { from: 1, to: 4, stick: 't=>[0,0]', side: 0.5, ball: [12, 8] },
  walk: { from: 1, to: 2.1, stick: 't=>[0,-0.14]', side: 1.57, ball: [15, 8] },
  jog: { from: 1.2, to: 1.95, stick: 't=>[0,-0.55]', side: 1.57, ball: [15, 8] },
  sprint: { from: 2.2, to: 2.7, stick: 't=>[0,-1]', hold: "t=>['r2']", side: 1.57, ball: [15, 8] },
  start: { from: 0.52, to: 1.3, stick: 't=>t<0.5?[0,0]:[0,-1]', hold: "t=>t<0.5?[]:['r2']", side: 1.57, ball: [15, 8] },
  brake: { from: 1.95, to: 2.9, stick: 't=>t<2?[0,-1]:[0,0]', hold: "t=>t<2?['r2']:[]", side: 1.57, ball: [15, 8] },
  turn90: { from: 1.75, to: 2.7, stick: 't=>t<1.8?[0,-1]:[1,0]', side: 0.6, fixed: true, ball: [15, 8] },
  turn180: { from: 1.75, to: 2.9, stick: 't=>t<1.8?[0,-1]:[0,1]', side: 1.57, fixed: true, ball: [15, 8] },
  dribble: { from: 1.6, to: 2.6, stick: 't=>[0,-0.7]', side: 1.2, ball: [0, -0.7] },
  sprintDribble: { from: 2, to: 3, stick: 't=>[0,-1]', hold: "t=>['r2']", side: 1.2, ball: [0, -0.7] },
  shot: { from: 1.35, to: 2.2, stick: 't=>[0,-0.7]', hold: "t=>t>0.9&&t<1.4?['circle']:[]", side: 1.2, ball: [0, -0.7] },
  pass: { from: 0.95, to: 1.6, stick: 't=>[0,-0.4]', hold: "t=>t>0.8&&t<1?['cross']:[]", side: 1.2, ball: [0, -0.7] },
  jockey: { from: 0.3, to: 1.3, stick: 't=>[1,0]', hold: "t=>['l2']", side: 0.2, ball: [0.2, -5], foe: true, act: '(m,q)=>{m.possession=1;m.carrier=m.teams[1][9]}', actAt: 0.02 },
  tackle: { from: 0.95, to: 1.7, stick: 't=>[0,-0.6]', hold: "t=>t>1&&t<1.1?['circle']:[]", side: 1.2, ball: [0.2, -7], foe: true },
  // `air`: ball thrown in from [dx, y, dz] with velocity [x, y, z]; `act(m, q)` runs once at the time given by `actAt`.
  heel: { from: 1.02, to: 1.55, stick: 't=>[0,-0.35]', act: "(m,q)=>{q.order={type:'pass',power:.3,dx:0,dz:1,target:null,spot:null,aim:null,human:true,life:1}}", actAt: 1, side: 1.4, ball: [0, -0.7] },
  volley: { from: 0.25, to: 1.05, stick: 't=>[0,0]', air: [[4, 1.3, -6], [-5.6, 3.1, 7.6]], act: "(m,q)=>{q.order={type:'shot',power:.7,dx:0,dz:-1,target:null,spot:null,aim:{x:.3,y:.4},human:true,life:2}}", actAt: 0.05, side: 1.2, ball: [0, 0] },
  scissor: { from: 0.4, to: 1.9, stick: 't=>[0,0]', air: [[2.2, 1.2, -1.2], [-3.4, 2.4, 0.9]], actAt: 0.4, act: "(m,q)=>{q.start('kick',1.7,.34,Math.PI,{style:'shot',way:'scissor',y:1.25,power:.8});q.order={type:'shot',power:.8,dx:0,dz:-1,target:null,spot:null,aim:{x:.3,y:.4},human:true,life:2}}", side: 1.4, ball: [0, 0] },
  divingHeader: { from: 0.4, to: 1.9, stick: 't=>[0,-0.6]', air: [[3.5, 1.2, -5.2], [-4.4, 2.2, 0]], actAt: 0.5, act: "(m,q)=>{q.start('header',1.75,.34,Math.PI,{style:'diving',y:.9,power:.8});q.vz=-4.6}", side: 1.5, ball: [0, 0] },
  header: { from: 0.55, to: 1.4, stick: 't=>[0,0]', air: [[0, 1.6, -8], [0, 6.4, 7.6]], act: "(m,q)=>{q.order={type:'shot',power:.7,dx:0,dz:-1,target:null,spot:null,aim:{x:.3,y:.4},human:true,life:2}}", actAt: 0.05, side: 1.4, ball: [0, 0] },
  trip: { from: 1, to: 2.9, stick: 't=>[0,-0.8]', act: "(m,q)=>{q.start('fall',1.75,0,q.yaw,{style:'trip'})}", actAt: 1, side: 1.4, ball: [6, 8] },
  roll: { from: 1.5, to: 3.1, stick: 't=>[0,-1]', act: "(m,q)=>{q.start('fall',1.45,0,q.yaw,{style:'roll'})}", actAt: 1.5, side: 1.4, ball: [6, 8] },
  back: { from: 1, to: 3.2, stick: 't=>[0,-0.4]', act: "(m,q)=>{q.start('fall',2.1,0,q.yaw,{style:'back'})}", actAt: 1, side: 1.4, ball: [6, 8] },
  chest: { from: 0.35, to: 1.35, stick: 't=>[0,0]', air: [[0, 1.4, -9], [0, 4.6, 9.4]], side: 1.2, ball: [0, 0] },
  receive: { from: 0.5, to: 1.4, stick: 't=>[0,0]', air: [[-1, 0.11, -9], [1.2, 0, 11]], side: 1.2, ball: [0, 0] },
  // The goalkeeper of the far side, with the person's player taking the shot from `at`.
  setHop: { from: 0.12, to: 0.62, keeper: [0, 15], stick: 't=>[0,0]', aim: '{x:.02,y:.4}', side: 0.5 },
  keeperDive: { from: 0.42, to: 1.5, keeper: [2, 17], stick: 't=>[0,0]', aim: '{x:.72,y:.62}', side: 0.35, wide: 1.5 },
  keeperLow: { from: 0.42, to: 1.5, keeper: [2, 17], stick: 't=>[0,0]', aim: '{x:-.7,y:.08}', side: 0.35, wide: 1.5 },
  reflex: { from: 0.1, to: 0.62, keeper: [0, 40], stick: 't=>[0,0]', air: [[1.35, 1.0, 7.5], [-0.9, 2.2, -20]], side: 0.4 },
  footSave: { from: 0.1, to: 0.62, keeper: [0, 40], stick: 't=>[0,0]', air: [[-1.2, 0.11, 7.5], [0.9, 0.4, -20]], side: 0.4 },
  claim: { from: 0.4, to: 1.7, keeper: [30, 20], stick: 't=>[0,0]', air: [[12, 0.8, 7], [-9.6, 9.2, -4.2]], side: 0.6 },
  slide: { from: 0.95, to: 2.5, stick: 't=>[0,-0.9]', hold: "t=>t>1&&t<1.1?['square']:[]", side: 1.2, ball: [0.2, -9.5], foe: true },
};
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 600)));
await p.goto(`${process.env.URL ?? 'http://127.0.0.1:5173'}/?debug&football=free&quality=${process.env.QUALITY ?? 'high'}&nointro&noreplay&seed=4${process.env.MORE ?? ''}`);
await p.waitForFunction(() => document.title === 'ready' && window.game.kick?.ready, null, { timeout: 90000 });
await p.evaluate(() => {
  const g = window.game;
  const st = g.stage;
  st.pipeline.renderer.setAnimationLoop(null);
  st.pipeline.dynamic = false;
  // The cells are upright pictures; the game would wait for the phone to be turned.
  if (g.landscape) (g.landscape.want(false), Object.defineProperty(g.landscape, 'blocked', { get: () => false }));
  document.querySelectorAll('body > *:not(canvas)').forEach((e) => e.querySelector?.('canvas') || (e.style.display = 'none'));
  for (const id of ['hud', 'touch', 'ui']) document.getElementById(id)?.style.setProperty('display', 'none');
  let now = performance.now();
  const draw = st.pipeline.render;
  const k = g.kick;
  const film = { on: false, a: 0, fixed: null };
  const was = k.cam.update.bind(k.cam);
  k.cam.update = (...a) => {
    was(...a);
    if (!film.on) return;
    const q = film.who ?? k.match.humans[0].player;
    const c = st.camera;
    const yaw = film.fixed ?? q.yaw;
    const d = 6.2 * (film.wide ?? 1);
    c.position.set(q.x + Math.sin(yaw + film.a) * d, 1.35, q.z + Math.cos(yaw + film.a) * d);
    c.lookAt(q.x, 0.93, q.z);
    c.fov = 26;
    c.updateProjectionMatrix();
  };
  let held = new Set();
  let script = null;
  let t0 = 0;
  g.devices.sampleField = (slot) => {
    const none = { mx: 0, mz: 0, rx: 0, rz: 0, held: new Set(), edges: [] };
    if (slot || !script) return none;
    const t = k.match.time - t0;
    if (film.act && t >= film.act.at) {
      const { go } = film.act;
      film.act = null;
      go(k.match, k.match.humans[0].player);
    }
    const [mx, mz] = script.stick(t);
    const next = new Set(script.hold ? script.hold(t) : []);
    const edges = [];
    for (const x of next) held.has(x) || edges.push({ button: x, down: true });
    for (const x of held) next.has(x) || edges.push({ button: x, down: false });
    held = next;
    return { mx, mz, rx: 0, rz: 0, held, edges };
  };
  window.go = (s) => {
    const m = k.match;
    const q = m.humans[0].player;
    script = null;
    held = new Set();
    m.all.forEach((o) => o !== q && (o.out = true));
    q.place(4, 60, Math.PI);
    const foe = m.teams[1][9];
    film.who = null;
    film.wide = s.wide;
    if (s.keeper) {
      const gk = (film.who = m.keeperOf(1));
      gk.out = false;
      gk.place(0, 1.3, 0);
      m.guards[1].reset();
      q.place(s.keeper[0], s.keeper[1], Math.PI);
      s = { ...s, ball: [0, 0], act: s.aim ? `(m,q)=>{m.carrier=q;q.order={type:'shot',power:.55,dx:0,dz:-1,target:null,spot:null,aim:${s.aim},human:true,life:2}}` : null, actAt: 0.02 };
      s.base = s.air ? [gk.x, gk.z] : [q.x, q.z - 0.5];
    }
    const [bx, bz] = s.base ?? [4, 60];
    if (s.foe) (foe.out = false), foe.place(4 + s.ball[0], 60 + s.ball[1] + 0.5, Math.PI);
    const V = m.world.ballPos.clone();
    m.world.resetBall(V.set(bx + s.ball[0], 0.11, bz + s.ball[1]).clone());
    m.world.launch(V.set(0, 0, 0).clone(), V.clone());
    if (s.air) {
      m.world.resetBall(V.set((s.base ? bx : q.x) + s.air[0][0], s.air[0][1], (s.base ? bz : q.z) + s.air[0][2]).clone());
      m.world.launch(V.set(...s.air[1]).clone(), V.set(0, 0, 0).clone());
    }
    film.act = s.act ? { at: s.actAt, go: eval(s.act) } : null;
    m.carrier = null;
    st.squad.cut();
    script = { stick: eval(s.stick), hold: s.hold ? eval(s.hold) : null };
    t0 = m.time;
    film.on = true;
    film.a = s.side;
    film.fixed = s.fixed ? Math.PI : null;
  };
  window.upTo = (t) => {
    st.pipeline.render = () => undefined;
    while (k.match.time - t0 < t - 1 / 90) (now += 1000 / 60), g.frame(now);
    st.pipeline.render = draw;
    g.last = now;
    g.frame(now + 0.001);
    const q = k.match.humans[0].player;
    return +Math.hypot(q.vx, q.vz).toFixed(2);
  };
});
const names = only ? only.split(',') : Object.keys(S);
for (const n of names) {
  const s = S[n];
  await p.evaluate((x) => window.go(x), s);
  const shots = [];
  const v = [];
  for (let i = 0; i < FRAMES; i++) {
    v.push(await p.evaluate((t) => window.upTo(t), s.from + ((s.to - s.from) * i) / (FRAMES - 1)));
    shots.push((await p.screenshot({ type: 'png' })).toString('base64'));
  }
  const page = await b.newPage({ viewport: { width: W * FRAMES, height: H } });
  await page.setContent(`<body style="margin:0;display:flex">${shots.map((x) => `<img src="data:image/png;base64,${x}">`).join('')}`);
  await page.screenshot({ path: `${out}/${n}.png` });
  await page.close();
  console.log(n, 'speed', v.join(' '));
}
await b.close();
