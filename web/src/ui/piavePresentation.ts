import { CAST } from '../audio/characters.ts';
import { smoothstep } from '../core/math.ts';
import { BRIEFING_SLIDES, getCaptionAtTime } from './briefingScript.ts';
import type { ScreenCallbacks } from './screens.ts';

export type PiaveScene = 'opening' | 'return' | number;

const orders = BRIEFING_SLIDES;
const chart = orders[1]!;
const imageWaitSec = 15;
export const PIAVE_OPENING = {
  audio: '/audio/piave/ramos-retrato.mp3',
  captionStartSec: 0.526,
  beachSec: 3.04,
  printSec: 4.4,
  durationSec: 4.9,
  printHoldSec: 0.30,
  dissolveSec: 0.60,
  roomHoldSec: 0.35,
} as const;
export const PIAVE_CLOSING = {
  audio: '/audio/piave/ramos-return.mp3',
  durationSec: 5.8,
  secondCaptionSec: 2.688,
  captionEndSec: 5.103,
} as const;

export class PiavePresentation {
  private readonly stage = document.createElement('div');
  private readonly caption: HTMLElement;
  private readonly pause: HTMLButtonElement;
  private readonly audioPrompt: HTMLButtonElement | null;
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private elapsed = 0;
  private handoffSec: number | null = null;
  private waiting = false;
  private blocked = false;
  private ended = false;
  private suspended = false;
  private manualPause = false;
  private generation = 0;
  scene: PiaveScene | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly callbacks: ScreenCallbacks,
    private readonly url: (path: string) => string,
  ) {
    this.caption = root.querySelector<HTMLElement>('.cutscene-caption')!;
    this.pause = root.querySelector<HTMLButtonElement>('[data-action="piave-pause"]')!;
    this.audioPrompt = root.querySelector<HTMLButtonElement>('[data-role="cutscene-audio-prompt"]');
    this.stage.className = 'piave-stage';
    this.stage.innerHTML = `
      <svg viewBox="0 0 720 228" aria-hidden="true" fill="none" stroke="#8f301f" stroke-width="5">
        <path class="outbound" pathLength="1" d="M19.1 113H202.336H271"/>
        <path class="rail" pathLength="1" d="M221.5 190C249 190 276.5 104.2 304 104.2H364.5"/>
        <circle class="crossing" cx="364.5" cy="104.2" r="32"/>
        <g class="pair"><circle cx="536" cy="110" r="18"/><circle cx="640" cy="110" r="18"/></g>
        <path class="home" pathLength="1" d="M364.5 104.2H402C464 104.2 464 27 402 27H272C182 27 193 113 139 113H18"/>
      </svg>`;
    root.prepend(this.stage);
  }

  get paused(): boolean { return this.manualPause || this.suspended; }

  get prop(): number | undefined {
    if (this.scene === null || typeof this.scene === 'number') return undefined;
    const duration = this.scene === 'return' ? PIAVE_CLOSING.durationSec : PIAVE_OPENING.durationSec;
    if (this.waiting || this.handoffSec !== null) return 0;
    return Math.max(0, Math.min(1, this.elapsed / 0.15, (duration - this.elapsed) / 0.5));
  }

  togglePause(): void {
    if (this.scene === null || this.pause.hidden) return;
    this.manualPause = !this.manualPause;
    this.pause.textContent = this.manualPause ? 'RETOMAR' : 'PAUSAR';
    this.syncPause();
  }

  suspend(value: boolean): void {
    if (value === this.suspended) return;
    this.suspended = value;
    if (this.scene !== null) this.syncPause();
  }

  private syncPause(): void {
    this.root.classList.toggle('piave-paused', this.paused);
    this.callbacks.onPauseBriefing?.(this.paused);
  }

  private load(name: string, src: string, alt: string): void {
    if (this.images.has(name)) return;
    const image = document.createElement('img');
    image.dataset.frame = name;
    image.alt = alt;
    image.hidden = true;
    image.onload = async () => {
      try {
        await image.decode?.();
        image.dataset.ready = 'yes';
      } catch {
        image.dataset.ready = 'failed';
      }
    };
    image.onerror = () => { image.dataset.ready = 'failed'; };
    image.src = this.url(src);
    this.stage.prepend(image);
    this.images.set(name, image);
  }

  private display(name: string): void {
    const image = this.images.get(name);
    if (image?.dataset.ready !== 'yes' || !image.hidden) return;
    const prior = this.images.get(this.root.dataset.picture ?? '');
    this.stage.style.backgroundImage = name === 'room' && prior ? `url("${prior.src}")` : '';
    for (const other of this.images.values()) other.hidden = other !== image;
    this.root.dataset.picture = name;
  }

  start(scene: PiaveScene, previous = ''): void {
    this.generation++;
    const cue = typeof scene === 'number' ? orders[scene]! : scene === 'return' ? PIAVE_CLOSING : PIAVE_OPENING;
    const cueAudio = this.url(cue.audio);
    this.callbacks.onStopBriefingAudio?.(cueAudio);
    this.scene = scene;
    this.waiting = true;
    this.blocked = false;
    this.ended = false;
    this.elapsed = 0;
    this.handoffSec = null;
    if (this.audioPrompt) this.audioPrompt.hidden = true;
    this.root.style.removeProperty('--room-opacity');
    this.caption.textContent = '';
    this.caption.setAttribute('aria-label', typeof scene === 'number' ? CAST.commander.name : CAST.ramos.name);
    this.root.dataset.piave = typeof scene === 'number' ? 'orders' : scene;
    this.stage.classList.remove('crossing', 'pair', 'bend');
    this.stage.style.removeProperty('--trace');
    if (previous) this.stage.style.backgroundImage = `url("${previous}")`;
    if (this.manualPause) this.togglePause();
    else if (this.suspended) this.syncPause();
    this.callbacks.onPreloadBriefingAudio?.(cueAudio);
    if (scene === 'return') {
      this.load('return', '/briefing/piave/03-return.webp', 'A asa do P-47 sobre a ponte destruída e os trilhos partidos.');
    } else {
      if (typeof scene !== 'number') {
        this.load('print', '/briefing/piave/01-print.webp', 'Ramos segura uma fotografia do casamento com Inah.');
        this.load('inah', '/briefing/piave/02-inah.webp', 'Inah olha para trás na praia.');
      }
      this.load('room', orders[0]!.image, 'O comandante apresenta a missão do Piave.');
      this.load('chart', chart.image, chart.imageAlt!);
    }
    this.tick(0);
  }

  private handoff(t: number): boolean {
    const { printHoldSec, dissolveSec, roomHoldSec } = PIAVE_OPENING;
    const room = this.images.get('room')!;
    if (!room.dataset.ready && t > printHoldSec) {
      this.elapsed += t - printHoldSec;
      if (this.elapsed < imageWaitSec) t = printHoldSec;
      else room.dataset.ready = 'failed';
    }
    this.handoffSec = t;
    if (t <= printHoldSec) return false;
    const fade = t - printHoldSec;
    const opacity = this.reducedMotion.matches
      ? Number(fade >= dissolveSec / 2) : smoothstep(0, dissolveSec, fade);
    if (opacity > 0) this.display('room');
    this.root.style.setProperty('--room-opacity', String(opacity));
    return t >= printHoldSec + dissolveSec + roomHoldSec;
  }

  tick(dt: number): boolean {
    const scene = this.scene;
    if (scene === null || this.paused) return false;
    if (this.handoffSec !== null) return this.handoff(this.handoffSec + dt);
    const slide = typeof scene === 'number' ? orders[scene]! : null;
    const cue = slide ?? (scene === 'return' ? PIAVE_CLOSING : PIAVE_OPENING);
    if (this.waiting) {
      this.elapsed += dt;
      const frame = slide ? scene === 0 ? 'room' : 'chart' : scene === 'return' ? 'return' : 'print';
      const pending = (name: string) => !this.images.get(name)?.dataset.ready;
      if (this.elapsed < imageWaitSec && (pending(frame) || (frame === 'print' && pending('inah')))) return false;
      this.elapsed = 0;
      this.waiting = false;
      this.display(frame);
      const generation = this.generation;
      this.callbacks.onPlayBriefingAudio?.(this.url(cue.audio),
        () => { if (generation === this.generation) this.ended = true; },
        () => {
          if (generation !== this.generation) return;
          this.blocked = true;
          if (this.audioPrompt) this.audioPrompt.hidden = false;
        },
        () => {
          if (generation !== this.generation) return;
          this.blocked = false;
          if (this.audioPrompt) this.audioPrompt.hidden = true;
        });
      const next = typeof scene === 'number' ? orders[scene + 1] : scene === 'return' ? null : orders[0];
      if (next) this.callbacks.onPreloadBriefingAudio?.(this.url(next.audio));
      dt = 0;
    }
    const audio = this.blocked ? null : this.callbacks.onGetBriefingAudioTime?.();
    if (audio === 'pending') return false;
    const t = this.ended ? cue.durationSec : audio ?? this.elapsed + dt;
    this.elapsed = t;
    let text = '';
    if (slide) {
      text = t < slide.durationSec ? getCaptionAtTime(slide, t) : '';
      const range = slide.captions[scene === 3 ? 2 : 1]!;
      const trace = scene === 1 && t < range.startSec ? t / range.startSec
        : (t - range.startSec) / (range.endSec - range.startSec);
      this.stage.style.setProperty('--trace', String(Math.min(1, Math.max(0, trace))));
      this.stage.classList.toggle('bend', scene === 1 && t >= range.startSec);
      this.stage.classList.toggle('crossing', scene === 2);
      this.stage.classList.toggle('pair', scene === 2 && t >= range.startSec && t < range.endSec);
    } else if (scene === 'return') {
      text = t < PIAVE_CLOSING.secondCaptionSec ? 'Subi fazendo a curva.'
        : t < PIAVE_CLOSING.captionEndSec ? 'Lá embaixo, vi as explosões.' : '';
    } else {
      const { captionStartSec, beachSec, printSec } = PIAVE_OPENING;
      this.display(t >= beachSec && t < printSec ? 'inah' : 'print');
      if (t >= captionStartSec && t < printSec) text = 'Eu olhava pro retrato e quase ouvia a voz dela.';
    }
    if (this.caption.textContent !== text) this.caption.textContent = text;
    const finished = this.ended || (audio == null && t >= cue.durationSec);
    if (scene !== 'opening' || !finished) return finished;
    this.elapsed = 0;
    return this.handoff(t - cue.durationSec);
  }

  cancel(): void {
    if (this.scene === null) return;
    this.generation++;
    this.callbacks.onStopBriefingAudio?.();
    if (this.paused) this.callbacks.onPauseBriefing?.(false);
    this.manualPause = false;
    this.blocked = false;
    if (this.audioPrompt) this.audioPrompt.hidden = true;
    this.pause.textContent = 'PAUSAR';
    this.root.classList.remove('piave-paused');
    this.caption.textContent = '';
    this.scene = null;
    this.root.style.removeProperty('--room-opacity');
    delete this.root.dataset.piave;
    delete this.root.dataset.picture;
    this.stage.removeAttribute('style');
    for (const image of this.images.values()) {
      image.onload = image.onerror = null;
      image.remove();
    }
    this.images.clear();
  }
}
