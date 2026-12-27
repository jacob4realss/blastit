import { type PerspectiveCamera, Vector3 } from 'three';
import { SHOT } from '../core/config';
import type { HudToggles } from '../core/settings';
import type { Match } from '../gameplay/match';
import type { Penalty, PenaltyResult } from '../gameplay/penalty';
import { calculateColor, type Capture, type ComposureGrade } from '../gameplay/composureRing';
import { SHOT_LABEL, classifyShot, type TimingGrade } from '../gameplay/shotModel';
import type { KickOutcome } from '../gameplay/shootout';
import { el, fill } from './dom';

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag: string, a: Record<string, string>) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(a)) n.setAttribute(k, v);
  return n;
};
const HEADLINE: Record<KickOutcome, string> = { goal: 'Goal', saved: 'Saved', woodwork: 'Off the frame', missed: 'Off target' };
const TIMING_TEXT: Record<TimingGrade | 'late', string> = { none: '', excellent: 'Perfect timing', good: 'Good timing', poor: 'Poor timing', mistimed: 'Mistimed', late: 'Too late, no effect' };

const COMPOSURE_TEXT: Record<ComposureGrade, string> = { perfect: 'Perfect composure', good: 'Good composure', fair: 'Steady', loose: 'Hurried', poor: 'Unsettled' };

export interface HudView {
  role: 'shooter' | 'keeper' | 'watch';
  toggles: HudToggles;
  reticle: boolean;
  finesse: boolean;
  chip: boolean;
}

/** In-match overlay. Reads the match, never changes it. */
export class Hud {
  readonly root = el('div.hud');
  private readonly names = [el('b'), el('b')];
  private readonly pips = [el('span.pips'), el('span.pips')];
  private readonly score = [el('i'), el('i')];
  private readonly phase = el('div.phase');
  private readonly board: HTMLElement;
  private readonly banner = el('div.banner', { role: 'status', 'aria-live': 'polite' });
  private readonly chip = el('div.chip');
  private readonly hints = el('div.hints');
  private readonly tip = el('div.tip', {}, 'Press shoot when the ring is green.');
  private readonly card = el('div.card');
  private readonly replay = el('div.replaybar');
  private readonly meter: HTMLElement;
  private readonly fill = el('div.fill');
  private readonly kind = el('div.kind');
  private readonly aim = s('svg', { class: 'aim' }) as SVGSVGElement;
  private readonly ring = s('ellipse', { class: 'spread' });
  private readonly mark = s('path', { class: 'mark', d: 'M0-9 2.2-2.2 9 0 2.2 2.2 0 9-2.2 2.2-9 0-2.2-2.2Z' });
  private readonly beat = s('circle', { class: 'beat' });
  private chipTimer = 0;
  private hintText = '';
  private bannerKey = '';

  constructor() {
    this.board = el('div.board', {}, el('div.team.a', {}, this.names[0], this.pips[0], this.score[0]), el('div.team.b', {}, this.score[1], this.pips[1], this.names[1]), this.phase);
    this.meter = el('div.meter', {}, this.kind, el('div.track', {}, this.fill, el('span', { style: 'left:25%' }), el('span', { style: 'left:50%' }), el('span', { style: 'left:75%' })));
    this.aim.append(this.ring, this.beat, this.mark);
    this.root.append(this.aim as unknown as Node, this.board, this.card, this.banner, this.chip, this.meter, this.replay, this.tip, this.hints);
  }

  setMatch(m: Match): void {
    m.teams.forEach((t, i) => {
      this.names[i]!.textContent = t.short;
      this.names[i]!.title = t.name;
      this.board.style.setProperty(i ? '--b' : '--a', t.kit.accent);
    });
    this.board.classList.toggle('practice', m.options.mode === 'practice');
    this.clear();
    this.refreshScore(m);
  }

