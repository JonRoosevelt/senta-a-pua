import type { MenuInputDevice } from '../core/input.ts';

export const MOUSE_MOVE_THRESHOLD_PX = 4;
export const MOUSE_MOVE_WINDOW_MS = 100;
export const TOUCH_MOUSE_SUPPRESS_MS = 800;

export interface InputDeviceTrackerOptions {
  initialDevice?: MenuInputDevice;
  now?: () => number;
  onChange?: (device: MenuInputDevice) => void;
}

export class InputDeviceTracker {
  private device: MenuInputDevice;
  private readonly now: () => number;
  private readonly onChange?: (device: MenuInputDevice) => void;
  private moveAnchorX = Number.NaN;
  private moveAnchorY = Number.NaN;
  private moveAnchorMs = -Infinity;
  private lastTouchMs = -Infinity;
  private hoveredElement: HTMLElement | null = null;

  constructor(opts: InputDeviceTrackerOptions = {}) {
    this.device = opts.initialDevice ?? 'keyboard';
    this.now = opts.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.onChange = opts.onChange;
  }

  getDevice(): MenuInputDevice {
    return this.device;
  }

  getHoveredElement(): HTMLElement | null {
    if (this.hoveredElement && !this.hoveredElement.isConnected) {
      this.hoveredElement = null;
    }
    return this.hoveredElement;
  }

  setHoveredElement(el: HTMLElement | null): void {
    this.hoveredElement = el;
  }

  clearHover(): void {
    this.hoveredElement = null;
  }

  private setDevice(next: MenuInputDevice): boolean {
    if (next === this.device) return false;
    this.device = next;
    if (next !== 'mouse') {
      this.moveAnchorX = Number.NaN;
      this.moveAnchorY = Number.NaN;
      this.moveAnchorMs = -Infinity;
    }
    this.onChange?.(next);
    return true;
  }

  private isSyntheticTouchMouse(firesTouchEvents?: boolean): boolean {
    if (firesTouchEvents) return true;
    return this.now() - this.lastTouchMs < TOUCH_MOUSE_SUPPRESS_MS;
  }

  onTouchDown(): boolean {
    this.lastTouchMs = this.now();
    this.hoveredElement = null;
    return this.setDevice('touch');
  }

  onKeyboardNav(): boolean {
    this.hoveredElement = null;
    return this.setDevice('keyboard');
  }

  onFreshGamepadInput(): boolean {
    return this.setDevice('gamepad');
  }

  onMouseClickOrWheel(firesTouchEvents = false): boolean {
    if (this.isSyntheticTouchMouse(firesTouchEvents)) return false;
    return this.setDevice('mouse');
  }

  onMouseMove(clientX: number, clientY: number, firesTouchEvents = false): boolean {
    if (this.isSyntheticTouchMouse(firesTouchEvents)) return false;
    const t = this.now();
    if (this.device === 'mouse') {
      this.moveAnchorX = clientX;
      this.moveAnchorY = clientY;
      this.moveAnchorMs = t;
      return false;
    }
    if (
      !Number.isFinite(this.moveAnchorX) ||
      !Number.isFinite(this.moveAnchorY) ||
      t - this.moveAnchorMs > MOUSE_MOVE_WINDOW_MS
    ) {
      this.moveAnchorX = clientX;
      this.moveAnchorY = clientY;
      this.moveAnchorMs = t;
      return false;
    }
    const dist = Math.hypot(clientX - this.moveAnchorX, clientY - this.moveAnchorY);
    if (dist >= MOUSE_MOVE_THRESHOLD_PX) {
      this.moveAnchorX = clientX;
      this.moveAnchorY = clientY;
      this.moveAnchorMs = t;
      return this.setDevice('mouse');
    }
    return false;
  }

  syncBodyClasses(body: HTMLElement | null | undefined): void {
    if (!body) return;
    body.classList.toggle('input-gamepad-nav', this.device === 'gamepad');
    body.classList.toggle('input-keyboard-nav', this.device === 'keyboard');
    body.classList.toggle('input-mouse-nav', this.device === 'mouse');
    body.classList.toggle('input-touch-nav', this.device === 'touch');
  }
}

export function eventFiresTouch(event: Event): boolean {
  const sc = (event as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } })
    .sourceCapabilities;
  return Boolean(sc?.firesTouchEvents);
}
