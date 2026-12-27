import type { PerspectiveCamera, Vector3 } from 'three';
import { Vector3 as V3 } from 'three';
import type { ComposureGrade } from '../gameplay/composureRing';

export interface Volumes {
  master: number;
  crowd: number;
  effects: number;
  interface: number;
}

/**
 * Every sound is synthesised here at run time: there are no recordings to license.
 * Crowd voices are rendered once offline into loops, then mixed by excitement.
 */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private crowdBus!: GainNode;
  private fxBus!: GainNode;
  private uiBus!: GainNode;
  private hall!: ConvolverNode;
  private noise!: AudioBuffer;
  private bed!: GainNode;
  private roarLoop!: GainNode;
  private tone!: BiquadFilterNode;
  private heart = 0;
  private readonly fwd = new V3();

  constructor(private volumes: Volumes) {}

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  /** Browsers only allow sound after a gesture, so this runs from the first key, click or pad press. */
  async unlock(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.ratio.value = 8;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(limiter);
    const bus = () => {
      const g = ctx.createGain();
      g.connect(this.master);
      return g;
    };
    this.crowdBus = bus();
    this.fxBus = bus();
    this.uiBus = bus();
    this.setVolumes(this.volumes);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // Open-air bowl: a short, dark, diffuse tail.
    this.hall = ctx.createConvolver();
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.8, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const x = ir.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < x.length; i++) {
        const t = i / ctx.sampleRate;
        lp += (Math.random() * 2 - 1 - lp) * (0.5 * Math.exp(-t * 2.4) + 0.05);
        x[i] = t < 0.03 ? 0 : lp * Math.exp(-t * 3.4);
      }
    }
    this.hall.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    this.hall.connect(wet).connect(this.fxBus);

    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 1500;
    this.tone.connect(this.crowdBus);
    this.bed = ctx.createGain();
    this.bed.gain.value = 0.5;
    this.bed.connect(this.tone);
    this.roarLoop = ctx.createGain();
    this.roarLoop.gain.value = 0;
    this.roarLoop.connect(this.crowdBus);
    const [murmur, roar] = await Promise.all([this.voices(9, 70, 95, 210, [430, 950, 2300], 0.5), this.voices(7, 90, 190, 420, [720, 1250, 2700], 1)]);
    for (const [b, out] of [[murmur, this.bed], [roar, this.roarLoop]] as const) {
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.loop = true;
      s.connect(out);
      s.start();
    }
  }

  /** Many detuned, wavering voices through vowel formants, plus breath noise: a crowd rather than a hiss. */
  private async voices(seconds: number, count: number, lo: number, hi: number, formants: number[], breath: number): Promise<AudioBuffer> {
    const rate = 22050;
    const off = new OfflineAudioContext(2, rate * (seconds + 1), rate);
    const mix = off.createGain();
    mix.gain.value = 1.6 / Math.sqrt(count);
    for (const [i, f] of formants.entries()) {
      const b = off.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = f;
      b.Q.value = 2.2 + i;
      const g = off.createGain();
      g.gain.value = [1, 0.6, 0.18][i]!;
      mix.connect(b).connect(g).connect(off.destination);
    }
    for (let i = 0; i < count; i++) {
      const o = off.createOscillator();
      o.type = 'sawtooth';
      const f = lo + (hi - lo) * Math.random() ** 1.5;
      const g = off.createGain();
      const p = off.createStereoPanner();
      p.pan.value = Math.random() * 2 - 1;
      g.gain.value = 0;
      let t = Math.random() * 0.6;
      while (t < seconds + 1) {
        const len = 0.25 + Math.random() * 1.3;
        const v = 0.25 + Math.random() * 0.75;
        g.gain.setTargetAtTime(v * 0.2, t, 0.08);
        g.gain.setTargetAtTime(0, t + len, 0.15);
        o.frequency.setTargetAtTime(f * (0.88 + Math.random() * 0.3), t, 0.12);
        t += len + Math.random() * 0.9;
      }
      o.connect(g).connect(p).connect(mix);
      o.start();
    }
    const n = off.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    const nf = off.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 900;
    nf.Q.value = 0.5;
    const ng = off.createGain();
    ng.gain.value = 0.05 * breath;
    n.connect(nf).connect(ng).connect(off.destination);
    n.start();
    const raw = await off.startRendering();
    // Cross-fade the tail into the head so the loop has no seam.
    const len = rate * seconds;
    const out = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: rate });
    for (let c = 0; c < 2; c++) {
      const a = raw.getChannelData(c);
      const b = out.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const k = Math.min(1, i / rate);
        b[i] = a[i]! * Math.sqrt(k) + a[(i + len) % a.length]! * Math.sqrt(1 - k) * (i < rate ? 1 : 0);
      }
    }
    return out;
  }

  setVolumes(v: Volumes): void {
    this.volumes = v;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(v.master, t, 0.05);
    this.crowdBus.gain.setTargetAtTime(v.crowd, t, 0.05);
    this.fxBus.gain.setTargetAtTime(v.effects, t, 0.05);
    this.uiBus.gain.setTargetAtTime(v.interface, t, 0.05);
  }

  listen(cam: PerspectiveCamera): void {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const p = cam.position;
    this.fwd.set(0, 0, -1).applyQuaternion(cam.quaternion);
    if (l.positionX) {
      l.positionX.value = p.x;
      l.positionY.value = p.y;
      l.positionZ.value = p.z;
      l.forwardX.value = this.fwd.x;
      l.forwardY.value = this.fwd.y;
      l.forwardZ.value = this.fwd.z;
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(this.fwd.x, this.fwd.y, this.fwd.z, 0, 1, 0);
    }
  }

  /** tension quiets and darkens the crowd; hype lifts it. */
  mood(tension: number, hype: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.bed.gain.setTargetAtTime(0.55 - 0.32 * tension + 0.3 * hype, t, 0.5);
    this.tone.frequency.setTargetAtTime(1700 - 900 * tension + 2500 * hype, t, 0.4);
    this.roarLoop.gain.setTargetAtTime(hype * 1.1, t, hype > 0.3 ? 0.09 : 1.1);
  }

  private at(p: Vector3 | null): AudioNode {
    const ctx = this.ctx!;
    if (!p) return this.fxBus;
    const n = ctx.createPanner();
    n.panningModel = 'HRTF';
    n.distanceModel = 'inverse';
    n.refDistance = 7;
    n.rolloffFactor = 0.8;
    n.positionX.value = p.x;
    n.positionY.value = p.y;
    n.positionZ.value = p.z;
    n.connect(this.fxBus);
    n.connect(this.hall);
    return n;
  }
  private burst(out: AudioNode, type: BiquadFilterType, freq: number, q: number, gain: number, attack: number, decay: number, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    // A ramp to exactly zero throws, and the softest contacts have no strength at all.
    g.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0001), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    s.connect(f).connect(g).connect(out);
    s.start(t, Math.random());
    s.stop(t + attack + decay + 0.05);
  }
  private tonePing(out: AudioNode, type: OscillatorType, from: number, to: number, gain: number, attack: number, decay: number, delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + attack + decay * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    // A ramp to exactly zero throws, and the softest contacts have no strength at all.
    g.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0001), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  kick(p: Vector3, power: number): void {
    if (!this.ready) return;
    const o = this.at(p);
    this.tonePing(o, 'sine', 150 + 60 * power, 52, 0.9 + 0.5 * power, 0.002, 0.13);
    this.burst(o, 'bandpass', 1150 + 700 * power, 1.1, 0.5 + 0.5 * power, 0.001, 0.035);
    this.burst(o, 'lowpass', 420, 0.7, 0.6, 0.002, 0.08);
  }
  step(p: Vector3, strength: number): void {
    if (!this.ready) return;
    const o = this.at(p);
    this.burst(o, 'lowpass', 260, 0.8, 0.22 * strength, 0.004, 0.06);
    this.burst(o, 'highpass', 3200, 0.5, 0.03 * strength, 0.006, 0.05);
  }
  post(p: Vector3, strength: number): void {
    if (!this.ready) return;
    const o = this.at(p);
    const v = Math.min(1, strength / 25);
    for (const [f, a, d] of [[318, 0.5, 0.9], [742, 0.4, 0.7], [1267, 0.22, 0.45], [2110, 0.12, 0.28]] as const) this.tonePing(o, 'sine', f, f * 0.998, a * v, 0.001, d);
    this.burst(o, 'bandpass', 1800, 0.8, 0.6 * v, 0.001, 0.03);
  }
  net(p: Vector3, strength: number): void {
    if (!this.ready) return;
    const o = this.at(p);
    const v = Math.min(1, strength / 22);
    this.burst(o, 'bandpass', 3400, 0.6, 0.38 * v, 0.02, 0.3);
    this.burst(o, 'bandpass', 1300, 0.7, 0.22 * v, 0.03, 0.4, 0.04);
  }
  glove(p: Vector3, strength: number): void {
    if (!this.ready) return;
    const o = this.at(p);
    const v = Math.min(1, strength / 18);
    this.burst(o, 'bandpass', 760, 1.2, 0.9 * v, 0.001, 0.06);
    this.tonePing(o, 'sine', 170, 80, 0.5 * v, 0.002, 0.08);
  }
  bounce(p: Vector3, strength: number): void {
    if (!this.ready || strength < 0.8) return;
    this.tonePing(this.at(p), 'sine', 120, 60, Math.min(0.4, strength * 0.05), 0.002, 0.08);
  }
  bodyFall(p: Vector3): void {
    if (!this.ready) return;
    this.burst(this.at(p), 'lowpass', 180, 0.8, 0.7, 0.01, 0.2);
  }
  /** Thunder arrives when sound would: later and duller the further off it struck. */
  thunder(delay: number, distance: number): void {
    if (!this.ready) return;
    const near = Math.max(0, 1 - distance / 1700);
    if (near > 0.6) this.burst(this.fxBus, 'bandpass', 900, 0.4, 0.5 * near, 0.004, 0.25, delay);
    for (const [f, g, late, long] of [[110, 0.9, 0, 1.4], [70, 1, 0.5, 2.2], [48, 0.8, 1.3, 3.2]] as const) this.burst(this.fxBus, 'lowpass', f * (0.7 + 0.6 * near), 0.6, g * (0.35 + 0.65 * near), 0.12, long, delay + late);
  }

  private rainGain: GainNode | null = null;
  rain(amount: number): void {
    if (!this.ready || (amount === 0 && !this.rainGain)) return;
    const ctx = this.ctx!;
    if (!this.rainGain) {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 1400;
      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0;
      s.connect(f).connect(this.rainGain).connect(this.fxBus);
      s.start();
    }
    this.rainGain.gain.setTargetAtTime(0.05 * amount, ctx.currentTime, 0.8);
  }

  whistle(): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.connect(this.fxBus);
    g.connect(this.hall);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.03);
    g.gain.setValueAtTime(0.11, t + 0.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.62);
    for (const f of [2870, 3085]) {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      // The rattling pea.
      const l = ctx.createOscillator();
      l.frequency.value = 38;
      const lg = ctx.createGain();
      lg.gain.value = 55;
      l.connect(lg).connect(o.frequency);
      o.connect(g);
      o.start(t);
      l.start(t);
      o.stop(t + 0.7);
      l.stop(t + 0.7);
    }
    this.burst(g, 'bandpass', 3000, 2, 0.5, 0.02, 0.5);
  }
  /** Collective intake and falling groan. */
  groan(): void {
    if (!this.ready) return;
    const ctx = this.ctx!;
    for (let i = 0; i < 26; i++) {
      const f = 150 + Math.random() * 190;
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 2 - 1;
      const b = ctx.createBiquadFilter();
      b.type = 'bandpass';
      b.frequency.value = 480 + Math.random() * 160;
      b.Q.value = 2.5;
      b.connect(pan).connect(this.crowdBus);
      this.tonePing(b, 'sawtooth', f * 1.25, f * 0.72, 0.075, 0.12, 1.2, Math.random() * 0.18);
    }
  }
  timing(grade: string): void {
    if (!this.ready) return;
    if (grade === 'excellent') {
      this.tonePing(this.uiBus, 'sine', 1320, 1320, 0.12, 0.003, 0.16);
      this.tonePing(this.uiBus, 'sine', 1980, 1980, 0.08, 0.003, 0.2, 0.05);
    } else this.tonePing(this.uiBus, 'sine', grade === 'good' ? 990 : 300, grade === 'good' ? 990 : 220, 0.09, 0.003, 0.12);
  }
  /** One short answer to the composure press. The ring itself is silent. */
  composure(grade: ComposureGrade): void {
    if (!this.ready) return;
    const o = this.uiBus;
    if (grade === 'perfect') {
      this.tonePing(o, 'sine', 1046, 1046, 0.11, 0.002, 0.1);
      this.tonePing(o, 'sine', 1568, 1568, 0.1, 0.002, 0.22, 0.055);
      this.tonePing(o, 'triangle', 3136, 3136, 0.025, 0.002, 0.12, 0.055);
    } else if (grade === 'poor' || grade === 'loose') this.tonePing(o, 'triangle', 196, 147, 0.1, 0.003, 0.16);
    else this.tonePing(o, 'sine', grade === 'good' ? 880 : 660, grade === 'good' ? 880 : 640, 0.08, 0.002, 0.11);
  }
  ui(kind: 'move' | 'select' | 'back'): void {
    if (!this.ready) return;
    const f = { move: 620, select: 880, back: 440 }[kind];
    this.tonePing(this.uiBus, 'triangle', f, f * (kind === 'select' ? 1.5 : 1), 0.06, 0.002, 0.07);
  }
  /** Low double thump whose rate follows the pressure of the kick. */
  heartbeat(dt: number, pressure: number, active: boolean): void {
    if (!this.ready || !active || pressure < 0.45) {
      this.heart = 0.2;
      return;
    }
    this.heart -= dt;
    if (this.heart > 0) return;
    this.heart = 1.05 - 0.45 * pressure;
    this.tonePing(this.uiBus, 'sine', 62, 40, 0.42 * pressure, 0.01, 0.14);
    this.tonePing(this.uiBus, 'sine', 56, 38, 0.3 * pressure, 0.01, 0.13, 0.19);
  }
  suspend(paused: boolean): void {
    if (!this.ctx) return;
    void (paused ? this.ctx.suspend() : this.ctx.resume());
  }
}
