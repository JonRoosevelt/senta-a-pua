import { prepareFrame, renderCaption } from './campaignFrame.ts';
import { CAST } from '../audio/characters.ts';
import { BRIEFING_SLIDES, getCaptionAtTime } from './briefingScript.ts';
import type { ScreenCallbacks } from './screens.ts';

export type PiaveScene = 'opening' | 'return' | number;

const orders = BRIEFING_SLIDES;
const chart = orders[1]!;
function diary(audio: string, durationSec: number, text: string) {
  return { template: 'cutscene', speaker: CAST.ramos.name, audio, durationSec,
    captions: [{ startSec: 0, endSec: durationSec, text }] } as const;
}

export const opening = [
  diary('/audio/piave/ramos-inah-diario-01.mp3', 2.19, 'Voei tranquilo.'),
  diary('/audio/piave/ramos-inah-diario-02.mp3', 3.98, 'Só pensei na minha mulher, a Inah, na hora de decolar.'),
];
export const PIAVE_CLOSING = {
  secondCaptionSec: 2.688, captionEndSec: 5.103,
  template: 'cutscene', speaker: CAST.ramos.name, audio: '/audio/piave/ramos-return.mp3', durationSec: 5.8,
  captions: [
    { startSec: 0, endSec: 2.688, text: 'Subi fazendo a curva.' },
    { startSec: 2.688, endSec: 5.103, text: 'Lá embaixo, vi as explosões.' },
  ],
} as const;

