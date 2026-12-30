import { paintedScene } from '../render/assetRecovery.ts';
import { CAST } from '../audio/characters.ts';
import { waitingForSpeech, type SpeechClock } from '../audio/radioQueue.ts';
import type { Object3D, Scene, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MEMORY_LINES, SEGUNDA_MEMORY_MASTERS, type MemoryCue, type MemoryMasters } from '../audio/segundaAudio.ts';
import { FixedTimestepClock } from '../core/clock.ts';
import { createFlightInput } from '../core/input.ts';
import type {
  ControllerBrand,
  FlightControlScheme,
  GamepadUiActions,
  InputMode,
  InputSource,
} from '../core/input.ts';
import { CADET_FLIGHT, SegundaMemoryFlight, type MemoryPhase } from '../mission/segundaMemoryFlight.ts';
import { TouchControls } from '../platform/touchControls.ts';
import { WING_DIP_SEC, SegundaMemoryView } from '../world/segundaMemoryView.ts';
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

const idle = createFlightInput();
const captionCuts: Partial<Record<MemoryCue, number[]>> = {
  wing: [3.205],
  field: [2.361],
  boarding: [2.352, 5.197],
  lead: [1.422],
};

function caption(cue: MemoryCue, seconds: number) {
  const line = MEMORY_LINES[cue][0];
  const cuts = captionCuts[cue];
  if (!cuts) return line;
  const prefix = `${CAST.ramos.name}: `;
  const sentences = line.slice(prefix.length).split(cue === 'wing' ? /(?<=,) / : /(?<=\.) /);
  const index = cuts.filter(start => seconds >= start).length;
  return prefix + sentences[index];
}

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
  private readonly requests = new Map<string, Promise<void>>();
  readonly failures = new Set<string>();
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
  private cuePublished = false;
  private fade = 0.45;
  private joelOnLeft!: () => boolean;
  private joinedCalled = false;
  private greeted = false;
  private deckCut = 0;

  constructor(parent: HTMLElement, private readonly keyboard: InputSource,
    private readonly reset: () => void, private readonly playback?: (state: MemoryPlayback | null) => void,
    private readonly masters: MemoryMasters = SEGUNDA_MEMORY_MASTERS) {
    this.root.className = 'segunda-memory';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', `${CAST.ramos.name} e ${CAST.peixoto.name}`);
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

  private navigate(direction: number, wrap = true) {
    const buttons = [this.pause, this.skip, this.help, this.left, this.right].filter(b => !b.hidden);
    if (buttons.length === 0) return;
    const index = buttons.findIndex(b => b === document.activeElement);
    if (index < 0) {
      buttons[0]?.focus();
      return;
    }
    const next = wrap
      ? (index + direction + buttons.length) % buttons.length
      : Math.max(0, Math.min(buttons.length - 1, index + direction));
    buttons[next]?.focus();
  }

  gamepad(ui: GamepadUiActions) {
    if (ui.cancel) this.skip.click();
    else if (ui.pause) this.pause.click();
    else if (ui.navX || ui.navY) this.navigate(ui.navX || ui.navY, false);
    else if (ui.confirm) {
      if (document.activeElement instanceof HTMLButtonElement && this.root.contains(document.activeElement)) {
        document.activeElement.click();
      } else {
        this.pause.focus();
      }
    }
  }

  get active() { return !!this.flight; }
  get ready() { return !!this.trainer && !!this.plates[0] && !!this.plates[1]; }
  get paused() { return this.flight?.paused ?? false; }
  get entering() { return this.flight?.phase === 'approach' && this.phaseSeconds < this.fade; }
  get onDeck() { return this.flight?.phase === 'deck'; }
  get speed() { return this.flight && (this.flight.canSteer || this.flight.phase === 'closing') ? this.flight.planes.ramos.speed : undefined; }
  get power() {
    return this.speed === undefined ? undefined : this.flight?.throttle;
  }

  prepare() {
    const load = (id: string, fetch: () => Promise<void>) => {
      const current = this.requests.get(id);
      if (current) return current;
      const request = fetch().then(() => {
        this.failures.delete(id);
      }, () => {
        this.failures.add(id);
        this.requests.delete(id);
      });
      this.requests.set(id, request);
      return request;
    };
    return Promise.all([
      load('cadet_trainer', async () => {
        const model = await new GLTFLoader().loadAsync(resolvePublicUrl('/assets/cadet_trainer.glb'));
        this.trainer = paintedScene(model);
      }),
      ...['boarding', 'wake'].map((name, index) => load(name + '.webp', async () => {
        const image = new Image();
        image.className = 'segunda-memory-plate';
        image.alt = name === 'boarding'
          ? 'À esquerda, Ramos oferece um lugar no banco a Peixoto, que embarca em Maceió com a pasta de couro.'
          : 'Ramos à esquerda e Peixoto à direita observam a esteira do navio e o porto de Maceió ao longe.';
        image.src = resolvePublicUrl('/briefing/segunda/' + name + '.webp');
        await image.decode();
        this.plates[index] = image;
      })),
    ]);
  }

  start(scene: Scene, onEnd: (joinedCalled: boolean) => void, joelOnLeft = () => false) {
    if (!this.ready || !this.trainer || this.active) return false;
    try {
      this.view = new SegundaMemoryView(scene, this.trainer);
    } catch {
      return false;
    }
    this.joelOnLeft = joelOnLeft;
    this.joinedCalled = this.greeted = false;
    this.flight = new SegundaMemoryFlight(() => {
      this.cancel();
      onEnd(this.joinedCalled);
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
    this.cuePublished = true;
    if (this.flight) this.playback?.({ cue: this.cue, clock: this.speech, seconds: this.cueSeconds,
      phase: this.flight.phase, phaseSeconds: this.phaseSeconds, paused: this.paused, fadeSeconds: this.fade });
  }

  private say(cue: MemoryCue | null) {
    this.cue = cue;
    this.cuePublished = false;
    this.speech = {};
    this.cueSeconds = 0;
  }

  private cueDuration(cue: MemoryCue): number {
    return Math.max(MEMORY_LINES[cue][1], this.masters[cue]?.durationSec ?? 0);
  }

  private get closingFadeTime() {
    return this.phaseSeconds - CADET_FLIGHT.closingSec;
  }

  private step(dt: number, touchAssist: boolean, invertPitch: boolean) {
    const flight = this.flight;
    if (!flight || flight.paused) return;
    const before = flight.phase;
    const steering = flight.canSteer;
    // BrowserInput also polls the pad for pause and skip during the film.
    const input = (this.touch ?? this.keyboard).sample(dt);
    flight.step(dt, steering ? input : idle, touchAssist, invertPitch, this.cue === 'reply');
    if (!steering && flight.canSteer) this.reset();
    this.elapsed += dt;
    this.phaseSeconds += dt;
    // A render frame can contain several physics ticks before the audio callback.
    if ((!this.cue || this.cuePublished) && !waitingForSpeech(this.speech, dt)) this.cueSeconds += dt;
    if (this.cue && this.cueSeconds + 1e-9 >= this.cueDuration(this.cue)) {
      switch (this.cue) {
        case 'wing': this.say('field'); break;
        case 'field':
          this.deckCut = this.phaseSeconds;
          flight.startDeck();
          this.say(null);
          break;
        case 'boarding': this.say('friendship'); break;
        case 'lead': this.say(null); flight.allowPass(); break;
        case 'joel': this.say('italy'); break;
        default: this.say(null);
      }
    }
    if (flight.phase === 'approach' && !this.cue && this.phaseSeconds + 1e-9 >= WING_DIP_SEC) {
      this.say('wing');
    } else if (flight.phase === 'deck' && before === 'deck' && this.phaseSeconds >= 0.7 && this.phaseSeconds - dt < 0.7) {
      this.say('boarding');
    } else if (flight.phase === 'deck' && !this.cue && this.cueSeconds + 1e-9 >= CADET_FLIGHT.quietSec) {
      flight.startCadets(this.fade);
      this.cadetsStartedAt = this.elapsed;
    } else if (flight.joiningPeixoto && !this.greeted) {
      this.greeted = true;
      this.say('join');
    } else if (flight.settled && !this.cue) this.say('lead');
    else if (flight.phase === 'choose' && before !== 'choose') this.say('reply');
    else if (before === 'closing' && this.closingFadeTime + 1e-9 >= this.fade) {
      flight.startItalyReturn();
      this.joinedCalled = this.joelOnLeft();
      this.say(this.joinedCalled ? 'joel' : null);
    } else if (flight.phase === 'italy' && !this.cue && this.cueSeconds + 1e-9 >= 0.8) flight.complete();
    if (before !== flight.phase) this.phaseSeconds = 0;
  }

  tick(
    dt: number,
    mode: InputMode,
    brand: ControllerBrand,
    invertPitch = false,
    scheme: FlightControlScheme = 'classic',
  ) {
    if (!this.flight || this.paused) return;
    this.clock.step(dt, step => this.step(step, mode === 'touch', invertPitch));
    if (this.flight) this.paint(mode, brand, scheme);
  }

  private paint(mode: InputMode, brand: ControllerBrand, scheme: FlightControlScheme = 'classic') {
    const flight = this.flight!;
    const { phase, assist } = flight;
    if (flight.canSteer && mode === 'touch' && !this.touch) {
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
    label(this.hint, this.cue === 'reply' ? '' : flight.hint(mode, brand, scheme));
    const cadetSeconds = this.elapsed - this.cadetsStartedAt;
    const place = this.onDeck && this.phaseSeconds < 3 ? 'Maceió · Brasil'
      : phase === 'italy' && this.phaseSeconds < 3 ? 'Itália · Dezembro de 1944'
      : (phase === 'join' || phase === 'alongside') && cadetSeconds < 3
        ? 'Campo dos Afonsos · Rio de Janeiro' : '';
    label(this.title, place);
    const placeTime = this.onDeck || phase === 'italy' ? this.phaseSeconds : Math.min(3, cadetSeconds);
    this.title.style.opacity = String(Math.min(1, placeTime / this.fade, (3 - placeTime) / this.fade));
    this.publish();
    const line = this.cue && !this.speech.waitSec ? MEMORY_LINES[this.cue][0] : '';
    label(this.transcript, line);
    label(this.caption, this.cue && line ? caption(this.cue, this.cueSeconds) : '');
    const time = this.phaseSeconds;
    const opacity = (seconds: number) => String(Math.max(0, Math.min(1, seconds / this.fade)));
    const deck = this.onDeck ? 1 : phase === 'join' && time + 1e-9 < this.fade ? 1 - time / this.fade : 0;
    this.plates[0]!.style.opacity = opacity((this.onDeck ? 1 : 0) * time);
    const wake = this.cue === 'friendship' ? this.cueSeconds : !this.cue && time > 0.7 ? this.fade : 0;
    this.plates[1]!.style.opacity = this.onDeck ? opacity(wake) : String(Math.max(0, deck));
    this.plates[0]!.hidden = !this.onDeck || wake >= this.fade;
    this.plates[1]!.hidden = this.onDeck ? wake <= 0 : deck <= 0;
    const leaving = phase === 'italy' && !this.cue && this.cueSeconds >= 0.8 - this.fade;
    this.veil.classList.toggle('is-dark', phase === 'approach' || leaving);
    this.veil.style.opacity = phase === 'approach' ? opacity(this.fade - Math.abs(time - this.fade))
      : phase === 'closing' && !this.cue ? opacity(this.closingFadeTime)
      : leaving ? opacity(this.cueSeconds - (0.8 - this.fade))
      : phase === 'italy' ? opacity(this.fade - (this.cue === 'joel' ? this.cueSeconds : time)) : '0';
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
    const fading = this.onDeck && this.phaseSeconds < this.fade;
    const shot = fading
      ? { phase: 'approach' as const, planes: this.flight.planes, paused: this.paused }
      : this.flight;
    if (this.view.render(renderer, shot, frame, fading ? this.deckCut : this.phaseSeconds, this.elapsed) === false) {
      this.flight.skip();
    }
  }
}
