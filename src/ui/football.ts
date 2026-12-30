import { DEFAULT_FOOTBALL_KEYS, DEFAULT_FOOTBALL_PAD, FOOTBALL_AXES, FOOTBALL_BUTTONS, FOOTBALL_LABEL, keyGlyph, PAD_GLYPH } from '../controls/bindings';
import { VIEW_LABEL, VIEWS } from '../cameras/broadcast';
import { ATTACKING, DEFENDING, LEVELS, MENTALITY, TACTICS, type Level } from '../football/config';
import type { Side } from '../football/footballer';
import { FORMATION_NAMES, type FormationName } from '../football/formations';
import { defaultFootball, type Drill, type FootballMatch, type FootballOptions } from '../football/match';
import { CLUBS } from '../football/squads';
import type { Game } from '../game';
import type { KickOff } from '../kickoff';
import { el } from './dom';
import { Landscape } from './landscape';
import { goalList, ratings, statsTable } from './matchHud';
import type { Item } from './menu';
import { screens } from './screens';
import { isTouch } from './touch';

type G = Game;
type Who = 'cpu' | 'local' | 'watch';
const WHO: Record<Who, [string, string]> = {
  cpu: ['Player v computer', 'One controller, keyboard or touch'],
  local: ['Player v player', 'Shared screen, two controllers or one and the keyboard'],
  watch: ['Computer v computer', 'Sit back and watch'],
};
const form = { who: 'cpu' as Who, side: 0 as Side, formations: ['4-3-3', '4-3-3'] as [FormationName, FormationName], level: 'amateur' as Level, added: 0, first: 'toss' as 'toss' | 'home' | 'away' };
const seed = () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 1) >>> 0;
const onOff = [{ label: 'On', value: true }, { label: 'Off', value: false }] as const;
let last: FootballOptions | null = null;

function options(g: G): FootballOptions {
  const n = seed();
  const other = (1 - form.side) as Side;
  return defaultFootball({
    players: form.who === 'watch' ? [null, null] : form.who === 'local' ? [form.side, other] : [form.side, null],
    formations: [...form.formations],
    level: form.level,
    seed: n,
    first: form.first === 'toss' ? ((n & 1) as Side) : form.first === 'home' ? 0 : 1,
    addedTime: form.added,
    passHelp: g.settings.field.passHelp,
    buffer: g.settings.field.buffer,
    intro: true,
    replays: g.settings.replays,
    shotTiming: g.settings.shotTiming,
    assist: g.settings.assist,
  });
}
const start = (g: G, o: FootballOptions) => {
  last = o;
  void g.startFootball(o);
};

const formationItem = (label: string, get: () => FormationName, set: (f: FormationName) => void): Item => ({ type: 'choice', label, options: FORMATION_NAMES.map((f) => ({ label: f, value: f })), get, set });

