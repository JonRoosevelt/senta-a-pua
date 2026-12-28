import { describe, expect, it } from 'vitest';
import {
  CONTROLLER_BRAND_STORAGE_KEY,
  GamepadUiTracker,
  INPUT_MODE_STORAGE_KEY,
  availableInputModes,
  createFlightInput,
  detectControllerBrand,
  getControlHints,
  inputModeButtonText,
  inputModeLabel,
  nextInputMode,
  parseStoredControllerBrand,
  parseStoredInputMode,
  resolveInputMode,
  sampleGamepad,
  type GamepadLike,
} from '../src/core/input.ts';
import {
  MicroTipsController,
  TIPS_STORAGE_KEY,
  getMicroTipCopy,
  type MicroTipContext,
  type TipStorageLike,
} from '../src/core/spotterGuidance.ts';

type PadButton = { pressed: boolean; value: number };

function makePad(overrides: {
  axes?: number[];
  pressed?: number[];
  values?: Record<number, number>;
} = {}): GamepadLike {
  const buttons: PadButton[] = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  for (const idx of overrides.pressed ?? []) {
    const b = buttons[idx];
    if (b) {
      b.pressed = true;
      b.value = 1;
    }
  }
  for (const [key, value] of Object.entries(overrides.values ?? {})) {
    const idx = Number(key);
    const b = buttons[idx];
    if (b) {
      b.pressed = value > 0.5;
      b.value = value;
    }
  }
  return { axes: overrides.axes ?? [0, 0, 0, 0], buttons };
}

function memoryStorage(
  initial: Record<string, string> = {},
): TipStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function baseTipCtx(overrides: Partial<MicroTipContext> = {}): MicroTipContext {
  return {
    missionState: 'TAKEOFF',
    isOnGround: true,
    altitudeAgl: 0,
    speed: 0,
    aimLocked: false,
    bombOnTarget: false,
    roundsFired: 0,
    bombsDropped: 0,
    isTouch: false,
    suppressed: false,
    ...overrides,
  };
}

