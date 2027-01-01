import type { ChapterId } from '../mission/catalog.ts';

const locations = {
  prologue: 'Suzzara · Itália',
  suffolk: 'Suffolk · Estados Unidos',
  piave: 'Ponte do Piave · Itália',
  segunda: 'Pisa · Itália',
  rail: 'Itália · 10 de dezembro de 1944',
} satisfies Record<ChapterId | 'rail', string>;

export class FlightArrival {
  private readonly title = document.createElement('div');
  private remaining = 0;
  private reveal = 0;
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  constructor(private readonly hud: HTMLElement, private readonly canvas: HTMLCanvasElement) {
    this.title.className = 'flight-place';
    this.title.hidden = true;
    hud.append(this.title);
  }

  start(place: keyof typeof locations | null) {
    this.title.textContent = place ? locations[place] : '';
    if (!place) {
      this.title.hidden = true;
      this.canvas.style.opacity = '0';
    }
    this.remaining = 3;
    this.reveal = 0;
  }

  clear() {
    this.remaining = 0;
    this.title.hidden = true;
    this.canvas.style.opacity = '';
  }

  update(dt: number, paused: boolean) {
    if (!this.remaining) return;
    if (paused) {
      this.title.hidden = true;
      return;
    }
    const fade = this.motion.matches ? 0.12 : 0.45;
    this.reveal += dt;
    this.canvas.style.opacity = this.reveal < fade ? String(this.reveal / fade) : '';
    if (!this.title.textContent) {
      if (this.reveal >= fade) this.clear();
      return;
    }
    const title = this.title;
    title.hidden = false;
    const rect = title.getBoundingClientRect();
    const origin = title.offsetTop;
    let top = origin;
    const occupied = this.hud.querySelectorAll<HTMLElement>(
      '.hud-compass, .hud-pause, .hud-state, .hud-radio.is-visible, .hud-banner.is-visible, .hud-warning-item.is-visible',
    );
    const boxes = Array.from(occupied, node => node.getBoundingClientRect())
      .filter(box => box.width && box.left < rect.right + 4 && box.right > rect.left - 4)
      .sort((a, b) => a.top - b.top);
    for (const box of boxes) {
      if (top < box.bottom + 4 && top + rect.height + 4 > box.top) top = box.bottom + 4;
    }
    if (top + rect.height > window.innerHeight / 2 - 32) {
      title.hidden = true;
      return;
    }
    title.style.transform = top === origin ? '' : `translateY(${top - origin}px)`;
    title.style.opacity = String(Math.min(1, this.reveal / fade, this.remaining / fade));
    this.remaining = Math.max(0, this.remaining - dt);
    if (!this.remaining) this.clear();
  }
}
