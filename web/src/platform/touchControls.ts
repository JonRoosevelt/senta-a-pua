import {
  applyVirtualStick,
  combineFlightInputs,
  createFlightInput,
  throttleDeltaToward,
  type FlightInput,
  type InputSource,
} from '../core/input.ts';
import { bombReleaseActionable, type HudOverlayData } from '../ui/hudData.ts';

export interface TouchControlsOptions {
  getThrottle: () => number;
  getOnGround?: () => boolean;
  allowTakeoffThrottlePreset?: () => boolean;
  cadet?: boolean;
  base: InputSource;
}

// Thumbs get a ready-for-takeoff/cruise lever by default; they can still drag it anywhere.
export const TOUCH_DEFAULT_THROTTLE = 0.85;

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const noHover = window.matchMedia('(hover: none)').matches;
    return coarse || noHover || (navigator.maxTouchPoints ?? 0) > 0;
  } catch {
    return false;
  }
}

const FIRE_BUTTON_KEY = 't_fire';
const BOMB_BUTTON_KEY = 't_bomb';

// Touch overlay: left virtual stick (pitch/roll), right throttle slider + FIRE/BOMB.
// Produces a device-agnostic FlightInput overlay merged over the keyboard/gamepad source.
export class TouchControls implements InputSource {
  readonly root: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private readonly stick: HTMLDivElement;
  private readonly throttleEl: HTMLDivElement;
  private readonly throttleFill: HTMLDivElement;
  private readonly throttleKnob: HTMLDivElement;
  private readonly fireBtn: HTMLButtonElement;
  private readonly bombBtn: HTMLButtonElement;
  private readonly options: TouchControlsOptions;

  private stickPointer: number | null = null;
  private stickCenterX = 0;
  private stickCenterY = 0;
  private stickMaxRadius = 50;
  private stickX = 0;
  private stickY = 0;

  private throttlePointer: number | null = null;
  private desiredThrottle = 0.32;

  private fireTap = false;
  private bombTap = false;

  private readonly overlay = createFlightInput();
  private readonly out = createFlightInput();
  private readonly baseFrame = createFlightInput();
  private visible = false;
  private aimLocked = false;
  private bombLocked = false;
  private readonly buttonPointerKeys = new Map<number, string>();
  private readonly listeners: Array<() => void> = [];

  constructor(root: HTMLElement, options: TouchControlsOptions) {
    this.options = options;
    this.desiredThrottle = this.throttleAtSync(true);

    this.root = document.createElement('div');
    this.root.className = 'touch-controls';
    this.root.setAttribute('aria-hidden', 'true');

    this.stick = document.createElement('div');
    this.stick.className = 'touch-stick';
    this.knob = document.createElement('div');
    this.knob.className = 'touch-stick-knob';
    const stickLabel = document.createElement('div');
    stickLabel.className = 'touch-stick-label';
    stickLabel.textContent = 'VOAR';
    this.stick.append(this.knob, stickLabel);

    const right = document.createElement('div');
    right.className = 'touch-right';

    this.throttleEl = document.createElement('div');
    this.throttleEl.className = 'touch-throttle';
    this.throttleFill = document.createElement('div');
    this.throttleFill.className = 'touch-throttle-fill';
    this.throttleKnob = document.createElement('div');
    this.throttleKnob.className = 'touch-throttle-knob';
    const throttleLabel = document.createElement('div');
    throttleLabel.className = 'touch-throttle-label';
    throttleLabel.textContent = 'MANETE';
    this.throttleEl.append(this.throttleFill, this.throttleKnob, throttleLabel);

    const buttons = document.createElement('div');
    buttons.className = 'touch-buttons';
    this.fireBtn = document.createElement('button');
    this.fireBtn.type = 'button';
    this.fireBtn.className = 'touch-btn touch-btn--fire';
    this.fireBtn.textContent = 'FOGO';
    this.bombBtn = document.createElement('button');
    this.bombBtn.type = 'button';
    this.bombBtn.className = 'touch-btn touch-btn--bomb';
    this.bombBtn.textContent = 'BOMBA';
    if (options.cadet) {
      this.fireBtn.style.visibility = 'hidden';
      this.fireBtn.disabled = true;
      this.bombBtn.hidden = true;
      this.bombBtn.disabled = true;
    }
    buttons.append(this.fireBtn, this.bombBtn);
    right.append(this.throttleEl, buttons);

    this.root.append(this.stick, right);
    root.appendChild(this.root);

    this.bindStick();
    this.bindThrottle();
    if (!options.cadet) {
      this.bindButton(this.fireBtn, FIRE_BUTTON_KEY);
      this.bindButton(this.bombBtn, BOMB_BUTTON_KEY);
    }
    this.bindLifecycle();
    this.positionKnob();
    this.applyThrottleVisual();
  }

