import { waitingForSpeech, type SpeechClock } from '../audio/radioQueue.ts';
import type { Object3D, Scene, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MEMORY_LINES, SEGUNDA_MEMORY_MASTERS, type MemoryCue, type MemoryMasters } from '../audio/segundaAudio.ts';
import { FixedTimestepClock } from '../core/clock.ts';
import type { ControllerBrand, GamepadUiActions, InputMode, InputSource } from '../core/input.ts';
import { CADET_FLIGHT, SegundaMemoryFlight, type MemoryPhase } from '../mission/segundaMemoryFlight.ts';
import { TouchControls } from '../platform/touchControls.ts';
import { APPROACH_SECONDS, SegundaMemoryView } from '../world/segundaMemoryView.ts';
import { resolvePublicUrl } from './screens.ts';

export interface MemoryPlayback {
  cue: MemoryCue | null;
  seconds: number;
  clock?: SpeechClock;
  phase: MemoryPhase;
  paused: boolean;
  fadeSeconds: number;
  phaseSeconds?: number;
}

const boardingCaptions = MEMORY_LINES.boarding[0].split(/(?<=\.) /);
const boardingPauseSec = 2.88;

function label(node: HTMLElement, value: string) {
  if (node.textContent !== value) node.textContent = value;
}

export class SegundaMemory {
  private readonly root = document.createElement('div');
  private readonly heading = document.createElement('div');
  private readonly title = document.createElement('div');
  private readonly caption = document.createElement('div');
  private readonly transcript = document.createElement('div');
  private readonly hint = document.createElement('div');
  private readonly veil = document.createElement('div');
  private readonly pause = this.button('Pausar', 'pause', () => {
    this.localPause = !this.localPause;
    this.suspend(this.externalPause);
  });
  private readonly skip = this.button('Pular', 'skip', () => this.flight?.skip());
  private readonly help = this.button('Voar junto', 'help', () => this.flight?.assistJoinOrPass());
  private readonly left = this.button('Esquerda', 'left', () => this.flight?.assistTurn(-1));
  private readonly right = this.button('Direita', 'right', () => this.flight?.assistTurn(1));
  private readonly clock = new FixedTimestepClock();
  private plates: HTMLImageElement[] = [];
  private trainer?: Object3D;
  private loading?: Promise<void>;
  private flight?: SegundaMemoryFlight;
  private view?: SegundaMemoryView;
  private touch?: TouchControls;
  private previousFocus?: HTMLElement;
  private localPause = false;
  private externalPause = false;
  private elapsed = 0;
  private phaseSeconds = 0;
  private cadetsStartedAt = 0;
  private cue: MemoryCue | null = null;
  private cueSeconds = 0;
  private speech: SpeechClock = {};
  private fade = 0.45;

  constructor(parent: HTMLElement, private readonly keyboard: InputSource,
    private readonly reset: () => void, private readonly playback?: (state: MemoryPlayback | null) => void,
    private readonly masters: MemoryMasters = SEGUNDA_MEMORY_MASTERS) {
    this.root.className = 'segunda-memory';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Ramos e Peixoto');
    this.title.className = 'memory-place';
    this.heading.className = 'segunda-memory-heading';
    this.caption.className = 'segunda-memory-caption';
    this.caption.setAttribute('aria-hidden', 'true');
    this.transcript.className = 'segunda-memory-transcript';
    this.hint.className = 'segunda-memory-hint';
    this.veil.className = 'segunda-memory-veil';
    this.heading.append(this.title, this.caption, this.transcript);
    for (const node of [this.heading, this.hint]) {
      node.setAttribute('aria-live', 'polite');
      node.setAttribute('aria-atomic', 'true');
    }
    this.root.append(this.veil, this.heading, this.hint, this.pause, this.skip, this.help, this.left, this.right);
    this.root.addEventListener('keydown', event => {
      if (event.code === 'Tab') {
        event.preventDefault();
        this.navigate(event.shiftKey ? -1 : 1);
      }
    });
    parent.append(this.root);
  }

