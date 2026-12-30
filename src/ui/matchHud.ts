import type { PerspectiveCamera } from 'three';
import { drawEmblem } from '../characters/kit';
import { PITCH } from '../football/config';
import type { Footballer } from '../football/footballer';
import type { FootballMatch } from '../football/match';
import type { FieldSettings } from '../core/settings';
import { MARKER } from '../rendering/squad';
import { el, fill } from './dom';

/** Overlay of the eleven-a-side match. Reads the match, never changes it. */
export class MatchHud {
  readonly root = el('div.mhud', { hidden: true });
  private readonly badges = [el('canvas', { width: 64, height: 64 }), el('canvas', { width: 64, height: 64 })];
  private readonly names = [el('b'), el('b')];
  private readonly score = [el('i'), el('i')];
  private readonly clock = el('time');
  private readonly half = el('small');
  private readonly cards = [0, 1].map((i) => {
    const bar = el('u');
    const power = el('u');
    const root = el(`div.who${i}.pcard` as 'div', {}, el('div.line', {}, el('em'), el('strong')), el('div.stam', { title: 'Stamina' }, bar), el('div.pow', { title: 'Power' }, power));
    return { root, bar, power, num: root.querySelector('em')!, name: root.querySelector('strong')! };
  });
  private readonly radar = el('canvas.radar', { width: 420, height: 272, 'aria-label': 'Radar' });
  private readonly notice = el('div.notice', { role: 'status', 'aria-live': 'polite' });
  private readonly hints = el('div.hints');
  private readonly side = el('div.sheet');
  private noticeT = 0;
  private drawn = -1;
  private hintKey = '';

  constructor() {
    const board = el('div.mboard', {}, el('span.t0', {}, this.badges[0], this.names[0]), el('span.sc', {}, this.score[0], el('s', {}, '–'), this.score[1]), el('span.t1', {}, this.names[1], this.badges[1]), el('span.ck', {}, this.clock, this.half));
    this.root.append(board, el('div.rep', {}, 'Replay'), this.notice, this.side, this.cards[0]!.root, this.cards[1]!.root, this.radar, this.hints);
  }

  setMatch(m: FootballMatch): void {
    this.root.hidden = false;
    this.root.classList.toggle('drill', m.options.drill !== 'none');
    m.options.clubs.forEach((c, i) => {
      this.names[i]!.textContent = c.short;
      this.names[i]!.title = c.name;
      const g = this.badges[i]!.getContext('2d')!;
      g.clearRect(0, 0, 64, 64);
      drawEmblem(g, c, 32, 32, 60);
      this.root.style.setProperty(i ? '--b' : '--a', c.kit.primary);
    });
    this.notice.classList.remove('on');
    this.sheet(null);
    this.drawn = -1;
  }
  /** What is on show besides the score: everything, a film shot, a replay, or a penalty with its own overlay. */
  film(kind: '' | 'film' | 'replay' | 'spot'): void {
    if (this.root.dataset.film !== kind) this.root.dataset.film = kind;
    if (kind === 'spot') this.notice.classList.remove('on'), this.setHints('');
  }
  hide(): void {
    this.root.hidden = true;
  }

  say(title: string, detail = '', seconds = 2.6, tone = ''): void {
    this.notice.className = `notice on ${tone}`;
    fill(this.notice, el('strong', {}, title), detail ? el('span', {}, detail) : null);
    this.noticeT = seconds;
  }
  sheet(node: HTMLElement | null): void {
    fill(this.side, node);
    this.side.classList.toggle('on', !!node);
  }
  setHints(text: string): void {
    if (text === this.hintKey) return;
    this.hintKey = text;
    // "glyph words|glyph words": underscores keep multi-word glyphs together.
    fill(this.hints, ...(text ? text.split('|').map((h) => {
      const i = h.indexOf(' ');
      return el('span', {}, el('kbd', {}, h.slice(0, i).replaceAll('_', ' ')), h.slice(i + 1));
    }) : []));
  }

  update(dt: number, m: FootballMatch, s: FieldSettings, camera: PerspectiveCamera): void {
    if (this.noticeT > 0 && (this.noticeT -= dt) <= 0) this.notice.classList.remove('on');
    const c = m.clock;
    const text = (n: Element, v: string) => n.textContent !== v && (n.textContent = v);
    text(this.clock, c.text);
    text(this.half, m.state === 'HALFTIME' ? 'HT' : m.state === 'FULLTIME' || m.state === 'MATCH_STATISTICS' ? 'FT' : c.added > 0 ? `+${Math.ceil((c.added * 30) / 60)}` : c.half === 1 ? '1st' : '2nd');
    m.stats.forEach((q, i) => text(this.score[i]!, String(q.goals)));
    // Player one, or whoever is on the ball, bottom left. Player two bottom right.
    const h0 = m.humans[0];
    const h1 = m.humans[1];
    const b = m.ball;
    const other = h0 ? (1 - h0.team) as 0 | 1 : 1;
    const left: Footballer | null = h0?.player ?? (m.carrier?.team === 0 ? m.carrier : m.nearest(0, b.x, b.z));
    const right: Footballer | null = h1?.player ?? (m.carrier?.team === other ? m.carrier : m.nearest(other, b.x, b.z));
    ([[left, h0], [right, h1]] as const).forEach(([p, h], i) => {
      const k = this.cards[i]!;
      // The other side's card is only worth its place when a second person plays.
      k.root.hidden = !p || (i === 1 && !h1);
      if (!p) return;
      text(k.num, String(p.info.number));
      text(k.name, p.info.name);
      k.bar.style.transform = `scaleX(${p.stamina.toFixed(3)})`;
      k.power.style.transform = `scaleX(${(h?.power ?? 0).toFixed(3)})`;
      k.root.classList.toggle('charging', (h?.power ?? 0) > 0.01);
      k.root.classList.toggle('tired', p.stamina < 0.35);
      k.root.style.setProperty('--m', h ? MARKER[i]! : 'rgb(238 242 238 / .5)');
    });
    this.radar.hidden = !s.radar;
    if (s.radar && Math.abs(m.time - this.drawn) > 1 / 20) {
      this.drawn = m.time;
      this.radar.style.opacity = String(s.radarOpacity);
      this.radar.style.setProperty('--k', String(s.radarSize));
      this.paint(m, camera);
    }
  }

