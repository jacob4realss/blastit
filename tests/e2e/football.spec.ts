import { expect, test } from '@playwright/test';
import { open, plugIn, quiet } from './harness';

test.afterEach(quiet);

test('the whole way by controller: menus, kick-off, passing, pause, camera, leaving', async ({ page }) => {
  await open(page, '');
  await plugIn(page);
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const text = () => document.querySelector('.menu.on h1')?.textContent ?? '';
    await w.run(0.3);
    const path = [text(), [...document.querySelectorAll('.menu.on .item')].map((e) => e.firstChild!.textContent).join(',')];
    await w.tap(0);
    path.push(text());
    await w.tap(0);
    path.push(text());
    await w.tap(0);
    await w.run(3, () => g.kick?.ready);
    // Skip both parts of the introduction, take the kick-off.
    for (let i = 0; i < 8 && g.kick.match.state !== 'FIRST_HALF_KICKOFF'; i++) { await w.run(0.4); await w.tap(0); }
    const m = g.kick.match;
    const first = m.restart.team;
    if (first === 0) { w.press(0); await w.run(0.15); w.press(0, 0); }
    await w.run(16, () => m.live);
    await w.run(1.5);
    const clock = m.clock.text;
    const drawn = g.stage.squad.bodies.filter((b: any) => b).length;
    await w.tap(9);
    const paused = [text(), m.clock.elapsed];
    await w.run(1.5);
    const still = m.clock.elapsed === paused[1];
    await w.tap(9);
    await w.run(0.5);
    const on = m.clock.elapsed > (paused[1] as number);
    const view = g.settings.field.view;
    await w.tap(17);
    const next = g.settings.field.view;
    await w.tap(9);
    g.endFootball();
    await w.run(0.5);
    return { path, clock, drawn, paused: paused[0], still, on, views: [view, next], end: text(), radar: document.querySelector('.radar')!.clientWidth };
  });
  expect(r.path).toEqual(['ELEVEN', 'Kick Off,Penalty Shootout,Training,Local Multiplayer,Settings', 'Kick Off', 'Player v computer']);
  expect(r.clock).not.toBe('00:00');
  expect(r.drawn).toBe(23); // and the referee
  expect(r).toMatchObject({ paused: 'Paused', still: true, on: true, views: ['broadcast', 'close'], end: 'ELEVEN' });
});

test('a goal is celebrated, replayed and skipped; a penalty is played in the old scene; full time and rematch', async ({ page }) => {
  await open(page, 'football=watch&nointro&seed=5');
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    let m = g.kick.match;
    const V = m.ball.constructor;
    const out: any = {};
    await w.run(20, () => m.live);
    await w.run(3);
    const gz = m.goalZ(0);
    m.all.forEach((p: any, i: number) => p.place(i % 2 ? 28 : -28, 40 + i, 0));
    m.carrier = m.play.pass = null;
    m.world.resetBall(new V(1, 0.3, Math.abs(gz - 9)));
    m.world.launch(new V(0, 3, gz ? 24 : -24), new V());
    await w.run(6, () => m.state === 'GOAL_CELEBRATION');
    out.goals = [m.stats[0].goals, document.querySelector('.mboard .sc')!.textContent];
    await w.run(8, () => g.kick.replaying);
    out.replay = g.kick.replaying;
    await w.run(1);
    const c = m.clock.elapsed;
    g.kick.skip();
    await w.run(0.2);
    out.skipped = !g.kick.replaying;
    await w.run(20, () => m.live);
    out.frozen = Math.abs(m.clock.elapsed - c) < 0.05;

    await w.run(1);
    const on = m.active(0)[9], by = m.active(1)[3];
    on.place(2, Math.abs(m.goalZ(0) - 8), 0);
    m.foul(by, on, 0.2);
    await w.run(12, () => m.spot && !g.casting);
    out.spot = [m.state, g.match === m.spot, g.stage.taker !== null, getComputedStyle(document.querySelector('.hud .board')!).display];
    await w.run(60, () => !m.spot);
    out.after = [g.match === null, m.stats[0].shots > 0];
    await w.run(30, () => m.live);
    out.back = m.live;

    const jump = (half: number) => { while (m.clock.half === half && m.clock.elapsed < 89.9) m.clock.tick(); };
    jump(1);
    await w.run(30, () => m.state === 'HALFTIME');
    await w.run(0.2);
    out.half = [m.clock.text, document.querySelector('.sheet.on h2')!.textContent];
    g.kick.skip();
    await w.run(30, () => m.live && m.clock.half === 2);
    jump(2);
    await w.run(40, () => m.state === 'MATCH_STATISTICS');
    await w.run(0.2);
    out.full = [m.clock.text, document.querySelector('.menu.on .panel')!.getAttribute('data-screen'), document.querySelectorAll('.menu.on .ratings li').length];
    ([...document.querySelectorAll('.menu.on .item')] as HTMLElement[]).find((e) => e.textContent!.startsWith('Rematch'))!.click();
    await w.run(3, () => g.kick?.ready && g.kick.match !== m);
    m = g.kick.match;
    out.again = [m.stats[0].goals, m.clock.text, m.goals.length];
    return out;
  });
  expect(r.goals).toEqual([1, '1–0']);
  expect(r).toMatchObject({ replay: true, skipped: true, frozen: true, back: true, after: [true, true], again: [0, '00:00', 0] });
  expect(r.spot).toEqual(['PENALTY_KICK', true, true, 'none']);
  expect(r.half[0]).toBe('45:00');
  expect(r.half[1]).toContain('Half-time');
  expect(r.full).toEqual(['90:00', 'results', 22]);
});

