import {
  createFlightInput,
  createGamepadTriggerState,
  detectControllerBrand,
  isBoundKeyCode,
  isGamepadGameplayNeutral,
  isStandardGamepadMapping,
  resetGamepadTriggerState,
  sampleGamepad,
  sampleKeyboard,
  type ControllerBrand,
  type FlightControlScheme,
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
  recognizedMapping: boolean;
}

export interface LastSampleSources {
  keyboard: boolean;
  gamepad: boolean;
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
  private disconnectedPad: GamepadLike | null = null;
  private padInfo: GamepadConnectionInfo = {
    connected: false,
    brand: 'generic',
    id: '',
    recognizedMapping: true,
  };
  private flightScheme: FlightControlScheme = 'classic';
  private readonly triggerState = createGamepadTriggerState();
  private lastSources: LastSampleSources = { keyboard: false, gamepad: false };
  private initialized = false;

  constructor(
    private readonly target: Window,
    private readonly gamepadProvider: GamepadProvider = defaultGamepads,
    private readonly fallbackGamepad: () => GamepadLike | null = () => null,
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
      if (this.activePad) this.waitForNeutralGamepad();
    };
    this.doc = target.document ?? null;
    this.onVisibility = () => {
      if (this.doc && this.doc.visibilityState === 'hidden') {
        this.clearHeldActions();
        if (this.activePad) this.waitForNeutralGamepad();
      }
    };
    this.onPointerCancel = () => {
      this.clearHeldActions();
    };
    this.onGamepadEvent = (event: Event) => {
      const gp = (event as Event & { gamepad?: GamepadWithConnection | null }).gamepad ?? null;
      if (event.type === 'gamepadconnected' && gp && gp.connected !== false) {
        if (gp === this.disconnectedPad) this.disconnectedPad = null;
        const wasConnected = this.padInfo.connected;
        const prevId = this.padInfo.id;
        this.setActivePad(gp);
        if (gp.pendingInput || !wasConnected || (prevId && this.padInfo.id !== prevId)) {
          resetGamepadTriggerState(this.triggerState);
          this.gamepadNeutralRequired = true;
        }
        return;
      }
      const hadId = this.padInfo.id;
      const hadBrand = this.padInfo.brand;
      const hadRecognized = this.padInfo.recognizedMapping;
      this.disconnectedPad = gp;
      resetGamepadTriggerState(this.triggerState);
      this.refreshGamepad();
      if (!this.padInfo.connected && hadId && gp !== null) {
        this.padInfo = {
          connected: false,
          brand: hadBrand,
          id: hadId,
          recognizedMapping: hadRecognized,
        };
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
    this.initialized = true;
  }

  private setActivePad(pad: GamepadLike): void {
    this.activePad = pad;
    const id = padId(pad);
    const brand = detectControllerBrand(id);
    const recognizedMapping = isStandardGamepadMapping(pad);
    if (
      !this.padInfo.connected ||
      this.padInfo.id !== id ||
      this.padInfo.brand !== brand ||
      this.padInfo.recognizedMapping !== recognizedMapping
    ) {
      this.padInfo = { connected: true, brand, id, recognizedMapping };
    }
  }

  private refreshGamepad(): void {
    const pads = this.gamepadProvider();
    let found: GamepadWithConnection | null = null;
    let disconnectedStillListed = false;
    if (pads) {
      for (let i = 0; i < pads.length; i += 1) {
        const candidate = pads[i] as GamepadWithConnection | null | undefined;
        if (!candidate || candidate.connected === false) continue;
        if (candidate === this.disconnectedPad) {
          disconnectedStillListed = true;
          continue;
        }
        if (!found) found = candidate;
      }
    }
    if (this.disconnectedPad && !disconnectedStillListed) {
      this.disconnectedPad = null;
    }
    if (!found) {
      const fallback = this.fallbackGamepad() as GamepadWithConnection | null | undefined;
      if (fallback && fallback !== this.disconnectedPad && fallback.connected !== false) {
        found = fallback;
      }
    }
    if (!found) {
      this.activePad = null;
      resetGamepadTriggerState(this.triggerState);
      if (this.padInfo.connected) {
        this.padInfo = {
          connected: false,
          brand: this.padInfo.brand,
          id: this.padInfo.id,
          recognizedMapping: this.padInfo.recognizedMapping,
        };
      }
      return;
    }
    const wasConnected = this.padInfo.connected;
    const prevId = this.padInfo.id;
    const prevPad = this.activePad;
    this.setActivePad(found);
    if (
      found.pendingInput ||
      (this.initialized && (!wasConnected || (prevId && this.padInfo.id !== prevId) || (prevPad && prevPad !== found && found.pendingInput)))
    ) {
      resetGamepadTriggerState(this.triggerState);
      this.gamepadNeutralRequired = true;
    }
  }

  setFlightScheme(scheme: FlightControlScheme): void {
    if (this.flightScheme === scheme) return;
    this.flightScheme = scheme;
    resetGamepadTriggerState(this.triggerState);
    this.waitForNeutralGamepad();
  }

  getFlightScheme(): FlightControlScheme {
    return this.flightScheme;
  }

  getGamepadInfo(): GamepadConnectionInfo {
    this.refreshGamepad();
    return { ...this.padInfo };
  }

  getActiveGamepad(): GamepadLike | null {
    this.refreshGamepad();
    return this.activePad;
  }

  getLastSampleSources(): LastSampleSources {
    return { ...this.lastSources };
  }

  clearHeldActions(): void {
    this.pressed.clear();
  }

  resetTransientInput(): void {
    this.clearHeldActions();
    resetGamepadTriggerState(this.triggerState);
  }

  waitForNeutralGamepad(required = true): void {
    resetGamepadTriggerState(this.triggerState);
    this.gamepadNeutralRequired =
      required || Boolean((this.activePad as GamepadWithConnection | null)?.pendingInput);
  }

  sample(_dt: number): FlightInput {
    this.refreshGamepad();
    const pending = Boolean((this.activePad as GamepadWithConnection | null)?.pendingInput);
    if (this.gamepadNeutralRequired) {
      if (!this.activePad) {
        this.gamepadNeutralRequired = false;
      } else if (!pending) {
        this.gamepadNeutralRequired = !isGamepadGameplayNeutral(this.activePad, this.flightScheme);
      }
    }
    const frame = createFlightInput();
    sampleKeyboard(this.pressed, frame);
    const kbActive = Object.values(frame).some(Boolean);

    let padActive = false;
    if (this.activePad && !pending && !this.gamepadNeutralRequired) {
      const padFrame = createFlightInput();
      sampleGamepad(this.activePad, padFrame, this.flightScheme, this.triggerState);
      padActive = Object.values(padFrame).some(Boolean);
      if (Math.abs(padFrame.roll) > Math.abs(frame.roll)) frame.roll = padFrame.roll;
      if (Math.abs(padFrame.pitch) > Math.abs(frame.pitch)) frame.pitch = padFrame.pitch;
      if (Math.abs(padFrame.yaw) > Math.abs(frame.yaw)) frame.yaw = padFrame.yaw;
      if (padFrame.throttleDelta !== 0) {
        frame.throttleDelta = Math.max(-1, Math.min(1, frame.throttleDelta + padFrame.throttleDelta));
      }
      if (padFrame.lookYaw !== 0) {
        frame.lookYaw = Math.max(-1, Math.min(1, frame.lookYaw + padFrame.lookYaw));
      }
      if (padFrame.fire) frame.fire = true;
      if (padFrame.bomb) frame.bomb = true;
      if (padFrame.reset) frame.reset = true;
    }
    this.lastSources.keyboard = kbActive;
    this.lastSources.gamepad = padActive;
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
