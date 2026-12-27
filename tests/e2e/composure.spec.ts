import { expect, test } from '@playwright/test';
import { open, plugIn, quiet } from './harness';

test.afterEach(quiet);

test('Space: captures at the press, at any frame rate, then charges power on its own', async ({ page }) => {
  await open(page, 'mode=practice&noreplay');
  // Real key events exercise the binding; stamped edges below test precision.
  await page.evaluate(async () => { const w = window as any; await w.choose(); await w.run(9, () => w.game.match.state === 'READY'); await w.run(0.5); });
  await page.keyboard.down('Space');
  const held = await page.evaluate(async () => {
    const w = window as any;
    const p = w.game.match.penalty;
    await w.run(9, () => p.state === 'POWER_CHARGING');
    const size = p.ring.size();
    await w.run(0.5);
    return { size, later: p.ring.size(), power: p.power, seen: w.game.stage.ring.mesh.visible };
  });
  await page.keyboard.up('Space');
  expect(held.later).toBe(held.size);
  expect(held.power).toBeGreaterThan(0.35);
  expect(held.seen).toBe(true);

  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const errors: number[] = [];
    const visible: boolean[] = [];
    for (const fps of [30, 60, 90, 120]) {
      await w.run(30, () => g.match.penalty.result);
      await w.run(30, () => g.match.state === 'READY' && !g.match.penalty.ring.captured);
      const p = g.match.penalty;
      const now = await w.run(0.7, undefined, 1 / fps);
      const before = p.ring.elapsed + g.loop.alpha / 120;
      g.devices.touchButton('kick', true, now + 21.3); // between ticks and between frames
      await w.run(0.2, undefined, 1 / fps);
      errors.push(Math.abs(p.ring.elapsed - before - 0.0213) * 1000);
      g.devices.touchButton('kick', false, g.last);
      await w.run(9, () => p.sinceStrike >= 0, 1 / fps);
      visible.push(g.stage.ring.mesh.visible);
    }
    const i = g.stage.pipeline.renderer.info.memory;
    return { errors, visible, geometries: i.geometries, rings: g.stage.scene.children.filter((c: any) => c.name === 'composure-ring').length };
  });
  for (const ms of r.errors) expect(ms).toBeLessThan(0.5);
  expect(r.visible).toEqual([false, false, false, false]);
  expect(r.rings).toBe(1);
});

test('Circle: one selection, vibration, finesse and panenka; pausing holds the phase', async ({ page }) => {
  await open(page, 'mode=practice&noreplay');
  await plugIn(page);
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const out: any = { shots: [] };
    await w.choose();
    for (const mod of [5, 4, -1]) {
      await w.run(30, () => g.match.state === 'READY' && !g.match.penalty.ring.captured);
      const p = g.match.penalty;
      if (mod < 0) {
        await w.run(0.6);
        g.togglePause();
        const phase = p.ring.elapsed;
        await w.run(1.37);
        out.paused = p.ring.elapsed - phase;
        g.resume();
        await w.run(0.1);
        out.resumed = p.ring.elapsed - phase;
        // A pad without vibration support must be harmless.
        w.pad.vibrationActuator = {};
      } else w.press(mod);
      await w.run(9, () => Math.abs(p.ring.toSmallest) < 0.02);
      const before = w.pad.rumbles;
      w.press(1);
      await w.run(0.35);
      const rumbled = w.pad.rumbles > before;
      w.press(1, 0);
      await w.run(9, () => p.shooter.phase === 'runup' && p.shooter.tau > -0.06, 1 / 240);
      w.press(1);
      await w.run(0.03, undefined, 1 / 240);
      w.press(1, 0);
      await w.run(9, () => p.sinceStrike >= 0);
      if (mod >= 0) w.press(mod, 0);
      out.shots.push({ type: p.shot.type, grade: p.ring.captured.grade, timing: p.timing, rumbled });
      await w.run(9, () => !!p.result);
    }
    return out;
  });
  expect(r.shots.map((s: any) => s.type).slice(0, 2)).toEqual(['finesse', 'panenka']);
  expect(r.shots.map((s: any) => s.grade)).toEqual(['perfect', 'perfect', 'perfect']);
  expect(r.shots.map((s: any) => s.timing)).toEqual(['none', 'none', 'none']);
  expect(r.shots.map((s: any) => s.rumbled)).toEqual([true, true, false]);
  expect(r.paused).toBe(0);
  expect(r.resumed).toBeGreaterThan(0.09);
  expect(r.resumed).toBeLessThan(0.12); // seven frames of 1/60 s
});

test('hidden from the goalkeeper, in replays and in Classic Timing; reset for every kick', async ({ page }) => {
  await open(page, 'mode=versus&nointro&seed=3');
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const mesh = g.stage.ring.mesh;
    const out: any = {};
    const go = (s: string) => w.run(60, () => g.match.state === s);
    const begin = async (o: object) => {
      g.startMatch({ mode: 'local', difficulty: 'professional', home: 0, first: 0, suddenOnly: true, rounds: 5, assist: 0, seed: 3, replays: true, intro: false, shotTiming: 'ring', ...o });
      await go('READY');
      await w.run(0.4);
    };
    // Computer shoots, person in goal.
    g.match.shootout.kicks.push({ team: 0, taker: 0, outcome: 'goal' });
    await go('READY');
    await w.run(0.4);
    out.keeper = [g.match.penalty.ring.active, mesh.visible];
    // Local, sudden death: ring shown, reticle hidden, faster pace.
    await begin({});
    out.local = [mesh.visible, document.querySelector('.aim')!.classList.contains('on')];
    const first = g.match.penalty;
    out.sudden = first.ring.cycle;
    out.tip = document.querySelector('.tip')!.classList.contains('on');
    g.devices.touchButton('kick', true, g.last);
    await w.run(0.4);
    g.devices.touchButton('kick', false, g.last);
    await go('REPLAY');
    let shown = false;
    await w.run(2, () => ((shown ||= mesh.visible), false));
    out.replay = shown;
    await w.run(60, () => g.match.penalty !== first && g.match.state === 'READY');
    await w.run(0.3);
    const p = g.match.penalty;
    out.next = [mesh.visible, p.ring.captured, p.ring.elapsed < 0.4, g.match.controller('shooter')];
    await begin({ suddenOnly: false });
    out.normal = g.match.penalty.ring.cycle;
    await begin({ shotTiming: 'classic' });
    out.classic = [g.match.penalty.ring, mesh.visible, document.querySelector('.tip')!.classList.contains('on')];
    return out;
  });
  expect(r.keeper).toEqual([true, false]);
  expect(r.local).toEqual([true, false]);
  expect(r.sudden).toBeLessThan(r.normal * 0.85);
  expect(r.tip).toBe(true);
  expect(r.replay).toBe(false);
  expect(r.next).toEqual([true, null, true, 'p2']);
  expect(r.classic).toEqual([null, false, false]);
});
