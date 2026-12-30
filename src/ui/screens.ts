import { WEATHERS, type WeatherName } from '../rendering/environment';
import { ACTION_LABEL, ACTIONS, AXES, keyGlyph, PAD_GLYPH } from '../controls/bindings';
import { defaultControls } from '../controls/devices';
import { KEEPER, type Difficulty } from '../core/config';
import type { Mode } from '../gameplay/match';
import { TEAMS } from '../gameplay/teams';
import type { Game } from '../game';
import { el } from './dom';
import { football } from './football';
import type { Item } from './menu';

type G = Game;

const setup = { mode: 'versus' as Exclude<Mode, 'cpu'>, difficulty: 'professional' as Difficulty, home: 0 as 0 | 1, first: 0 as 0 | 1, suddenOnly: false, rounds: 5 };
const MODES: Record<Exclude<Mode, 'cpu'>, [string, string]> = {
  versus: ['Shootout', 'Take your penalties, then go in goal'],
  shooter: ['Taker', 'You only shoot'],
  keeper: ['Goalkeeper', 'You only save'],
  local: ['Two players', 'Shared screen, roles swap every kick'],
  practice: ['Practice', 'Endless penalties, no score to protect'],
};
const seed = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 1) >>> 0;
const onOff = [{ label: 'On', value: true }, { label: 'Off', value: false }] as const;

const begin = (g: G) => g.startMatch({ ...setup, assist: g.settings.assist, seed: seed(), replays: g.settings.replays, intro: true, shotTiming: g.settings.shotTiming });

