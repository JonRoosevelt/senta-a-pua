import type { GamepadLike } from '../core/input.ts';

export const GAMESIR_G7_SE_VENDOR_ID = 0x3537;
export const GAMESIR_G7_SE_PRODUCT_ID = 0x1010;
export const GAMESIR_G7_SE_ID = 'Xbox GameSir G7 SE (USB)';

// Match the wired startup sequence in Linux xpad.
export const GAMESIR_GIP_STARTUP_COMMANDS: ReadonlyArray<ReadonlyArray<number>> = [
  [0x05, 0x20, 0, 1, 0],
  [0x0a, 0x20, 1, 3, 0, 1, 0x14],
];

const CONNECT_LABEL = 'Conectar controle USB';
const CONNECTING_LABEL = 'Conectando controle USB…';
const RECONNECT_LABEL = 'Reconectar controle USB';
const CONNECT_TITLE = 'Autorizar controle USB compatível no navegador (WebUSB).';
const RECONNECT_TITLE = 'Conexão USB perdida ou bloqueada. Clique para reconectar um controle USB compatível.';

interface SupportedUsbController {
  readonly vendorId: number;
  readonly productId: number;
  readonly id: string;
}

const SUPPORTED_USB_CONTROLLERS: ReadonlyArray<SupportedUsbController> = [
  {
    vendorId: GAMESIR_G7_SE_VENDOR_ID,
    productId: GAMESIR_G7_SE_PRODUCT_ID,
    id: GAMESIR_G7_SE_ID,
  },
];

export interface UsbEndpoint {
  endpointNumber: number;
  direction: string;
  type: string;
}

export interface UsbAlternateInterface {
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  endpoints: ReadonlyArray<UsbEndpoint>;
}

export interface UsbDevice {
  vendorId?: number;
  productId?: number;
  opened?: boolean;
  configuration: {
    interfaces: ReadonlyArray<{
      interfaceNumber: number;
      alternate: UsbAlternateInterface;
    }>;
  } | null;
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(value: number): Promise<void>;
  claimInterface(number: number): Promise<void>;
  transferOut(endpoint: number, data: Uint8Array): Promise<{ status: string; bytesWritten: number }>;
  transferIn(endpoint: number, length: number): Promise<{ status: string; data?: DataView }>;
}

export interface UsbConnectionEvent extends Event {
  device?: UsbDevice;
}

export interface UsbAccess {
  requestDevice(options: { filters: Array<{ vendorId: number; productId: number }> }): Promise<UsbDevice>;
  getDevices?(): Promise<ReadonlyArray<UsbDevice>>;
  addEventListener?(type: 'connect' | 'disconnect', listener: (event: UsbConnectionEvent) => void): void;
  removeEventListener?(type: 'connect' | 'disconnect', listener: (event: UsbConnectionEvent) => void): void;
}

export interface GameSirUsbOptions {
  onStateChange?: () => void;
  container?: HTMLElement | null;
  initiallyVisible?: boolean;
}

export interface GameSirUsbHandle {
  getGamepad: () => GamepadLike | null;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const digitalMasks = [
  0x10, 0x20, 0x40, 0x80, 0x1000, 0x2000, 0, 0,
  0x08, 0x04, 0x4000, 0x8000, 0x100, 0x200, 0x400, 0x800,
];

export function createNeutralGameSirPad(): GamepadLike & { id: string; connected: true; pendingInput: true } {
  return {
    id: GAMESIR_G7_SE_ID,
    connected: true,
    pendingInput: true,
    mapping: 'standard',
    buttons: digitalMasks.map(() => ({ pressed: false, value: 0 })),
    axes: [0, 0, 0, 0],
  };
}

export function decodeGameSirInput(packet: DataView): (GamepadLike & { id: string; connected: true }) | null {
  if (packet.byteLength < 18 || packet.getUint8(0) !== 0x20 || packet.getUint8(3) < 14) return null;

  const bits = packet.getUint16(4, true);
  const buttons = digitalMasks.map((mask, index) => {
    const value = index === 6 || index === 7
      ? Math.min(packet.getUint16(index === 6 ? 6 : 8, true) / 1023, 1)
      : Number(Boolean(bits & mask));
    return { pressed: value > 0.5, value };
  });
  const axes = [10, 12, 14, 16].map((offset) => {
    const value = packet.getInt16(offset, true) / 32768;
    if (offset === 12 || offset === 16) return value === 0 ? 0 : -value;
    return value;
  });
  return { id: GAMESIR_G7_SE_ID, connected: true, mapping: 'standard', buttons, axes };
}

function identifyUsbController(device: UsbDevice | null | undefined): SupportedUsbController | null {
  if (!device) return null;
  return (
    SUPPORTED_USB_CONTROLLERS.find(
      (spec) => spec.vendorId === device.vendorId && spec.productId === device.productId,
    ) ?? null
  );
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === 'string') return name;
  }
  return '';
}

