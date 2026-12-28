import { clamp } from './math.ts';
import type { GameState } from './state.ts';

// Device-agnostic flight input (keyboard, gamepad, and later touch all produce this).
// pitch/roll/yaw: positive = nose up / roll right / yaw right.
// throttleDelta: +1 advance lever, -1 retard. lookYaw: -1 look left, +1 look right.
export interface FlightInput {
  pitch: number;
  roll: number;
  yaw: number;
  throttleDelta: number;
  fire: boolean;
  bomb: boolean;
  lookYaw: number;
  reset: boolean;
}

export interface InputSource {
  sample(dt: number): FlightInput;
}

export function createFlightInput(): FlightInput {
  return {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttleDelta: 0,
    fire: false,
    bomb: false,
    lookYaw: 0,
    reset: false,
  };
}

export function copyFlightInput(src: FlightInput, out: FlightInput): FlightInput {
  out.pitch = src.pitch;
  out.roll = src.roll;
  out.yaw = src.yaw;
  out.throttleDelta = src.throttleDelta;
  out.fire = src.fire;
  out.bomb = src.bomb;
  out.lookYaw = src.lookYaw;
  out.reset = src.reset;
  return out;
}

// S/Down pulls the nose up (Godot invert_pitch=true convention); W/Up pushes it down.
export const KEY_BINDINGS = {
  pitchUp: ['KeyS', 'ArrowDown'],
  pitchDown: ['KeyW', 'ArrowUp'],
  rollLeft: ['KeyA', 'ArrowLeft'],
  rollRight: ['KeyD', 'ArrowRight'],
  throttleUp: ['ShiftLeft', 'ShiftRight'],
  throttleDown: ['KeyF'],
  fire: ['Space'],
  bomb: ['KeyB', 'KeyG'],
  lookLeft: ['KeyQ'],
  lookRight: ['KeyE'],
  reset: ['KeyR'],
} as const;

export const GAMEPAD_BINDINGS = {
  deadzone: 0.16,
  fireButtons: [0],
  bombButtons: [1, 2],
  resetButtons: [] as readonly number[],
  lookLeftButtons: [4],
  lookRightButtons: [5],
  pauseButton: 9,
  confirmButton: 0,
  cancelButton: 1,
  dpadUpButton: 12,
  dpadDownButton: 13,
  navAxis: 1,
  navDeadzone: 0.55,
  navRepeatDelaySec: 0.4,
  navRepeatIntervalSec: 0.18,
} as const;

export type ControllerBrand = 'playstation' | 'xbox' | 'generic';

const PLAYSTATION_PAD_RE = /dualsense|dualshock|playstation|sony|054c|wireless controller/i;
const XBOX_PAD_RE = /xbox|xinput|microsoft|045e/i;

export function detectControllerBrand(id: string | null | undefined): ControllerBrand {
  if (!id) return 'generic';
  if (XBOX_PAD_RE.test(id)) return 'xbox';
  if (PLAYSTATION_PAD_RE.test(id)) return 'playstation';
  return 'generic';
}

export type InputMode = 'keyboard' | 'gamepad' | 'touch';

export interface ControlHintRow {
  action: string;
  keys: string;
}

export interface ControlHints {
  mode: InputMode;
  brand: ControllerBrand;
  label: string;
  footer: string;
  rows: ControlHintRow[];
}

const PLAYSTATION_HINTS: ControlHintRow[] = [
  { action: 'Voar', keys: 'L3' },
  { action: 'Leme', keys: 'R3' },
  { action: 'Manete', keys: 'R2/L2' },
  { action: 'Metralhar', keys: '✕' },
  { action: 'Bomba', keys: '○/□' },
  { action: 'Olhar', keys: 'L1/R1' },
  { action: 'Pausa', keys: 'OPTIONS' },
];

const XBOX_HINTS: ControlHintRow[] = [
  { action: 'Voar', keys: 'LS' },
  { action: 'Leme', keys: 'RS' },
  { action: 'Manete', keys: 'RT/LT' },
  { action: 'Metralhar', keys: 'A' },
  { action: 'Bomba', keys: 'B/X' },
  { action: 'Olhar', keys: 'LB/RB' },
  { action: 'Pausa', keys: 'MENU' },
];

