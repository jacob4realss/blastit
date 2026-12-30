import type { Game } from '../game';
import { el, fill } from './dom';

/** F3 panel plus small transient notices such as a controller arriving. */
export class Diagnostics {
  readonly root = el('div.diag-wrap');
  private readonly panel = el('pre.diag', { hidden: true });
  private readonly toast = el('div.toast', { role: 'status' });
  private readonly times: number[] = [];
  private next = 0;
  private toastLeft = 0;

  constructor() {
    this.root.append(this.panel, this.toast);
  }
  toggle(): void {
    this.panel.hidden = !this.panel.hidden;
  }
  notice(text: string): void {
    fill(this.toast, text);
    this.toast.classList.add('on');
    this.toastLeft = 3;
  }

  /** Average and 1% worst frame time over the last few seconds, ms. */
  get frameStats(): { avg: number; p99: number } {
    const s = [...this.times].sort((a, b) => a - b);
    return { avg: s.reduce((a, b) => a + b, 0) / Math.max(1, s.length), p99: s[Math.floor(s.length * 0.99)] ?? 0 };
  }

  update(dt: number, g: Game, simMs: number): void {
    this.times.push(dt * 1000);
    if (this.times.length > 240) this.times.shift();
    if (this.toastLeft > 0 && (this.toastLeft -= dt) <= 0) this.toast.classList.remove('on');
    if (this.panel.hidden || (this.next -= dt) > 0) return;
    this.next = 0.2;
    const f = this.frameStats;
    const i = g.stage.pipeline.renderer.info;
    const k = g.kick?.match;
    const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    const p = g.match?.penalty;
    const b = p?.setup.world;
    this.panel.textContent = [
      `frame   ${f.avg.toFixed(1)} ms (${(1000 / Math.max(0.1, f.avg)).toFixed(0)} fps)  p99 ${f.p99.toFixed(1)} ms`,
      `sim     ${simMs.toFixed(2)} ms/frame at 120 Hz`,
      `draws   ${i.render.calls}  tris ${(i.render.triangles / 1e6).toFixed(2)} M  scale ${g.stage.pipeline.resolutionScale.toFixed(2)}`,
      `memory  ${i.memory.geometries} geometries  ${i.memory.textures} textures`,
      heap ? `heap    ${(heap.usedJSHeapSize / 1048576).toFixed(0)} MB` : '',
      k ? `match   ${k.state} ${k.clock.text}  players ${k.all.filter((q) => !q.out).length}  detail ${g.stage.squad.levels.join('/')}` : '',
      k ? `cost    computer players ${k.aiMs.toFixed(3)} ms per step  drawing setup ${g.kick!.drawMs.toFixed(2)} ms` : '',
      `state   ${g.match?.state ?? (k ? 'football' : 'menu')}`,
      p && b ? `ball    ${b.ballPos.toArray().map((v) => v.toFixed(2)).join(' ')}  ${b.ballVel.length().toFixed(1)} m/s  spin ${b.ballSpin.length().toFixed(0)} rad/s` : '',
      p ? `shot    power ${p.power.toFixed(2)}  sigma ${p.sigma.toFixed(2)} m  ${p.ring ? `ring ${p.ring.size().toFixed(2)} of ${p.ring.cycle.toFixed(2)} s` : `timing ${p.timing}`}${p.timingError !== null ? ` ${(p.timingError * 1000).toFixed(0)} ms` : ''}` : '',
      p ? `keeper  ${p.keeper.phase}${p.keeper.dive ? ` ${p.keeper.dive.vx.toFixed(1)} m/s, reach ${p.keeper.dive.reach.toFixed(2)} s` : ''}` : '',
      `pads    ${g.devices.pads.map((q) => q.id).join('; ') || 'none'}`,
    ].filter(Boolean).join('\n');
  }
}