function hasNativeGamepad(target: Window): boolean {
  try {
    const pads = target.navigator?.getGamepads?.();
    if (!pads) return false;
    for (let i = 0; i < pads.length; i += 1) {
      const pad = pads[i];
      if (pad && pad.connected !== false) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function findGipInterface(device: UsbDevice) {
  const interfaces = device.configuration?.interfaces ?? [];
  for (const iface of interfaces) {
    const alt = iface.alternate;
    if (
      alt.interfaceClass === 0xff &&
      alt.interfaceSubclass === 0x47 &&
      alt.interfaceProtocol === 0xd0
    ) {
      const interrupt = alt.endpoints.filter((endpoint) => endpoint.type === 'interrupt');
      const input = interrupt.find((endpoint) => endpoint.direction === 'in');
      const output = interrupt.find((endpoint) => endpoint.direction === 'out');
      if (input && output) {
        return { interfaceNumber: iface.interfaceNumber, input, output };
      }
    }
  }
  return null;
}

export function mountGameSirUsb(target: Window, options: GameSirUsbOptions = {}): GameSirUsbHandle {
  const usb = (target.navigator as (Navigator & { usb?: UsbAccess }) | undefined)?.usb;
  const host = options.container ?? target.document.body;
  if (!usb || typeof usb.requestDevice !== 'function' || !host) {
    return {
      getGamepad: () => null,
      setVisible: () => {},
      dispose: () => {},
    };
  }

  let pad: (GamepadLike & { id: string; connected: true }) | null = null;
  let activeDevice: UsbDevice | null = null;
  let activeSession = 0;
  let connected = false;
  let connecting = false;
  let hasConnectedOnce = false;
  let visibleAllowed = options.initiallyVisible ?? true;
  let disposed = false;
  let buttonText = CONNECT_LABEL;
  let buttonTitle = CONNECT_TITLE;

  const button = target.document.createElement('button');
  button.type = 'button';
  button.className = 'screen-btn gamesir-usb-connect';
  button.dataset.usbConnect = 'true';
  button.textContent = buttonText;
  button.title = buttonTitle;
  host.append(button);

  const syncButton = (): void => {
    const shouldHide = disposed || connected || !visibleAllowed || !button.isConnected;
    if (button.hidden !== shouldHide) {
      button.hidden = shouldHide;
      if (shouldHide && target.document.activeElement === button) {
        button.blur();
      }
    }
    if (button.disabled !== connecting) button.disabled = connecting;
    if (button.textContent !== buttonText) button.textContent = buttonText;
    if (button.title !== buttonTitle) button.title = buttonTitle;
  };
  syncButton();

  const resetDisconnected = (label: string, title: string): void => {
    pad = null;
    connected = false;
    connecting = false;
    activeDevice = null;
    buttonText = label;
    buttonTitle = title;
    syncButton();
    options.onStateChange?.();
  };

  const connectDevice = async (device: UsbDevice, auto: boolean, existingSession?: number): Promise<void> => {
    if (disposed) return;
    const session = existingSession ?? ++activeSession;
    const previous = activeDevice;
    activeDevice = device;
    pad = null;
    connected = false;
    connecting = true;
    buttonText = CONNECTING_LABEL;
    buttonTitle = '';
    syncButton();

    if (previous && previous !== device) {
      await previous.close().catch(() => undefined);
    }
    if (disposed || session !== activeSession) {
      await device.close().catch(() => undefined);
      return;
    }

    try {
      const model = identifyUsbController(device);
      if (!model) throw new Error('Unsupported USB controller');
      if (!device.opened) await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      const gip = findGipInterface(device);
      if (!gip) throw new Error('Missing GIP interface');
      await device.claimInterface(gip.interfaceNumber);

      for (const command of GAMESIR_GIP_STARTUP_COMMANDS) {
        const result = await device.transferOut(gip.output.endpointNumber, Uint8Array.from(command));
        if (result.status !== 'ok' || result.bytesWritten !== command.length) {
          throw new Error('GIP startup failed');
        }
      }

      if (disposed || session !== activeSession) {
        await device.close().catch(() => undefined);
        return;
      }

      connecting = false;
      connected = true;
      hasConnectedOnce = true;
      pad = createNeutralGameSirPad();
      buttonText = CONNECT_LABEL;
      buttonTitle = '';
      syncButton();
      options.onStateChange?.();

      while (!disposed && session === activeSession && activeDevice === device) {
        const result = await device.transferIn(gip.input.endpointNumber, 64);
        if (disposed || session !== activeSession || activeDevice !== device) break;
        if (result.status !== 'ok' || !result.data) throw new Error('GIP read failed');
        const decoded = decodeGameSirInput(result.data);
        if (decoded) pad = decoded;
      }
    } catch {
      await device.close().catch(() => undefined);
      if (disposed || session !== activeSession) return;
      const showReconnect = !auto || connected || hasConnectedOnce;
      resetDisconnected(
        showReconnect ? RECONNECT_LABEL : CONNECT_LABEL,
        showReconnect ? RECONNECT_TITLE : CONNECT_TITLE,
      );
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  };

  const onClick = async (): Promise<void> => {
    if (disposed || connecting) return;
    const session = ++activeSession;
    connecting = true;
    buttonText = CONNECTING_LABEL;
    buttonTitle = '';
    syncButton();
    let device: UsbDevice;
    try {
      device = await usb.requestDevice({
        filters: SUPPORTED_USB_CONTROLLERS.map(({ vendorId, productId }) => ({ vendorId, productId })),
      });
    } catch (error) {
      if (disposed || session !== activeSession) return;
      const cancelled = errorName(error) === 'NotFoundError';
      resetDisconnected(
        cancelled ? CONNECT_LABEL : RECONNECT_LABEL,
        cancelled ? CONNECT_TITLE : RECONNECT_TITLE,
      );
      return;
    }
    if (disposed || session !== activeSession) return;
    await connectDevice(device, false, session);
  };

  const onDisconnect = (event: UsbConnectionEvent): void => {
    if (disposed || !event.device || event.device !== activeDevice) return;
    activeSession += 1;
    const closing = activeDevice;
    resetDisconnected(RECONNECT_LABEL, RECONNECT_TITLE);
    void closing.close().catch(() => undefined);
  };

  const onConnect = (event: UsbConnectionEvent): void => {
    if (disposed || connected || connecting) return;
    const device = event.device;
    if (!device || !identifyUsbController(device) || hasNativeGamepad(target)) return;
    void connectDevice(device, true);
  };

  const onPageHide = (): void => {
    if (disposed || !activeDevice) return;
    activeSession += 1;
    const closing = activeDevice;
    const showReconnect = connected || hasConnectedOnce;
    resetDisconnected(
      showReconnect ? RECONNECT_LABEL : CONNECT_LABEL,
      showReconnect ? RECONNECT_TITLE : CONNECT_TITLE,
    );
    void closing.close().catch(() => undefined);
  };

  button.addEventListener('keydown', onKeyDown);
  button.addEventListener('click', onClick);
  usb.addEventListener?.('disconnect', onDisconnect);
  usb.addEventListener?.('connect', onConnect);
  target.addEventListener('pagehide', onPageHide);

  if (typeof usb.getDevices === 'function') {
    void usb.getDevices().then((devices) => {
      if (disposed || connected || connecting || hasNativeGamepad(target)) return;
      const paired = devices.find((device) => identifyUsbController(device) !== null);
      if (paired) void connectDevice(paired, true);
    }).catch(() => undefined);
  }

  return {
    getGamepad: () => pad,
    setVisible: (visible: boolean) => {
      visibleAllowed = visible;
      syncButton();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      activeSession += 1;
      const closing = activeDevice;
      pad = null;
      connected = false;
      connecting = false;
      activeDevice = null;
      button.removeEventListener('keydown', onKeyDown);
      button.removeEventListener('click', onClick);
      usb.removeEventListener?.('disconnect', onDisconnect);
      usb.removeEventListener?.('connect', onConnect);
      target.removeEventListener('pagehide', onPageHide);
      button.remove();
      void closing?.close().catch(() => undefined);
    },
  };
}