const KEYBOARD_HINTS: ControlHintRow[] = [
  { action: 'Arfagem', keys: 'S/W' },
  { action: 'Rolagem', keys: 'A/D' },
  { action: 'Manete', keys: 'Shift/F' },
  { action: 'Metralhar', keys: 'Espaço' },
  { action: 'Bomba', keys: 'B/G' },
  { action: 'Olhar', keys: 'Q/E' },
  { action: 'Pausa', keys: 'Esc' },
];

const TOUCH_HINTS: ControlHintRow[] = [
  { action: 'Voar', keys: 'VOAR stick' },
  { action: 'Manete', keys: 'MANETE' },
  { action: 'Metralhar', keys: 'FOGO' },
  { action: 'Bomba', keys: 'BOMBA' },
  { action: 'Pausa', keys: 'II' },
];

const CONTROL_FOOTERS: Record<InputMode, string> = {
  gamepad: '',
  keyboard: 'S/W arfagem · A/D rolagem · Shift/F manete · Espaço metralhar · B/G bomba · Q/E olhar · Esc pausa',
  touch: 'VOAR stick · MANETE · FOGO · BOMBA · II pausa',
};

const PLAYSTATION_FOOTER =
  'L3 voar · R3 leme · R2/L2 manete · ✕ metralhar · ○/□ bomba · L1/R1 olhar · OPTIONS pausa';
const XBOX_FOOTER = 'LS voar · RS leme · RT/LT manete · A metralhar · B/X bomba · LB/RB olhar · MENU pausa';

export function inputModeLabel(mode: InputMode, brand: ControllerBrand = 'generic'): string {
  if (mode === 'keyboard') return 'TECLADO';
  if (mode === 'touch') return 'TOQUE';
  return brand === 'playstation' ? 'CONTROLE (PLAYSTATION)' : 'CONTROLE (XBOX)';
}

export function getControlHints(mode: InputMode, brand: ControllerBrand = 'generic'): ControlHints {
  if (mode === 'keyboard') {
    return {
      mode,
      brand,
      label: inputModeLabel(mode, brand),
      footer: CONTROL_FOOTERS.keyboard,
      rows: KEYBOARD_HINTS.map((r) => ({ ...r })),
    };
  }
  if (mode === 'touch') {
    return {
      mode,
      brand,
      label: inputModeLabel(mode, brand),
      footer: CONTROL_FOOTERS.touch,
      rows: TOUCH_HINTS.map((r) => ({ ...r })),
    };
  }
  const ps = brand === 'playstation';
  return {
    mode,
    brand,
    label: inputModeLabel(mode, brand),
    footer: ps ? PLAYSTATION_FOOTER : XBOX_FOOTER,
    rows: (ps ? PLAYSTATION_HINTS : XBOX_HINTS).map((r) => ({ ...r })),
  };
}

export const INPUT_MODE_STORAGE_KEY = 'senta_pua_input_mode_v1';
export const CONTROLLER_BRAND_STORAGE_KEY = 'senta_pua_controller_brand_v1';

export interface InputAvailability {
  keyboard: boolean;
  touch: boolean;
}

export function parseStoredInputMode(raw: string | null | undefined): InputMode | null {
  if (raw === 'keyboard' || raw === 'gamepad' || raw === 'touch') return raw;
  return null;
}

export function parseStoredControllerBrand(raw: string | null | undefined): ControllerBrand | null {
  if (raw === 'playstation' || raw === 'xbox' || raw === 'generic') return raw;
  return null;
}

export function availableInputModes(availability: InputAvailability): InputMode[] {
  const out: InputMode[] = [];
  if (availability.touch) out.push('touch');
  if (availability.keyboard) out.push('keyboard');
  out.push('gamepad');
  return out;
}

export function resolveInputMode(opts: {
  stored: string | null | undefined;
  available: readonly InputMode[];
  connected: boolean;
  touch: boolean;
}): InputMode {
  const stored = parseStoredInputMode(opts.stored);
  if (stored && opts.available.includes(stored) && (stored !== 'gamepad' || opts.connected)) return stored;
  if (opts.connected && opts.available.includes('gamepad')) return 'gamepad';
  if (opts.touch && opts.available.includes('touch')) return 'touch';
  if (opts.available.includes('keyboard')) return 'keyboard';
  return opts.available.includes('touch') ? 'touch' : 'keyboard';
}

export function nextInputMode(current: InputMode, available: readonly InputMode[]): InputMode {
  if (available.length === 0) return current;
  const idx = available.indexOf(current);
  if (idx < 0) return available[0]!;
  return available[(idx + 1) % available.length]!;
}