  refreshScore(m: Match, pending: KickOutcome | null = null): void {
    if (m.options.mode === 'practice') {
      const st = m.stats[m.options.home];
      this.phase.textContent = `Practice  ${st.goals} / ${st.shots}`;
      return;
    }
    const kicks = [...m.shootout.kicks];
    if (pending) kicks.push({ team: m.kickingTeam, taker: 0, outcome: pending });
    for (const t of [0, 1] as const) {
      const mine = kicks.filter((k) => k.team === t);
      this.score[t]!.textContent = String(mine.filter((k) => k.outcome === 'goal').length);
      // Sudden death shows a fresh window of pips instead of an ever longer row.
      const n = m.shootout.regulation || 5;
      const start = mine.length > n ? Math.floor((mine.length - 1) / n) * n : 0;
      this.pips[t]!.replaceChildren(
        ...Array.from({ length: n }, (_, i) => {
          const k = mine[start + i];
          const live = !k && t === m.kickingTeam && start + i === mine.length && !pending;
          return el('u', { class: k ? (k.outcome === 'goal' ? 'yes' : 'no') : live ? 'now' : '', title: k ? HEADLINE[k.outcome] : 'Not taken yet' });
        }),
      );
    }
    const beyond = m.shootout.suddenDeath || m.shootout.kicks.length > m.shootout.regulation * 2;
    this.phase.textContent = beyond ? 'Sudden death' : `Round ${Math.min(m.shootout.round, m.shootout.rounds)} of ${m.shootout.rounds}`;
  }

  showTaker(m: Match, choose: string | null): void {
    const p = m.taker;
    const bar = (n: string, v: number) => el('div.attr', {}, el('span', {}, n), el('div', {}, el('i', { style: `width:${Math.round(v * 100)}%` })), el('b', {}, String(Math.round(v * 99))));
    fill(this.card,

      el('div.num', {}, String(p.number)),
      el('div.who', {}, el('small', {}, `${m.teams[m.kickingTeam].name}, ${p.foot === 'R' ? 'right' : 'left'} foot`), el('h2', {}, p.name)),
      el('div.attrs', {}, bar('Penalties', p.penalty), bar('Accuracy', p.accuracy), bar('Power', p.power), bar('Composure', p.composure), bar('Disguise', p.deception)),
      choose ? el('p', {}, choose) : null,
    );
    this.card.style.setProperty('--team', m.teams[m.kickingTeam].kit.accent);
    this.card.classList.add('on');
  }
  hideTaker(): void {
    this.card.classList.remove('on');
  }

  announce(title: string, detail = '', tone = '', key = title): void {
    if (key === this.bannerKey) return;
    this.bannerKey = key;
    this.banner.className = `banner on ${tone}`;
    fill(this.banner, el('strong', {}, title), detail ? el('span', {}, detail) : null);
  }
  quiet(): void {
    this.bannerKey = '';
    this.banner.classList.remove('on');
  }

  result(r: PenaltyResult): void {
    const bits = [`${Math.round(r.kmh)} km/h`, SHOT_LABEL[r.shot.type]];
    if (r.timing !== 'none') bits.push(TIMING_TEXT[r.timing]);
    if (r.composure) bits.push(COMPOSURE_TEXT[r.composure.grade]);
    if (r.save) bits.push(saveText(r.save));
    this.announce(r.outcome === 'saved' && r.caught ? 'Caught' : HEADLINE[r.outcome], bits.join('  /  '), r.outcome === 'goal' ? 'good' : 'bad', `r${performance.now()}`);
  }

  timing(grade: TimingGrade | 'late', error: number): void {
    const ms = Math.round(Math.abs(error) * 1000);
    this.chip.className = `chip on ${grade}`;
    fill(this.chip, el('b', {}, TIMING_TEXT[grade]), grade === 'late' ? null : el('span', {}, ms < 4 ? 'exact' : `${ms} ms ${error < 0 ? 'early' : 'late'}`));
    this.chipTimer = 1.6;
  }

  composure(c: Capture): void {
    this.chip.className = 'chip on';
    fill(this.chip, el('b', { style: `color:rgb(${calculateColor(c.size).map((v) => Math.round(v * 255)).join(' ')})` }, COMPOSURE_TEXT[c.grade]));
    this.chipTimer = 1.1;
  }

  setHints(html: string): void {
    if (html === this.hintText) return;
    this.hintText = html;
    this.hints.replaceChildren(...html.split('|').filter(Boolean).map((h) => {
      const [k, ...t] = h.trim().split(' ');
      return el('span', {}, el('kbd', {}, k!.replaceAll('_', ' ')), t.join(' '));
    }));
  }