export const football = {
  tacticName: (m: FootballMatch, t: Side) => `${TACTICS[m.tactic[t]].label}, ${MENTALITY[m.mentality[t]].toLowerCase()}`,

  kickOff(g: G): void {
    g.menu.open({
      id: 'kickoff',
      title: 'Kick Off',
      lead: 'Eleven against eleven, two halves of ninety seconds.',
      back: () => screens.main(g),
      items: (Object.keys(WHO) as Who[]).map((w, i): Item => ({ type: 'button', label: WHO[w][0], note: WHO[w][1], primary: i === 0, run: () => ((form.who = w), football.setup(g)) })),
    });
  },

  versus(g: G): void {
    form.who = 'local';
    football.setup(g);
  },

  setup(g: G): void {
    const local = form.who === 'local';
    const s = g.settings;
    const items: Item[] = [{ type: 'button', label: 'Kick off', primary: true, run: () => start(g, options(g)) }, { type: 'heading', label: 'Teams' }];
    if (form.who !== 'watch') items.push({ type: 'choice', label: local ? 'Player one' : 'Your team', options: CLUBS.map((c, i) => ({ label: c.name, value: i })), get: () => form.side, set: (v) => (form.side = v) });
    CLUBS.forEach((c, i) => items.push(formationItem(`${c.name} formation`, () => form.formations[i]!, (f) => (form.formations[i] = f))));
    items.push({ type: 'heading', label: 'Match' });
    if (!local) items.push({ type: 'choice', label: 'Difficulty', options: (Object.keys(LEVELS) as Level[]).map((k) => ({ label: LEVELS[k].label, value: k })), get: () => form.level, set: (v) => (form.level = v) });
    items.push(
      { type: 'choice', label: 'Added time', options: [{ label: 'None', value: 0 }, { label: 'Up to 3 minutes', value: 6 }], get: () => form.added, set: (v) => (form.added = v) },
      { type: 'choice', label: 'First kick-off', options: [{ label: 'Coin toss', value: 'toss' }, { label: CLUBS[0].name, value: 'home' }, { label: CLUBS[1].name, value: 'away' }], get: () => form.first, set: (v) => (form.first = v) },
      { type: 'choice', label: 'Passing help', options: [{ label: 'Assisted', value: 'assisted' }, { label: 'Semi', value: 'semi' }, { label: 'Manual', value: 'manual' }], get: () => s.field.passHelp, set: (v) => ((s.field.passHelp = v), g.applySettings()) },
      { type: 'choice', label: 'Camera', options: VIEWS.map((v) => ({ label: VIEW_LABEL[v], value: v })), get: () => s.field.view, set: (v) => ((s.field.view = v), g.applySettings()) },
    );
    if (local) {
      const pads = () => g.devices.pads.length;
      items.push(
        { type: 'heading', label: 'Controllers' },
        { type: 'choice', label: 'First controller', options: [{ label: 'Player one', value: false }, { label: 'Player two', value: true }], get: () => s.controls.swapPads, set: (v) => ((s.controls.swapPads = v), g.applySettings()) },
        { type: 'node', node: el('p.note', {}, pads() >= 2 ? 'Two controllers connected.' : pads() === 1 ? 'One controller connected: the other player uses the keyboard.' : 'No controller seen yet. Press a button on one, or share the keyboard: player one WASD and J K L I, player two arrows and the number pad.') },
      );
    }
    g.menu.open({ id: 'setup', title: WHO[form.who][0], lead: local ? 'Player one has the green marker, player two the blue.' : undefined, wide: true, items, back: () => football.kickOff(g) });
  },

  training(g: G): void {
    const drill = (label: string, note: string, d: Drill): Item => ({ type: 'button', label, note, run: () => start(g, { ...options(g), players: [form.side, null], drill: d, intro: false, replays: false, level: form.level }) });
    g.menu.open({
      id: 'training',
      title: 'Training',
      lead: 'No clock, no score.',
      back: () => screens.main(g),
      items: [
        { ...drill('Free movement', 'Run, dribble and try the skill moves', 'free'), primary: true } as Item,
        drill('Passing', 'Keep the ball among your team-mates', 'passing'),
        drill('Shooting', 'Chances from changing positions against a goalkeeper', 'shooting'),
        drill('Free kicks', 'Over, round or under the wall', 'freeKicks'),
        drill('Corners', 'Deliveries from both sides against a full defence', 'corners'),
        { type: 'button', label: 'Penalty practice', note: 'Endless penalties', run: () => screens.penalties(g, 'practice') },
        { type: 'button', label: 'Goalkeeper practice', note: 'You only save', run: () => screens.penalties(g, 'keeper') },
      ],
    });
  },

  pause(g: G, k: KickOff): void {
    const drill = k.match.options.drill !== 'none';
    const team = k.match.humans[0]?.team ?? null;
    g.menu.open({
      id: 'pause',
      title: 'Paused',
      lead: drill ? undefined : `${k.match.options.clubs[0].name} ${k.match.stats[0].goals} : ${k.match.stats[1].goals} ${k.match.options.clubs[1].name}, ${k.match.clock.text}`,
      items: [
        { type: 'button', label: 'Resume', primary: true, run: () => g.resume() },
        ...(drill || team === null ? [] : [{ type: 'button', label: 'Team management', note: 'Tactics, formation, substitutions', run: () => football.manage(g, k, team) } as Item]),
        ...(drill ? [] : [{ type: 'button', label: 'Match statistics', run: () => football.stats(g, k) } as Item]),
        ...(k.match.humans[1] ? [{ type: 'button', label: 'Player two: team management', run: () => football.manage(g, k, k.match.humans[1]!.team) } as Item] : []),
        { type: 'button', label: 'Settings', run: () => screens.settings(g, () => football.pause(g, k)) },
        ...(Landscape.supported ? [{ type: 'button', label: 'Full screen', run: () => (document.fullscreenElement ? void document.exitFullscreen() : void g.landscape.enter()) } as Item] : []),
        { type: 'button', label: drill ? 'Leave training' : 'Leave match', run: () => g.endFootball() },
      ],
      back: () => g.resume(),
    });
  },

  stats(g: G, k: KickOff): void {
    g.menu.open({ id: 'mstats', title: 'Statistics', wide: true, back: () => football.pause(g, k), items: [{ type: 'node', node: el('div', {}, goalList(k.match), statsTable(k.match), ratings(k.match)) }] });
  },

  manage(g: G, k: KickOff, team: Side): void {
    const m = k.match;
    const change = () => m.events.emit('tactic', { team });
    const bench = m.bench[team];
    const waiting = k.pending.filter((p) => p.team === team);
    const items: Item[] = [
      { type: 'choice', label: 'Tactic', options: [...new Set([...ATTACKING, ...DEFENDING])].map((t) => ({ label: TACTICS[t].label, value: t })), get: () => m.tactic[team], set: (v) => ((m.tactic[team] = v), change()) },
      { type: 'choice', label: 'Mentality', options: MENTALITY.map((l, i) => ({ label: l, value: i })), get: () => m.mentality[team], set: (v) => ((m.mentality[team] = v), change()) },
      formationItem('Formation', () => m.formations[team], (f) => m.setFormation(team, f)),
      { type: 'heading', label: `Substitutions: ${m.subsLeft[team] - waiting.length} left` },
      ...m.teams[team].map((p, i): Item => {
        const w = waiting.find((x) => x.index === i);
        const fits = bench.map((q, b) => ({ q, b })).filter(({ q, b }) => (q.role === 'GK') === p.keeper && !waiting.some((x) => x.bench === b && x !== w));
        return {
          type: 'choice',
          label: `${p.info.number} ${p.info.name}`,
          note: p.out ? 'Sent off' : `${p.info.role}, ${Math.round(p.stamina * 100)}% stamina${p.cards ? ', booked' : ''}`,
          options: [{ label: 'Stays on', value: -1 }, ...(p.out || (!w && m.subsLeft[team] - waiting.length <= 0) ? [] : fits.map(({ q, b }) => ({ label: `${q.number} ${q.name} (${q.role})`, value: b })))],
          get: () => k.pending.find((x) => x.team === team && x.index === i)?.bench ?? -1,
          set: (v: number) => {
            const at = k.pending.findIndex((x) => x.team === team && x.index === i);
            if (at >= 0) k.pending.splice(at, 1);
            if (v >= 0) k.pending.push({ team, index: i, bench: v });
          },
        };
      }),
      { type: 'node', node: el('p.note', {}, 'Substitutes come on when the ball is next out of play.') },
    ];
    g.menu.open({ id: 'manage', title: m.options.clubs[team].name, wide: true, items, back: () => football.pause(g, k) });
  },

  results(g: G, k: KickOff): void {
    const m = k.match;
    const [a, b] = [m.stats[0].goals, m.stats[1].goals];
    const [x, y] = m.options.clubs;
    const h = m.humans[0];
    const best = m.all.reduce((p, q) => (m.rating(q) > m.rating(p) ? q : p));
    g.menu.open({
      id: 'results',
      title: a === b ? 'A draw' : `${(a > b ? x : y).name} win`,
      lead: `${x.name} ${a} : ${b} ${y.name}. Player of the match: ${best.info.name}, ${m.rating(best).toFixed(1)}.`,
      wide: true,
      items: [
        ...(a === b ? [{ type: 'button', label: 'Penalty shootout', note: 'Settle it from the spot', primary: true, run: () => g.shootoutFrom(m) } as Item] : []),
        { type: 'button', label: 'Rematch', primary: a !== b, run: () => start(g, { ...(last ?? m.options), seed: seed(), first: (1 - m.options.first) as Side }) },
        { type: 'button', label: h ? 'Change settings' : 'New match', run: () => (g.endFootball(), football.setup(g)) },
        { type: 'button', label: 'Main menu', run: () => g.endFootball() },
        { type: 'node', node: el('div', {}, goalList(m), statsTable(m), ratings(m)) },
      ],
    });
  },

  /** The controls on the glass. */
  touch(g: G, here: () => void): Item[] {
    const t = g.settings.field.touch;
    const apply = () => g.applySettings();
    const share = (v: number) => `${Math.round(v * 100)}%`;
    return [
      { type: 'heading', label: 'Touch controls of the match' },
      { type: 'button', label: 'Arrange the buttons', note: 'Drag every control to where it suits you', run: () => g.arrangeTouch(here) },
      { type: 'choice', label: 'Joystick', options: [{ label: 'Under the thumb', value: 'floating' }, { label: 'Fixed', value: 'fixed' }], get: () => t.stick, set: (v) => ((t.stick = v), apply()) },
      { type: 'slider', label: 'Size', min: 0.75, max: 1.4, step: 0.05, get: () => t.size, set: (v) => ((t.size = v), apply()), format: share },
      { type: 'slider', label: 'Opacity', min: 0.2, max: 1, step: 0.05, get: () => t.opacity, set: (v) => ((t.opacity = v), apply()), format: share },
      { type: 'slider', label: 'Joystick dead zone', min: 0, max: 0.35, step: 0.01, get: () => t.deadZone, set: (v) => ((t.deadZone = v), apply()), format: share },
      { type: 'node', node: el('p.note', {}, 'Tap Sprint for a skill move, slide the finger for its direction. Pass: slide up for a lob or cross, down to drive it. Shoot: up chips, sideways bends it, down hits it hard. Through: up lofts it. Without the ball: tap Sprint to tackle, hold Switch to jockey, slide up on Press to send the goalkeeper out.') },
    ];
  },

  /** Part of the settings page. */
  settings(g: G, here: () => void): Item[] {
    const f = g.settings.field;
    const apply = () => g.applySettings();
    const share = (v: number) => `${Math.round(v * 100)}%`;
    return [
      { type: 'heading', label: 'Match' },
      { type: 'choice', label: 'Match camera', options: VIEWS.map((v) => ({ label: VIEW_LABEL[v], value: v })), get: () => f.view, set: (v) => ((f.view = v), apply()) },
      { type: 'slider', label: 'Camera zoom', min: 0.8, max: 1.15, step: 0.05, get: () => f.zoom, set: (v) => ((f.zoom = v), apply()), format: (v) => (v < 0.99 ? 'Closer ' : v > 1.01 ? 'Wider ' : '') + share(v) },
      { type: 'slider', label: 'Camera height', min: 0.9, max: 1.35, step: 0.05, get: () => f.height, set: (v) => ((f.height = v), apply()), format: share },
      { type: 'choice', label: 'Passing help', options: [{ label: 'Assisted', value: 'assisted' }, { label: 'Semi', value: 'semi' }, { label: 'Manual', value: 'manual' }], get: () => f.passHelp, set: (v) => ((f.passHelp = v), g.kick && (g.kick.match.options.passHelp = v), apply()) },
      { type: 'slider', label: 'Early presses', note: 'How long a pass or shot pressed just before the ball arrives is remembered', min: 0.08, max: 0.15, step: 0.01, get: () => f.buffer, set: (v) => ((f.buffer = v), g.kick && (g.kick.match.options.buffer = v), apply()), format: (v) => `${Math.round(v * 1000)} ms` },
      { type: 'choice', label: 'Interface', note: 'Controller hides the touch buttons and keeps the picture free, for a television', options: [{ label: 'Automatic', value: 'auto' }, { label: 'Touch', value: 'touch' }, { label: 'Controller', value: 'pad' }], get: () => f.interface, set: (v) => ((f.interface = v), apply()) },
      { type: 'choice', label: 'Radar', options: onOff, get: () => f.radar, set: (v) => ((f.radar = v), apply()) },
      { type: 'slider', label: 'Radar size', min: 0.6, max: 1.5, step: 0.1, get: () => f.radarSize, set: (v) => ((f.radarSize = v), apply()), format: share },
      { type: 'slider', label: 'Radar opacity', min: 0.2, max: 1, step: 0.05, get: () => f.radarOpacity, set: (v) => ((f.radarOpacity = v), apply()), format: share },
      { type: 'choice', label: 'Mark next player', options: onOff, get: () => f.nextMarker, set: (v) => ((f.nextMarker = v), apply()) },
      ...(isTouch() || f.interface === 'touch' ? football.touch(g, here) : []),
    ];
  },

  controls(g: G, back: () => void): void {
    const c = g.settings.controls;
    const apply = () => g.applySettings();
    const keys = (n: 0 | 1): Item[] =>
      [...FOOTBALL_AXES, ...FOOTBALL_BUTTONS].map((a) => ({
        type: 'bind',
        label: FOOTBALL_LABEL[a],
        get: () => keyGlyph(c.footballKeys[n][a]),
        capture: (done) =>
          (g.devices.capture = (src, code) => {
            if (src === 'key' && code !== 'Escape') c.footballKeys[n][a] = code as string;
            apply();
            done();
          }),
      }));
    g.menu.open({
      id: 'controls',
      title: 'Match controls',
      wide: true,
      back,
      items: [
        { type: 'node', node: el('p.note', {}, 'Combinations while attacking: R1 + shoot finesse, L1 + shoot chip, L1 + R1 + shoot power shot, R1 + pass driven, L1 + pass and move, L1 + through lofted, R1 + through precise, L1 + lob high cross, R1 + lob driven cross, lob twice low cross. Shoot then pass is a fake shot. L2 + R2 while defending jockeys faster.') },
        { type: 'heading', label: 'Controller' },
        ...FOOTBALL_BUTTONS.map((a): Item => ({
          type: 'bind',
          label: FOOTBALL_LABEL[a],
          get: () => PAD_GLYPH[c.footballPad[a]] ?? `Button ${c.footballPad[a]}`,
          capture: (done) =>
            (g.devices.capture = (src, code) => {
              if (src === 'pad') c.footballPad[a] = code as number;
              apply();
              done();
            }),
        })),
        { type: 'heading', label: 'Keyboard, player one' },
        ...keys(0),
        { type: 'heading', label: 'Keyboard, player two' },
        ...keys(1),
        { type: 'button', label: 'Restore defaults', run: () => ((c.footballPad = { ...DEFAULT_FOOTBALL_PAD }), (c.footballKeys = [{ ...DEFAULT_FOOTBALL_KEYS[0] }, { ...DEFAULT_FOOTBALL_KEYS[1] }]), apply(), football.controls(g, back)) },
      ],
    });
  },
};