test('two people: controller and keyboard at once, and a lost controller stops the match', async ({ page }) => {
  await open(page, 'football=local&nointro&seed=8');
  await plugIn(page);
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const m = g.kick.match;
    await w.run(0.2);
    w.tap(0);
    await w.run(20, () => m.live);
    await w.run(1.2);
    const [a, b] = m.humans;
    const key = (type: string, code: string) => dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    const from = [a, b].map((h: any) => ({ p: h.player, x: h.player.x, z: h.player.z }));
    w.pad.axes[0] = 1; // right on the picture
    key('keydown', 'ArrowLeft');
    await w.run(1.2);
    const move = [a, b].map((h: any, i: number) => [h.player === from[i]!.p, h.player.vz]);
    w.pad.axes[0] = 0;
    key('keyup', 'ArrowLeft');
    const before = b.player;
    let switches = 0;
    m.events.on('switched', () => switches++);
    for (let i = 0; i < 6; i++) { key('keydown', 'Numpad7'); await w.run(0.05); key('keyup', 'Numpad7'); await w.run(0.05); }
    w.pad.connected = false;
    await w.run(0.2);
    return { teams: [a.team, b.team], move, slots: g.devices.assigned.slice(), switches, before: !!before, title: document.querySelector('.menu.on h1')?.textContent };
  });
  expect(r.teams).toEqual([0, 1]);
  // Right on the picture is toward z = 0, left away from it.
  expect(r.move[0]![1]).toBeLessThan(0.5);
  expect(r.move[1]![1]).toBeGreaterThan(-0.5);
  expect(r.title).toBe('Paused');
});

test('training: a free kick is taken and set up again', async ({ page }) => {
  await open(page, 'football=freeKicks&seed=2');
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const out: any = {};
    let speed = 0;
    g.kick.match.events.on('kick', (k: any) => (speed = Math.max(speed, k.speed)));
    out.free = g.kick.match.state;
    await w.run(1);
    g.devices.touchFootball('circle', true, g.last);
    await w.run(0.45);
    g.devices.touchFootball('circle', false, g.last);
    await w.run(3, () => speed > 10);
    out.struck = speed > 15;
    out.live = g.kick.match.live;
    await w.run(20, () => g.kick.match.state === 'DIRECT_FREE_KICK');
    out.again = g.kick.match.state;
    return out;
  });
  expect(r).toEqual({ free: 'DIRECT_FREE_KICK', struck: true, live: true, again: 'DIRECT_FREE_KICK' });
});

test('a substitute comes on at the next stop, and a draw goes to a shootout', async ({ page }) => {
  await open(page, 'football=cpu&nointro&noreplay&seed=11');
  const r = await page.evaluate(async () => {
    const w = window as any;
    const g = w.game;
    const m = g.kick.match;
    const items = () => [...document.querySelectorAll('.menu.on .item')] as HTMLElement[];
    const click = (t: string) => items().find((e) => e.textContent!.includes(t))!.click();
    const out: any = {};
    await w.run(20, () => m.live);
    g.togglePause();
    await w.run(0.1);
    click('Team management');
    await w.run(0.1);
    const off = m.teams[0][9].info.name;
    const row = items().find((e) => e.textContent!.includes(off))!;
    row.focus();
    dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', bubbles: true }));
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', bubbles: true }));
    out.waiting = g.kick.pending.length;
    g.resume();
    await w.run(0.5);
    out.early = m.teams[0][9].info.name === off;
    m.world.resetBall(new m.ball.constructor(33, 0.11, 60));
    m.world.launch(new m.ball.constructor(12, 0, 0), new m.ball.constructor());
    m.all.forEach((p: any) => p.place(-10, p.z, 0));
    await w.run(20, () => m.teams[0][9].info.name !== off);
    out.on = m.teams[0][9].info.name !== off && m.subsLeft[0];
    await w.run(20, () => m.live);
    const body = g.stage.squad.bodies.filter((b: any) => b).length;
    out.body = body;
    for (const half of [1, 2]) {
      while (m.clock.half === half && m.clock.elapsed < 89.9) m.clock.tick();
      if (half === 1) { await w.run(40, () => m.state === 'HALFTIME'); g.kick.skip(); await w.run(40, () => m.live && m.clock.half === 2); }
    }
    await w.run(40, () => m.state === 'MATCH_STATISTICS');
    await w.run(0.2);
    out.title = document.querySelector('.menu.on h1')!.textContent;
    click('Penalty shootout');
    for (let i = 0; i < 400 && !g.match; i++) await new Promise((d) => setTimeout(d, 25));
    await w.run(1);
    out.shootout = [g.kick === null, g.match?.options.mode, g.match?.options.teams.map((t: any) => t.name).join('-')];
    return out;
  });
  expect(r).toEqual({ waiting: 1, early: true, on: 2, body: 23, title: 'A draw', shootout: [true, 'versus', 'Algiers-Paris'] });
});