export function inputModeButtonText(
  mode: InputMode,
  brand: ControllerBrand = 'generic',
  connected = false,
  availableCount = 2,
): string {
  if (availableCount <= 1) return `CONTROLES: ${inputModeLabel(mode, brand)}`;
  const disconnected = mode === 'gamepad' && !connected ? ' (DESCONECTADO)' : '';
  return `CONTROLES: ${inputModeLabel(mode, brand)}${disconnected}`;
}

export interface GamepadUiActions {
  pause: boolean;
  confirm: boolean;
  cancel: boolean;
  navY: number;
}

export class GamepadUiTracker {
  private prev: boolean[] = [];
  private navHeldDir = 0;
  private navHeldSec = 0;
  private navRepeats = 0;
  private awaitingRealReport = false;
  private navRequireRelease = false;

  reset(): void {
    this.prev = [];
    this.navHeldDir = 0;
    this.navHeldSec = 0;
    this.navRepeats = 0;
    this.awaitingRealReport = false;
    this.navRequireRelease = false;
  }

  sample(pad: GamepadLike | null | undefined, dtSec = 0): GamepadUiActions {
    const actions: GamepadUiActions = { pause: false, confirm: false, cancel: false, navY: 0 };
    if (!pad || !pad.axes || !pad.buttons) {
      this.reset();
      return actions;
    }
    if (pad.pendingInput) {
      this.prev = [];
      this.navHeldDir = 0;
      this.navHeldSec = 0;
      this.navRepeats = 0;
      this.navRequireRelease = false;
      this.awaitingRealReport = true;
      return actions;
    }
    const cfg = GAMEPAD_BINDINGS;
    const axisY = pad.axes[cfg.navAxis] ?? 0;
    const up = buttonDown(pad, [cfg.dpadUpButton]) || axisY < -cfg.navDeadzone;
    const down = buttonDown(pad, [cfg.dpadDownButton]) || axisY > cfg.navDeadzone;
    const dir = down && !up ? 1 : up && !down ? -1 : 0;

    if (this.awaitingRealReport) {
      // Prime held state from the first real hardware packet after a synthetic neutral pad.
      this.awaitingRealReport = false;
      this.prev[cfg.pauseButton] = buttonDown(pad, [cfg.pauseButton]);
      this.prev[cfg.confirmButton] = buttonDown(pad, [cfg.confirmButton]);
      this.prev[cfg.cancelButton] = buttonDown(pad, [cfg.cancelButton]);
      this.navHeldDir = 0;
      this.navHeldSec = 0;
      this.navRepeats = 0;
      this.navRequireRelease = dir !== 0;
      return actions;
    }

    const edge = (index: number): boolean => {
      const pressed = buttonDown(pad, [index]);
      const was = this.prev[index] ?? false;
      this.prev[index] = pressed;
      return pressed && !was;
    };
    actions.pause = edge(cfg.pauseButton);
    actions.confirm = edge(cfg.confirmButton);
    actions.cancel = edge(cfg.cancelButton);

    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    if (dir === 0) {
      this.navHeldDir = 0;
      this.navHeldSec = 0;
      this.navRepeats = 0;
      this.navRequireRelease = false;
    } else if (this.navRequireRelease) {
      // Wait for stick/D-pad release before emitting navigation or repeats.
    } else if (dir !== this.navHeldDir) {
      this.navHeldDir = dir;
      this.navHeldSec = 0;
      this.navRepeats = 0;
      actions.navY = dir;
    } else {
      this.navHeldSec += dt;
      const nextRepeatAt = cfg.navRepeatDelaySec + this.navRepeats * cfg.navRepeatIntervalSec;
      if (this.navHeldSec >= nextRepeatAt) {
        actions.navY = dir;
        this.navRepeats += 1;
      }
    }
    return actions;
  }
}

export interface GamepadLike {
  axes: ReadonlyArray<number>;
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
  pendingInput?: boolean;
}

const BOUND_CODES: ReadonlySet<string> = new Set<string>([
  ...KEY_BINDINGS.pitchUp,
  ...KEY_BINDINGS.pitchDown,
  ...KEY_BINDINGS.rollLeft,
  ...KEY_BINDINGS.rollRight,
  ...KEY_BINDINGS.throttleUp,
  ...KEY_BINDINGS.throttleDown,
  ...KEY_BINDINGS.fire,
  ...KEY_BINDINGS.bomb,
  ...KEY_BINDINGS.lookLeft,
  ...KEY_BINDINGS.lookRight,
  ...KEY_BINDINGS.reset,
]);

