// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamepadUiTracker, type GamepadLike } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { BrowserInputSource } from '../src/platform/browserInput.ts';
import {
  GAMESIR_G7_SE_ID,
  GAMESIR_G7_SE_PRODUCT_ID,
  GAMESIR_G7_SE_VENDOR_ID,
  GAMESIR_GIP_STARTUP_COMMANDS,
  decodeGameSirInput,
  mountGameSirUsb,
  type GameSirUsbHandle,
  type UsbAccess,
  type UsbConnectionEvent,
  type UsbDevice,
} from '../src/platform/gameSirUsb.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

function gipReport(opts: {
  bits?: number;
  lt?: number;
  rt?: number;
  lx?: number;
  ly?: number;
  rx?: number;
  ry?: number;
} = {}): DataView {
  const report = new DataView(new ArrayBuffer(36));
  report.setUint8(0, 0x20);
  report.setUint8(3, 32);
  report.setUint16(4, opts.bits ?? 0, true);
  report.setUint16(6, opts.lt ?? 0, true);
  report.setUint16(8, opts.rt ?? 0, true);
  report.setInt16(10, opts.lx ?? 0, true);
  report.setInt16(12, opts.ly ?? 0, true);
  report.setInt16(14, opts.rx ?? 0, true);
  report.setInt16(16, opts.ry ?? 0, true);
  return report;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFakeDevice(opts: {
  missingGip?: boolean;
  startupFail?: boolean;
  claimError?: Error;
  noInitialConfig?: boolean;
} = {}) {
  const gipConfig = {
    interfaces: opts.missingGip
      ? []
      : [
          {
            interfaceNumber: 0,
            alternate: {
              interfaceClass: 0xff,
              interfaceSubclass: 0x47,
              interfaceProtocol: 0xd0,
              endpoints: [
                { endpointNumber: 1, direction: 'in', type: 'interrupt' },
                { endpointNumber: 2, direction: 'out', type: 'interrupt' },
              ],
            },
          },
        ],
  };

  const pendingReads: Array<Deferred<{ status: string; data?: DataView }>> = [];
  const written: number[][] = [];
  let opened = false;
  let closed = 0;

  const device: UsbDevice = {
    vendorId: GAMESIR_G7_SE_VENDOR_ID,
    productId: GAMESIR_G7_SE_PRODUCT_ID,
    get opened() {
      return opened;
    },
    configuration: opts.noInitialConfig ? null : gipConfig,
    open: vi.fn(async () => {
      opened = true;
    }),
    close: vi.fn(async () => {
      opened = false;
      closed += 1;
    }),
    selectConfiguration: vi.fn(async () => {
      device.configuration = gipConfig;
    }),
    claimInterface: vi.fn(async () => {
      if (opts.claimError) throw opts.claimError;
    }),
    transferOut: vi.fn(async (_endpoint: number, data: Uint8Array) => {
      written.push(Array.from(data));
      if (opts.startupFail) return { status: 'stall', bytesWritten: 0 };
      return { status: 'ok', bytesWritten: data.byteLength };
    }),
    transferIn: vi.fn(() => {
      const next = deferred<{ status: string; data?: DataView }>();
      pendingReads.push(next);
      return next.promise;
    }),
  };

  return {
    device,
    written,
    pendingReads,
    closeCount: () => closed,
    pushReport: (data: DataView) => {
      const next = pendingReads.shift();
      if (!next) throw new Error('No pending transferIn');
      next.resolve({ status: 'ok', data });
    },
    failRead: (error: unknown = new Error('USB read failed')) => {
      const next = pendingReads.shift();
      if (!next) throw new Error('No pending transferIn');
      next.reject(error);
    },
  };
}

function makeFakeUsb(opts: {
  requestDevice?: UsbAccess['requestDevice'];
  pairedDevices?: UsbDevice[];
} = {}) {
  const target = new EventTarget();
  const usb: UsbAccess = {
    requestDevice: vi.fn(opts.requestDevice ?? (async () => {
      throw new DOMException('No device selected.', 'NotFoundError');
    })),
    getDevices: vi.fn(async () => opts.pairedDevices ?? []),
    addEventListener: (type, listener) => target.addEventListener(type, listener as EventListener),
    removeEventListener: (type, listener) => target.removeEventListener(type, listener as EventListener),
  };
  const dispatch = (type: 'connect' | 'disconnect', device: UsbDevice) => {
    const ev = new Event(type) as UsbConnectionEvent;
    ev.device = device;
    target.dispatchEvent(ev);
  };
  return { usb, dispatch };
}

function setNavigatorUsb(usb: UsbAccess | undefined): void {
  Object.defineProperty(window.navigator, 'usb', {
    configurable: true,
    value: usb,
  });
}

function setNavigatorGamepads(pads: ReadonlyArray<GamepadLike | null>): void {
  Object.defineProperty(window.navigator, 'getGamepads', {
    configurable: true,
    value: () => pads,
  });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
}

function makeCallbacks(): ScreenCallbacks {
  return {
    onContinue: vi.fn(),
    onNewGame: vi.fn(),
    onQuit: vi.fn(),
    onLaunch: vi.fn(),
    onBackToMenu: vi.fn(),
    onRetry: vi.fn(),
    onReorganize: vi.fn(),
    onFarewellBack: vi.fn(),
    onResume: vi.fn(),
    onRestartCheckpoint: vi.fn(),
    onToggleSound: vi.fn(),
    onToggleInvertPitch: vi.fn(),
    onPauseMenu: vi.fn(),
    onRewindCheckpoint: vi.fn(),
    onRestartMission: vi.fn(),
    onToggleInputMode: vi.fn(),
  };
}

const handles: GameSirUsbHandle[] = [];
const sources: BrowserInputSource[] = [];

afterEach(() => {
  while (handles.length > 0) handles.pop()!.dispose();
  while (sources.length > 0) sources.pop()!.dispose();
  setNavigatorUsb(undefined);
  setNavigatorGamepads([]);
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('decodeGameSirInput', () => {
  it('decodes wired G7 SE input as standard gamepad controls', () => {
    const report = gipReport({ bits: 0x1110, rt: 1023, lx: -16384, ly: 16384 });
    const pad = decodeGameSirInput(report);
    expect(pad?.id).toBe(GAMESIR_G7_SE_ID);
    expect(pad?.connected).toBe(true);
    expect(pad?.axes).toEqual([-0.5, -0.5, 0, 0]);
    expect(pad?.buttons.flatMap(({ pressed }, index) => (pressed ? [index] : []))).toEqual([0, 4, 7, 12]);
    expect(pad?.buttons[7]?.value).toBe(1);
    expect(decodeGameSirInput(new DataView(report.buffer, 0, 12))).toBeNull();
    report.setUint8(0, 0x03);
    expect(decodeGameSirInput(report)).toBeNull();
  });
});

describe('GameSir G7 SE WebUSB UI flow, errors, disconnect/reconnect and fallback', () => {
  it('pairs via click, sends startup commands, updates menu UI, and feeds flight/UI input', async () => {
    const fake = makeFakeDevice({ noInitialConfig: true });
    const { usb } = makeFakeUsb({ requestDevice: async () => fake.device });
    setNavigatorUsb(usb);

    let stateChanges = 0;
    const ui = new GamepadUiTracker();
    let source!: BrowserInputSource;
    const handle = mountGameSirUsb(window, {
      onStateChange: () => {
        stateChanges += 1;
        if (source) ui.sample(source.getActiveGamepad());
      },
    });
    handles.push(handle);
    source = new BrowserInputSource(window, () => [], handle.getGamepad);
    sources.push(source);

    const root = document.createElement('div');
    document.body.append(root);
    const screens = new AppScreens(root, makeCallbacks());
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    const syncMenu = () => {
      const info = source.getGamepadInfo();
      screens.sync(state, null, false, null, {
        mode: info.connected ? 'gamepad' : 'keyboard',
        brand: info.brand,
        connected: info.connected,
        available: ['keyboard', 'gamepad'],
      });
    };
    syncMenu();

    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('Conectar controle USB');
    expect(button.textContent).not.toMatch(/gamesir/i);
    expect(button.hidden).toBe(false);
    expect(root.querySelector('[data-role="menu-settings"]')?.textContent).toBe('CONFIGURAÇÕES');
    expect(root.querySelector('[data-role="menu-footer"]')?.textContent).toContain('Espaço metralhar');

    // Keyboard activation on the button must not propagate to window shortcuts.
    const winKeydown = vi.fn();
    window.addEventListener('keydown', winKeydown);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    window.removeEventListener('keydown', winKeydown);
    expect(winKeydown).not.toHaveBeenCalled();

    button.click();
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Conectando controle USB…');
    await flush();

    expect(usb.requestDevice).toHaveBeenCalledWith({
      filters: [{ vendorId: GAMESIR_G7_SE_VENDOR_ID, productId: GAMESIR_G7_SE_PRODUCT_ID }],
    });
    expect(fake.device.selectConfiguration).toHaveBeenCalledWith(1);
    expect(fake.written).toEqual(GAMESIR_GIP_STARTUP_COMMANDS.map((cmd) => [...cmd]));
    expect(button.hidden).toBe(true);
    expect(stateChanges).toBeGreaterThanOrEqual(1);

    // Connected immediately with synthetic neutral Xbox pad before first report arrives.
    expect(source.getGamepadInfo()).toEqual({
      connected: true,
      brand: 'xbox',
      id: GAMESIR_G7_SE_ID,
      recognizedMapping: true,
    });
    expect(source.getActiveGamepad()?.pendingInput).toBe(true);
    syncMenu();
    expect(root.querySelector('[data-role="menu-footer"]')?.textContent).toContain('A metralhar');
    expect(source.sample(1 / 60).fire).toBe(false);
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);

    // Non-input packet keeps synthetic pending state connected; genuine neutral 0x20 report arms controls.
    const heartbeat = new DataView(new ArrayBuffer(18));
    heartbeat.setUint8(0, 0x03);
    fake.pushReport(heartbeat);
    await flush();
    expect(source.getGamepadInfo().connected).toBe(true);
    expect(source.getActiveGamepad()?.pendingInput).toBe(true);

    fake.pushReport(gipReport());
    await flush();
    expect(source.getActiveGamepad()?.pendingInput).toBeUndefined();
    expect(source.sample(1 / 60).fire).toBe(false);
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);

    fake.pushReport(gipReport({ bits: 0x0010, rt: 1023, lx: 16384 }));
    await flush();
    const frame = source.sample(1 / 60);
    expect(frame.fire).toBe(true);
    expect(frame.throttleDelta).toBe(1);
    expect(frame.roll).toBeGreaterThan(0.3);
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(true);
  });

  it('suppresses held A and stick on first real report after multi-frame synthetic neutral on menu connect', async () => {
    const fake = makeFakeDevice();
    const { usb } = makeFakeUsb({ requestDevice: async () => fake.device });
    setNavigatorUsb(usb);

    const ui = new GamepadUiTracker();
    let source!: BrowserInputSource;
    const handle = mountGameSirUsb(window, {
      onStateChange: () => {
        if (source) ui.sample(source.getActiveGamepad());
      },
    });
    handles.push(handle);
    source = new BrowserInputSource(window, () => [], handle.getGamepad);
    sources.push(source);

    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    button.click();
    await flush();

    // Multiple RAF frames pass before the first 0x20 packet arrives.
    for (let i = 0; i < 4; i += 1) {
      expect(ui.sample(source.getActiveGamepad(), 1 / 60)).toMatchObject({
        pause: false,
        confirm: false,
        cancel: false,
        navX: 0,
        navY: 0,
      });
      expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0, pitch: 0 });
    }

    // First real 0x20 packet arrives with A + stick down held: must not confirm or navigate (or auto-repeat).
    fake.pushReport(gipReport({ bits: 0x0010, ly: -32768 }));
    await flush();
    for (let i = 0; i < 40; i += 1) {
      expect(ui.sample(source.getActiveGamepad(), 1 / 60)).toMatchObject({
        pause: false,
        confirm: false,
        cancel: false,
        navX: 0,
        navY: 0,
      });
      expect(source.sample(1 / 60)).toMatchObject({ fire: false, pitch: 0 });
    }

    // Releasing controls arms UI and flight; fresh press confirms and navigates.
    fake.pushReport(gipReport());
    await flush();
    expect(ui.sample(source.getActiveGamepad(), 1 / 60)).toMatchObject({
      pause: false,
      confirm: false,
      cancel: false,
      navX: 0,
      navY: 0,
    });
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, pitch: 0 });

    fake.pushReport(gipReport({ bits: 0x0010, ly: -32768 }));
    await flush();
    expect(ui.sample(source.getActiveGamepad(), 1 / 60)).toMatchObject({
      confirm: true,
      navY: 1,
    });
  });

  it('handles picker cancel, interface/startup errors, and read failures cleanly', async () => {
    const missing = makeFakeDevice({ missingGip: true });
    const startupFail = makeFakeDevice({ startupFail: true });
    const readFail = makeFakeDevice();
    let attempt = 0;
    const { usb } = makeFakeUsb({
      requestDevice: async () => {
        attempt += 1;
        if (attempt === 1) throw new DOMException('Cancelled', 'NotFoundError');
        if (attempt === 2) return missing.device;
        if (attempt === 3) return startupFail.device;
        return readFail.device;
      },
    });
    setNavigatorUsb(usb);

    const handle = mountGameSirUsb(window);
    handles.push(handle);
    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;

    // 1. User cancels picker: returns to idle pt-BR label.
    button.click();
    await flush();
    expect(button.disabled).toBe(false);
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe('Conectar controle USB');
    expect(handle.getGamepad()).toBeNull();

    // 2. Missing GIP interface: closes device and offers reconnect.
    button.click();
    await flush();
    expect(missing.closeCount()).toBe(1);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Reconectar controle USB');
    expect(handle.getGamepad()).toBeNull();

    // 3. Startup transferOut stall: closes device and offers reconnect.
    button.click();
    await flush();
    expect(startupFail.closeCount()).toBe(1);
    expect(button.textContent).toBe('Reconectar controle USB');
    expect(handle.getGamepad()).toBeNull();

    // 4. Connected with held fire, then mid-session transferIn failure clears stale input.
    button.click();
    await flush();
    readFail.pushReport(gipReport({ bits: 0x0010, lx: -32768 }));
    await flush();
    expect(handle.getGamepad()?.buttons[0]?.pressed).toBe(true);

    readFail.failRead(new DOMException('Transfer error', 'NetworkError'));
    await flush();
    expect(readFail.closeCount()).toBe(1);
    expect(handle.getGamepad()).toBeNull();
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Reconectar controle USB');
  });

  it('rejects unrecognized USB VID/PID devices and never claims support for unknown models', async () => {
    const unknown = makeFakeDevice();
    unknown.device.vendorId = 0x1234;
    unknown.device.productId = 0x5678;
    const { usb, dispatch } = makeFakeUsb({
      pairedDevices: [unknown.device],
      requestDevice: async () => unknown.device,
    });
    setNavigatorUsb(usb);

    const handle = mountGameSirUsb(window);
    handles.push(handle);
    await flush();
    expect(unknown.device.open).not.toHaveBeenCalled();

    dispatch('connect', unknown.device);
    await flush();
    expect(unknown.device.open).not.toHaveBeenCalled();

    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    button.click();
    await flush();
    expect(unknown.device.open).not.toHaveBeenCalled();
    expect(unknown.closeCount()).toBe(1);
    expect(handle.getGamepad()).toBeNull();
  });

  it('drops stale inputs on USB disconnect and requires neutral on reconnect with held buttons', async () => {
    const first = makeFakeDevice();
    const second = makeFakeDevice();
    const { usb, dispatch } = makeFakeUsb({ requestDevice: async () => first.device });
    setNavigatorUsb(usb);

    const ui = new GamepadUiTracker();
    let source!: BrowserInputSource;
    const handle = mountGameSirUsb(window, {
      onStateChange: () => {
        if (!source) return;
        const pad = source.getActiveGamepad();
        if (pad) {
          source.waitForNeutralGamepad();
          ui.sample(pad);
        } else {
          ui.reset();
        }
      },
    });
    handles.push(handle);
    source = new BrowserInputSource(window, () => [], handle.getGamepad);
    sources.push(source);
    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;

    button.click();
    await flush();
    // Genuine neutral report clears initial neutral gate.
    first.pushReport(gipReport());
    await flush();
    expect(source.sample(1 / 60).fire).toBe(false);
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);

    // Hold fire and full roll.
    first.pushReport(gipReport({ bits: 0x0010, lx: 32767 }));
    await flush();
    const active = source.sample(1 / 60);
    expect(active.fire).toBe(true);
    expect(active.roll).toBeGreaterThan(0.9);

    // Disconnect while a transferIn is still pending: pad clears immediately (even without calling sample()).
    dispatch('disconnect', first.device);
    expect(source.getGamepadInfo().connected).toBe(false);
    expect(source.getActiveGamepad()).toBeNull();
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe('Reconectar controle USB');

    // A late buffered packet from the disconnected read loop must NOT resurrect stale input.
    first.pushReport(gipReport({ bits: 0x0010, lx: 32767 }));
    await flush();
    expect(handle.getGamepad()).toBeNull();
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0 });

    // Replug triggers USB connect auto-reconnect; stepping RAF frames before first 0x20 packet must NOT disarm the gate.
    dispatch('connect', second.device);
    await flush();
    expect(button.hidden).toBe(true);
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0 });
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0 });
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);

    second.pushReport(gipReport({ bits: 0x0010, lx: 32767 }));
    await flush();
    expect(source.getGamepadInfo().connected).toBe(true);
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0 });
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0 });
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);

    // Releasing controls clears neutral gate; fresh press fires and confirms immediately.
    second.pushReport(gipReport());
    await flush();
    expect(source.sample(1 / 60)).toMatchObject({ fire: false, roll: 0 });
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(false);

    second.pushReport(gipReport({ bits: 0x0010 }));
    await flush();
    expect(source.sample(1 / 60).fire).toBe(true);
    expect(ui.sample(source.getActiveGamepad(), 1 / 60).confirm).toBe(true);
  });

  it('prefers ordinary Gamepad API over USB fallback and respects visibility/no-WebUSB guards', async () => {
    // 1. Without WebUSB, no button mounts and ordinary Gamepad API works normally.
    setNavigatorUsb(undefined);
    const noop = mountGameSirUsb(window);
    handles.push(noop);
    expect(document.querySelector('.gamesir-usb-connect')).toBeNull();
    expect(noop.getGamepad()).toBeNull();

    const psPad: GamepadLike & { id: string; connected: boolean } = {
      id: 'DualSense Wireless Controller',
      connected: true,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
    };
    let nativePads: Array<GamepadLike | null> = [psPad];
    setNavigatorGamepads(nativePads);

    // 2. With an already-paired GameSir and an active ordinary gamepad, auto-connect does NOT steal USB.
    const paired = makeFakeDevice();
    const { usb } = makeFakeUsb({ pairedDevices: [paired.device] });
    setNavigatorUsb(usb);
    const handle = mountGameSirUsb(window);
    handles.push(handle);
    await flush();
    expect(paired.device.open).not.toHaveBeenCalled();

    // 3. BrowserInputSource prefers ordinary Gamepad API, then falls back cleanly on disconnect.
    const source = new BrowserInputSource(window, () => nativePads, handle.getGamepad);
    sources.push(source);
    expect(source.getGamepadInfo()).toEqual({
      connected: true,
      brand: 'playstation',
      id: 'DualSense Wireless Controller',
      recognizedMapping: true,
    });

    // Visibility control hides and blurs the button during flight/cutscenes/ordinary-gamepad mode.
    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    button.focus();
    handle.setVisible(false);
    expect(button.hidden).toBe(true);
    expect(document.activeElement).not.toBe(button);
    handle.setVisible(true);
    expect(button.hidden).toBe(false);

    // Disconnecting ordinary pad while fire is held clears stale input immediately.
    psPad.buttons[0]!.pressed = true;
    psPad.buttons[0]!.value = 1;
    expect(source.sample(1 / 60).fire).toBe(true);

    nativePads = [];
    setNavigatorGamepads(nativePads);
    expect(source.getGamepadInfo().connected).toBe(false);
    expect(source.getActiveGamepad()).toBeNull();
    expect(source.sample(1 / 60).fire).toBe(false);
  });

  it('keeps main menu and default pause clean and exposes generic USB setup inside Pause -> Controles', async () => {
    const fake = makeFakeDevice();
    const { usb } = makeFakeUsb({ requestDevice: async () => fake.device });
    setNavigatorUsb(usb);

    const root = document.createElement('div');
    document.body.append(root);
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();

    let handle: GameSirUsbHandle | null = null;
    let source!: BrowserInputSource;
    const screens = new AppScreens(
      root,
      {
        ...makeCallbacks(),
        onStart: () => syncAll(),
        onFarewellBack: () => syncAll(),
        onSettingsVisibilityChange: () => syncAll(),
      },
      'TEST1234',
    );
    const syncAll = () => {
      const info = source.getGamepadInfo();
      screens.sync(state, null, false, null, {
        mode: info.connected ? 'gamepad' : 'keyboard',
        brand: info.brand,
        connected: info.connected,
        available: ['keyboard', 'gamepad'],
      });
      handle?.setVisible(!info.connected && screens.isSettingsOpen());
    };
    handle = mountGameSirUsb(window, {
      onStateChange: () => syncAll(),
      container: screens.getUsbControlsContainer(),
      initiallyVisible: false,
    });
    handles.push(handle);
    source = new BrowserInputSource(window, () => [], handle.getGamepad);
    sources.push(source);

    const button = root.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    expect(button).not.toBeNull();
    expect(button.parentElement?.id).toBe('pause-controls');
    expect(button.textContent).toBe('Conectar controle USB');
    expect(button.textContent).not.toMatch(/gamesir/i);

    // Opening title & Main menu: zero visible USB button, no button inside menu, build label preserved.
    syncAll();
    expect(screens.isOpening()).toBe(true);
    expect(button.hidden).toBe(true);
    expect(button.closest('[hidden]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('[data-action="start"]')!.click();
    expect(root.querySelector('[data-screen="menu"] .gamesir-usb-connect')).toBeNull();
    expect(root.querySelector('.menu-build')?.textContent).toBe('Versão TEST1234');
    expect(button.hidden).toBe(true);
    expect(button.closest('[hidden]')).not.toBeNull();

    // Missions & Farewell: hidden.
    root.querySelector<HTMLButtonElement>('[data-action="open-missions"]')!.click();
    expect(button.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-action="close-missions"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-action="quit"]')!.click();
    expect(button.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-action="farewell-back"]')!.click();

    // Briefing & active flight: hidden.
    session.newCampaign();
    syncAll();
    expect(button.hidden).toBe(true);
    session.launchMission();
    syncAll();
    expect(button.hidden).toBe(true);

    // Pause default view: shared settings screen is hidden so Pause stays clean.
    session.pause();
    syncAll();
    expect(root.querySelectorAll('.gamesir-usb-connect')).toHaveLength(1);
    const settingsScreen = root.querySelector<HTMLElement>('[data-screen="settings"]')!;
    expect(settingsScreen.hidden).toBe(true);
    expect(button.closest('[hidden]')).toBe(button);

    // Opening Pause -> Controles reveals the shared Controls view with the generic in-flow USB setup button.
    root.querySelector<HTMLButtonElement>('[aria-controls="pause-controls"]')!.click();
    expect(settingsScreen.hidden).toBe(false);
    expect(button.hidden).toBe(false);
    expect(button.closest('[hidden]')).toBeNull();

    // Clicking connects and hides button, switching active status to Controle (Xbox).
    button.click();
    await flush();
    expect(button.hidden).toBe(true);
    expect(root.querySelector('[data-role="settings-active-mode"]')?.textContent).toBe(
      'Controle (Xbox)',
    );
  });

  it('excludes disconnecting gamepad synchronously during gamepaddisconnected and syncs state on pagehide', async () => {
    const psPad: GamepadLike & { id: string; connected: boolean } = {
      id: 'DualSense Wireless Controller',
      connected: true,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: i === 0 ? 1 : 0 })),
    };
    const stalePads: Array<GamepadLike | null> = [psPad];
    const source = new BrowserInputSource(window, () => stalePads);
    sources.push(source);
    expect(source.sample(1 / 60).fire).toBe(true);

    // Browser fires gamepaddisconnected while getGamepads() still lists the pad synchronously.
    let infoDuringEvent: ReturnType<BrowserInputSource['getGamepadInfo']> | null = null;
    let activeDuringEvent: GamepadLike | null | undefined;
    let fireDuringEvent = true;
    const onDisconnect = () => {
      infoDuringEvent = source.getGamepadInfo();
      activeDuringEvent = source.getActiveGamepad();
      fireDuringEvent = source.sample(1 / 60).fire;
    };
    window.addEventListener('gamepaddisconnected', onDisconnect);
    const ev = new Event('gamepaddisconnected') as Event & { gamepad?: GamepadLike };
    ev.gamepad = psPad;
    window.dispatchEvent(ev);
    window.removeEventListener('gamepaddisconnected', onDisconnect);

    expect(infoDuringEvent).toEqual({
      connected: false,
      brand: 'playstation',
      id: 'DualSense Wireless Controller',
      recognizedMapping: true,
    });
    expect(activeDuringEvent).toBeNull();
    expect(fireDuringEvent).toBe(false);

    // pagehide closes device, restores reconnect button, and notifies onStateChange.
    const fake = makeFakeDevice();
    const { usb } = makeFakeUsb({ requestDevice: async () => fake.device });
    setNavigatorUsb(usb);
    let changes = 0;
    const handle = mountGameSirUsb(window, { onStateChange: () => { changes += 1; } });
    handles.push(handle);
    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    button.click();
    await flush();
    expect(button.hidden).toBe(true);
    const changesBeforeHide = changes;

    window.dispatchEvent(new Event('pagehide'));
    await flush();
    expect(fake.closeCount()).toBe(1);
    expect(handle.getGamepad()).toBeNull();
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe('Reconectar controle USB');
    expect(changes).toBe(changesBeforeHide + 1);
  });

  it('does not trap neutral gate on 1-LSB resting trigger noise (Bruno F2)', async () => {
    const fake = makeFakeDevice();
    const { usb } = makeFakeUsb({ requestDevice: async () => fake.device });
    setNavigatorUsb(usb);

    const handle = mountGameSirUsb(window);
    handles.push(handle);
    const source = new BrowserInputSource(window, () => [], handle.getGamepad);
    sources.push(source);

    document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!.click();
    await flush();

    // Classic scheme: 1-LSB resting RT noise (1/1023) must clear neutral gate.
    fake.pushReport(gipReport({ lx: 0, rt: 1 }));
    await flush();
    expect(source.sample(1 / 60)).toMatchObject({ roll: 0, throttleDelta: 0 });
    fake.pushReport(gipReport({ lx: 32767, rt: 1 }));
    await flush();
    expect(source.sample(1 / 60).roll).toBeGreaterThan(0.95);

    // Arcade scheme: 1-LSB resting LT/RT noise must also clear neutral gate after scheme change.
    source.setFlightScheme('arcade');
    fake.pushReport(gipReport({ lx: 0, lt: 1, rt: 1 }));
    await flush();
    expect(source.sample(1 / 60)).toMatchObject({ roll: 0, fire: false, bomb: false });
    fake.pushReport(gipReport({ lx: 32767, lt: 1, rt: 1 }));
    await flush();
    expect(source.sample(1 / 60).roll).toBeGreaterThan(0.95);
  });

  it('preserves steady change-only held deflections without heuristic disconnect, and recovers immediately on explicit transfer/disconnect failure (Bruno F4)', async () => {
    const fake = makeFakeDevice();
    const { usb } = makeFakeUsb({ requestDevice: async () => fake.device });
    setNavigatorUsb(usb);

    const handle = mountGameSirUsb(window);
    handles.push(handle);
    const source = new BrowserInputSource(window, () => [], handle.getGamepad);
    sources.push(source);

    document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!.click();
    await flush();

    // Clear initial neutral gate, then ramp stick to full deflection like an event-driven GIP stream.
    fake.pushReport(gipReport({ lx: 0 }));
    await flush();
    expect(source.sample(1 / 60).roll).toBe(0);

    for (const lx of [8000, 16000, 24000, 32767]) {
      fake.pushReport(gipReport({ lx }));
      await flush();
    }
    expect(source.sample(1 / 60).roll).toBeGreaterThan(0.95);

    // Sustained silence and non-0x20 heartbeats during a steady hold must NEVER force neutralization or disconnect.
    const heartbeat = new DataView(new ArrayBuffer(18));
    heartbeat.setUint8(0, 0x03);
    for (let i = 0; i < 6; i += 1) {
      fake.pushReport(heartbeat);
      await flush();
      expect(source.getGamepadInfo().connected).toBe(true);
      expect(source.sample(1 / 60).roll).toBeGreaterThan(0.95);
    }
    expect(fake.closeCount()).toBe(0);

    // Explicit transferIn status error or rejection immediately drops stale roll, closes device, and exposes reconnect.
    const pending = fake.pendingReads.shift()!;
    pending.resolve({ status: 'stall' });
    await flush();
    expect(source.sample(1 / 60).roll).toBe(0);
    expect(source.getGamepadInfo().connected).toBe(false);
    expect(fake.closeCount()).toBe(1);
    const button = document.querySelector<HTMLButtonElement>('.gamesir-usb-connect')!;
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe('Reconectar controle USB');
  });
});
