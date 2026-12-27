import { readFileSync } from 'node:fs';
import { KEEPER, PHYSICS, type Difficulty, type ShotTiming } from '../../src/core/config';
import type { RigData } from '../../src/characters/rig';
import { idleKeeper, idleShooter, type KeeperCommand, type ShooterCommand } from '../../src/gameplay/commands';
import type { Moment } from '../../src/gameplay/composureRing';
import { Penalty, type PenaltyResult } from '../../src/gameplay/penalty';
import { ShooterBrain } from '../../src/gameplay/shooterBrain';
import { TEAMS, type PlayerProfile } from '../../src/gameplay/teams';
import { KeeperBrain, KeeperMemory } from '../../src/goalkeeper/keeperBrain';
import { initPhysics, PhysicsWorld } from '../../src/physics/world';
import { Rng } from '../../src/utils/rng';

export const loadRig = (n: string): RigData => JSON.parse(readFileSync(`public/assets/characters/${n}.rig.json`, 'utf8'));
const rigs = new Map<string, RigData>();
export const rig = (n: string) => rigs.get(n) ?? (rigs.set(n, loadRig(n)), rigs.get(n)!);

export interface PlayOptions {
  seed: number;
  difficulty?: Difficulty;
  skill?: number;
  taker?: PlayerProfile;
  memory?: KeeperMemory;
  pressure?: number;
  timing?: ShotTiming;
  moment?: Moment;
  shoot?: (p: Penalty, dt: number) => ShooterCommand;
  keep?: (p: Penalty) => KeeperCommand;
  onTick?: (p: Penalty) => void;
}
export interface Played {
  result: PenaltyResult;
  penalty: Penalty;
  brain: KeeperBrain;
  diveAt: number | null;
  contacts: string[];
}

/** Plays one complete penalty as fast as the CPU allows, using exactly the code the game uses. */
export async function play(o: PlayOptions): Promise<Played> {
  await initPhysics();
  const rng = new Rng(o.seed * 7919 + 13);
  const taker = o.taker ?? TEAMS[o.seed % 2]!.takers[(o.seed >> 1) % 5]!;
  const tuning = KEEPER.levels[o.difficulty ?? 'professional'];
  const world = new PhysicsWorld();
  const p = new Penalty({ world, takerRig: rig(taker.body), keeperRig: rig('keeper_a'), taker, keeperTuning: tuning, rng, pressure: o.pressure ?? 0.4, fatigue: 0, assist: 0, shotTiming: o.timing ?? 'ring', moment: o.moment ?? 'normal' });
  const brain = new KeeperBrain(tuning, rng, o.memory ?? new KeeperMemory());
  const ai = new ShooterBrain(rng, o.skill ?? 0.6);
  brain.newKick();
  ai.newKick(taker, o.pressure ?? 0.4, p.ring !== null);
  p.skipPreparation();
  let diveAt: number | null = null;
  const contacts: string[] = [];
  p.events.on('dive', () => (diveAt = p.sinceStrike >= 0 ? p.sinceStrike : p.shooter.tau));
  p.events.on('contact', (c) => contacts.push(c.part ?? c.kind));
  for (let i = 0; i < 120 * 60 && !p.result; i++) {
    let s = idleShooter();
    if (o.shoot) s = o.shoot(p, PHYSICS.dt);
    else if (p.canShoot || p.state === 'POWER_CHARGING' || p.state === 'RUN_UP' || p.state === 'FOOT_PLANT')
      s = ai.update(PHYSICS.dt, { phase: p.canShoot ? 'waiting' : p.state === 'POWER_CHARGING' ? 'charging' : 'runup', power: p.power, toContact: p.shooter.timeToContact, ring: p.ring && !p.ring.captured ? p.ring.toSmallest : null, keeperX: p.keeper.x, keeperDive: p.keeper.dive?.dir ?? 0 });
    const k = o.keep ? o.keep(p) : p.state === 'GOALKEEPER_PREPARATION' ? idleKeeper() : brain.update(PHYSICS.dt, p.view(), taker.name, p.keeper.x);
    p.tick(s, k);
    o.onTick?.(p);
  }
  if (!p.result) throw new Error(`Penalty ${o.seed} never resolved (state ${p.state})`);
  world.dispose();
  return { result: p.result, penalty: p, brain, diveAt, contacts };
}