export function isBoundKeyCode(code: string): boolean {
  return BOUND_CODES.has(code);
}

function anyPressed(pressed: ReadonlySet<string>, codes: readonly string[]): boolean {
  for (const code of codes) {
    if (pressed.has(code)) return true;
  }
  return false;
}

export function applyDeadzone(value: number, deadzone: number): number {
  if (!Number.isFinite(value)) return 0;
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  return Math.sign(value) * Math.min(1, scaled);
}

export function sampleKeyboard(pressed: ReadonlySet<string>, out: FlightInput): FlightInput {
  const pitchUp = anyPressed(pressed, KEY_BINDINGS.pitchUp) ? 1 : 0;
  const pitchDown = anyPressed(pressed, KEY_BINDINGS.pitchDown) ? 1 : 0;
  const rollLeft = anyPressed(pressed, KEY_BINDINGS.rollLeft) ? 1 : 0;
  const rollRight = anyPressed(pressed, KEY_BINDINGS.rollRight) ? 1 : 0;
  const lookLeft = anyPressed(pressed, KEY_BINDINGS.lookLeft) ? 1 : 0;
  const lookRight = anyPressed(pressed, KEY_BINDINGS.lookRight) ? 1 : 0;
  const throttleUp = anyPressed(pressed, KEY_BINDINGS.throttleUp) ? 1 : 0;
  const throttleDown = anyPressed(pressed, KEY_BINDINGS.throttleDown) ? 1 : 0;

  if (pitchUp !== pitchDown) out.pitch = pitchUp - pitchDown;
  if (rollLeft !== rollRight) out.roll = rollRight - rollLeft;
  if (lookLeft !== lookRight) out.lookYaw = lookRight - lookLeft;
  if (throttleUp !== throttleDown) out.throttleDelta = throttleUp - throttleDown;
  if (anyPressed(pressed, KEY_BINDINGS.fire)) out.fire = true;
  if (anyPressed(pressed, KEY_BINDINGS.bomb)) out.bomb = true;
  if (anyPressed(pressed, KEY_BINDINGS.reset)) out.reset = true;
  return out;
}

function triggerStrength(pad: GamepadLike, index: number): number {
  const button = pad.buttons[index];
  if (!button) return 0;
  if (button.pressed) return button.value > 0 ? clamp(button.value, 0, 1) : 1;
  return Number.isFinite(button.value) ? clamp(button.value, 0, 1) : 0;
}

function buttonDown(pad: GamepadLike, indices: readonly number[]): boolean {
  for (const index of indices) {
    const button = pad.buttons[index];
    if (button && (button.pressed || button.value > 0.5)) return true;
  }
  return false;
}

// Standard mapping: left stick roll/pitch, right stick X yaw, LB/RB look, RT/LT or D-pad throttle,
// A fire, B/X bomb. Start/Options is handled as an edge-triggered Pause action.
export function sampleGamepad(pad: GamepadLike | null | undefined, out: FlightInput): boolean {
  if (!pad || !pad.axes || !pad.buttons) return false;
  const dz = GAMEPAD_BINDINGS.deadzone;

  const stickRoll = applyDeadzone(pad.axes[0] ?? 0, dz);
  const stickPitch = applyDeadzone(pad.axes[1] ?? 0, dz);
  const stickYaw = applyDeadzone(pad.axes[2] ?? 0, dz);

  if (Math.abs(stickRoll) > Math.abs(out.roll)) out.roll = stickRoll;
  if (Math.abs(stickPitch) > Math.abs(out.pitch)) out.pitch = stickPitch;
  if (Math.abs(stickYaw) > Math.abs(out.yaw)) out.yaw = stickYaw;

  const dpadUp = pad.buttons[12]?.pressed ? 1 : 0;
  const dpadDown = pad.buttons[13]?.pressed ? 1 : 0;
  const throttleAxis = clamp(
    dpadUp - dpadDown + triggerStrength(pad, 7) - triggerStrength(pad, 6),
    -1,
    1,
  );
  if (throttleAxis !== 0) out.throttleDelta = clamp(out.throttleDelta + throttleAxis, -1, 1);

  const lookLeft = buttonDown(pad, GAMEPAD_BINDINGS.lookLeftButtons) ? 1 : 0;
  const lookRight = buttonDown(pad, GAMEPAD_BINDINGS.lookRightButtons) ? 1 : 0;
  const lookAxis = lookRight - lookLeft;
  if (lookAxis !== 0) out.lookYaw = clamp(out.lookYaw + lookAxis, -1, 1);

  if (buttonDown(pad, GAMEPAD_BINDINGS.fireButtons)) out.fire = true;
  if (buttonDown(pad, GAMEPAD_BINDINGS.bombButtons)) out.bomb = true;
  if (GAMEPAD_BINDINGS.resetButtons.length > 0 && buttonDown(pad, GAMEPAD_BINDINGS.resetButtons)) {
    out.reset = true;
  }
  return true;
}