export class PiavePresentation {
  private readonly stage = document.createElement('div');
  private readonly caption: HTMLElement;
  private readonly images = new Map<string, HTMLImageElement>();
  private elapsed = 0;
  private blocked = false;
  private readonly audioPrompt: HTMLButtonElement | null;
  private phrase = 0;
  private waiting = false;
  private ended = false;
  private generation = 0;
  scene: PiaveScene | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly callbacks: ScreenCallbacks,
    private readonly url: (path: string) => string,
  ) {
    this.caption = root.querySelector<HTMLElement>('.cutscene-caption')!;
    this.audioPrompt = root.querySelector('[data-role="cutscene-audio-prompt"]');
    this.stage.className = 'piave-stage';
    this.stage.innerHTML = `
      <svg viewBox="0 0 720 228" aria-hidden="true" fill="none" stroke="#8f301f" stroke-width="5">
        <path class="outbound" pathLength="1" d="M19.1 113H202.336H271"/>
        <path class="rail" pathLength="1" d="M221.5 190C249 190 276.5 104.2 304 104.2H364.5"/>
        <circle class="crossing" cx="364.5" cy="104.2" r="32"/>
        <g class="pair"><circle cx="536" cy="110" r="18"/><circle cx="640" cy="110" r="18"/></g>
        <path class="home" pathLength="1" d="M364.5 104.2H402C464 104.2 464 27 402 27H272C182 27 193 113 139 113H18"/>
      </svg>`;
    const route = document.createElement('div');
    route.className = 'chart-fallback';
    route.textContent = chart.imageAlt!;
    this.stage.append(route);
    root.prepend(this.stage);
  }


  get prop(): number | undefined {
    if (this.scene === null || typeof this.scene === 'number') return undefined;
    const duration = this.scene === 'return' ? PIAVE_CLOSING.durationSec : opening[this.phrase]!.durationSec;
    const start = this.scene === 'opening' && this.phrase === 1 ? 1 : this.elapsed / 0.15;
    const end = this.scene === 'opening' && this.phrase === 0 ? 1 : (duration - this.elapsed) / 0.5;
    return this.waiting ? 0 : Math.max(0, Math.min(1, start, end));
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
    this.stage.style.backgroundSize = name === 'room' ? 'cover' : 'contain';
    this.stage.style.backgroundPosition = name === 'room' ? 'center bottom' : 'center';
    for (const other of this.images.values()) other.hidden = other !== image;
    this.root.dataset.picture = name;
  }

  start(scene: PiaveScene, previous = ''): void {
    this.generation++;
    const cue = typeof scene === 'number' ? orders[scene]! : scene === 'return' ? PIAVE_CLOSING : opening[0]!;
    this.callbacks.onStopBriefingAudio?.(this.url(cue.audio));
    this.callbacks.onPreloadBriefingAudio?.(this.url(cue.audio));
    this.scene = scene;
    this.phrase = 0;
    this.blocked = false;
    if (this.audioPrompt) this.audioPrompt.hidden = true;
    this.waiting = true;
    this.ended = false;
    this.elapsed = 0;
    renderCaption(this.caption, null, '');
    const sequence = scene === 'opening' ? opening : scene === 'return' ? [PIAVE_CLOSING] : orders;
    prepareFrame(this.root, sequence[0]!, sequence);
    this.root.querySelector<HTMLElement>('.campaign-loading')!.hidden = false;
    this.root.dataset.piave = typeof scene === 'number' ? 'orders' : scene;
    this.stage.classList.remove('crossing', 'pair', 'bend');
    this.stage.style.removeProperty('--trace');
    if (previous) this.stage.style.backgroundImage = `url("${previous}")`;
    if (scene === 'return') {
      this.load('return', '/briefing/piave/03-return.webp', 'A asa do P-47 sobre a ponte destruída e os trilhos partidos.');
    } else {
      if (typeof scene !== 'number') {
        this.load('print', '/briefing/piave/01-print.webp', 'Ramos segura uma fotografia do casamento com Inah.');
      }
      this.load('room', orders[0]!.image, 'O comandante apresenta a missão do Piave.');
      this.load('chart', chart.image, chart.imageAlt!);
    }
    this.tick(0);
  }

  tick(dt: number): boolean {
    const scene = this.scene;
    if (scene === null) return false;
    const slide = typeof scene === 'number' ? orders[scene]! : null;
    const cue = slide ?? (scene === 'return' ? PIAVE_CLOSING : opening[this.phrase]!);
    if (this.waiting) {
      this.elapsed += dt;
      const frame = slide ? scene === 0 ? 'room' : 'chart' : scene === 'return' ? 'return' : 'print';
      const pending = (name: string) => !this.images.get(name)?.dataset.ready;
      if (this.elapsed < 15 && pending(frame)) return false;
      this.elapsed = 0;
      this.waiting = false;
      this.root.querySelector<HTMLElement>('.campaign-loading')!.hidden = true;
      this.display(frame);
      this.root.classList.toggle('chart-missing', frame === 'chart' && this.root.dataset.picture !== 'chart');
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
      const next = typeof scene === 'number' ? orders[scene + 1] : scene === 'return' ? null : opening[this.phrase + 1] ?? orders[0];
      if (next) this.callbacks.onPreloadBriefingAudio?.(this.url(next.audio));
      dt = 0;
    }
    const audio = this.blocked ? null : this.callbacks.onGetBriefingAudioTime?.();
    this.root.querySelector<HTMLElement>('.campaign-loading')!.hidden = audio !== 'pending';
    if (audio === 'pending') return false;
    const t = this.ended ? cue.durationSec : audio ?? this.elapsed + dt;
    this.elapsed = t;
    let text = '';
    if (slide) {
      text = getCaptionAtTime(slide, t);
      const range = slide.captions[1]!;
      const trace = scene === 1 && t < range.startSec ? t / range.startSec
        : (t - range.startSec) / (range.endSec - range.startSec);
      this.stage.style.setProperty('--trace', String(Math.min(1, Math.max(0, trace))));
      this.stage.classList.toggle('bend', scene === 1 && t >= range.startSec);
      this.stage.classList.toggle('crossing', scene === 2);
      this.stage.classList.toggle('pair', scene === 2 && t >= range.startSec && t < range.endSec);
    } else text = cue.captions.find(c => t >= c.startSec && t < c.endSec)?.text ?? '';
    if (text && text !== this.caption.textContent) this.callbacks.onVoiceCue?.();
    renderCaption(this.caption, cue.speaker, text);
    if (!this.ended && (audio != null || t < cue.durationSec)) return false;
    if (scene !== 'opening' || this.phrase === 1) return true;
    this.generation++;
    this.callbacks.onStopBriefingAudio?.(this.url(opening[1]!.audio));
    this.phrase++;
    this.blocked = false;
    if (this.audioPrompt) this.audioPrompt.hidden = true;
    this.waiting = true;
    this.ended = false;
    this.elapsed = 0;
    renderCaption(this.caption, null, '');
    return this.tick(0);
  }

  cancel(): void {
    if (this.scene === null) return;
    this.generation++;
    this.callbacks.onStopBriefingAudio?.();
    renderCaption(this.caption, null, '');
    this.scene = null;
    this.root.classList.remove('chart-missing');
    this.root.querySelector<HTMLElement>('.campaign-loading')!.hidden = true;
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