export const screens = {
  main(g: G): void {
    g.menu.open({
      id: 'main',
      title: 'ELEVEN',
      items: [
        { type: 'button', label: 'Kick Off', note: 'A full match, eleven a side', primary: true, run: () => football.kickOff(g) },
        { type: 'button', label: 'Penalty Shootout', note: 'One ball, one keeper, one chance', run: () => screens.shootout(g) },
        { type: 'button', label: 'Training', note: 'Movement, passing, shooting, set pieces', run: () => football.training(g) },
        { type: 'button', label: 'Local Multiplayer', note: 'Two people, one screen', run: () => screens.local(g) },
        { type: 'button', label: 'Settings', run: () => screens.settings(g, () => screens.main(g)) },
      ],
    });
  },

  shootout(g: G): void {
    g.menu.open({
      id: 'shootout',
      title: 'Penalty Shootout',
      lead: 'One ball, one keeper, one chance.',
      back: () => screens.main(g),
      items: (Object.keys(MODES) as Exclude<Mode, 'cpu'>[]).map((m, i): Item => ({ type: 'button', label: MODES[m][0], note: MODES[m][1], primary: i === 0, run: () => screens.penalties(g, m) })),
    });
  },
  penalties(g: G, m: Exclude<Mode, 'cpu'>): void {
    setup.mode = m;
    screens.setup(g);
  },
  local(g: G): void {
    g.menu.open({
      id: 'local',
      title: 'Local Multiplayer',
      back: () => screens.main(g),
      items: [
        { type: 'button', label: 'Kick Off', note: 'Eleven a side, one team each', primary: true, run: () => football.versus(g) },
        { type: 'button', label: 'Penalty Shootout', note: 'Roles swap every kick', run: () => screens.penalties(g, 'local') },
      ],
    });
  },

  setup(g: G): void {
    const m = setup.mode;
    const items: Item[] = [{ type: 'button', label: 'Kick off', primary: true, run: () => begin(g) }];
    items.push({ type: 'choice', label: m === 'local' ? 'Player one' : 'Your team', options: TEAMS.map((t, i) => ({ label: t.name, value: i })), get: () => setup.home, set: (v) => (setup.home = v) });
    if (m !== 'local') items.push({ type: 'choice', label: 'Difficulty', options: (Object.keys(KEEPER.levels) as Difficulty[]).map((k) => ({ label: KEEPER.levels[k].label, value: k })), get: () => setup.difficulty, set: (v) => (setup.difficulty = v) });
    if (m !== 'practice')
      items.push(
        { type: 'choice', label: 'First to kick', options: TEAMS.map((t, i) => ({ label: t.name, value: i })), get: () => setup.first, set: (v) => (setup.first = v) },
        { type: 'choice', label: 'Format', options: [{ label: 'Best of five', value: 5 }, { label: 'Best of three', value: 3 }, { label: 'Sudden death', value: 0 }], get: () => (setup.suddenOnly ? 0 : setup.rounds), set: (v: number) => ((setup.suddenOnly = v === 0), (setup.rounds = v || 5)) },
      );
    if (m === 'local') items.push({ type: 'node', node: el('p.note', {}, 'Two controllers, or one keyboard: player one uses WASD and Space, player two the arrow keys and right Shift. Touch controls serve one player only. The reticle starts hidden so nobody can peek; H or D-pad up shows it. The composure ring stays visible and says nothing about direction.') });
    g.menu.open({ id: 'setup', title: MODES[m][0], lead: MODES[m][1], items, back: () => screens.shootout(g) });
  },

  settings(g: G, back: () => void): void {
    const s = g.settings;
    const here = () => screens.settings(g, back);
    const apply = () => g.applySettings();
    const hud = (label: string, k: keyof typeof s.hud): Item => ({ type: 'choice', label, options: onOff, get: () => s.hud[k], set: (v) => ((s.hud[k] = v), apply()) });
    const vol = (label: string, k: keyof typeof s.volumes): Item => ({ type: 'slider', label, min: 0, max: 1, step: 0.05, get: () => s.volumes[k], set: (v) => ((s.volumes[k] = v), apply()) });
    g.menu.open({
      id: 'settings',
      title: 'Settings',
      wide: true,
      back,
      items: [
        { type: 'button', label: 'Penalty controls and sticks', note: 'Bindings, dead zones, controller test', run: () => screens.controls(g, here) },
        { type: 'button', label: 'Match controls', note: 'Buttons and keys for eleven a side', run: () => football.controls(g, here) },
        ...football.settings(g, here),
        { type: 'heading', label: 'Penalties' },
        { type: 'choice', label: 'Shot timing', options: [{ label: 'Composure Ring', value: 'ring' }, { label: 'Classic Timing', value: 'classic' }], get: () => s.shotTiming, set: (v) => ((s.shotTiming = v), g.match && (g.match.options.shotTiming = v), apply()) },
        { type: 'node', node: el('p.note', {}, 'Composure Ring: press shoot when the ring is green, hold for power. Classic Timing: hold for power, then press again as the boot meets the ball. A change applies from the next penalty.') },
        { type: 'heading', label: 'Picture' },
        { type: 'choice', label: 'Quality', note: `Automatic is using ${g.quality} here, and goes lower by itself if the picture cannot keep up`, options: (['auto', 'low', 'medium', 'high', 'ultra'] as const).map((v) => ({ label: v === 'auto' ? 'Automatic' : v[0]!.toUpperCase() + v.slice(1), value: v })), get: () => s.quality, set: (v) => ((s.quality = v), v === 'auto' && (s.tuned = ''), apply()) },
        { type: 'choice', label: 'Weather', options: (Object.keys(WEATHERS) as WeatherName[]).map((v) => ({ label: WEATHERS[v].label, value: v })), get: () => s.weather, set: (v) => ((s.weather = v), apply()) },
        { type: 'choice', label: 'Reduced flashing', options: onOff, get: () => s.reducedFlashing, set: (v) => ((s.reducedFlashing = v), apply()) },
        { type: 'node', node: el('p.note', {}, 'Weather changes the picture and the sound, never the flight of the ball. Lightning appears only in a thunderstorm and never while a penalty is being taken.') },
        { type: 'choice', label: 'Adaptive resolution', options: onOff, get: () => s.dynamicResolution, set: (v) => ((s.dynamicResolution = v), apply()) },
        { type: 'choice', label: 'Shooting camera', options: [{ label: 'Behind taker', value: 'shooter' }, { label: 'Broadcast', value: 'broadcast' }], get: () => s.camera, set: (v) => ((s.camera = v), apply()) },
        { type: 'choice', label: 'Replays', options: onOff, get: () => s.replays, set: (v) => ((s.replays = v), apply()) },
        { type: 'heading', label: 'On screen' },
        hud('Aiming reticle', 'reticle'),
        hud('Accuracy ring', 'accuracy'),
        hud('Power bar', 'power'),
        hud('Timing ring and grade', 'timing'),
        hud('Scoreboard', 'scoreboard'),
        hud('Button hints', 'hints'),
        { type: 'heading', label: 'Assistance' },
        { type: 'slider', label: 'Aim assist', min: 0, max: 1, step: 0.1, get: () => s.assist, set: (v) => ((s.assist = v), apply()), format: (v) => (v < 0.05 ? 'Off' : `${Math.round(v * 100)}%`) },
        { type: 'heading', label: 'Sound' },
        vol('Master', 'master'),
        vol('Crowd', 'crowd'),
        vol('Effects', 'effects'),
        vol('Interface', 'interface'),
        { type: 'button', label: 'Credits', note: 'Recorded movement, bodies, typeface and code by others', run: () => screens.credits(g, here) },
      ],
    });
  },

  /** What others made. 100STYLE is CC BY 4.0, so its credit has to travel with the game. */
  credits(g: G, back: () => void): void {
    const p = (...t: string[]): Item => ({ type: 'node', node: el('p.note', {}, t.join(' ')) });
    g.menu.open({
      id: 'credits',
      title: 'Credits',
      wide: true,
      back,
      items: [
        { type: 'heading', label: 'Recorded movement' },
        p('100STYLE dataset by Ian Mason, Sebastian Starke and Taku Komura, zenodo.org/records/8127870, licensed under CC BY 4.0 (creativecommons.org/licenses/by/4.0). Takes were cut, averaged, mirrored and fitted to other bodies.'),
        p('The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. BVH conversion by Bruce Hahne.'),
        { type: 'heading', label: 'Bodies, skin and hair' },
        p('Built from the MakeHuman system assets, CC0.'),
        { type: 'heading', label: 'Typeface and code' },
        p('Archivo by Omnibus-Type, SIL Open Font License 1.1. three.js, MIT. Rapier by Dimforge, Apache License 2.0.'),
        p('Teams, players and sponsors are invented.'),
      ],
    });
  },

  controls(g: G, back: () => void): void {
    const c = g.settings.controls;
    const here = () => screens.controls(g, back);
    const apply = () => g.applySettings();
    const pct = (v: number) => v.toFixed(2);
    const keys = (n: 0 | 1): Item[] =>
      [...AXES, ...ACTIONS].map((a) => ({
        type: 'bind',
        label: ACTION_LABEL[a],
        get: () => keyGlyph(c.keys[n][a]),
        capture: (done) =>
          (g.devices.capture = (src, code) => {
            // Escape always cancels, so nobody can lock themselves out of the menus.
            if (src === 'key' && code !== 'Escape') c.keys[n][a] = code as string;
            apply();
            done();
          }),
      }));
    g.menu.open({
      id: 'controls',
      title: 'Controls',
      wide: true,
      back,
      items: [
        { type: 'button', label: 'Controller test', note: 'See every stick, trigger and button live', run: () => screens.controller(g, here) },
        { type: 'heading', label: 'Sticks' },
        { type: 'slider', label: 'Dead zone', min: 0, max: 0.4, step: 0.01, get: () => c.stick.deadZone, set: (v) => ((c.stick.deadZone = v), apply()), format: pct },
        { type: 'slider', label: 'Response curve', min: 1, max: 3, step: 0.1, get: () => c.stick.curve, set: (v) => ((c.stick.curve = v), apply()), format: pct },
        { type: 'slider', label: 'Sensitivity', min: 0.5, max: 1.5, step: 0.05, get: () => c.stick.sensitivity, set: (v) => ((c.stick.sensitivity = v), apply()), format: pct },
        { type: 'choice', label: 'Invert vertical aim', options: onOff, get: () => c.invertY, set: (v) => ((c.invertY = v), apply()) },
        { type: 'choice', label: 'Vibration', options: onOff, get: () => c.haptics, set: (v) => ((c.haptics = v), apply()) },
        { type: 'choice', label: 'Mouse aiming', options: onOff, get: () => c.mouse, set: (v) => ((c.mouse = v), apply()) },
        { type: 'heading', label: 'Controller buttons' },
        ...ACTIONS.map((a): Item => ({
          type: 'bind',
          label: ACTION_LABEL[a],
          get: () => PAD_GLYPH[c.pad[a]] ?? `Button ${c.pad[a]}`,
          capture: (done) =>
            (g.devices.capture = (src, code) => {
              if (src === 'pad') c.pad[a] = code as number;
              apply();
              done();
            }),
        })),
        { type: 'heading', label: 'Keyboard, player one' },
        ...keys(0),
        { type: 'heading', label: 'Keyboard, player two' },
        ...keys(1),
        { type: 'button', label: 'Restore defaults', run: () => (Object.assign(c, defaultControls()), apply(), here()) },
      ],
    });
  },

  controller(g: G, back: () => void): void {
    const node = el('div.padtest');
    const paint = () => {
      if (!node.isConnected && node.dataset.live) return;
      node.dataset.live = '1';
      const pads = g.devices.pads;
      if (!pads.length) node.replaceChildren(el('p.note', {}, 'No controller detected. Connect one by USB or Bluetooth and press any button: browsers only reveal a controller after it is used.'));
      else
        node.replaceChildren(
          ...pads.map((info) => {
            const p = navigator.getGamepads()[info.index];
            if (!p) return el('p', {}, 'Waiting for controller');
            const stick = (n: string, x: number, y: number) => el('figure', {}, el('div.stick', {}, el('i', { style: `left:${50 + x * 46}%;top:${50 + y * 46}%` }), el('u', { style: `width:${g.settings.controls.stick.deadZone * 92}%` })), el('figcaption', {}, `${n} ${x.toFixed(2)}, ${y.toFixed(2)}`));
            return el('div', {},
              el('p', {}, `${info.id} (${info.standard ? 'standard mapping' : 'non-standard mapping: buttons may need remapping'})`),
              el('div.sticks', {}, stick('Left', p.axes[0] ?? 0, p.axes[1] ?? 0), stick('Right', p.axes[2] ?? 0, p.axes[3] ?? 0)),
              el('div.btns', {}, ...p.buttons.map((b, i) => el('span', { class: b.pressed ? 'on' : '', style: `--v:${b.value}` }, PAD_GLYPH[i] ?? String(i)))),
            );
          }),
        );
      requestAnimationFrame(paint);
    };
    g.menu.open({ id: 'controller', title: 'Controller test', wide: true, back, items: [{ type: 'node', node }, { type: 'button', label: 'Test vibration', run: () => g.devices.rumble(0, 0.8, 0.8, 300) }] });
    paint();
  },

  pause(g: G): void {
    g.menu.open({
      id: 'pause',
      title: 'Paused',
      items: [
        { type: 'button', label: 'Resume', primary: true, run: () => g.resume() },
        { type: 'button', label: 'Settings', run: () => screens.settings(g, () => screens.pause(g)) },
        { type: 'button', label: 'Leave match', run: () => g.endMatch() },
      ],
      back: () => g.resume(),
    });
  },

  results(g: G): void {
    const m = g.match!;
    const w = m.shootout.winner!;
    const [a, b] = m.stats;
    const row = (n: string, x: string | number, y: string | number) => el('tr', {}, el('td', {}, String(x)), el('th', { scope: 'row' }, n), el('td', {}, String(y)));
    const pc = (x: number, y: number) => (y ? `${Math.round((x / y) * 100)}%` : '0%');
    const table = el('table.stats', {},
      el('thead', {}, el('tr', {}, el('th', {}, m.teams[0].short), el('td', {}), el('th', {}, m.teams[1].short))),
      el('tbody', {}, row('Goals', a.goals, b.goals), row('Penalties', a.shots, b.shots), row('Conversion', pc(a.goals, a.shots), pc(b.goals, b.shots)), row('On target', a.onTarget, b.onTarget), row('Saves', a.saves, b.saves), row('Hardest shot', `${Math.round(a.topKmh)} km/h`, `${Math.round(b.topKmh)} km/h`), row(m.options.shotTiming === 'ring' ? 'Perfect composure' : 'Perfect timing', a.excellent, b.excellent)),
    );
    g.menu.open({
      id: 'results',
      title: `${m.teams[w].name} win`,
      lead: `${m.shootout.score(0)} : ${m.shootout.score(1)} on penalties`,
      items: [{ type: 'node', node: table }, { type: 'button', label: 'Play again', primary: true, run: () => begin(g) }, { type: 'button', label: 'Main menu', run: () => g.endMatch() }],
    });
  },
};
