import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, type PerspectiveCamera, RingGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cast } from '../characters/casting';
import { type MotionWorld, OutfieldMotion } from '../animation/outfieldMotion';
import { clips } from '../animation/library';
import { Figure } from '../characters/figure';
import { Footballer } from '../football/footballer';
import type { FootballMatch } from '../football/match';
import type { Club, SquadPlayer } from '../football/squads';
import type { KitColors } from '../gameplay/teams';
import { FootShade } from './footShade';
import type { QualityName } from './quality';

const REFEREE_KIT: KitColors = { primary: '#15171a', secondary: '#15171a', accent: '#d9e23a', shorts: '#15171a', socks: '#15171a', boots: '#17191d', bootsAccent: '#d9e23a', text: '#15171a', pattern: 'plain' };

/** How tall somebody must stand on the screen, in pixels, to be drawn at the first, second and third level of detail. */
const TALL: Record<QualityName, readonly [number, number, number]> = { low: [700, 170, 52], medium: [560, 130, 48], high: [400, 96, 42], ultra: [300, 72, 30] };

interface Body {
  figure: Figure;
  motion: OutfieldMotion;
  id: string;
}
/** Colours of the first and second person's marker. */
export const MARKER = ['#3ddc7f', '#3da5ff'] as const;

/** The people of a match: twenty-two players and a referee, their bodies, motion and markers. */
export class Squad {
  readonly root = new Group();
  readonly bodies: (Body | null)[] = [];
  /** An official who follows play; drawn and animated like a player, unknown to the simulation. */
  readonly referee: Footballer;
  readonly heads: Vector3[] = [];
  private readonly markers: Mesh[] = [];
  /** Where a high ball will come down: small against the crowd, it is easily lost from sight. Four arcs of a fixed size, nothing like the penalty taker's ring. */
  private readonly drop = new Mesh(mergeGeometries([0, 1, 2, 3].map((k) => new RingGeometry(0.62, 0.8, 8, 1, k * Math.PI / 2 + 0.3, 0.97))).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: '#eef2ee', transparent: true, depthWrite: false, toneMapped: false }));
  private match: FootballMatch | null = null;
  private wanted: string[] = [];
  private frame = 0;
  private lag = new Float32Array(23);
  private readonly shade = new FootShade(46);
  private tall = TALL.high;
  private fresh = true;

  constructor() {
    this.root.add(this.shade.mesh, this.drop);
    this.drop.visible = false;
    this.drop.renderOrder = 3;
    const official = { ...blank, name: 'Referee' };
    this.referee = new Footballer(0, 22, official, { role: 'CM', side: 0, depth: 0 });
    for (let i = 0; i < 23; i++) this.heads.push(new Vector3());
    for (let i = 0; i < 4; i++) {
      const g = new BufferGeometry();
      // A plain wedge pointing down; the hollow one marks who would be picked next.
      g.setAttribute('position', new Float32BufferAttribute(i < 2 ? [-1, 1, 0, 0, -0.4, 0, 1, 1, 0] : [-1, 1, 0, -0.62, 0.78, 0, 0, -0.4, 0, 0, 0.12, 0, 1, 1, 0, 0.62, 0.78, 0], 3));
      g.setIndex(i < 2 ? [0, 1, 2] : [0, 2, 3, 0, 3, 1, 2, 4, 5, 2, 5, 3, 0, 1, 5, 0, 5, 4]);
      const m = new Mesh(g, new MeshBasicMaterial({ color: new Color(MARKER[i % 2]).multiplyScalar(1.25), depthTest: false, transparent: true, opacity: i < 2 ? 0.95 : 0.6, toneMapped: false }));
      m.renderOrder = 20;
      m.visible = false;
      m.frustumCulled = false;
      this.markers.push(m);
      this.root.add(m);
    }
  }

  /** Dress everyone. Resolves when all are ready to be shown. */
  async setMatch(m: FootballMatch, quality: QualityName, progress: (k: number) => void = () => undefined): Promise<void> {
    this.clear();
    this.match = m;
    this.tall = TALL[quality];
    const people = [...m.all.map((p) => p.info), this.referee.info];
    this.wanted = people.map((p) => p.id);
    let done = 0;
    for (let i = 0; i < 23; i += 1) {
      await this.dress(i, people[i]!, quality);
      progress(++done / 23);
      // Painting shirts takes a moment each: let the page breathe.
      if (i % 3 === 2) await new Promise((r) => setTimeout(r));
      if (this.match !== m) return;
    }
    const b = m.ball;
    this.referee.place(b.x + 9, b.z + 6, -Math.PI / 2);
  }

  private async dress(i: number, p: SquadPlayer, quality: QualityName): Promise<void> {
    const m = this.match!;
    const club: Club = m.options.clubs[i < 11 ? 0 : 1];
    const keeper = p.role === 'GK';
    const kit = i === 22 ? REFEREE_KIT : keeper ? club.keeperKit : club.kit;
    const outfit = { team: club, kit, name: p.name, number: p.number, boots: p.look.boots, gloves: keeper ? (kit.boots === '#16191c' ? '#dfe3dc' : '#23262b') : null };
    const figure = await Figure.create(outfit, cast(p), quality === 'low' ? 512 : quality === 'ultra' ? 2048 : 1024, quality === 'high' || quality === 'ultra');
    if (this.match !== m) return figure.dispose();
    this.bodies[i]?.figure.dispose();
    this.bodies[i] = { figure, motion: new OutfieldMotion(figure.rigData, figure.scale, i * 7 + p.number, clips(), i < 22 ? p : undefined), id: p.id };
    this.root.add(figure.root);
  }

  /** Substitutes come on in their own shirt. */
  refresh(quality: QualityName): void {
    const m = this.match;
    if (!m) return;
    m.all.forEach((p, i) => {
      if (this.wanted[i] === p.info.id) return;
      this.wanted[i] = p.info.id;
      void this.dress(i, p.info, quality);
    });
  }

  /** Bodies drawn at each level of detail. */
  get levels(): number[] {
    return [0, 1, 2, 3].map((l) => this.bodies.filter((b) => b?.figure.visible && b.figure.level === l).length);
  }
  setQuality(q: QualityName): void {
    this.tall = TALL[q];
  }

  /** Level of detail from the height on the screen, with some give so nobody flickers between two. */
  private detail(f: Figure, d: number, camera: PerspectiveCamera, pixels: number, soft: boolean): number {
    const px = (1.8 * pixels) / (2 * Math.max(d, 0.5) * Math.tan((camera.fov * Math.PI) / 360));
    let l = 0;
    while (l < 3 && px < this.tall[l]! * (l < f.level ? 1.08 : l === f.level ? 0.92 : 1)) l++;
    f.show(l, soft);
    return px;
  }

  /** A match is on, even while something else is being shown. */
  get busy(): boolean {
    return this.match !== null;
  }

  /** The picture jumps: nothing may dissolve across it. */
  cutPicture(): void {
    this.fresh = true;
  }
  cut(): void {
    this.fresh = true;
    this.bodies.forEach((b) => b?.motion.reset());
    const m = this.match;
    if (m && !m.live) this.referee.place(m.ball.x + (m.ball.x > 20 ? -8 : 8), m.ball.z + 5, 0);
  }

  /** The referee keeps to a diagonal, near enough to see and far enough not to be in the way. */
  private officiate(dt: number): void {
    const m = this.match!;
    const r = this.referee;
    const b = m.ball;
    let tx = Math.max(-26, Math.min(26, b.x * 0.55 + (b.z > 52.5 ? -9 : 9)));
    let tz = Math.max(12, Math.min(93, b.z * 0.86 + 7.3 + (b.z > 52.5 ? -5 : 5)));
    const near = Math.hypot(b.x - r.x, b.z - r.z);
    if (near < 6) {
      // Play has come to the referee: step out of its way.
      tx = r.x + ((r.x - b.x) / (near || 1)) * 5;
      tz = r.z + ((r.z - b.z) / (near || 1)) * 5;
    }
    const d = Math.hypot(tx - r.x, tz - r.z);
    if (m.live || d > 5) r.toward(tx, tz, d > 12 ? 7 : d > 5 || near < 6 ? 4.4 : 1.8, 1.5);
    else r.wish = 0;
    r.face = { x: b.x, z: b.z };
    if (r.speed > 3) r.face = null;
    r.stamina = 1;
    r.move(dt);
  }
  signal(style: 'up' | 'point' | 'card' | 'advantage', yaw: number): void {
    this.referee.start('signal', style === 'card' ? 2.2 : 1.6, 0, yaw, { style });
  }

  /** Advance every body to the state the match is in now. */
  update(dt: number, ball: Vector3, camera: PerspectiveCamera, pixels: number): void {
    const m = this.match;
    if (!m) return;
    this.frame++;
    if (dt > 0) this.officiate(Math.min(dt, 0.1));
    for (let i = 0; i < 23; i++) {
      const b = this.bodies[i];
      if (!b) continue;
      const p = i === 22 ? this.referee : m.all[i]!;
      b.figure.visible = !p.out;
      if (p.out) {
        this.shade.hide(i);
        continue;
      }
      const px = this.detail(b.figure, Math.hypot(camera.position.x - p.x, camera.position.y - 1, camera.position.z - p.z), camera, pixels, !this.fresh);
      this.lag[i]! += dt;
      // Those in the distance are animated every other frame.
      if (px < this.tall[2] && (this.frame + i) % 2 && !p.act && !this.fresh) continue;
      const g = i < 22 && p.keeper ? m.guards[p.team] : null;
      const w = _w;
      w.ball = ball;
      w.ballVel = m.world.ballVel;
      w.time = m.time;
      w.hands = p.holding || p.act?.kind === 'throw' || (!!m.restart && !m.restart.taken && m.restart.kind === 'throwIn' && m.restart.taker === p && m.setPiece && Math.hypot(ball.x - p.x, ball.z - p.z) < 0.9);
      w.dive = g?.dive ? { hips: g.hips, hands: g.hands, style: g.dive.style, t: g.dive.t, dur: g.dive.dur } : null;
      w.live = m.live;
      w.owner = i < 22 && m.carrier === p;
      w.meant = i < 22 && m.live && m.play.pass?.to === p;
      w.alert = i < 22 && m.live && (p.keeper ? m.guards[p.team].braced : m.possession === p.team && Math.abs(m.ball.x) > 16 && m.ahead(p.team, m.ball.z) > 72 && m.ahead(p.team, p.z) > 86 && Math.abs(p.x) < 14);
      const step = Math.min(this.lag[i]!, 0.1);
      b.motion.update(step, p, w);
      this.lag[i] = 0;
      b.figure.pose(b.motion.rig, step);
      const rig = b.motion.rig;
      this.heads[i]!.copy(rig.pos[rig.b.head]!).multiplyScalar(b.figure.scale);
      this.shade.set(i, rig, b.figure.scale);
    }
    this.shade.flush();
    this.fresh = false;
  }

  /** After a replay frame was written into the rigs. */
  posed(dt: number, camera: PerspectiveCamera, pixels: number): void {
    this.bodies.forEach((b, i) => {
      if (!b) return;
      if (!b.figure.visible) return this.shade.hide(i);
      const { rig } = b.motion;
      b.figure.pose(rig, dt);
      this.heads[i]!.copy(rig.pos[rig.b.head]!).multiplyScalar(b.figure.scale);
      this.detail(b.figure, this.heads[i]!.distanceTo(camera.position), camera, pixels, !this.fresh);
      this.shade.set(i, rig, b.figure.scale);
    });
    this.shade.flush();
    this.fresh = false;
  }

  mark(show: boolean, camera: PerspectiveCamera, next = true): void {
    const m = this.match;
    this.markers.forEach((mesh, i) => {
      const h = m?.humans[(i % 2) as 0 | 1];
      const p = i < 2 ? h?.player : h?.next;
      mesh.visible = show && !!p && !p.out && !(i >= 2 && (m!.setPiece || !next));
      if (!mesh.visible) return;
      const head = this.heads[m!.all.indexOf(p!)]!;
      const d = camera.position.distanceTo(head);
      const size = d * Math.tan((camera.fov * Math.PI) / 360) * (i < 2 ? 0.017 : 0.013);
      mesh.position.copy(head).setY(head.y + 0.42 + size * 0.8);
      mesh.scale.setScalar(size);
      mesh.quaternion.copy(camera.quaternion);
    });
    const high = m ? Math.min(1, Math.max(0, (m.ball.y - 1.6) / 2)) : 0;
    const land = show && high > 0 && m!.live && !m!.world.held && m!.humans.some(Boolean) ? m!.path.points.find((q) => q.y < 0.25) : undefined;
    this.drop.visible = !!land;
    if (!land) return;
    this.drop.position.set(land.x, 0.04, land.z);
    (this.drop.material as MeshBasicMaterial).opacity = 0.7 * high;
  }

  clear(): void {
    this.match = null;
    this.bodies.forEach((b) => b?.figure.dispose());
    this.bodies.length = 0;
  }
  dispose(): void {
    this.clear();
    this.shade.dispose();
    this.drop.geometry.dispose();
    (this.drop.material as MeshBasicMaterial).dispose();
    this.markers.forEach((m) => (m.geometry.dispose(), (m.material as MeshBasicMaterial).dispose()));
  }
}
const _w: MotionWorld = { ball: new Vector3(), ballVel: new Vector3(), time: 0, dive: null, hands: false, live: false, owner: false, meant: false, alert: false };
const even = new Proxy({}, { get: () => 75 }) as SquadPlayer['attributes'];
const blank: SquadPlayer = { id: 'referee', name: '', number: 0, role: 'CM', height: 1.82, weight: 78, build: 'average', foot: 'R', attributes: even, look: { body: 'striker_a', skin: 0.3, hair: 0, hairColour: 1, boots: '#17191d', tape: false } };
