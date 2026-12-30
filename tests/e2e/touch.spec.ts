import { expect, test } from '@playwright/test';
import { open, plugIn, quiet } from './harness';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 740, height: 360 }, deviceScaleFactor: 1 });

/** Real touch events, two thumbs, on a phone-sized screen. */
test('a phone can aim, charge, kick and dive', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?debug&mode=versus&nointro&noreplay&seed=3');
  await expect(page).toHaveTitle('ready', { timeout: 60_000 });
  await page.evaluate(() => {
    const w = window as any;
    const g = w.game;
    g.stage.pipeline.renderer.setAnimationLoop(null);
    const draw = g.stage.pipeline.render;
    let now = performance.now();
    w.run = async (s: number, done = () => false) => {
      now = Math.max(now, performance.now());
      g.stage.pipeline.render = () => undefined;
      for (let t = 0; t < s && !done(); t += 1 / 60) {
        g.frame((now += 1000 / 60));
        while (g.casting) await new Promise((r) => setTimeout(r, 10));
      }
      g.stage.pipeline.render = draw;
      g.frame((now += 0.01));
    };
  });
  const run = (s: number, until = 'false') => page.evaluate(([s, u]) => (window as any).run(s, new Function(`const g=window.game;return ${u}`)), [s, until] as const);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });

  expect(await page.evaluate(() => (window as any).game.quality)).toBe('low');
  await run(1);
  await page.getByRole('button', { name: 'Choose' }).tap();
  await run(1);
  await page.getByRole('button', { name: 'Skip', exact: true }).tap();
  await run(20, "g.match.state === 'READY'");
  const kick = (await page.getByRole('button', { name: 'Kick', exact: true }).boundingBox())!;
  const k: [number, number] = [kick.x + 50, kick.y + 50];
  await touch('touchStart', [[150, 220]]);
  await touch('touchMove', [[190, 195]]);
  await run(0.6);
  expect(await page.evaluate(() => (window as any).game.match.penalty.aim.point.x)).toBeGreaterThan(1);
  await touch('touchStart', [[190, 195], k]);
  await run(0.7);
  // Lift only the kicking thumb.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: k[0], y: k[1], id: 1 }] });
  await run(10, 'g.match.penalty.sinceStrike >= 0');
  const shot = await page.evaluate(() => { const p = (window as any).game.match.penalty; return { power: p.power, ring: p.ring.captured, timing: p.timing, x: p.shot.intended.x }; });
  expect(shot.power).toBeGreaterThan(0.4);
  expect(shot.ring.quality).toBeCloseTo(1 - shot.ring.size);
  expect(shot.timing).toBe('none');
  expect(shot.x).toBeGreaterThan(1);
  await touch('touchEnd', []);

  // Next kick: in goal.
  await run(60, "g.match.state === 'RUN_UP' && g.match.controller('keeper') === 'p1'");
  await touch('touchStart', [[600, 200]]);
  await touch('touchMove', [[665, 200]]);
  await run(0.25);
  await touch('touchEnd', []);
  expect(await page.evaluate(() => (window as any).game.match.penalty.keeper.dive?.dir)).toBe(-1);
  expect(errors).toEqual([]);
});

