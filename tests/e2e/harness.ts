import { expect, type Page } from '@playwright/test';

export const problems = new WeakMap<Page, string[]>();

/** Opens the game with a hand-driven clock, so results do not depend on how fast this machine draws. */
export async function open(page: Page, query = '') {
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
    // Pass the taker selection screen.
    (window as any).choose = async () => {
      await (window as any).run(0.5);
      g.devices.touchButton('confirm', true, g.last);
      await (window as any).run(0.1);
      g.devices.touchButton('confirm', false, g.last);
    };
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
/** Nothing may have been logged as a warning or error. */
export const quiet = ({ page }: { page: Page }) => expect(problems.get(page) ?? []).toEqual([]);

/** A DualShock 4 as Chrome reports it, minus the plastic. */
export const plugIn = (page: Page) =>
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
