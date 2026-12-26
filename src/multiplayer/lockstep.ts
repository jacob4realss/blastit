import { idleInput, type PlayerInput } from '../gameplay/match';

/**
 * Online play is NOT implemented: there is no server and no menu entry. This is the seam it would use.
 * A match is a pure function of its options (seed included) and two PlayerInput streams, so two
 * machines only need to exchange inputs. Lockstep keeps them on the same tick; `checksum` finds drift.
 */
export interface InputPacket {
  tick: number;
  input: PlayerInput;
}
export interface Transport {
  send(p: InputPacket): void;
  onReceive: (p: InputPacket) => void;
}

/** Two ends in one process, with a configurable delay in calls to `pump`. For tests and local trials. */
export function loopback(latency = 0): [Transport, Transport, () => void] {
  const wire: { due: number; to: Transport; p: InputPacket }[] = [];
  let now = 0;
  const end = (): Transport => ({ send: () => undefined, onReceive: () => undefined });
  const a = end();
  const b = end();
  // Serialising here proves that every field survives a real network.
  const post = (to: Transport) => (p: InputPacket) => void wire.push({ due: now + latency, to, p: JSON.parse(JSON.stringify(p)) as InputPacket });
  a.send = post(b);
  b.send = post(a);
  return [
    a,
    b,
    () => {
      now++;
      while (wire.length && wire[0]!.due < now) {
        const w = wire.shift()!;
        w.to.onReceive(w.p);
      }
    },
  ];
}

export class Lockstep {
  tick = 0;
  /** Ticks spent waiting for the other side. */
  stalled = 0;
  private readonly mine = new Map<number, PlayerInput>();
  private readonly theirs = new Map<number, PlayerInput>();

  /** `delay`: local inputs take effect this many ticks later, hiding that much latency. */
  constructor(
    private readonly transport: Transport,
    private readonly seat: 0 | 1,
    private readonly delay: number,
    private readonly advance: (p1: PlayerInput, p2: PlayerInput) => void,
  ) {
    for (let t = 0; t < delay; t++) {
      this.mine.set(t, idleInput());
      this.theirs.set(t, idleInput());
    }
    transport.onReceive = (p) => void this.theirs.set(p.tick, p.input);
  }

  /** Offer this tick's local input; the match moves only when both inputs are known. */
  update(sample: () => PlayerInput): boolean {
    const at = this.tick + this.delay;
    if (!this.mine.has(at)) {
      const input = sample();
      this.mine.set(at, input);
      this.transport.send({ tick: at, input });
    }
    const a = this.mine.get(this.tick);
    const b = this.theirs.get(this.tick);
    if (!a || !b) {
      this.stalled++;
      return false;
    }
    this.advance(this.seat === 0 ? a : b, this.seat === 0 ? b : a);
    this.mine.delete(this.tick);
    this.theirs.delete(this.tick);
    this.tick++;
    return true;
  }
}