test('a phone skips the introduction, moves, passes and shoots in a match', async ({ page }) => {
  await open(page, 'football=cpu&seed=3');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const run = (s: number, until = 'false') => page.evaluate(([t, u]) => (window as any).run(t, new Function(`const g=window.game,m=g.kick.match;return ${u}`)), [s, until] as const);
  const read = (what: string) => page.evaluate((w) => new Function(`const g=window.game,m=g.kick.match,h=m.humans[0];return ${w}`)(), what);
  // Touches carry the page's clock, so the hand-driven one has to keep up with it.
  await page.evaluate(() => { const w = window as any; const frame = w.game.frame.bind(w.game); w.game.frame = (t: number) => frame(Math.max(t, performance.now())); });
  await run(0.5);
  for (let i = 0; i < 3 && (await read('m.state')) !== 'FIRST_HALF_KICKOFF'; i++) {
    await page.getByRole('button', { name: 'Skip', exact: true }).tap();
    await run(1);
  }
  expect(await read('m.state')).toBe('FIRST_HALF_KICKOFF');
  await page.evaluate(() => { const w = window as any; w.kicks = []; w.game.kick.match.events.on('kick', (k: any) => w.kicks.push([k.type, k.by.team])); });
  await page.getByRole('button', { name: 'Pass', exact: true }).tap();
  await run(3, 'window.kicks.length > 0');
  expect((await page.evaluate(() => (window as any).kicks))[0]).toEqual(['pass', 0]);
  await run(1);
  // One thumb runs, the other shoots.
  await page.evaluate(() => { const g = (window as any).game, m = g.kick.match, p = m.humans[0].player; m.active(1).forEach((q: any, i: number) => !q.keeper && q.place(i % 2 ? 30 : -30, 60, 0)); m.play.pass = null; p.place(0, 30, Math.PI); m.world.resetBall(new m.ball.constructor(0, 0.11, 29.3)); m.world.launch(new m.ball.constructor(), new m.ball.constructor()); });
  await touch('touchStart', [[150, 220]]);
  await touch('touchMove', [[195, 220]]);
  await run(0.8);
  expect(await read('h.player.speed')).toBeGreaterThan(1.5);
  const b = (await page.getByRole('button', { name: 'Shoot', exact: true }).boundingBox())!;
  await touch('touchStart', [[195, 220], [b.x + b.width / 2, b.y + b.height / 2]]);
  await run(0.3);
  await touch('touchEnd', []);
  await run(2, "window.kicks.some((k) => k[0] === 'shot')");
  expect((await page.evaluate(() => (window as any).kicks)).some((k: any) => k[0] === 'shot' && k[1] === 0)).toBe(true);
});

test('held upright the match waits; sideways it goes on; a controller clears the glass', async ({ page }) => {
  // A browser that refuses full screen, as an iPhone does.
  await page.addInitScript(() => { Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('refused')); });
  await open(page, 'football=cpu&seed=3&nointro');
  const run = (s: number, until = 'false') => page.evaluate(([t, u]) => (window as any).run(t, new Function(`const g=window.game,m=g.kick.match;return ${u}`)), [s, until] as const);
  const time = () => page.evaluate(() => (window as any).game.kick.match.time);
  await run(0.5);
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(page.getByRole('alertdialog')).toBeVisible();
  const t = await time();
  await run(1);
  expect(await time()).toBe(t);
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await run(1);
  expect(await time()).toBeGreaterThan(t + 0.5);

  // Five buttons and a stick, clear of each other and of the edges; together they cover little of the picture.
  const boxes = await page.evaluate(() => [...document.querySelectorAll('.fbtn')].map((b) => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r: r.width / 2, name: b.textContent }; }));
  expect(boxes.map((b) => b.name)).toEqual(['Sprint', 'Pass', 'Shoot', 'Through', 'Run']);
  for (const [i, a] of boxes.entries()) {
    expect(a.x + a.r).toBeLessThan(740);
    expect(a.y + a.r).toBeLessThan(360);
    expect(a.r).toBeGreaterThan(24);
    for (const b of boxes.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
  }
  expect(boxes.reduce((s, b) => s + Math.PI * b.r * b.r, 0) / (740 * 360)).toBeLessThan(0.07);

  await plugIn(page);
  await page.evaluate(() => (window as any).press(4));
  await run(0.1);
  await expect(page.locator('.fieldpad')).toBeHidden();
  expect(await page.evaluate(() => document.body.classList.contains('bigscreen'))).toBe(true);
  await page.locator('#view').tap({ position: { x: 300, y: 100 } });
  await run(0.1);
  await expect(page.locator('.fieldpad')).toBeVisible();
});

