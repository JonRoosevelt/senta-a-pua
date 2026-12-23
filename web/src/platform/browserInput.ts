import {
  createFlightInput,
  detectControllerBrand,
  isBoundKeyCode,
  sampleGamepad,
  sampleKeyboard,
  type ControllerBrand,
  type FlightInput,
  type GamepadLike,
  type InputSource,
} from '../core/input.ts';

type GamepadProvider = () => ReadonlyArray<GamepadLike | null> | null | undefined;

interface GamepadWithConnection extends GamepadLike {
  connected?: boolean;
  id?: string;
}

export interface GamepadConnectionInfo {
  connected: boolean;
  brand: ControllerBrand;
  id: string;
}

function defaultGamepads(): ReadonlyArray<GamepadLike | null> | null {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    return navigator.getGamepads() as unknown as ReadonlyArray<GamepadLike | null>;
  } catch {
    return null;
  }
}

function padId(pad: GamepadLike | null | undefined): string {
  if (!pad) return '';
  const id = (pad as GamepadWithConnection).id;
  return typeof id === 'string' ? id : '';
}

export class BrowserInputSource implements InputSource {
  private readonly pressed = new Set<string>();
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  private readonly onKeyUp: (event: KeyboardEvent) => void;
  private readonly onBlur: () => void;
  private readonly onVisibility: () => void;
  private readonly onPointerCancel: () => void;
  private readonly onGamepadEvent: (event: Event) => void;
  private readonly doc: Document | null;
  private gamepadNeutralRequired = false;
  private activePad: GamepadLike | null = null;
  private padInfo: GamepadConnectionInfo = { connected: false, brand: 'generic', id: '' };

  constructor(
    private readonly target: Window,
    private readonly gamepadProvider: GamepadProvider = defaultGamepads,
  ) {
    this.onKeyDown = (event: KeyboardEvent) => {
      if (!isBoundKeyCode(event.code)) return;
      if (event.code === 'Space' && (event.target as Element | null)?.tagName === 'BUTTON') return;
      event.preventDefault();
      if (event.repeat) return;
      this.pressed.add(event.code);
    };
    this.onKeyUp = (event: KeyboardEvent) => {
      if (!isBoundKeyCode(event.code)) return;
      this.pressed.delete(event.code);
    };
    this.onBlur = () => {
      this.clearHeldActions();
    };
    this.doc = target.document ?? null;
    this.onVisibility = () => {
      if (this.doc && this.doc.visibilityState === 'hidden') this.clearHeldActions();
    };
    this.onPointerCancel = () => {
      this.clearHeldActions();
    };
    this.onGamepadEvent = (event: Event) => {
      const gp = (event as Event & { gamepad?: GamepadWithConnection | null }).gamepad ?? null;
      if (event.type === 'gamepadconnected' && gp) {
        this.setActivePad(gp);
        return;
      }
      const hadId = this.padInfo.id;
      const hadBrand = this.padInfo.brand;
      this.refreshGamepad();
      if (!this.padInfo.connected && hadId && gp !== null) {
        this.padInfo = { connected: false, brand: hadBrand, id: hadId };
      }
    };
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
    target.addEventListener('pointercancel', this.onPointerCancel);
    target.addEventListener('touchcancel', this.onPointerCancel, { passive: true });
    target.addEventListener('gamepadconnected', this.onGamepadEvent);
    target.addEventListener('gamepaddisconnected', this.onGamepadEvent);
    this.doc?.addEventListener('visibilitychange', this.onVisibility);
    this.refreshGamepad();
  }

  private setActivePad(pad: GamepadLike): void {
    this.activePad = pad;
    const id = padId(pad);
    const brand = detectControllerBrand(id);
    if (!this.padInfo.connected || this.padInfo.id !== id || this.padInfo.brand !== brand) {
      this.padInfo = { connected: true, brand, id };
    }
  }

  private refreshGamepad(): void {
    const pads = this.gamepadProvider();
    let found: GamepadLike | null = null;
    if (pads) {
      for (let i = 0; i < pads.length; i += 1) {
        const candidate = pads[i] as GamepadWithConnection | null | undefined;
        if (candidate && candidate.connected !== false) {
          found = candidate;
          break;
        }
      }
    }
    if (!found) {
      this.activePad = null;
      if (this.padInfo.connected) {
        this.padInfo = { connected: false, brand: this.padInfo.brand, id: this.padInfo.id };
      }
      return;
    }
    this.setActivePad(found);
  }

  getGamepadInfo(): GamepadConnectionInfo {
    return { ...this.padInfo };
  }

  getActiveGamepad(): GamepadLike | null {
    return this.activePad;
  }

  clearHeldActions(): void {
    this.pressed.clear();
  }

  resetTransientInput(): void {
    this.clearHeldActions();
  }

  waitForNeutralGamepad(required = true): void {
    this.gamepadNeutralRequired = required;
  }

  sample(_dt: number): FlightInput {
    this.refreshGamepad();
    if (this.gamepadNeutralRequired) {
      const probe = createFlightInput();
      sampleGamepad(this.activePad, probe);
      this.gamepadNeutralRequired = Object.values(probe).some(Boolean);
    }
    const frame = createFlightInput();
    sampleKeyboard(this.pressed, frame);
    if (this.activePad && !this.gamepadNeutralRequired) sampleGamepad(this.activePad, frame);
    return frame;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
    this.target.removeEventListener('pointercancel', this.onPointerCancel);
    this.target.removeEventListener('touchcancel', this.onPointerCancel);
    this.target.removeEventListener('gamepadconnected', this.onGamepadEvent);
    this.target.removeEventListener('gamepaddisconnected', this.onGamepadEvent);
    this.doc?.removeEventListener('visibilitychange', this.onVisibility);
    this.pressed.clear();
  }
}