describe('detectControllerBrand', () => {
  it('detects PlayStation DualSense / DualShock / Sony ids', () => {
    expect(detectControllerBrand('DualSense Wireless Controller')).toBe('playstation');
    expect(detectControllerBrand('DualSense Edge Wireless Controller (STANDARD GAMEPAD)')).toBe(
      'playstation',
    );
    expect(detectControllerBrand('DualShock 4 Wireless Controller')).toBe('playstation');
    expect(detectControllerBrand('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe(
      'playstation',
    );
    expect(detectControllerBrand('Sony Interactive Entertainment Wireless Controller')).toBe(
      'playstation',
    );
    expect(detectControllerBrand('PlayStation 5 Controller')).toBe('playstation');
  });

  it('detects Xbox Series / One / XInput / Microsoft ids', () => {
    expect(detectControllerBrand('Xbox Series X Controller (STANDARD GAMEPAD Vendor: 045e)')).toBe(
      'xbox',
    );
    expect(detectControllerBrand('Xbox One Controller')).toBe('xbox');
    expect(detectControllerBrand('Xbox Wireless Controller')).toBe('xbox');
    expect(detectControllerBrand('XInput STANDARD GAMEPAD')).toBe('xbox');
    expect(detectControllerBrand('Microsoft X-Box 360 pad')).toBe('xbox');
    expect(detectControllerBrand('045e:0b12')).toBe('xbox');
  });

  it('falls back to generic for unknown or missing ids', () => {
    expect(detectControllerBrand('USB Gamepad')).toBe('generic');
    expect(detectControllerBrand('8BitDo Pro 2')).toBe('generic');
    expect(detectControllerBrand('')).toBe('generic');
    expect(detectControllerBrand(null)).toBe('generic');
    expect(detectControllerBrand(undefined)).toBe('generic');
  });
});

describe('getControlHints (localized pt-BR)', () => {
  it('returns exact PlayStation strings (Analógico esquerdo/direito + D-pad throttle)', () => {
    const hints = getControlHints('gamepad', 'playstation');
    expect(hints.footer).toBe(
      'Analógico esquerdo voar · Analógico direito leme · R2/L2 ou ↑/↓ manete · ✕ metralhar · ○/□ bomba · L1/R1 olhar · OPTIONS pausa',
    );
    expect(hints.label).toBe('CONTROLE (PLAYSTATION)');
    expect(hints.rows.map((r) => r.keys)).toEqual([
      'Analógico esquerdo',
      'Analógico direito',
      'R2/L2 ou ↑/↓',
      '✕',
      '○/□',
      'L1/R1',
      'OPTIONS',
    ]);
  });

  it('returns exact Xbox strings and positional generic standard strings', () => {
    const expectedXbox =
      'Analógico esquerdo voar · Analógico direito leme · RT/LT ou ↑/↓ manete · A metralhar · B/X bomba · LB/RB olhar · MENU pausa';
    expect(getControlHints('gamepad', 'xbox').footer).toBe(expectedXbox);
    expect(getControlHints('gamepad', 'xbox').label).toBe('CONTROLE (XBOX)');
    expect(getControlHints('gamepad', 'xbox').rows.map((r) => r.keys)).toEqual([
      'Analógico esquerdo',
      'Analógico direito',
      'RT/LT ou ↑/↓',
      'A',
      'B/X',
      'LB/RB',
      'MENU',
    ]);
    const generic = getControlHints('gamepad', 'generic');
    expect(generic.label).toBe('CONTROLE PADRÃO');
    expect(generic.footer).toContain('Botão inferior metralhar');
    expect(generic.footer).toContain('Botão direito/Botão esquerdo bomba');
  });

  it('returns exact Keyboard and Touch strings', () => {
    const keyboard = getControlHints('keyboard', 'playstation');
    expect(keyboard.footer).toBe(
      'S/W arfagem · A/D rolagem · Shift/F manete · Espaço metralhar · B/G bomba · Q/E olhar · Esc pausa',
    );
    expect(keyboard.label).toBe('TECLADO');
    const touch = getControlHints('touch', 'xbox');
    expect(touch.footer).toBe('VOAR stick · MANETE · FOGO · BOMBA · II pausa');
    expect(touch.label).toBe('TOQUE');
  });

  it('formats input mode button text and disconnected hint', () => {
    expect(inputModeButtonText('keyboard', 'generic', false, 2)).toBe('CONTROLES: TECLADO');
    expect(inputModeButtonText('touch', 'generic', false, 2)).toBe('CONTROLES: TOQUE');
    expect(inputModeButtonText('gamepad', 'playstation', true, 2)).toBe(
      'CONTROLES: CONTROLE (PLAYSTATION)',
    );
    expect(inputModeButtonText('gamepad', 'xbox', true, 2)).toBe('CONTROLES: CONTROLE (XBOX)');
    expect(inputModeButtonText('gamepad', 'xbox', false, 2)).toBe(
      'CONTROLES: CONTROLE (XBOX) (DESCONECTADO)',
    );
    expect(inputModeButtonText('gamepad', 'generic', false, 2)).toBe(
      'CONTROLES: CONTROLE PADRÃO (DESCONECTADO)',
    );
    expect(inputModeLabel('gamepad', 'generic')).toBe('CONTROLE PADRÃO');
  });
});

describe('sampleGamepad bindings', () => {
  it('maps LB/RB (4/5) to lookYaw -1/+1', () => {
    const out = createFlightInput();
    expect(sampleGamepad(makePad({ pressed: [4] }), out)).toBe(true);
    expect(out.lookYaw).toBe(-1);
    const out2 = createFlightInput();
    sampleGamepad(makePad({ pressed: [5] }), out2);
    expect(out2.lookYaw).toBe(1);
    const out3 = createFlightInput();
    sampleGamepad(makePad({ pressed: [4, 5] }), out3);
    expect(out3.lookYaw).toBe(0);
  });

  it('keeps fire on A and bomb on B/X, and no longer maps reset to Start/Options or R3/L3 clicks', () => {
    const fire = createFlightInput();
    sampleGamepad(makePad({ pressed: [0] }), fire);
    expect(fire.fire).toBe(true);
    expect(fire.reset).toBe(false);

    const bombB = createFlightInput();
    sampleGamepad(makePad({ pressed: [1] }), bombB);
    expect(bombB.bomb).toBe(true);
    const bombX = createFlightInput();
    sampleGamepad(makePad({ pressed: [2] }), bombX);
    expect(bombX.bomb).toBe(true);

    for (const idx of [8, 9]) {
      const out = createFlightInput();
      sampleGamepad(makePad({ pressed: [idx] }), out);
      expect(out.reset).toBe(false);
      expect(out.fire).toBe(false);
      expect(out.bomb).toBe(false);
    }
  });

  it('handles sticks, triggers and D-pad throttle with deadzone', () => {
    const out = createFlightInput();
    sampleGamepad(
      makePad({
        axes: [0.8, -0.7, 0.6, 0],
        values: { 7: 0.9, 6: 0.2 },
      }),
      out,
    );
    expect(out.roll).toBeGreaterThan(0.5);
    expect(out.pitch).toBeLessThan(-0.5);
    expect(out.yaw).toBeGreaterThan(0.4);
    expect(out.throttleDelta).toBeCloseTo(0.7, 5);
  });
});

describe('GamepadUiTracker (edge-triggered menu actions)', () => {
  it('fires Start/Options pause on edge only', () => {
    const tracker = new GamepadUiTracker();
    const held = makePad({ pressed: [9] });
    expect(tracker.sample(held, 0.016).pause).toBe(true);
    expect(tracker.sample(held, 0.016).pause).toBe(false);
    expect(tracker.sample(held, 0.016).pause).toBe(false);
    expect(tracker.sample(makePad(), 0.016).pause).toBe(false);
    expect(tracker.sample(held, 0.016).pause).toBe(true);
  });

  it('fires confirm (A/✕ button 0) and cancel (B/○ button 1) on edges', () => {
    const tracker = new GamepadUiTracker();
    const a = makePad({ pressed: [0] });
    const b = makePad({ pressed: [1] });
    let acts = tracker.sample(a, 0.016);
    expect(acts.confirm).toBe(true);
    expect(acts.cancel).toBe(false);
    expect(tracker.sample(a, 0.016).confirm).toBe(false);
    acts = tracker.sample(makePad(), 0.016);
    expect(acts.confirm).toBe(false);
    acts = tracker.sample(b, 0.016);
    expect(acts.cancel).toBe(true);
    expect(acts.confirm).toBe(false);
    expect(tracker.sample(b, 0.016).cancel).toBe(false);
  });

  it('navigates with D-pad or left stick Y and debounces repeat', () => {
    const tracker = new GamepadUiTracker();
    const down = makePad({ pressed: [13] });
    expect(tracker.sample(down, 0.016).navY).toBe(1);
    // Held: no repeat before 0.4 s.
    for (let i = 0; i < 20; i += 1) expect(tracker.sample(down, 0.016).navY).toBe(0);
    // Repeats after delay, then every 0.18 s.
    expect(tracker.sample(down, 0.1).navY).toBe(1);
    expect(tracker.sample(down, 0.1).navY).toBe(0);
    expect(tracker.sample(down, 0.07).navY).toBe(1);
    expect(tracker.sample(makePad(), 0.016).navY).toBe(0);

    const up = makePad({ pressed: [12] });
    expect(tracker.sample(up, 0.016).navY).toBe(-1);
    tracker.sample(makePad(), 0.016);

    const stickDown = makePad({ axes: [0, 0.8, 0, 0] });
    expect(tracker.sample(stickDown, 0.016).navY).toBe(1);
    tracker.sample(makePad(), 0.016);
    const stickUp = makePad({ axes: [0, -0.8, 0, 0] });
    expect(tracker.sample(stickUp, 0.016).navY).toBe(-1);
    tracker.sample(makePad(), 0.016);
    // Inside the stick deadzone: no navigation.
    expect(tracker.sample(makePad({ axes: [0, 0.3, 0, 0] }), 0.016).navY).toBe(0);
  });

  it('resets cleanly when the pad disconnects', () => {
    const tracker = new GamepadUiTracker();
    const held = makePad({ pressed: [9, 13] });
    expect(tracker.sample(held, 0.016)).toMatchObject({ pause: true, navY: 1 });
    expect(tracker.sample(null, 0.016)).toMatchObject({ pause: false, confirm: false, cancel: false, navX: 0, navY: 0 });
    // Reconnecting while Start is still held counts as a fresh edge.
    expect(tracker.sample(held, 0.016).pause).toBe(true);
  });
});

describe('input mode availability, defaults and persistence', () => {
  it('cycles only the available modes for desktop and mobile', () => {
    const desktop = availableInputModes({ keyboard: true, touch: false });
    expect(desktop).toEqual(['keyboard', 'gamepad']);
    expect(nextInputMode('keyboard', desktop)).toBe('gamepad');
    expect(nextInputMode('gamepad', desktop)).toBe('keyboard');

    const mobileNoKeyboard = availableInputModes({ keyboard: false, touch: true });
    expect(mobileNoKeyboard).toEqual(['touch', 'gamepad']);
    expect(nextInputMode('touch', mobileNoKeyboard)).toBe('gamepad');
    expect(nextInputMode('gamepad', mobileNoKeyboard)).toBe('touch');

    const mobileWithKeyboard = availableInputModes({ keyboard: true, touch: true });
    expect(mobileWithKeyboard).toEqual(['touch', 'keyboard', 'gamepad']);
    expect(nextInputMode('touch', mobileWithKeyboard)).toBe('keyboard');
    expect(nextInputMode('keyboard', mobileWithKeyboard)).toBe('gamepad');
    expect(nextInputMode('gamepad', mobileWithKeyboard)).toBe('touch');
  });

  it('resolves defaults: stored preference > connected gamepad > touch > keyboard', () => {
    const desktop = availableInputModes({ keyboard: true, touch: false });
    const mobile = availableInputModes({ keyboard: false, touch: true });
    expect(resolveInputMode({ stored: null, available: desktop, connected: false, touch: false })).toBe('keyboard');
    expect(resolveInputMode({ stored: null, available: desktop, connected: true, touch: false })).toBe('gamepad');
    expect(resolveInputMode({ stored: null, available: mobile, connected: false, touch: true })).toBe('touch');
    expect(resolveInputMode({ stored: null, available: mobile, connected: true, touch: true })).toBe('gamepad');
    expect(resolveInputMode({ stored: 'keyboard', available: desktop, connected: true, touch: false })).toBe('keyboard');
    expect(resolveInputMode({ stored: 'touch', available: mobile, connected: false, touch: true })).toBe('touch');
    // Stored mode unavailable on this device falls back to defaults.
    expect(resolveInputMode({ stored: 'touch', available: desktop, connected: false, touch: false })).toBe('keyboard');
    expect(resolveInputMode({ stored: 'keyboard', available: mobile, connected: false, touch: true })).toBe('touch');
  });

  it('falls back to available controls and restores the preferred pad on reconnect', () => {
    const desktop = { stored: 'gamepad', available: availableInputModes({ keyboard: true, touch: false }), touch: false };
    const phone = { stored: 'gamepad', available: availableInputModes({ keyboard: false, touch: true }), touch: true };
    expect(resolveInputMode({ ...desktop, connected: false })).toBe('keyboard');
    expect(resolveInputMode({ ...phone, connected: false })).toBe('touch');
    expect(resolveInputMode({ ...desktop, connected: true })).toBe('gamepad');
    expect(resolveInputMode({ ...phone, connected: true })).toBe('gamepad');
  });

  it('parses stored mode/brand values and exposes stable storage keys', () => {
    expect(INPUT_MODE_STORAGE_KEY).toBe('senta_pua_input_mode_v1');
    expect(CONTROLLER_BRAND_STORAGE_KEY).toBe('senta_pua_controller_brand_v1');
    expect(parseStoredInputMode('keyboard')).toBe('keyboard');
    expect(parseStoredInputMode('gamepad')).toBe('gamepad');
    expect(parseStoredInputMode('touch')).toBe('touch');
    expect(parseStoredInputMode('nope')).toBeNull();
    expect(parseStoredInputMode(null)).toBeNull();
    expect(parseStoredControllerBrand('playstation')).toBe('playstation');
    expect(parseStoredControllerBrand('xbox')).toBe('xbox');
    expect(parseStoredControllerBrand('generic')).toBe('generic');
    expect(parseStoredControllerBrand('unknown')).toBeNull();
  });
});

describe('PS/Xbox micro-tips', () => {
  it('adapts fire/bomb/takeoff copy per mode and brand', () => {
    expect(getMicroTipCopy('flakLock', 'gamepad', 'playstation')).toBe('ALVO NO CONE · SEGURE ✕');
    expect(getMicroTipCopy('flakLock', 'gamepad', 'xbox')).toBe('ALVO NO CONE · SEGURE A');
    expect(getMicroTipCopy('flakLock', 'gamepad', 'generic')).toBe('ALVO NO CONE · SEGURE BOTÃO INFERIOR');
    expect(getMicroTipCopy('bombLock', 'gamepad', 'playstation')).toBe('ALVO TRAVADO · TOQUE ○');
    expect(getMicroTipCopy('bombLock', 'gamepad', 'xbox')).toBe('ALVO TRAVADO · TOQUE B');
    expect(getMicroTipCopy('bombLock', 'gamepad', 'generic')).toBe('ALVO TRAVADO · TOQUE BOTÃO DIREITO');
    expect(getMicroTipCopy('takeoff', 'gamepad', 'playstation')).toBe('R2 ACELERA · ANALÓGICO ESQUERDO SOBE');
    expect(getMicroTipCopy('takeoff', 'gamepad', 'xbox')).toBe('RT ACELERA · ANALÓGICO ESQUERDO SOBE');

    expect(getMicroTipCopy('flakLock', 'keyboard', 'generic')).toBe('ALVO NO CONE · SEGURE ESPAÇO');
    expect(getMicroTipCopy('bombLock', 'keyboard', 'generic')).toBe('SOLTE BOMBA (B)');
    expect(getMicroTipCopy('takeoff', 'keyboard', 'generic')).toBe('SHIFT ACELERA · S SOBE');
    expect(getMicroTipCopy('flakLock', 'touch', 'generic')).toBe('ALVO NO CONE · SEGURE FOGO');
    expect(getMicroTipCopy('bombLock', 'touch', 'generic')).toBe('ALVO TRAVADO · TOQUE BOMBA');
  });

  it('MicroTipsController uses inputMode + controllerBrand from context', () => {
    const ps = new MicroTipsController(memoryStorage({ [TIPS_STORAGE_KEY]: JSON.stringify(['takeoff']) }));
    const psTip = ps.update(
      baseTipCtx({
        missionState: 'SUPPRESS_DEFENSES',
        isOnGround: false,
        altitudeAgl: 80,
        aimLocked: true,
        inputMode: 'gamepad',
        controllerBrand: 'playstation',
      }),
      0.016,
    );
    expect(psTip).toEqual({ id: 'flakLock', text: 'ALVO NO CONE · SEGURE ✕' });

    const xbox = new MicroTipsController(
      memoryStorage({ [TIPS_STORAGE_KEY]: JSON.stringify(['takeoff', 'flakLock']) }),
    );
    const xboxTip = xbox.update(
      baseTipCtx({
        missionState: 'ATTACK_TARGET',
        isOnGround: false,
        altitudeAgl: 90,
        bombOnTarget: true,
        inputMode: 'gamepad',
        controllerBrand: 'xbox',
      }),
      0.016,
    );
    expect(xboxTip).toEqual({ id: 'bombLock', text: 'ALVO TRAVADO · TOQUE B' });
  });
});
