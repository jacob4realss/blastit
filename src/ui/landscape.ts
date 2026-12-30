import { el } from './dom';

type Lockable = ScreenOrientation & { lock?: (o: string) => Promise<void> };
const root = () => document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

/** The match is played sideways. While a phone or tablet is held upright this covers the picture and the game waits. */
export class Landscape {
  readonly root: HTMLElement;
  private wanted = false;
  private entered = false;
  /** Nothing may move while this is true. */
  blocked = false;
  onChange: (blocked: boolean) => void = () => undefined;

  constructor(leave: () => void) {
    const phone = el('div.turning', { 'aria-hidden': 'true' }, el('div.device', {}, el('u'), el('s')));
    const coarse = matchMedia('(pointer: coarse)').matches;
    this.root = el(
      'div.rotate',
      { hidden: true, role: 'alertdialog', 'aria-labelledby': 'rotate-title' },
      phone,
      el('h2', { id: 'rotate-title' }, coarse ? 'Turn your device sideways' : 'Make the window wider than it is tall'),
      el('p', {}, 'Kick Off is played in landscape. The match is waiting and goes on where it stopped.'),
      el('div.row', {}, el('button', { type: 'button', class: 'tb go', onclick: () => void this.enter() }, 'Full screen'), el('button', { type: 'button', class: 'tb', onclick: leave }, 'Leave match')),
    );
    addEventListener('resize', () => this.check());
    document.addEventListener('fullscreenchange', () => !document.fullscreenElement && (this.entered = false));
  }

  /** Called when a match starts or ends. Starting comes from a tap, which is when browsers allow both requests. */
  want(on: boolean, screen = false): void {
    this.wanted = on;
    if (on && screen) void this.enter();
    if (!on) {
      try {
        (window.screen.orientation as Lockable | undefined)?.unlock?.();
      } catch {
        // Not locked, or not supported.
      }
      if (this.entered && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      this.entered = false;
    }
    this.check();
  }

  static get supported(): boolean {
    return !!(document.fullscreenEnabled && (root().requestFullscreen ?? root().webkitRequestFullscreen));
  }
  /** Full screen, then the orientation lock, which most phones only grant in full screen. Refusals are not errors. */
  async enter(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        const r = root();
        await (r.requestFullscreen ? r.requestFullscreen({ navigationUI: 'hide' }) : r.webkitRequestFullscreen?.());
        this.entered = true;
      }
    } catch {
      // An iPhone, or a page that may not go full screen: turning the phone by hand still works.
    }
    try {
      await (window.screen.orientation as Lockable | undefined)?.lock?.('landscape');
    } catch {
      // Desktop browsers and iOS refuse.
    }
    this.check();
  }

  check(): void {
    const b = this.wanted && innerHeight > innerWidth;
    if (b === this.blocked) return;
    this.blocked = b;
    this.root.hidden = !b;
    this.onChange(b);
  }
}
