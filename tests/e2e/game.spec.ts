import { expect, test, type Page } from '@playwright/test';

const problems = new WeakMap<Page, string[]>();

/** Opens the game with a hand-driven clock, so results do not depend on how fast this machine draws. */
async function open(page: Page, query = '') {
  const log: string[] = [];
  problems.set(page, log);
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/GPU stall|GL Driver/.test(m.text()) && log.push(m.text()));
  page.on('pageerror', (e) => log.push(String(e)));
  await page.goto(`/?debug&quality=low&${query}`);
  await expect(page).toHaveTitle('ready', { timeout: 60_000 });
  await page.evaluate(() => {
    const g = (window as any).game;
    g.stage.pipeline.renderer.setAnimationLoop(null);
    const draw = g.stage.pipeline.render;
    let now = performance.now();
    (window as any).run = async (s: number, done = () => false, step = 1 / 60) => {
      g.stage.pipeline.render = () => undefined;
      for (let t = 0; t < s && !done(); t += step) {
        g.frame((now += step * 1000));
        while (g.casting) await new Promise((r) => setTimeout(r, 10));
      }
      g.stage.pipeline.render = draw;
      g.frame((now += 0.01));
      return now;
    };
  });
}
test.afterEach(({ page }) => expect(problems.get(page) ?? []).toEqual([]));

/** A DualShock 4 as Chrome reports it, minus the plastic. */
const plugIn = (page: Page) =>
  page.evaluate(() => {
    const pad = {
      id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })), rumbles: 0,
      vibrationActuator: { playEffect: async () => void pad.rumbles++ },
    };
    const w = window as any;
    w.pad = pad;
    navigator.getGamepads = () => (pad.connected ? [pad] : [null]) as any;
    w.press = (i: number, v = 1) => (pad.buttons[i] = { pressed: v > 0.5, touched: v > 0, value: v });
    w.tap = async (i: number) => { w.press(i); await w.run(0.05); w.press(i, 0); await w.run(0.05); };
  });

test('keyboard menus lead to a shootout and back', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('heading', { name: 'Eleven Metres' })).toBeVisible();
  await expect(page.locator(':focus')).toContainText('Shootout');
  await page.keyboard.press('Enter');
  await expect(page.locator('.panel')).toHaveAttribute('data-screen', 'setup');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator(':focus output')).toHaveText('Solane Athletic');
  await page.keyboard.press('Escape');
  await expect(page.locator('.panel')).toHaveAttribute('data-screen', 'main');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.evaluate(() => (window as any).run(20, () => (window as any).game.match?.state === 'PLAYER_SELECTION'));
  await expect(page.locator('.card')).toHaveClass(/on/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave match' }).click();
  await expect(page.getByRole('heading', { name: 'Eleven Metres' })).toBeVisible();
});

test('a DualShock 4 aims, charges, times and scores; the late press does nothing', async ({ page }) => {
  await open(page);
  await plugIn(page);
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    await w.run(0.1);
    const glyph = g.devices.lastDevice;
    for (let i = 0; i < 4; i++) await w.tap(13); // down to Practice
    await w.tap(0);
    await w.tap(0); // Kick off
    await w.run(1);
    const mode = g.match.options.mode;
    await w.tap(0);
    await w.run(30, () => g.match.state === 'READY');
    w.pad.axes[0] = 0.8; w.pad.axes[1] = -0.45;
    await w.run(0.8);
    const aim = { ...g.match.penalty.aim.point };
    w.press(1);
    await w.run(3, () => g.match.penalty.power > 0.55);
    w.press(1, 0);
    const p = g.match.penalty;
    await w.run(9, () => p.shooter.tau > -0.055, 1 / 240);
    w.press(1);
    await w.run(0.03, undefined, 1 / 240);
    w.press(1, 0);
    await w.run(3, () => p.sinceStrike >= 0, 1 / 240);
    const target = { ...p.shot.target };
    await w.run(0.05);
    await w.tap(1);
    const same = p.shot.target.x === target.x;
    await w.run(8, () => !!p.result);
    return { glyph, mode, aim, timing: p.timing, error: p.timingError, speed: p.shot.speed, same, outcome: p.result?.outcome, rumbles: w.pad.rumbles };
  });
  expect(r.glyph).toBe('pad');
  expect(r.mode).toBe('practice');
  expect(r.aim.x).toBeGreaterThan(1);
  expect(r.timing).toBe('excellent');
  expect(Math.abs(r.error)).toBeLessThan(0.036);
  expect(r.speed).toBeGreaterThan(18);
  expect(r.same).toBe(true);
  expect(['goal', 'saved', 'woodwork', 'missed']).toContain(r.outcome);
  expect(r.rumbles).toBeGreaterThan(0);
});