export type ScriptedInputFn = (
  step: number,
  elapsedSec: number,
  state: GameState,
) => Partial<FlightInput> | null | undefined;

export class ScriptedInputSource implements InputSource {
  private step = 0;
  private elapsed = 0;

  constructor(
    private readonly script: ScriptedInputFn,
    private readonly state: GameState,
  ) {}

  sample(dt: number): FlightInput {
    const partial = this.script(this.step, this.elapsed, this.state);
    const frame = createFlightInput();
    if (partial) {
      if (partial.pitch !== undefined) frame.pitch = partial.pitch;
      if (partial.roll !== undefined) frame.roll = partial.roll;
      if (partial.yaw !== undefined) frame.yaw = partial.yaw;
      if (partial.throttleDelta !== undefined) frame.throttleDelta = partial.throttleDelta;
      if (partial.fire !== undefined) frame.fire = partial.fire;
      if (partial.bomb !== undefined) frame.bomb = partial.bomb;
      if (partial.lookYaw !== undefined) frame.lookYaw = partial.lookYaw;
      if (partial.reset !== undefined) frame.reset = partial.reset;
    }
    this.step += 1;
    this.elapsed += dt;
    return frame;
  }

  getStep(): number {
    return this.step;
  }
}

export const TOUCH_STICK_DEADZONE = 0.12;

export interface VirtualStickSample {
  x: number;
  y: number;
}

// Quadratic response: small thumb deflections give fine aiming, full deflection stays 1.
export function quadraticStickCurve(scaled: number): number {
  if (!Number.isFinite(scaled)) return 0;
  const c = clamp(scaled, -1, 1);
  return Math.sign(c) * c * c;
}

// Maps a normalized stick offset (x right, y down = pull back = nose up) into pitch/roll.
export function applyVirtualStick(
  out: FlightInput,
  stickX: number,
  stickY: number,
  deadzone: number = TOUCH_STICK_DEADZONE,
): void {
  const rawMag = Math.hypot(stickX, stickY);
  if (!(rawMag > deadzone)) {
    out.pitch = 0;
    out.roll = 0;
    return;
  }
  const clampedMag = Math.min(1, rawMag);
  const scaled = (clampedMag - deadzone) / (1 - deadzone);
  const curved = quadraticStickCurve(scaled);
  const dirX = stickX / rawMag;
  const dirY = stickY / rawMag;
  out.roll = dirX * curved;
  out.pitch = dirY * curved;
}

// Overlay source (touch) wins where it produces non-zero intent; keyboard/gamepad fills the rest.
export function combineFlightInputs(base: FlightInput, overlay: FlightInput, out: FlightInput): FlightInput {
  out.pitch = overlay.pitch !== 0 ? overlay.pitch : base.pitch;
  out.roll = overlay.roll !== 0 ? overlay.roll : base.roll;
  out.yaw = overlay.yaw !== 0 ? overlay.yaw : base.yaw;
  out.throttleDelta = overlay.throttleDelta !== 0 ? overlay.throttleDelta : base.throttleDelta;
  out.fire = overlay.fire || base.fire;
  out.bomb = overlay.bomb || base.bomb;
  out.lookYaw = overlay.lookYaw !== 0 ? overlay.lookYaw : base.lookYaw;
  out.reset = overlay.reset || base.reset;
  return out;
}

export function throttleDeltaToward(current: number, target: number, epsilon = 0.02): number {
  if (target > current + epsilon) return 1;
  if (target < current - epsilon) return -1;
  return 0;
}