  showReplay(text: string | null): void {
    this.replay.classList.toggle('on', text !== null);
    if (text !== null && this.replay.textContent !== `Replay${text}`) this.replay.replaceChildren(el('b', {}, 'Replay'), el('span', {}, text));
  }

  clear(): void {
    this.quiet();
    this.hideTaker();
    this.showReplay(null);
    this.chip.classList.remove('on');
  }

  update(dt: number, p: Penalty | null, v: HudView, cam: PerspectiveCamera, w: number, h: number): void {
    this.board.hidden = !v.toggles.scoreboard;
    this.hints.hidden = !v.toggles.hints;
    if (this.chipTimer > 0 && (this.chipTimer -= dt) <= 0) this.chip.classList.remove('on');
    const live = !!p && v.role === 'shooter' && !p.shot && ['READY', 'AIMING', 'POWER_CHARGING', 'RUN_UP', 'FOOT_PLANT'].includes(p.state);
    this.tip.classList.toggle('on', live && !!p.ring && p.canShoot && v.toggles.hints);
    const showAim = live && v.reticle && v.toggles.reticle;
    this.aim.classList.toggle('on', showAim);
    const charging = live && (p.power > 0 || p.state === 'POWER_CHARGING');
    this.meter.classList.toggle('on', charging && v.toggles.power);
    if (!live) return;
    if (charging) {
      this.fill.style.transform = `scaleX(${p.power})`;
      this.fill.dataset.band = p.power < 0.25 ? 'weak' : p.power < 0.5 ? 'mid' : p.power < 0.75 ? 'hard' : 'max';
      this.kind.textContent = SHOT_LABEL[classifyShot(p.intent(v.finesse, v.chip))];
    }
    if (!showAim) return;
    const a = p.aim.point;
    const c = project(a.x, a.y, cam, w, h, _c);
    const ex = project(a.x + p.sigma * 1.6, a.y, cam, w, h, _x);
    const rx = Math.hypot(ex.x - c.x, ex.y - c.y);
    const ey = project(a.x, a.y + p.sigma * 1.6 * 0.85, cam, w, h, _x);
    const ry = Math.hypot(ey.x - c.x, ey.y - c.y);
    this.aim.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const at = `translate(${c.x.toFixed(1)} ${c.y.toFixed(1)})`;
    this.mark.setAttribute('transform', at);
    this.ring.setAttribute('transform', at);
    this.ring.setAttribute('rx', rx.toFixed(1));
    this.ring.setAttribute('ry', ry.toFixed(1));
    (this.ring as SVGElement).style.display = v.toggles.accuracy ? '' : 'none';
    // The closing ring meets the marker at the perfect moment for the second press.
    const lead = p.shooter.phase === 'runup' ? SHOT.timing.ideal - p.shooter.tau : Infinity;
    const on = !p.ring && v.toggles.timing && lead < 0.75 && lead > -0.03 && p.timing === 'none';
    (this.beat as SVGElement).style.display = on ? '' : 'none';
    if (on) {
      this.beat.setAttribute('transform', at);
      this.beat.setAttribute('r', (10 + Math.max(0, lead) * 110).toFixed(1));
      (this.beat as SVGElement).style.opacity = String(Math.min(1, (0.75 - lead) * 3));
    }
  }
}

const _p = new Vector3();
const _c = { x: 0, y: 0 };
const _x = { x: 0, y: 0 };
function project(x: number, y: number, cam: PerspectiveCamera, w: number, h: number, out: { x: number; y: number }) {
  _p.set(x, y, 0).project(cam);
  out.x = (_p.x * 0.5 + 0.5) * w;
  out.y = (-_p.y * 0.5 + 0.5) * h;
  return out;
}

const SAVE_TEXT: Record<NonNullable<PenaltyResult['save']>['kind'], string> = { catch: 'Two-handed catch', chestCatch: 'Chest catch', parry: 'Two-handed save', oneHanded: 'One-handed save', fingertip: 'Fingertip save', body: 'Body save', foot: 'Foot save', reflex: 'Reflex save' };
const saveText = (s: NonNullable<PenaltyResult['save']>) => SAVE_TEXT[s.kind] + (s.height ? `, ${s.height} dive` : '');
