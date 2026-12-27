import { RULES } from '../core/config';
import type { Moment } from './composureRing';

export type KickOutcome = 'goal' | 'saved' | 'woodwork' | 'missed';

export interface Kick {
  team: 0 | 1;
  taker: number;
  outcome: KickOutcome;
}

/** Pure shootout rules: alternating kicks, early finish, sudden death with equal turns. */
export class Shootout {
  readonly kicks: Kick[] = [];
  constructor(
    readonly first: 0 | 1 = 0,
    readonly rounds: number = RULES.rounds,
    /** Go straight to sudden death. */
    readonly suddenOnly = false,
  ) {}

  score(team: 0 | 1): number {
    return this.kicks.filter((k) => k.team === team && k.outcome === 'goal').length;
  }
  taken(team: 0 | 1): number {
    return this.kicks.filter((k) => k.team === team).length;
  }
  get regulation(): number {
    return this.suddenOnly ? 0 : this.rounds;
  }
  get next(): 0 | 1 {
    return (this.kicks.length % 2 === 0 ? this.first : 1 - this.first) as 0 | 1;
  }
  get suddenDeath(): boolean {
    return this.winner === null && this.kicks.length >= this.regulation * 2;
  }
  /** 1-based round currently being played. */
  get round(): number {
    return Math.floor(this.kicks.length / 2) + 1;
  }

  get winner(): 0 | 1 | null {
    const [a, b] = [this.score(0), this.score(1)];
    const [ta, tb] = [this.taken(0), this.taken(1)];
    const n = this.regulation;
    if (ta <= n && tb <= n && !(ta === n && tb === n)) {
      // A side has won once the other cannot catch up with its remaining kicks.
      if (a > b + (n - tb)) return 0;
      if (b > a + (n - ta)) return 1;
      return null;
    }
    if (ta === tb && a !== b) return a > b ? 0 : 1;
    return null;
  }

  /** What this kick would decide if scored or missed; drives pressure and presentation. */
  stakes(): { winsIfScored: boolean; losesIfMissed: boolean } {
    const t = this.next;
    return { winsIfScored: this.with('goal') === t, losesIfMissed: this.with('missed') === 1 - t };
  }
  private with(outcome: KickOutcome): 0 | 1 | null {
    const s = new Shootout(this.first, this.rounds, this.suddenOnly);
    s.kicks.push(...this.kicks, { team: this.next, taker: 0, outcome });
    return s.winner;
  }
  /** The next kick in the terms that set the composure ring's pace. */
  moment(): Moment {
    if (this.suddenDeath) return 'suddenDeath';
    const s = this.stakes();
    if (s.losesIfMissed) return 'mustScore';
    return s.winsIfScored || this.kicks.length >= this.regulation * 2 - 2 ? 'final' : 'normal';
  }
  /** 0..1 pressure on the next kick. */
  pressure(): number {
    if (this.winner !== null) return 0;
    const s = this.stakes();
    const progress = Math.min(1, this.kicks.length / Math.max(2, this.rounds * 2));
    return Math.min(1, 0.2 + progress * 0.35 + (s.winsIfScored ? 0.2 : 0) + (s.losesIfMissed ? 0.35 : 0) + (this.suddenDeath ? 0.1 : 0));
  }

  record(taker: number, outcome: KickOutcome): void {
    if (this.winner !== null) throw new Error('Shootout is already decided');
    this.kicks.push({ team: this.next, taker, outcome });
  }
}