  private button(text: string, name: string, action: () => void) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'segunda-memory-' + name;
    button.textContent = text;
    button.onclick = action;
    return button;
  }

  private navigate(direction: number) {
    const buttons = [this.pause, this.skip, this.help, this.left, this.right].filter(b => !b.hidden);
    const index = buttons.findIndex(b => b === document.activeElement);
    buttons[(index + direction + buttons.length) % buttons.length]?.focus();
  }

  gamepad(ui: GamepadUiActions) {
    if (ui.cancel) this.skip.click();
    else if (ui.pause) this.pause.click();
    else if (ui.navY) this.navigate(ui.navY);
    else if (ui.confirm && document.activeElement instanceof HTMLButtonElement &&
      this.root.contains(document.activeElement)) document.activeElement.click();
  }

  get active() { return !!this.flight; }
  get ready() { return !!this.trainer; }
  get paused() { return this.flight?.paused ?? false; }
  get entering() { return this.flight?.phase === 'approach' && this.phaseSeconds < this.fade; }
  get onDeck() { return this.flight?.phase === 'deck'; }
  get speed() { return this.flight && (this.flight.canSteer || this.flight.phase === 'closing') ? this.flight.planes.ramos.speed : undefined; }
  get power() {
    return this.flight && this.flight.phase !== 'italy' && this.flight.phase !== 'approach'
      ? this.flight.throttle : undefined;
  }

  prepare() {
    this.loading ??= Promise.all([
      new GLTFLoader().loadAsync(resolvePublicUrl('/assets/cadet_trainer.glb')),
      ...['boarding', 'wake'].map(async name => {
        const image = new Image();
        image.className = 'segunda-memory-plate';
        image.alt = name === 'boarding' ? 'Peixoto embarca com a mochila.' : 'Os meninos observam a esteira do navio.';
        image.src = resolvePublicUrl('/briefing/segunda/' + name + '.webp');
        await image.decode();
        return image;
      }),
    ] as const).then(([model, ...plates]) => {
      this.trainer = model.scene;
      this.plates = plates;
    }).catch(() => {});
    return this.loading;
  }

  start(scene: Scene, onEnd: () => void) {
    if (!this.trainer || this.active) return false;
    try {
      this.view = new SegundaMemoryView(scene, this.trainer);
    } catch {
      return false;
    }
    this.flight = new SegundaMemoryFlight(() => {
      this.cancel();
      onEnd();
    });
    this.reset();
    this.clock.reset();
    this.localPause = this.externalPause = false;
    this.elapsed = this.phaseSeconds = this.cueSeconds = 0;
    this.say(null);
    this.fade = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.12 : 0.45;
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    this.root.prepend(...this.plates);
    this.root.hidden = false;
    this.paint('keyboard', 'generic');
    this.pause.focus({ preventScroll: true });
    return true;
  }

  cancel() {
    if (!this.flight) return;
    this.flight.cancel();
    this.flight = undefined;
    this.touch?.dispose();
    this.touch = undefined;
    this.view?.dispose();
    this.view = undefined;
    this.plates.forEach(image => image.remove());
    this.root.hidden = true;
    this.playback?.(null);
    this.reset();
    const focus = this.previousFocus;
    this.previousFocus = undefined;
    queueMicrotask(() => { if (!this.active) focus?.focus({ preventScroll: true }); });
  }

  suspend(external: boolean) {
    this.externalPause = external;
    const paused = external || this.localPause;
    if (!this.flight || this.paused === paused) return;
    this.flight.setSuspended(paused);
    this.reset();
    this.touch?.clearHeldActions();
    this.touch?.syncThrottle();
    if (paused) this.touch?.setVisible(false);
    label(this.pause, this.localPause ? 'Continuar' : 'Pausar');
    this.publish();
  }

  private publish() {
    if (this.flight) this.playback?.({ cue: this.cue, clock: this.speech, seconds: this.cueSeconds,
      phase: this.flight.phase, phaseSeconds: this.phaseSeconds, paused: this.paused, fadeSeconds: this.fade });
  }

  private say(cue: MemoryCue | null) {
    this.cue = cue;
    this.speech = {};
    this.cueSeconds = 0;
  }

  private cueDuration(cue: MemoryCue): number {
    return Math.max(MEMORY_LINES[cue][1], this.masters[cue]?.durationSec ?? 0);
  }

  private get closingFadeTime() {
    return Math.min(this.phaseSeconds - CADET_FLIGHT.closingSec, this.cueSeconds - CADET_FLIGHT.quietSec);
  }

  private step(dt: number, touchAssist: boolean, invertPitch: boolean) {
    const flight = this.flight;
    if (!flight || flight.paused) return;
    const before = flight.phase;
    flight.step(dt, (this.touch ?? this.keyboard).sample(dt), touchAssist, invertPitch);
    this.elapsed += dt;
    this.phaseSeconds += dt;
    if (!waitingForSpeech(this.speech, dt)) this.cueSeconds += dt;
    if (this.cue && this.cueSeconds + 1e-9 >= this.cueDuration(this.cue)) {
      switch (this.cue) {
        case 'lead': this.say('reply'); break;
        case 'reply': this.say(null); flight.allowPass(); break;
        case 'joel': this.say('italy'); break;
        default: this.say(null);
      }
    }
    if (flight.phase === 'approach' && this.phaseSeconds >= APPROACH_SECONDS) {
      flight.startDeck();
      this.say(null);
    } else if (flight.phase === 'deck' && this.phaseSeconds >= 0.7 && this.phaseSeconds - dt < 0.7) {
      this.say('boarding');
    } else if (flight.phase === 'deck' && !this.cue && this.cueSeconds + 1e-9 >= 2) {
      flight.startCadets();
      this.cadetsStartedAt = this.elapsed;
      this.say('join');
    } else if (flight.settled && !this.cue) this.say('lead');
    else if (flight.phase === 'closing' && before !== 'closing') this.say('laugh');
    else if (flight.phase === 'closing' && !this.cue && this.closingFadeTime + 1e-9 >= this.fade) {
      flight.startItalyReturn();
      this.say('joel');
    } else if (flight.phase === 'italy' && !this.cue && this.cueSeconds + 1e-9 >= 0.8) flight.complete();
    if (before !== flight.phase) this.phaseSeconds = 0;
  }

  tick(dt: number, mode: InputMode, brand: ControllerBrand, invertPitch = false) {
    if (!this.flight || this.paused) return;
    this.clock.step(dt, step => this.step(step, mode === 'touch', invertPitch));
    if (this.flight) this.paint(mode, brand);
  }

  private paint(mode: InputMode, brand: ControllerBrand) {
    const flight = this.flight!;
    const { phase, assist } = flight;
    if (mode === 'touch' && !this.touch) {
      this.touch = new TouchControls(this.root, {
        base: this.keyboard, getThrottle: () => flight.throttle,
        cadet: true, allowTakeoffThrottlePreset: () => false,
      });
    }
    this.touch?.setVisible(mode === 'touch' && flight.canSteer);
    this.help.hidden = assist !== 'join' && assist !== 'pass';
    this.left.hidden = this.right.hidden = assist !== 'choose';
    if ([this.help, this.left, this.right].some(b => b.hidden && document.activeElement === b)) this.pause.focus();
    label(this.pause, 'Pausar');
    label(this.hint, flight.hint(mode, brand));
    const cadetSeconds = this.elapsed - this.cadetsStartedAt;
    const place = this.onDeck && this.phaseSeconds < 3 ? 'Maceió · Brasil'
      : phase === 'italy' && this.phaseSeconds < 3 ? 'Itália · Dezembro de 1944'
      : (phase === 'join' || phase === 'alongside') && cadetSeconds < 6
        ? cadetSeconds < 3 ? 'Campo dos Afonsos · Rio de Janeiro' : 'Voo e falas imaginados' : '';
    label(this.title, place);
    const placeTime = this.onDeck || phase === 'italy' ? this.phaseSeconds : cadetSeconds % 3;
    this.title.style.opacity = String(Math.min(1, placeTime / this.fade, (3 - placeTime) / this.fade));
    this.publish();
    const line = this.cue && !this.speech.waitSec ? MEMORY_LINES[this.cue][0] : '';
    label(this.transcript, line);
    label(this.caption, line && this.cue === 'boarding'
      ? 'Ramos: ' + boardingCaptions[this.cueSeconds < boardingPauseSec ? 0 : 1]
      : line);
    const time = this.phaseSeconds;
    const opacity = (seconds: number) => String(Math.max(0, Math.min(1, seconds / this.fade)));
    const deck = this.onDeck ? 1 : phase === 'join' ? 1 - time / this.fade : 0;
    this.plates[0]!.style.opacity = opacity((this.onDeck ? 1 : 0) * time);
    this.plates[1]!.style.opacity = this.onDeck ? opacity(time - 3.2) : String(Math.max(0, deck));
    const leaving = phase === 'italy' && !this.cue;
    this.veil.classList.toggle('is-dark', phase === 'approach' || leaving);
    this.veil.style.opacity = phase === 'approach' ? opacity(this.fade - Math.abs(time - this.fade))
      : phase === 'closing' && !this.cue ? opacity(this.closingFadeTime)
      : leaving ? opacity(this.cueSeconds - (0.8 - this.fade))
      : phase === 'italy' ? opacity(this.fade - time) : '0';
  }

  render(renderer: WebGLRenderer) {
    if (!this.flight || !this.view) return;
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    if (!width || !height) return;
    const style = getComputedStyle(this.root);
    const inset = (value: string) => parseFloat(value) || 0;
    const frame = {
      width, height,
      left: Math.min(width * 0.35, 158 + inset(style.paddingLeft)),
      right: Math.min(width * 0.38, 198 + inset(style.paddingRight)),
      top: Math.min(height * 0.4, 76 + inset(style.paddingTop)),
      bottom: Math.min(height * 0.35, 64 + inset(style.paddingBottom)),
    };
    if (this.onDeck && this.phaseSeconds < this.fade) {
      this.view.render(renderer, { phase: 'approach', planes: this.flight.planes }, frame, APPROACH_SECONDS, this.elapsed);
    } else {
      this.view.render(renderer, this.flight, frame, this.phaseSeconds, this.elapsed);
    }
  }
}