test('a finger that slides changes the kick, and the buttons can be moved', async ({ page }) => {
  await open(page, 'football=free&seed=3');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  // Fingers carry the browser's own time, so the hand-driven clock catches up with it before every stretch.
  const run = (s: number) =>
    page.evaluate((s) => {
      const w = window as any;
      const g = w.game;
      const { pipeline } = g.stage;
      const draw = pipeline.render;
      let now = Math.max(g.last, performance.now());
      pipeline.render = () => undefined;
      for (let t = 0; t < s; t += 1 / 60) g.frame((now += 1000 / 60));
      pipeline.render = draw;
      g.frame((now += 0.01));
    }, s);
  await page.evaluate(() => { const w = window as any; w.kicks = []; w.game.kick.match.events.on('kick', (k: any) => w.kicks.push(k.type)); });
  await run(1);
  const centre = async (name: string): Promise<[number, number]> => { const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };
  const ready = () => page.evaluate(() => { const m = (window as any).game.kick.match, p = m.humans[0].player; m.play.pass = null; p.act = p.order = null; p.place(0, 24, Math.PI); m.world.resetBall(new m.ball.constructor(0, 0.11, 23.4)); m.world.launch(new m.ball.constructor(), new m.ball.constructor()); });
  const want: [string, number, string[]][] = [['Shoot', -40, ['chip']], ['Shoot', 0, ['shot']], ['Pass', -40, ['lob', 'cross']], ['Pass', 0, ['pass']]];
  for (const [name, dy, types] of want) {
    await ready();
    await run(0.4);
    const [x, y] = await centre(name);
    await page.evaluate(() => ((window as any).kicks.length = 0));
    await touch('touchStart', [[x, y]]);
    if (dy) await touch('touchMove', [[x, y + dy]]);
    await run(0.25);
    await touch('touchEnd', []);
    await run(0.9);
    const kicks: string[] = await page.evaluate(() => (window as any).kicks.filter((k: string) => k !== 'touch' && k !== 'control'));
    expect(types, `${name} ${dy}: ${kicks}`).toContain(kicks[0]);
  }

  await page.evaluate(() => { const g = (window as any).game; g.togglePause(); g.arrangeTouch(() => g.resume()); });
  await run(0.05);
  const [x, y] = await centre('Shoot');
  await touch('touchStart', [[x, y]]);
  await touch('touchMove', [[x - 90, y - 20]]);
  await touch('touchEnd', []);
  const [nx, ny] = await centre('Shoot');
  expect(Math.abs(nx - (x - 90)) + Math.abs(ny - (y - 20))).toBeLessThan(3);
  await page.getByRole('button', { name: 'Done' }).tap();
  // The browser turns a tap into a click a moment later.
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('penalty-sim.settings.v1') ?? 'null')?.field.touch.at.shoot[0] ?? 0)).toBeGreaterThan(30);
});

test('a tap in a menu counts once, also straight after a drag', async ({ page }) => {
  await open(page, 'football=free&seed=3');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  await page.evaluate(() => (window as any).run(1));
  await page.evaluate(() => (window as any).game.togglePause());
  const row = page.locator('.items button', { hasText: 'Ground pass' }).first();
  await page.getByRole('button', { name: 'Settings' }).tap();
  await page.getByRole('button', { name: /^Passing, receiving/ }).tap();
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const said = row.locator('output');
  await expect(said).toHaveText('Semi');
  await row.tap();
  await expect(said).toHaveText('Manual');
  await page.waitForTimeout(400);
  await expect(said).toHaveText('Manual');
  await page.getByRole('button', { name: 'Back' }).tap();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).tap();
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await touch('touchStart', [[120, 340]]);
  await touch('touchMove', [[190, 300]]);
  await touch('touchEnd', []);
  await page.getByRole('button', { name: 'Resume' }).tap();
  await expect(page.locator('.panel')).toHaveCount(0);
});