test('the goalkeeper by controller: triangle calls, the touchpad takes over, the camera goes behind, the right stick dives', async ({ page }) => {
  await open(page, 'football=cpu&seed=3&nointro');
  await plugIn(page);
  const read = (u: string) => page.evaluate((u) => new Function(`const g=window.game,m=g.kick.match,h=m.humans[0],k=m.keeperOf(0);return ${u}`)(), u);
  await page.evaluate(async () => { const w = window as any; await w.tap(4); await w.run(20, () => w.game.kick.match.live); });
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
  const out = 'Math.abs(k.z - m.zAt(0, 0))';
  await page.evaluate(() => (window as any).run(0.2));
  const before = (await read(out)) as number;
  await page.evaluate(async () => { const w = window as any; w.press(3); await w.run(1.2); });
  expect(await read(out)).toBeGreaterThan(before + 2);
  expect(await read('h.player.keeper')).toBe(false);
  await page.evaluate(async () => { const w = window as any; w.press(3, 0); await w.run(1.5); w.pad.axes[0] = 1; await w.run(0.2); });
  // The stick stays pushed while the picture cuts: the way it meant on the grass does not change with it.
  const v0 = (await read('g.kick.cam.right')) as { x: number; z: number };
  const old = { x: v0.x, z: v0.z };
  const view = await read('g.settings.field.view');
  await page.evaluate(async () => { const w = window as any; await w.tap(17); await w.run(0.3); });
  expect(await read('h.duty')).toBe('goalie');
  expect(await read('g.settings.field.view')).toBe(view);
  const now = (await read('g.kick.cam.right')) as { x: number; z: number };
  expect(Math.abs(now.x * old.x + now.z * old.z)).toBeLessThan(0.5);
  const go = (await read('[h.player.wx, h.player.wz]')) as [number, number];
  expect(go[0] * old.x + go[1] * old.z).toBeGreaterThan(0.9);
  // Let go and pushed again it means what the new picture shows.
  await page.evaluate(async () => { const w = window as any; w.pad.axes[0] = 0; await w.run(0.1); w.pad.axes[0] = 1; await w.run(0.2); });
  const go2 = (await read('[h.player.wx, h.player.wz]')) as [number, number];
  expect(go2[0] * now.x + go2[1] * now.z).toBeGreaterThan(0.9);
  await page.evaluate(async () => { const w = window as any; w.pad.axes[0] = 0; w.pad.axes[2] = -1; await w.run(0.1); w.pad.axes[2] = 0; });
  const dx = (await read('m.guards[0].dive.tx - m.guards[0].dive.sx')) as number;
  expect(Math.sign(dx)).toBe(-Math.sign(now.x));
  await page.evaluate(async () => { const w = window as any; await w.run(2.5); await w.tap(17); });
  expect(await read('h.player.keeper')).toBe(false);
  await quiet({ page });
});

test('help with passing is set by kind and reaches the match at once', async ({ page }) => {
  await open(page, 'football=cpu&seed=3&nointro');
  await page.evaluate(async () => { const w = window as any; await w.run(1); w.game.togglePause(); await w.run(0.1); });
  const go = (name: string | RegExp) => page.getByRole('button', { name }).first().click();
  await go(/^Settings/);
  await go(/^Passing, receiving/);
  await expect(page.getByRole('heading', { name: 'Your control' })).toBeVisible();
  const help = () => page.evaluate(() => ({ ...(window as any).game.kick.match.options.help }));
  expect((await help()).ground).toBe('semi');
  await go(/^Ground pass/);
  expect((await help()).ground).toBe('manual');
  expect((await help()).lob).toBe('semi');
  await go(/^Restore/);
  expect((await help()).ground).toBe('semi');
  await quiet({ page });
});
