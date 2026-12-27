import { expect, test } from '@playwright/test';
import { open, quiet } from './harness';

test.afterEach(quiet);

/** One identical kick; reports where the ball went and what the weather did. */
const kick = async (page: any) =>
  page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    // Real clocks start at random fractions of a tick. Start both runs mid-tick so inputs fall alike.
    const align = () => { g.loop.debt = 0.5 / 120; g.loop.alpha = 0.5; };
    align();
    await w.choose();
    await w.run(9, () => g.match.state === 'READY', 1 / 120);
    align();
    const storm = g.stage.weather.storm;
    storm.wait = 0; // due any moment
    let flashWhileKicking = 0;
    const look = () => { if (g.stage.critical) flashWhileKicking = Math.max(flashWhileKicking, storm.flash(true), g.stage.weather.root.children[2].visible ? 1 : 0); return false; };
    await w.run(0.6, look, 1 / 120);
    const p = g.match.penalty;
    g.devices.touchButton('kick', true, g.last);
    await w.run(0.5, look, 1 / 120);
    g.devices.touchButton('kick', false, g.last);
    await w.run(12, () => (look(), !!p.result), 1 / 120);
    const e = p.result.end;
    const thrown = g.stage.effects.particles.launched;
    const pieces = g.stage.effects.shards.flying + g.stage.effects.shards.resting;
    await w.run(12, () => g.match.state !== 'REPLAY' && !g.stage.critical && storm.flash(false) > 0, 1 / 60);
    return { end: [e.x, e.y, e.z], outcome: p.result.outcome, flashWhileKicking, thrown, pieces, struck: storm.flash(false) > 0 };
  });

test('a thunderstorm changes the picture, not the penalty, and holds its lightning until the kick is over', async ({ browser }) => {
  test.setTimeout(180_000); // three games side by side
  const runs = await Promise.all(
    ['dry', 'dry', 'storm'].map(async (weather) => {
      const page = await (await browser.newContext()).newPage();
      await open(page, `mode=practice&noreplay&seed=21&weather=${weather}`);
      const r = await kick(page);
      quiet({ page });
      await page.close();
      return r;
    }),
  );
  const [dry, again, storm] = runs as any[];
  // Control: the same weather twice repeats to the last digit, so any difference below would be the storm's.
  expect(again.end).toEqual(dry.end);
  expect(storm.outcome).toBe(dry.outcome);
  expect(storm.end).toEqual(dry.end);
  expect(dry.thrown).toBeGreaterThan(0);
  expect(dry.pieces).toBeGreaterThan(0);
  expect(storm.thrown).toBeGreaterThan(dry.thrown);
  expect(storm.flashWhileKicking).toBe(0);
  expect(storm.struck).toBe(true);
  expect(dry.struck).toBe(false);
});

test('weather and reduced flashing are set in the menu and remembered; quality changes leave nothing behind', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const row = page.getByRole('button', { name: /Weather/ }).or(page.locator('.row', { hasText: 'Weather' })).first();
  await row.focus();
  await page.keyboard.press('ArrowRight');
  const r = await page.evaluate(async () => {
    const g = (window as any).game;
    const { memory } = g.stage.pipeline.renderer.info;
    const saved = JSON.stringify({ ...localStorage });
    const count: number[] = [];
    for (let i = 0; i < 3; i++) {
      for (const q of ['medium', 'low']) { g.settings.quality = q; g.stage.setQuality(q); await (window as any).run(0.05); }
      count.push(memory.geometries, memory.textures);
    }
    return { weather: g.settings.weather, wet: g.stage.weather !== null, saved, count };
  });
  expect(r.weather).toBe('damp');
  expect(r.saved).toContain('damp');
  expect(r.count.slice(4)).toEqual(r.count.slice(2, 4));
});

test('a replay throws the turf again without tearing the pitch twice', async ({ page }) => {
  await open(page, 'mode=practice&seed=21');
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    let marks = 0;
    const mark = g.stage.turf.mark.bind(g.stage.turf);
    g.stage.turf.mark = (...a: unknown[]) => { marks++; mark(...a); };
    await w.choose();
    await w.run(9, () => g.match.state === 'READY');
    g.devices.touchButton('kick', true, g.last);
    await w.run(0.6);
    g.devices.touchButton('kick', false, g.last);
    await w.run(20, () => g.match.state === 'REPLAY' && g.replay.active);
    const fx = g.stage.effects;
    const before = { marks, thrown: fx.particles.launched };
    let pieces = 0;
    await w.run(14, () => { pieces = Math.max(pieces, fx.shards.flying + fx.shards.resting); return g.match.state !== 'REPLAY'; });
    return { before, marks, thrown: fx.particles.launched, pieces, limit: fx.shards.resting };
  });
  expect(r.before.marks).toBeGreaterThan(0);
  expect(r.marks).toBe(r.before.marks);
  expect(r.thrown).toBeGreaterThan(r.before.thrown);
  expect(r.pieces).toBeGreaterThan(0);
});
