import { expect, test } from '@playwright/test';
import { open } from './harness';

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

  expect(await page.evaluate(() => (window as any).game.settings.quality)).toBe('low');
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