test('the right stick dives the way the goalkeeper player sees it', async ({ page }) => {
  await open(page, 'mode=versus&nointro&noreplay&seed=3');
  await plugIn(page);
  const x = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    g.match.shootout.kicks.push({ team: 0, taker: 0, outcome: 'goal' }); // our kick is over: go in goal
    await w.run(40, () => g.match.state === 'READY');
    w.pad.axes[2] = 1;
    await w.run(0.2);
    const early = g.match.penalty.keeper.dive;
    w.pad.axes[2] = 0;
    await w.run(20, () => g.match.state === 'RUN_UP');
    w.pad.axes[2] = 1;
    await w.run(0.2);
    w.pad.axes[2] = 0;
    await w.run(0.3);
    const d = g.match.penalty.keeper.dive;
    const cam = g.stage.camera;
    const v = g.stage.keeper.bones[0].position.clone().project(cam);
    w.pad.axes[2] = -1;
    await w.run(0.3);
    return { early, dir: d.dir, screen: v.x, still: g.match.penalty.keeper.dive === d };
  });
  expect(x.early).toBe(null); // no diving before the run-up
  expect(x.dir).toBe(-1); // camera faces out of the goal: screen right is world -x
  expect(x.screen).toBeGreaterThan(0);
  expect(x.still).toBe(true); // a committed dive cannot be reversed
});

test('unplugging pauses, and remapped controls survive a reload', async ({ page }) => {
  await open(page, 'mode=practice');
  await plugIn(page);
  await page.evaluate(async () => { const w = window as any; await w.run(0.5); w.pad.connected = false; await w.run(0.1); });
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: /^Controls/ }).click();
  const row = page.locator('.items h3', { hasText: 'Keyboard, player one' }).locator('~ button', { hasText: 'Panenka' }).first();
  await row.click();
  await page.keyboard.press('KeyG');
  await expect(row.locator('kbd')).toHaveText('G');
  await expect(page.locator('.panel')).toHaveAttribute('data-screen', 'controls');
  await page.reload();
  await expect(page).toHaveTitle('ready', { timeout: 60_000 });
  expect(await page.evaluate(() => (window as any).game.settings.controls.keys[0].chip)).toBe('KeyG');
});

test('a full match renders, replays and reaches the results without leaking', async ({ page }) => {
  await open(page, 'mode=shooter&nointro&seed=12');
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const m = g.match;
    m.controller = () => 'cpu';
    let replays = 0;
    let was = '';
    const memory: number[] = [];
    await w.run(900, () => {
      if (m.state !== was) {
        was = m.state;
        if (was === 'REPLAY') replays++;
        if (was === 'BALL_PLACEMENT') memory.push(g.stage.pipeline.renderer.info.memory.textures);
      }
      return m.state === 'MATCH_FINISHED';
    }, 1 / 20);
    return { replays, memory, kicks: m.history.length, score: [m.shootout.score(0), m.shootout.score(1)] };
  });
  expect(r.replays).toBeGreaterThan(2);
  expect(r.kicks).toBeGreaterThan(5);
  expect(r.score[0]).not.toBe(r.score[1]);
  // Both teams have appeared by the fourth kick; afterwards nothing may accumulate.
  expect(r.memory.at(-1)! - r.memory[3]!).toBeLessThanOrEqual(6);
  await expect(page.locator('.panel')).toHaveAttribute('data-screen', 'results');
  await expect(page.locator('.stats')).toBeVisible();
});