test('the goalkeeper by thumb: comes out while held, is taken over with a slide, dives and throws', async ({ page }) => {
  await open(page, 'football=cpu&seed=3&nointro');
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', pts: [number, number][]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  // Fingers carry the browser's own time, so the hand-driven clock catches up with it before every stretch.
  const run = (s: number, until = 'false') =>
    page.evaluate(([s, u]) => {
      const w = window as any;
      const g = w.game;
      const { pipeline } = g.stage;
      const draw = pipeline.render;
      const done = new Function(`const g=window.game,m=g.kick.match,h=m.humans[0],k=m.keeperOf(0);return ${u}`);
      let now = Math.max(g.last, performance.now());
      pipeline.render = () => undefined;
      for (let t = 0; t < s && !done(); t += 1 / 60) g.frame((now += 1000 / 60));
      pipeline.render = draw;
      g.frame((now += 0.01));
    }, [s, until] as const);
  const read = (u: string) => page.evaluate((u) => new Function(`const g=window.game,m=g.kick.match,h=m.humans[0],k=m.keeperOf(0);return ${u}`)(), u);
  const centre = async (name: string): Promise<[number, number]> => { const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2]; };
  await run(20, 'm.live');
  // An opponent stands with the ball in front of the area.
  await page.evaluate(() => {
    const m = (window as any).game.kick.match;
    const V = m.ball.constructor;
    const own = m.zAt(0, 0);
    const up = own ? -1 : 1;
    m.all.forEach((p: any, i: number) => p.place(i % 2 ? -30 : 30, own + up * (50 + i), 0));
    m.play.pass = m.play.shot = null;
    const f = m.teams[1][9];
    f.place(3, own + up * 26, up > 0 ? Math.PI : 0);
    m.keeperOf(0).place(0, own + up * 2, up > 0 ? 0 : Math.PI);
    m.world.resetBall(new V(3, 0.11, own + up * 25.5));
    m.world.launch(new V(), new V());
    m.carrier = m.lastTouch = f;
    m.possession = 1;
    m.brains[1].update = () => undefined;
  });
  await run(0.2);
  const out = 'Math.abs(k.z - m.zAt(0, 0))';
  const before = (await read(out)) as number;
  const [x, y] = await centre('Keeper');
  await touch('touchStart', [[x, y]]);
  await run(1.2);
  expect(await read('m.guards[0].call.kind')).toBe('out');
  expect(await read(out)).toBeGreaterThan(before + 2);
  // Sliding up while it is held: now it is the goalkeeper under the thumb.
  await touch('touchMove', [[x, y - 60]]);
  await touch('touchEnd', []);
  await run(0.3);
  expect(await read('h.duty')).toBe('goalie');
  expect(await page.locator('.fbtn').allTextContents()).toEqual(['Sprint', 'Player', 'Dive', 'Rush', 'Grab']);
  // Leaning right and pressing Dive: to the right of the picture, which is behind the goalkeeper now.
  const dive = await centre('Dive');
  await touch('touchStart', [[150, 240]]);
  await touch('touchMove', [[215, 240]]);
  await run(0.2);
  await touch('touchStart', [[215, 240], dive]);
  await run(0.1);
  const [dx, right] = (await read('[m.guards[0].dive && m.guards[0].dive.tx - m.guards[0].dive.sx, g.kick.cam.right.x]')) as [number, number];
  expect(Math.sign(dx)).toBe(Math.sign(right));
  expect(Math.abs(right)).toBeGreaterThan(0.7);
  await touch('touchEnd', []);
  await run(3, '!m.guards[0].dive && k.free');
  // With the ball in the hands the same buttons throw, kick and put it down.
  await page.evaluate(() => { const m = (window as any).game.kick.match; const k = m.keeperOf(0); (window as any).kicks = []; m.events.on('kick', (q: any) => q.by === k && (window as any).kicks.push(q.type)); m.carrier = null; m.guards[0].collect(k); });
  await run(0.3);
  expect(await page.locator('.fbtn').allTextContents()).toEqual(['Sprint', 'Throw', 'Kick', 'Drop', 'Short']);
  await touch('touchStart', [await centre('Throw')]);
  await run(0.2);
  await touch('touchEnd', []);
  await run(1.5, 'window.kicks.length > 0');
  expect(await page.evaluate(() => (window as any).kicks[0])).toBe('throw');
  await quiet({ page });
});