  /** Seen as the camera sees it: the touchline nearest the camera at the bottom. */
  private paint(m: FootballMatch, camera: PerspectiveCamera): void {
    const g = this.radar.getContext('2d')!;
    const W = 420;
    const H = 272;
    const X = (z: number) => W - 6 - (z / PITCH.length) * (W - 12);
    const Y = (x: number) => H / 2 + (x / PITCH.halfWidth) * (H / 2 - 6);
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(6,18,14,.34)';
    g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(238,242,238,.5)';
    g.lineWidth = 2;
    g.strokeRect(6, 6, W - 12, H - 12);
    g.beginPath();
    g.moveTo(W / 2, 6);
    g.lineTo(W / 2, H - 6);
    g.stroke();
    g.beginPath();
    g.arc(W / 2, H / 2, 36, 0, 7);
    g.stroke();
    for (const z of [0, PITCH.length]) {
      const w = (PITCH.boxDepth / PITCH.length) * (W - 12);
      g.strokeRect(z ? 6 : W - 6 - w, Y(-PITCH.boxHalf), w, Y(PITCH.boxHalf) - Y(-PITCH.boxHalf));
    }
    void camera;
    for (const p of m.all) {
      if (p.out) continue;
      const human = m.humans.findIndex((h) => h?.player === p);
      g.beginPath();
      g.arc(X(p.z), Y(p.x), human >= 0 ? 10 : 7.5, 0, 7);
      g.fillStyle = p.team ? '#4f7bff' : '#19b765';
      g.fill();
      g.lineWidth = human >= 0 ? 4 : 2;
      g.strokeStyle = human >= 0 ? MARKER[human]! : '#ffffff';
      g.stroke();
    }
    g.beginPath();
    g.arc(X(m.ball.z), Y(m.ball.x), 5.5, 0, 7);
    g.fillStyle = '#ffd93b';
    g.fill();
  }
}

const pc = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '0%');
/** The comparison table shown at half-time and full time. */
export function statsTable(m: FootballMatch, short = false): HTMLElement {
  const [a, b] = m.stats;
  const held = a.possession + b.possession || 1;
  const row = (n: string, x: string | number, y: string | number) => el('tr', {}, el('td', {}, String(x)), el('th', { scope: 'row' }, n), el('td', {}, String(y)));
  const rows = [
    row('Possession', pc(a.possession, held), pc(b.possession, held)),
    row('Shots', a.shots, b.shots),
    row('On target', a.onTarget, b.onTarget),
    row('Passes completed', `${a.completed}/${a.passes}`, `${b.completed}/${b.passes}`),
    row('Tackles won', a.tackles, b.tackles),
    row('Saves', a.saves, b.saves),
    row('Corners', a.corners, b.corners),
    row('Fouls', a.fouls, b.fouls),
  ];
  if (!short) rows.splice(3, 0, row('Off target', a.offTarget, b.offTarget), row('Blocked', a.blocked, b.blocked)), rows.push(row('Pass accuracy', pc(a.completed, a.passes), pc(b.completed, b.passes)), row('Interceptions', a.interceptions, b.interceptions), row('Dribbles', a.dribbles, b.dribbles), row('Offsides', a.offsides, b.offsides), row('Yellow cards', a.yellows, b.yellows), row('Red cards', a.reds, b.reds));
  return el('table.stats', {}, el('thead', {}, el('tr', {}, el('th', {}, m.options.clubs[0].short), el('td', {}), el('th', {}, m.options.clubs[1].short))), el('tbody', {}, ...rows));
}
export function goalList(m: FootballMatch): HTMLElement | null {
  if (!m.goals.length) return null;
  return el('ul.goals', {}, ...m.goals.map((g) => el(`li.t${g.team}` as 'li', {}, el('b', {}, g.time), ` ${g.scorer.info.name}${g.own ? ' (own goal)' : ''}`, g.assist ? el('small', {}, ` from ${g.assist.info.name}`) : null)));
}
export function ratings(m: FootballMatch): HTMLElement {
  const list = (t: 0 | 1) =>
    el('ol', {}, ...[...m.teams[t]].sort((a, b) => m.rating(b) - m.rating(a)).map((p) => {
      const g = p.tally.goals ? ` ${p.tally.goals} goal${p.tally.goals > 1 ? 's' : ''}` : '';
      const a = p.tally.assists ? ` ${p.tally.assists} assist${p.tally.assists > 1 ? 's' : ''}` : '';
      return el('li', {}, el('span', {}, p.info.name, g || a ? el('small', {}, g + a) : null), el('b', {}, m.rating(p).toFixed(1)));
    }));
  return el('div.ratings', {}, list(0), list(1));
}