  private bindLifecycle(): void {
    // A held touch keeps its original target after the controls hide, but its click can hit the debrief.
    this.bind(this.root, 'touchend', (event) => {
      if (event.cancelable) event.preventDefault();
    });
    this.bind(window, 'blur', () => this.clearHeldActions());
    this.bind(window, 'pointercancel', (event) => this.releasePointer(event.pointerId));
    this.bind(window, 'pointerup', (event) => this.releasePointer(event.pointerId, true));
    this.bind(window, 'touchcancel', (event) => {
      // WebKit can omit other held fingers from touches. Touch IDs also differ from pointer IDs.
      const changed = Array.from(event.changedTouches);
      const remaining = Array.from(event.touches);
      if (!changed.length && !remaining.length) return this.clearHeldActions();
      const cancelled = (control: HTMLElement) => {
        const onControl = (touch: Touch) => touch.target instanceof Node && control.contains(touch.target);
        return changed.some(onControl) && !remaining.some(onControl);
      };
      if (this.stickPointer !== null && cancelled(this.stick)) this.releasePointer(this.stickPointer);
      if (this.throttlePointer !== null && cancelled(this.throttleEl)) this.releasePointer(this.throttlePointer);
      for (const [id, key] of this.buttonPointerKeys) {
        if (cancelled(key === FIRE_BUTTON_KEY ? this.fireBtn : this.bombBtn)) this.releasePointer(id);
      }
    });
    this.bind(document, 'visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.clearHeldActions();
    });
  }

  private releasePointer(pointerId: number, completed = false): void {
    if (this.stickPointer === pointerId) {
      this.stickPointer = null;
      this.stickX = 0;
      this.stickY = 0;
      this.stick.classList.remove('is-active');
      this.positionKnob();
    }
    if (this.throttlePointer === pointerId) this.throttlePointer = null;
    const key = this.buttonPointerKeys.get(pointerId);
    if (!key) return;
    this.buttonPointerKeys.delete(pointerId);
    if (this.hasButtonPointer(key)) return;
    if (key === FIRE_BUTTON_KEY) {
      if (!completed) this.fireTap = false;
      this.fireBtn.classList.remove('is-pressed');
    } else {
      if (!completed) this.bombTap = false;
      this.bombBtn.classList.remove('is-pressed');
    }
  }

  private hasButtonPointer(key: string): boolean {
    for (const k of this.buttonPointerKeys.values()) {
      if (k === key) return true;
    }
    return false;
  }

  clearHeldActions(keepFlight = false): void {
    this.fireTap = false;
    this.bombTap = false;
    this.buttonPointerKeys.clear();
    this.fireBtn.classList.remove('is-pressed');
    this.bombBtn.classList.remove('is-pressed');
    if (keepFlight) return;
    this.stickX = 0;
    this.stickY = 0;
    this.stickPointer = null;
    this.throttlePointer = null;
    this.stick.classList.remove('is-active');
    this.positionKnob();
  }

  resetTransientInput(): void {
    this.clearHeldActions();
  }

  isInteracting(): boolean {
    return this.stickPointer !== null || this.throttlePointer !== null || this.buttonPointerKeys.size > 0;
  }

  private bind<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
  ): void;
  private bind<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    handler: (event: WindowEventMap[K]) => void,
  ): void;
  private bind<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    handler: (event: DocumentEventMap[K]) => void,
  ): void;
  private bind(target: EventTarget, type: string, handler: (event: never) => void): void {
    const wrapped = handler as EventListener;
    target.addEventListener(type, wrapped);
    this.listeners.push(() => target.removeEventListener(type, wrapped));
  }

  private bindStick(): void {
    const center = (): void => {
      const rect = this.stick.getBoundingClientRect();
      this.stickCenterX = rect.left + rect.width / 2;
      this.stickCenterY = rect.top + rect.height / 2;
      this.stickMaxRadius = Math.max(20, rect.width / 2 - 14);
    };
    const update = (clientX: number, clientY: number): void => {
      let dx = (clientX - this.stickCenterX) / this.stickMaxRadius;
      let dy = (clientY - this.stickCenterY) / this.stickMaxRadius;
      const mag = Math.hypot(dx, dy);
      if (mag > 1) {
        dx /= mag;
        dy /= mag;
      }
      this.stickX = dx;
      this.stickY = dy;
      this.positionKnob();
    };
    const release = (event: PointerEvent): void => {
      if (this.stickPointer !== event.pointerId) return;
      this.stickPointer = null;
      this.stickX = 0;
      this.stickY = 0;
      this.positionKnob();
      this.stick.classList.remove('is-active');
    };

    this.bind(this.stick, 'pointerdown', (event) => {
      event.preventDefault();
      this.stickPointer = event.pointerId;
      try {
        this.stick.setPointerCapture(event.pointerId);
      } catch {
        // synthetic pointers may not support capture
      }
      this.stick.classList.add('is-active');
      center();
      update(event.clientX, event.clientY);
    });
    this.bind(this.stick, 'pointermove', (event) => {
      if (this.stickPointer !== event.pointerId) return;
      event.preventDefault();
      update(event.clientX, event.clientY);
    });
    this.bind(this.stick, 'pointerup', release);
    this.bind(this.stick, 'pointercancel', release);
    this.bind(this.stick, 'lostpointercapture', release);
  }

  private bindThrottle(): void {
    const update = (clientY: number): void => {
      const rect = this.throttleEl.getBoundingClientRect();
      if (rect.height <= 0) return;
      const t = 1 - (clientY - rect.top) / rect.height;
      this.desiredThrottle = Math.max(0, Math.min(1, t));
      this.applyThrottleVisual();
    };
    const release = (event: PointerEvent): void => {
      if (this.throttlePointer !== event.pointerId) return;
      this.throttlePointer = null;
    };
    this.bind(this.throttleEl, 'pointerdown', (event) => {
      event.preventDefault();
      this.throttlePointer = event.pointerId;
      try {
        this.throttleEl.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      update(event.clientY);
    });
    this.bind(this.throttleEl, 'pointermove', (event) => {
      if (this.throttlePointer !== event.pointerId) return;
      event.preventDefault();
      update(event.clientY);
    });
    this.bind(this.throttleEl, 'pointerup', release);
    this.bind(this.throttleEl, 'pointercancel', release);
    this.bind(this.throttleEl, 'lostpointercapture', release);
  }

  private bindButton(btn: HTMLButtonElement, key: string): void {
    const press = (event: PointerEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      this.buttonPointerKeys.set(event.pointerId, key);
      try {
        btn.setPointerCapture(event.pointerId);
      } catch {
        // ignore
      }
      if (key === FIRE_BUTTON_KEY) this.fireTap = true;
      else this.bombTap = true;
      btn.classList.add('is-pressed');
    };
    const release = (event: PointerEvent): void => {
      if (this.buttonPointerKeys.get(event.pointerId) === key) {
        this.releasePointer(event.pointerId, event.type === 'pointerup');
      }
    };
    this.bind(btn, 'pointerdown', press);
    this.bind(btn, 'pointerup', release);
    this.bind(btn, 'pointercancel', release);
    this.bind(btn, 'lostpointercapture', release);
    this.bind(btn, 'contextmenu', (event) => event.preventDefault());
  }

  private positionKnob(): void {
    const x = this.stickX * this.stickMaxRadius;
    const y = this.stickY * this.stickMaxRadius;
    this.knob.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  private applyThrottleVisual(): void {
    const pct = `${(this.desiredThrottle * 100).toFixed(0)}%`;
    this.throttleFill.style.height = `calc(${pct} - 8px)`;
    this.throttleKnob.style.bottom = pct;
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    document.body.classList.toggle('touch-active', visible);
    if (!visible) {
      this.clearHeldActions();
      this.setLockHighlights(false, false);
    } else {
      this.syncThrottle();
    }
  }

  private throttleAtSync(defaultOnGround: boolean): number {
    const current = this.options.getThrottle();
    const onGround = this.options.getOnGround?.() ?? defaultOnGround;
    const allowPreset = this.options.allowTakeoffThrottlePreset?.() ?? true;
    return allowPreset && onGround && current < 0.5 ? TOUCH_DEFAULT_THROTTLE : current;
  }

  syncThrottle(): void {
    this.desiredThrottle = this.throttleAtSync(false);
    this.applyThrottleVisual();
  }

  setBombAvailable(available: boolean): void {
    this.bombBtn.hidden = !available;
  }

  setHudLockHighlights(overlay: HudOverlayData): void {
    this.setLockHighlights(overlay.aimLock !== null, bombReleaseActionable(overlay));
  }

  setLockHighlights(aimLocked: boolean, bombLocked: boolean): void {
    if (aimLocked !== this.aimLocked) {
      this.aimLocked = aimLocked;
      this.fireBtn.classList.toggle('is-locked', aimLocked);
    }
    if (bombLocked !== this.bombLocked) {
      this.bombLocked = bombLocked;
      this.bombBtn.classList.toggle('is-locked', bombLocked);
    }
  }

  sample(dt: number): FlightInput {
    copyFrame(this.options.base.sample(dt), this.baseFrame);
    const overlay = this.overlay;
    overlay.pitch = 0;
    overlay.roll = 0;
    overlay.yaw = 0;
    overlay.lookYaw = 0;
    overlay.reset = false;
    overlay.throttleDelta = 0;
    overlay.fire = false;
    overlay.bomb = false;

    if (this.visible) {
      applyVirtualStick(overlay, this.stickX, this.stickY);
      if (this.options.cadet && this.baseFrame.throttleDelta && this.throttlePointer === null) this.syncThrottle();
      overlay.throttleDelta = throttleDeltaToward(
        this.options.getThrottle(),
        this.desiredThrottle,
      );
      overlay.fire = this.fireTap || this.hasButtonPointer(FIRE_BUTTON_KEY);
      this.fireTap = false;
      if (this.bombTap) {
        overlay.bomb = true;
        this.bombTap = false;
      }
    }
    return combineFlightInputs(this.baseFrame, overlay, this.out);
  }

  dispose(): void {
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    this.root.remove();
    document.body.classList.remove('touch-active');
  }
}

function copyFrame(src: FlightInput, out: FlightInput): void {
  out.pitch = src.pitch;
  out.roll = src.roll;
  out.yaw = src.yaw;
  out.throttleDelta = src.throttleDelta;
  out.fire = src.fire;
  out.bomb = src.bomb;
  out.lookYaw = src.lookYaw;
  out.reset = src.reset;
}
