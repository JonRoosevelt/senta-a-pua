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
  // Threshold removes resting Hall-sensor LSB noise (e.g. 1/1023) without rescaling active trigger values.
  triggerDeadzone: 0.05,
  arcadeTriggerPress: 0.6,
  arcadeTriggerRelease: 0.25,
  fireButtons: [0],
  bombButtons: [1, 2],
  arcadeThrottleUpButtons: [3],
  arcadeThrottleDownButtons: [0],
  arcadeFireTrigger: 7,
  arcadeBombTrigger: 6,
  resetButtons: [] as readonly number[],
  lookLeftButtons: [4],
  lookRightButtons: [5],
  pauseButton: 9,
  confirmButton: 0,
  cancelButton: 1,
  dpadUpButton: 12,
  dpadDownButton: 13,
  dpadLeftButton: 14,
  dpadRightButton: 15,
  navAxisX: 0,
  navAxis: 1,
  navDeadzone: 0.55,
  navRearmDeadzone: 0.35,
  navRepeatDelaySec: 0.4,
  navRepeatIntervalSec: 0.18,
} as const;

export type FlightControlScheme = 'classic' | 'arcade';
export type ControllerBrand = 'playstation' | 'xbox' | 'generic';
export type InputMode = 'keyboard' | 'gamepad' | 'touch';
export type MenuInputDevice = 'mouse' | 'keyboard' | 'gamepad' | 'touch';

export const INPUT_MODE_STORAGE_KEY = 'senta_pua_input_mode_v1';
export const CONTROLLER_BRAND_STORAGE_KEY = 'senta_pua_controller_brand_v1';
export const FLIGHT_SCHEME_STORAGE_KEY = 'senta_pua_flight_scheme_v1';
export const INVERT_PITCH_STORAGE_KEY = 'senta_pua_invert_pitch_v1';

// Avoid guessing PlayStation from generic "Wireless Controller" strings alone.
const PLAYSTATION_PAD_RE = /dualsense|dualshock|playstation|sony|054c/i;
const XBOX_PAD_RE = /xbox|xinput|microsoft|045e/i;

export function detectControllerBrand(id: string | null | undefined): ControllerBrand {
  if (!id) return 'generic';
  if (XBOX_PAD_RE.test(id)) return 'xbox';
  if (PLAYSTATION_PAD_RE.test(id)) return 'playstation';
  return 'generic';
}

export function isStandardGamepadMapping(pad: GamepadLike | null | undefined): boolean {
  if (!pad) return true;
  if (typeof pad.mapping === 'string' && pad.mapping !== 'standard') return false;
  return true;
}

export function parseStoredFlightScheme(raw: string | null | undefined): FlightControlScheme | null {
  if (raw === 'classic' || raw === 'arcade') return raw;
  return null;
}

export function resolveFlightScheme(raw: string | null | undefined): FlightControlScheme {
  return parseStoredFlightScheme(raw) ?? 'classic';
}

export function parseStoredInvertPitch(raw: string | null | undefined): boolean {
  return raw === '1' || raw === 'true';
}

export function flightSchemeLabel(scheme: FlightControlScheme): string {
  return scheme === 'arcade' ? 'Arcade' : 'Clássico';
}

export type GamepadControlId =
  | 'ls'
  | 'rs'
  | 'dpad-up'
  | 'dpad-down'
  | 'dpad-left'
  | 'dpad-right'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'south'
  | 'east'
  | 'west'
  | 'north'
  | 'menu';

export interface ControlHintRow {
  action: string;
  keys: string;
}

export interface ControlBindingRow {
  id: string;
  action: string;
  primary: string;
  alternate?: string;
  arrows?: string;
  accessible: string;
  controlIds: readonly GamepadControlId[];
}

export interface ControlTokens {
  confirm: string;
  confirmAccessible: string;
  back: string;
  backAccessible: string;
  fire: string;
  fireAccessible: string;
  bomb: string;
  bombShort: string;
  bombAccessible: string;
  throttleUp: string;
  throttleDown: string;
  throttlePair: string;
  pitchStick: string;
  pause: string;
  launchWeaponsHint: string;
}

export interface ControllerDiagramCallouts {
  lt: string;
  lb: string;
  rt: string;
  rb: string;
  ls: string;
  dpad: string;
  rs: string;
  menu: string;
  north: string;
  east: string;
  south: string;
  west: string;
}

export interface ControlBindingsSpec {
  mode: InputMode;
  brand: ControllerBrand;
  scheme: FlightControlScheme;
  invertPitch: boolean;
  recognizedMapping: boolean;
  deviceLabel: string;
  menuRows: ControlBindingRow[];
  flightRows: ControlBindingRow[];
  compactRows: ControlHintRow[];
  footer: string;
  tokens: ControlTokens;
  diagramCallouts: ControllerDiagramCallouts;
}

export interface ControlHints {
  mode: InputMode;
  brand: ControllerBrand;
  scheme: FlightControlScheme;
  label: string;
  footer: string;
  rows: ControlHintRow[];
}

interface BrandGlyphs {
  familyName: string;
  south: string;
  southAccessible: string;
  east: string;
  eastAccessible: string;
  west: string;
  westAccessible: string;
  north: string;
  northAccessible: string;
  lb: string;
  rb: string;
  lt: string;
  rt: string;
  ltShort: string;
  rtShort: string;
  pause: string;
  pauseAccessible: string;
}

const BRAND_GLYPHS: Record<ControllerBrand, BrandGlyphs> = {
  xbox: {
    familyName: 'Controle (Xbox)',
    south: 'A',
    southAccessible: 'botão A',
    east: 'B',
    eastAccessible: 'botão B',
    west: 'X',
    westAccessible: 'botão X',
    north: 'Y',
    northAccessible: 'botão Y',
    lb: 'LB',
    rb: 'RB',
    lt: 'LT',
    rt: 'RT',
    ltShort: 'LT',
    rtShort: 'RT',
    pause: 'MENU',
    pauseAccessible: 'botão Menu',
  },
  playstation: {
    familyName: 'Controle (PlayStation)',
    south: '✕',
    southAccessible: 'botão Xis (✕)',
    east: '○',
    eastAccessible: 'botão Círculo (○)',
    west: '□',
    westAccessible: 'botão Quadrado (□)',
    north: '△',
    northAccessible: 'botão Triângulo (△)',
    lb: 'L1',
    rb: 'R1',
    lt: 'L2',
    rt: 'R2',
    ltShort: 'L2',
    rtShort: 'R2',
    pause: 'OPTIONS',
    pauseAccessible: 'botão Options',
  },
  generic: {
    familyName: 'Controle padrão',
    south: 'Botão inferior',
    southAccessible: 'Botão inferior',
    east: 'Botão direito',
    eastAccessible: 'Botão direito',
    west: 'Botão esquerdo',
    westAccessible: 'Botão esquerdo',
    north: 'Botão superior',
    northAccessible: 'Botão superior',
    lb: 'Ombro esq.',
    rb: 'Ombro dir.',
    lt: 'Gatilho esq.',
    rt: 'Gatilho dir.',
    ltShort: 'Gatilho esq.',
    rtShort: 'Gatilho dir.',
    pause: 'Botão dir. central',
    pauseAccessible: 'Botão direito central',
  },
};

export function inputModeLabel(mode: InputMode, brand: ControllerBrand = 'generic'): string {
  if (mode === 'keyboard') return 'TECLADO';
  if (mode === 'touch') return 'TOQUE';
  if (brand === 'playstation') return 'CONTROLE (PLAYSTATION)';
  if (brand === 'xbox') return 'CONTROLE (XBOX)';
  return 'CONTROLE PADRÃO';
}

export function getControlBindings(opts: {
  mode: InputMode;
  brand?: ControllerBrand;
  scheme?: FlightControlScheme;
  invertPitch?: boolean;
  recognizedMapping?: boolean;
  hasBombs?: boolean;
}): ControlBindingsSpec {
  const mode = opts.mode;
  const brand = opts.brand ?? 'generic';
  const scheme = opts.scheme ?? 'classic';
  const invertPitch = opts.invertPitch ?? false;
  const recognizedMapping = opts.recognizedMapping ?? true;
  const hasBombs = opts.hasBombs ?? true;

  const pitchArrowsStick = invertPitch ? '↑ Sobe · ↓ Desce (invertida)' : '↓ Sobe · ↑ Desce';
  const pitchArrowsKey = invertPitch ? 'W/↑ Sobe · S/↓ Desce (invertida)' : 'S/↓ Sobe · W/↑ Desce';

  if (mode === 'keyboard') {
    const menuRows: ControlBindingRow[] = [
      { id: 'menu-nav', action: 'Navegar', primary: 'Setas / Tab', accessible: 'Setas ou Tab para navegar nos menus', controlIds: [] },
      { id: 'menu-confirm', action: 'Confirmar', primary: 'Enter', alternate: 'Espaço', accessible: 'Enter ou Espaço para confirmar', controlIds: [] },
      { id: 'menu-back', action: 'Voltar', primary: 'Esc', accessible: 'Esc para voltar ou pular', controlIds: [] },
      { id: 'menu-pause', action: 'Pausar', primary: 'Esc', accessible: 'Esc para pausar o voo', controlIds: [] },
    ];
    const flightRows: ControlBindingRow[] = [
      { id: 'pitch', action: 'Arfagem', primary: invertPitch ? 'W/S' : 'S/W', alternate: invertPitch ? '↑/↓' : '↓/↑', arrows: pitchArrowsKey, accessible: `Arfagem: ${pitchArrowsKey}`, controlIds: [] },
      { id: 'roll', action: 'Rolagem', primary: 'A/D', alternate: '←/→', arrows: '← Esq. · → Dir.', accessible: 'Rolagem: A ou seta esquerda para esquerda, D ou seta direita para direita', controlIds: [] },
      { id: 'yaw', action: 'Leme', primary: 'A/D (solo)', accessible: 'Leme na pista com A e D', controlIds: [] },
      { id: 'throttle-up', action: 'Acelerar', primary: 'Shift', arrows: '↑ Potência', accessible: 'Acelerar com Shift', controlIds: [] },
      { id: 'throttle-down', action: 'Desacelerar', primary: 'F', arrows: '↓ Potência', accessible: 'Desacelerar com F', controlIds: [] },
      { id: 'look-left', action: 'Olhar à esquerda', primary: 'Q', arrows: '←', accessible: 'Olhar à esquerda com Q', controlIds: [] },
      { id: 'look-right', action: 'Olhar à direita', primary: 'E', arrows: '→', accessible: 'Olhar à direita com E', controlIds: [] },
      { id: 'fire', action: 'Metralhar', primary: 'Espaço', accessible: 'Metralhar segurando Espaço', controlIds: [] },
      ...(hasBombs ? [{ id: 'bomb', action: 'Soltar bomba', primary: 'B', alternate: 'G', accessible: 'Soltar bomba com B ou G', controlIds: [] as readonly GamepadControlId[] }] : []),
      { id: 'pause', action: 'Pausar', primary: 'Esc', accessible: 'Pausar com Esc', controlIds: [] },
    ];
    const compactRows: ControlHintRow[] = [
      { action: 'Arfagem', keys: invertPitch ? 'W/S' : 'S/W' },
      { action: 'Rolagem', keys: 'A/D' },
      { action: 'Manete', keys: 'Shift/F' },
      { action: 'Metralhar', keys: 'Espaço' },
      { action: 'Bomba', keys: 'B/G' },
      { action: 'Olhar', keys: 'Q/E' },
      { action: 'Pausa', keys: 'Esc' },
    ];
    return {
      mode,
      brand,
      scheme,
      invertPitch,
      recognizedMapping: true,
      deviceLabel: 'Teclado e mouse',
      menuRows,
      flightRows,
      compactRows,
      footer: `${invertPitch ? 'W/S' : 'S/W'} arfagem · A/D rolagem · Shift/F manete · Espaço metralhar · B/G bomba · Q/E olhar · Esc pausa`,
      tokens: {
        confirm: 'Enter',
        confirmAccessible: 'Enter',
        back: 'Esc',
        backAccessible: 'Esc',
        fire: 'Espaço',
        fireAccessible: 'Espaço',
        bomb: 'B/G',
        bombShort: 'B',
        bombAccessible: 'B ou G',
        throttleUp: 'Shift',
        throttleDown: 'F',
        throttlePair: 'Shift/F',
        pitchStick: invertPitch ? 'W' : 'S',
        pause: 'Esc',
        launchWeaponsHint: '',
      },
      diagramCallouts: {
        lt: '', lb: '', rt: '', rb: '', ls: '', dpad: '', rs: '', menu: '', north: '', east: '', south: '', west: '',
      },
    };
  }

  if (mode === 'touch') {
    const menuRows: ControlBindingRow[] = [
      { id: 'menu-nav', action: 'Navegar', primary: 'Toque direto', accessible: 'Toque diretamente nas opções', controlIds: [] },
      { id: 'menu-confirm', action: 'Confirmar', primary: 'Toque', accessible: 'Toque para confirmar', controlIds: [] },
      { id: 'menu-back', action: 'Voltar', primary: 'Botão Voltar', accessible: 'Toque em Voltar', controlIds: [] },
      { id: 'menu-pause', action: 'Pausar', primary: 'II', accessible: 'Toque em II para pausar', controlIds: [] },
    ];
    const flightRows: ControlBindingRow[] = [
      { id: 'pitch', action: 'Arfagem', primary: 'Manche VOAR', arrows: pitchArrowsStick, accessible: `Arfagem no manche VOAR: ${pitchArrowsStick}`, controlIds: [] },
      { id: 'roll', action: 'Rolagem', primary: 'Manche VOAR', arrows: '← Esq. · → Dir.', accessible: 'Rolagem no manche VOAR', controlIds: [] },
      { id: 'yaw', action: 'Leme', primary: 'Manche VOAR (solo)', accessible: 'Direção em solo no manche VOAR', controlIds: [] },
      { id: 'throttle-up', action: 'Acelerar', primary: 'MANETE ↑', arrows: 'Deslizar para cima', accessible: 'Deslize MANETE para cima para acelerar', controlIds: [] },
      { id: 'throttle-down', action: 'Desacelerar', primary: 'MANETE ↓', arrows: 'Deslizar para baixo', accessible: 'Deslize MANETE para baixo para desacelerar', controlIds: [] },
      { id: 'look-left', action: 'Olhar à esquerda', primary: 'Automático', accessible: 'Câmera acompanha a curva no toque', controlIds: [] },
      { id: 'look-right', action: 'Olhar à direita', primary: 'Automático', accessible: 'Câmera acompanha a curva no toque', controlIds: [] },
      { id: 'fire', action: 'Metralhar', primary: 'FOGO', accessible: 'Segure FOGO para metralhar', controlIds: [] },
      ...(hasBombs ? [{ id: 'bomb', action: 'Soltar bomba', primary: 'BOMBA', accessible: 'Toque em BOMBA para soltar bomba', controlIds: [] as readonly GamepadControlId[] }] : []),
      { id: 'pause', action: 'Pausar', primary: 'II', accessible: 'Toque em II para pausar', controlIds: [] },
    ];
    const compactRows: ControlHintRow[] = [
      { action: 'Voar', keys: 'VOAR stick' },
      { action: 'Manete', keys: 'MANETE' },
      { action: 'Metralhar', keys: 'FOGO' },
      { action: 'Bomba', keys: 'BOMBA' },
      { action: 'Pausa', keys: 'II' },
    ];
    return {
      mode,
      brand,
      scheme,
      invertPitch,
      recognizedMapping: true,
      deviceLabel: 'Toque',
      menuRows,
      flightRows,
      compactRows,
      footer: 'VOAR stick · MANETE · FOGO · BOMBA · II pausa',
      tokens: {
        confirm: 'Toque',
        confirmAccessible: 'Toque',
        back: 'Voltar',
        backAccessible: 'Voltar',
        fire: 'FOGO',
        fireAccessible: 'FOGO',
        bomb: 'BOMBA',
        bombShort: 'BOMBA',
        bombAccessible: 'BOMBA',
        throttleUp: 'MANETE',
        throttleDown: 'MANETE',
        throttlePair: 'MANETE',
        pitchStick: 'VOAR',
        pause: 'II',
        launchWeaponsHint: '',
      },
      diagramCallouts: {
        lt: '', lb: '', rt: '', rb: '', ls: '', dpad: '', rs: '', menu: '', north: '', east: '', south: '', west: '',
      },
    };
  }

  const g = BRAND_GLYPHS[brand];
  const isArcade = scheme === 'arcade';

  const throttleUpPrimary = isArcade ? g.north : g.rt;
  const throttleDownPrimary = isArcade ? g.south : g.lt;
  const throttlePair = isArcade ? `${g.north}/${g.south} ou ↑/↓` : `${g.rt}/${g.lt} ou ↑/↓`;
  const firePrimary = isArcade ? g.rt : g.south;
  const fireAccessible = isArcade ? `${g.rt} (segurar)` : `${g.southAccessible} (segurar)`;
  const bombPrimary = isArcade ? g.lt : g.east;
  const bombAlternate = isArcade ? undefined : g.west;
  const bombShort = isArcade ? g.ltShort : g.east;
  const bombCompact = isArcade ? g.lt : `${g.east}/${g.west}`;
  const bombAccessible = isArcade
    ? `${g.lt} (1 bomba por aperto)`
    : `${g.eastAccessible} ou ${g.westAccessible}`;

  const menuRows: ControlBindingRow[] = [
    {
      id: 'menu-nav',
      action: 'Navegar',
      primary: 'Direcional / Analógico esquerdo',
      arrows: '↑↓←→',
      accessible: 'Direcional ou Analógico esquerdo para navegar nos menus',
      controlIds: ['dpad-up', 'dpad-down', 'dpad-left', 'dpad-right', 'ls'],
    },
    {
      id: 'menu-confirm',
      action: 'Confirmar',
      primary: g.south,
      accessible: `${g.southAccessible} para confirmar`,
      controlIds: ['south'],
    },
    {
      id: 'menu-back',
      action: 'Voltar',
      primary: g.east,
      accessible: `${g.eastAccessible} para voltar`,
      controlIds: ['east'],
    },
    {
      id: 'menu-pause',
      action: 'Pausar',
      primary: g.pause,
      accessible: `${g.pauseAccessible} para pausar`,
      controlIds: ['menu'],
    },
  ];

  const flightRows: ControlBindingRow[] = [
    {
      id: 'pitch',
      action: 'Arfagem',
      primary: 'Analógico esquerdo',
      arrows: pitchArrowsStick,
      accessible: `Arfagem no Analógico esquerdo: ${pitchArrowsStick}`,
      controlIds: ['ls'],
    },
    {
      id: 'roll',
      action: 'Rolagem',
      primary: 'Analógico esquerdo',
      arrows: '← Esq. · → Dir.',
      accessible: 'Rolagem no Analógico esquerdo: esquerda ou direita',
      controlIds: ['ls'],
    },
    {
      id: 'yaw',
      action: 'Leme',
      primary: 'Analógico direito',
      arrows: '← Esq. · → Dir.',
      accessible: 'Leme no Analógico direito (eixo horizontal)',
      controlIds: ['rs'],
    },
    {
      id: 'throttle-up',
      action: 'Acelerar',
      primary: throttleUpPrimary,
      alternate: 'Direcional ↑',
      arrows: '↑ Potência',
      accessible: `Acelerar com ${throttleUpPrimary} ou Direcional para cima`,
      controlIds: isArcade ? ['north', 'dpad-up'] : ['rt', 'dpad-up'],
    },
    {
      id: 'throttle-down',
      action: 'Desacelerar',
      primary: throttleDownPrimary,
      alternate: 'Direcional ↓',
      arrows: '↓ Potência',
      accessible: `Desacelerar com ${throttleDownPrimary} ou Direcional para baixo`,
      controlIds: isArcade ? ['south', 'dpad-down'] : ['lt', 'dpad-down'],
    },
    {
      id: 'look-left',
      action: 'Olhar à esquerda',
      primary: g.lb,
      arrows: '←',
      accessible: `Olhar à esquerda com ${g.lb}`,
      controlIds: ['lb'],
    },
    {
      id: 'look-right',
      action: 'Olhar à direita',
      primary: g.rb,
      arrows: '→',
      accessible: `Olhar à direita com ${g.rb}`,
      controlIds: ['rb'],
    },
    {
      id: 'fire',
      action: 'Metralhar',
      primary: firePrimary,
      accessible: `Metralhar com ${fireAccessible}`,
      controlIds: isArcade ? ['rt'] : ['south'],
    },
    ...(hasBombs
      ? [{
          id: 'bomb',
          action: 'Soltar bomba',
          primary: bombPrimary,
          alternate: bombAlternate,
          accessible: `Soltar bomba com ${bombAccessible}`,
          controlIds: (isArcade ? ['lt'] : ['east', 'west']) as readonly GamepadControlId[],
        }]
      : []),
    {
      id: 'pause',
      action: 'Pausar',
      primary: g.pause,
      accessible: `Pausar com ${g.pauseAccessible}`,
      controlIds: ['menu'],
    },
  ];

  const compactRows: ControlHintRow[] = [
    { action: 'Voar', keys: 'Analógico esquerdo' },
    { action: 'Leme', keys: 'Analógico direito' },
    { action: 'Manete', keys: throttlePair },
    { action: 'Metralhar', keys: firePrimary },
    { action: 'Bomba', keys: bombCompact },
    { action: 'Olhar', keys: `${g.lb}/${g.rb}` },
    { action: 'Pausa', keys: g.pause },
  ];

  const footer =
    `Analógico esquerdo voar · Analógico direito leme · ${throttlePair} manete · ` +
    `${firePrimary} metralhar · ${bombCompact} bomba · ${g.lb}/${g.rb} olhar · ${g.pause} pausa`;

  const diagramCallouts: ControllerDiagramCallouts = {
    lt: `${g.lt}: ${isArcade ? (hasBombs ? 'Soltar bomba' : '—') : 'Desacelerar'}`,
    lb: `${g.lb}: Olhar à esquerda`,
    rt: `${g.rt}: ${isArcade ? 'Metralhar' : 'Acelerar'}`,
    rb: `${g.rb}: Olhar à direita`,
    ls: `Analógico esq.: Arfagem (${invertPitch ? '↑ sobe' : '↓ sobe'}) / Rolagem`,
    dpad: 'Direcional ↑/↓: Acelerar / Desacelerar',
    rs: 'Analógico dir.: Leme',
    menu: `${g.pause}: Pausar`,
    north: isArcade ? `${g.north}: Acelerar` : `${g.north}: —`,
    east: isArcade || !hasBombs ? `${g.east}: Voltar (menus)` : `${g.east}: Soltar bomba / Voltar`,
    south: isArcade ? `${g.south}: Desacelerar / Confirmar` : `${g.south}: Metralhar / Confirmar`,
    west: isArcade || !hasBombs ? `${g.west}: —` : `${g.west}: Soltar bomba`,
  };

  return {
    mode,
    brand,
    scheme,
    invertPitch,
    recognizedMapping,
    deviceLabel: recognizedMapping ? g.familyName : 'Controle não reconhecido',
    menuRows,
    flightRows,
    compactRows,
    footer,
    tokens: {
      confirm: g.south,
      confirmAccessible: g.southAccessible,
      back: g.east,
      backAccessible: g.eastAccessible,
      fire: firePrimary,
      fireAccessible,
      bomb: bombCompact,
      bombShort,
      bombAccessible,
      throttleUp: throttleUpPrimary,
      throttleDown: throttleDownPrimary,
      throttlePair,
      pitchStick: 'Analógico esquerdo',
      pause: g.pause,
      launchWeaponsHint: isArcade
        ? (hasBombs ? `${g.rt} Metralhar · ${g.lt} Soltar bomba` : `${g.rt} Metralhar`)
        : '',
    },
    diagramCallouts,
  };
}

export function getControlHints(
  mode: InputMode,
  brand: ControllerBrand = 'generic',
  scheme: FlightControlScheme = 'classic',
  invertPitch = false,
): ControlHints {
  const spec = getControlBindings({ mode, brand, scheme, invertPitch });
  return {
    mode,
    brand,
    scheme,
    label: inputModeLabel(mode, brand),
    footer: spec.footer,
    rows: spec.compactRows.map((r) => ({ ...r })),
  };
}

export function getOpeningPrompt(
  device: MenuInputDevice,
  brand: ControllerBrand = 'generic',
  recognizedMapping = true,
): string {
  if (device === 'touch') return 'Toque para iniciar';
  if (device === 'mouse') return 'Clique para iniciar';
  if (device === 'keyboard') return 'Pressione Enter para iniciar';
  if (!recognizedMapping) return 'Controle não reconhecido';
  if (brand === 'playstation') return 'Pressione ✕ para iniciar';
  if (brand === 'xbox') return 'Pressione A para iniciar';
  return 'Pressione Botão inferior para iniciar';
}

export interface MenuPromptSpec {
  text: string;
  accessibleText: string;
}

export function getMenuPrompt(
  device: MenuInputDevice,
  brand: ControllerBrand = 'generic',
  opts: {
    showConfirm?: boolean;
    backLabel?: 'Voltar' | 'Pular' | null;
    recognizedMapping?: boolean;
  } = {},
): MenuPromptSpec {
  const showConfirm = opts.showConfirm ?? true;
  const backLabel = opts.backLabel ?? null;
  const recognizedMapping = opts.recognizedMapping ?? true;

  if (device === 'mouse' || device === 'touch') {
    return { text: '', accessibleText: '' };
  }
  if (device === 'gamepad' && !recognizedMapping) {
    return { text: 'Controle não reconhecido', accessibleText: 'Controle não reconhecido' };
  }
  if (device === 'keyboard') {
    const parts: string[] = [];
    if (showConfirm) parts.push('Enter Confirmar');
    if (backLabel) parts.push(`Esc ${backLabel}`);
    const text = parts.join(' · ');
    return { text, accessibleText: text };
  }
  const g = BRAND_GLYPHS[brand];
  const confirmVisual = brand === 'generic' ? `↓ ${g.south}` : g.south;
  const backVisual = brand === 'generic' ? `→ ${g.east}` : g.east;
  const parts: string[] = [];
  const accessibleParts: string[] = [];
  if (showConfirm) {
    parts.push(`${confirmVisual} Confirmar`);
    accessibleParts.push(`${g.southAccessible} Confirmar`);
  }
  if (backLabel) {
    parts.push(`${backVisual} ${backLabel}`);
    accessibleParts.push(`${g.eastAccessible} ${backLabel}`);
  }
  return {
    text: parts.join(' · '),
    accessibleText: accessibleParts.join(' · '),
  };
}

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

// Connection alone must not disable active touch mode or take over live flight;
// disconnect still falls back immediately so flight/menu inputs stay reachable.
export function resolveFlightModeOnConnectionChange(opts: {
  currentMode: InputMode;
  stored: string | null | undefined;
  available: readonly InputMode[];
  connected: boolean;
  touch: boolean;
  inLiveFlight: boolean;
}): InputMode {
  if (!opts.connected) {
    if (opts.currentMode === 'gamepad') {
      return resolveInputMode({
        stored: opts.stored,
        available: opts.available,
        connected: false,
        touch: opts.touch,
      });
    }
    return opts.currentMode;
  }
  if (opts.currentMode === 'touch' || opts.inLiveFlight || opts.touch) {
    return opts.currentMode;
  }
  return resolveInputMode({
    stored: opts.stored,
    available: opts.available,
    connected: true,
    touch: opts.touch,
  });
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
  navX?: number;
  navY: number;
  anyFreshInput?: boolean;
}

type NavDir = { x: -1 | 0 | 1; y: -1 | 0 | 1 };

const ZERO_DIR: NavDir = { x: 0, y: 0 };

function sameNavDir(a: NavDir, b: NavDir): boolean {
  return a.x === b.x && a.y === b.y;
}

export class GamepadUiTracker {
  private prev: boolean[] = [];
  private navHeld: NavDir = { ...ZERO_DIR };
  private stickLatched: NavDir = { ...ZERO_DIR };
  private navHeldSec = 0;
  private navRepeats = 0;
  private awaitingRealReport = false;
  private navRequireRelease = false;
  private buttonRequireRelease: Record<number, boolean> = {};

  reset(): void {
    this.prev = [];
    this.navHeld = { ...ZERO_DIR };
    this.stickLatched = { ...ZERO_DIR };
    this.navHeldSec = 0;
    this.navRepeats = 0;
    this.awaitingRealReport = false;
    this.navRequireRelease = false;
    this.buttonRequireRelease = {};
  }

  requireRelease(): void {
    const cfg = GAMEPAD_BINDINGS;
    this.buttonRequireRelease[cfg.confirmButton] = true;
    this.buttonRequireRelease[cfg.cancelButton] = true;
    this.buttonRequireRelease[cfg.pauseButton] = true;
    this.navRequireRelease = true;
    this.navHeld = { ...ZERO_DIR };
    this.navHeldSec = 0;
    this.navRepeats = 0;
  }

  private resolveDirection(pad: GamepadLike): NavDir {
    const cfg = GAMEPAD_BINDINGS;
    const dUp = buttonDown(pad, [cfg.dpadUpButton]);
    const dDown = buttonDown(pad, [cfg.dpadDownButton]);
    const dLeft = buttonDown(pad, [cfg.dpadLeftButton]);
    const dRight = buttonDown(pad, [cfg.dpadRightButton]);
    const anyDpad = dUp || dDown || dLeft || dRight;

    const dpadY: -1 | 0 | 1 = dDown && !dUp ? 1 : dUp && !dDown ? -1 : 0;
    const dpadX: -1 | 0 | 1 = dRight && !dLeft ? 1 : dLeft && !dRight ? -1 : 0;

    // Update stick hysteresis state regardless of D-pad override so rearming stays accurate.
    const rawX = Number.isFinite(pad.axes[cfg.navAxisX]) ? pad.axes[cfg.navAxisX]! : 0;
    const rawY = Number.isFinite(pad.axes[cfg.navAxis]) ? pad.axes[cfg.navAxis]! : 0;
    const absX = Math.abs(rawX);
    const absY = Math.abs(rawY);
    const maxAbs = Math.max(absX, absY);

    let nextStick: NavDir = { ...ZERO_DIR };
    if (this.stickLatched.x !== 0 || this.stickLatched.y !== 0) {
      if (maxAbs < cfg.navRearmDeadzone) {
        nextStick = { ...ZERO_DIR };
      } else if (absX > absY && absX >= cfg.navRearmDeadzone) {
        nextStick = { x: rawX > 0 ? 1 : -1, y: 0 };
      } else if (absY > absX && absY >= cfg.navRearmDeadzone) {
        nextStick = { x: 0, y: rawY > 0 ? 1 : -1 };
      } else {
        // Tie: keep previous latched direction if it matches the sign, else prefer vertical.
        const sx: -1 | 0 | 1 = rawX > 0 ? 1 : rawX < 0 ? -1 : 0;
        const sy: -1 | 0 | 1 = rawY > 0 ? 1 : rawY < 0 ? -1 : 0;
        if (this.stickLatched.x !== 0 && this.stickLatched.x === sx) {
          nextStick = { x: sx, y: 0 };
        } else if (this.stickLatched.y !== 0 && this.stickLatched.y === sy) {
          nextStick = { x: 0, y: sy };
        } else {
          nextStick = { x: 0, y: sy };
        }
      }
    } else if (maxAbs > cfg.navDeadzone) {
      if (absX > absY) {
        nextStick = { x: rawX > 0 ? 1 : -1, y: 0 };
      } else if (absY > absX) {
        nextStick = { x: 0, y: rawY > 0 ? 1 : -1 };
      } else if (this.navHeld.x !== 0 && Math.sign(rawX) === this.navHeld.x) {
        nextStick = { x: this.navHeld.x, y: 0 };
      } else {
        nextStick = { x: 0, y: rawY > 0 ? 1 : -1 };
      }
    }
    this.stickLatched = nextStick;

    // Prefer D-pad over stick; opposing D-pad directions cancel to 0.
    if (anyDpad) {
      if (dpadX !== 0 && dpadY !== 0) {
        if (this.navHeld.x === dpadX) return { x: dpadX, y: 0 };
        if (this.navHeld.y === dpadY) return { x: 0, y: dpadY };
        return { x: 0, y: dpadY };
      }
      return { x: dpadX, y: dpadY };
    }

    return nextStick;
  }

  sample(pad: GamepadLike | null | undefined, dtSec = 0): GamepadUiActions {
    const actions: GamepadUiActions = {
      pause: false,
      confirm: false,
      cancel: false,
      navX: 0,
      navY: 0,
      anyFreshInput: false,
    };
    if (!pad || !pad.axes || !pad.buttons) {
      this.reset();
      return actions;
    }
    if (!isStandardGamepadMapping(pad)) {
      this.reset();
      return actions;
    }
    if (pad.pendingInput) {
      this.prev = [];
      this.navHeld = { ...ZERO_DIR };
      this.stickLatched = { ...ZERO_DIR };
      this.navHeldSec = 0;
      this.navRepeats = 0;
      this.navRequireRelease = false;
      this.buttonRequireRelease = {};
      this.awaitingRealReport = true;
      return actions;
    }
    const cfg = GAMEPAD_BINDINGS;
    const dir = this.resolveDirection(pad);
    const hasDir = dir.x !== 0 || dir.y !== 0;

    if (this.awaitingRealReport) {
      // Prime held state from the first real hardware packet after a synthetic neutral pad.
      this.awaitingRealReport = false;
      this.prev[cfg.pauseButton] = buttonDown(pad, [cfg.pauseButton]);
      this.prev[cfg.confirmButton] = buttonDown(pad, [cfg.confirmButton]);
      this.prev[cfg.cancelButton] = buttonDown(pad, [cfg.cancelButton]);
      this.navHeld = { ...ZERO_DIR };
      this.navHeldSec = 0;
      this.navRepeats = 0;
      this.navRequireRelease = hasDir;
      return actions;
    }

    const edge = (index: number): boolean => {
      const pressed = buttonDown(pad, [index]);
      const was = this.prev[index] ?? false;
      this.prev[index] = pressed;
      if (this.buttonRequireRelease[index]) {
        if (!pressed) {
          this.buttonRequireRelease[index] = false;
        }
        return false;
      }
      return pressed && !was;
    };
    actions.pause = edge(cfg.pauseButton);
    actions.confirm = edge(cfg.confirmButton);
    actions.cancel = edge(cfg.cancelButton);

    const dt = Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    if (!hasDir) {
      this.navHeld = { ...ZERO_DIR };
      this.navHeldSec = 0;
      this.navRepeats = 0;
      this.navRequireRelease = false;
    } else if (this.navRequireRelease) {
      // Wait for stick/D-pad release before emitting navigation or repeats.
    } else if (!sameNavDir(dir, this.navHeld)) {
      this.navHeld = { ...dir };
      this.navHeldSec = 0;
      this.navRepeats = 0;
      actions.navX = dir.x;
      actions.navY = dir.y;
    } else {
      this.navHeldSec += dt;
      const nextRepeatAt = cfg.navRepeatDelaySec + this.navRepeats * cfg.navRepeatIntervalSec;
      if (this.navHeldSec + 1e-9 >= nextRepeatAt) {
        actions.navX = dir.x;
        actions.navY = dir.y;
        this.navRepeats += 1;
      }
    }

    actions.anyFreshInput =
      actions.pause ||
      actions.confirm ||
      actions.cancel ||
      ((actions.navX !== 0 || actions.navY !== 0) && this.navRepeats === 0);
    return actions;
  }
}

export interface GamepadLike {
  axes: ReadonlyArray<number>;
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
  pendingInput?: boolean;
  mapping?: string;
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

function triggerRawValue(pad: GamepadLike, index: number): number {
  const button = pad.buttons[index];
  if (!button) return 0;
  if (button.pressed && !(button.value > 0)) return 1;
  return Number.isFinite(button.value) ? clamp(button.value, 0, 1) : 0;
}

function triggerStrength(pad: GamepadLike, index: number): number {
  const raw = triggerRawValue(pad, index);
  return raw <= GAMEPAD_BINDINGS.triggerDeadzone ? 0 : raw;
}

function buttonDown(pad: GamepadLike, indices: readonly number[]): boolean {
  for (const index of indices) {
    const button = pad.buttons[index];
    if (button && (button.pressed || button.value > 0.5)) return true;
  }
  return false;
}

export interface GamepadTriggerState {
  fireLatched: boolean;
  bombLatched: boolean;
}

export function createGamepadTriggerState(): GamepadTriggerState {
  return { fireLatched: false, bombLatched: false };
}

export function resetGamepadTriggerState(state: GamepadTriggerState): void {
  state.fireLatched = false;
  state.bombLatched = false;
}

export function updateTriggerHysteresis(
  value: number,
  latched: boolean,
  pressAt: number = GAMEPAD_BINDINGS.arcadeTriggerPress,
  releaseAt: number = GAMEPAD_BINDINGS.arcadeTriggerRelease,
): boolean {
  if (!Number.isFinite(value)) return false;
  if (latched) return value > releaseAt;
  return value >= pressAt;
}

// Clássico: left stick roll/pitch, right stick X yaw, LB/RB look, RT/LT + D-pad throttle,
// A fire, B/X bomb.
// Arcade: left stick roll/pitch, right stick X yaw, LB/RB look, Y/A + D-pad throttle,
// RT held gunfire (0.60/0.25 hysteresis), LT edge bomb (0.60/0.25 hysteresis).
export function sampleGamepad(
  pad: GamepadLike | null | undefined,
  out: FlightInput,
  scheme: FlightControlScheme = 'classic',
  triggers?: GamepadTriggerState,
): boolean {
  if (!pad || !pad.axes || !pad.buttons || !isStandardGamepadMapping(pad)) return false;
  const dz = GAMEPAD_BINDINGS.deadzone;

  const stickRoll = applyDeadzone(pad.axes[0] ?? 0, dz);
  const stickPitch = applyDeadzone(pad.axes[1] ?? 0, dz);
  const stickYaw = applyDeadzone(pad.axes[2] ?? 0, dz);

  if (Math.abs(stickRoll) > Math.abs(out.roll)) out.roll = stickRoll;
  if (Math.abs(stickPitch) > Math.abs(out.pitch)) out.pitch = stickPitch;
  if (Math.abs(stickYaw) > Math.abs(out.yaw)) out.yaw = stickYaw;

  const dpadUp = pad.buttons[GAMEPAD_BINDINGS.dpadUpButton]?.pressed ? 1 : 0;
  const dpadDown = pad.buttons[GAMEPAD_BINDINGS.dpadDownButton]?.pressed ? 1 : 0;

  if (scheme === 'arcade') {
    const faceUp = buttonDown(pad, GAMEPAD_BINDINGS.arcadeThrottleUpButtons) ? 1 : 0;
    const faceDown = buttonDown(pad, GAMEPAD_BINDINGS.arcadeThrottleDownButtons) ? 1 : 0;
    const throttleAxis = clamp(dpadUp - dpadDown + faceUp - faceDown, -1, 1);
    if (throttleAxis !== 0) out.throttleDelta = clamp(out.throttleDelta + throttleAxis, -1, 1);

    const rtVal = triggerRawValue(pad, GAMEPAD_BINDINGS.arcadeFireTrigger);
    const ltVal = triggerRawValue(pad, GAMEPAD_BINDINGS.arcadeBombTrigger);
    const fireNow = updateTriggerHysteresis(rtVal, triggers?.fireLatched ?? false);
    const bombNow = updateTriggerHysteresis(ltVal, triggers?.bombLatched ?? false);
    if (triggers) {
      triggers.fireLatched = fireNow;
      triggers.bombLatched = bombNow;
    }
    if (fireNow) out.fire = true;
    if (bombNow) out.bomb = true;
  } else {
    const throttleAxis = clamp(
      dpadUp - dpadDown + triggerStrength(pad, 7) - triggerStrength(pad, 6),
      -1,
      1,
    );
    if (throttleAxis !== 0) out.throttleDelta = clamp(out.throttleDelta + throttleAxis, -1, 1);

    if (buttonDown(pad, GAMEPAD_BINDINGS.fireButtons)) out.fire = true;
    if (buttonDown(pad, GAMEPAD_BINDINGS.bombButtons)) out.bomb = true;
  }

  const lookLeft = buttonDown(pad, GAMEPAD_BINDINGS.lookLeftButtons) ? 1 : 0;
  const lookRight = buttonDown(pad, GAMEPAD_BINDINGS.lookRightButtons) ? 1 : 0;
  const lookAxis = lookRight - lookLeft;
  if (lookAxis !== 0) out.lookYaw = clamp(out.lookYaw + lookAxis, -1, 1);

  if (GAMEPAD_BINDINGS.resetButtons.length > 0 && buttonDown(pad, GAMEPAD_BINDINGS.resetButtons)) {
    out.reset = true;
  }
  return true;
}

export function isGamepadGameplayNeutral(
  pad: GamepadLike | null | undefined,
  scheme: FlightControlScheme = 'classic',
): boolean {
  if (!pad || !pad.axes || !pad.buttons) return true;
  if (!isStandardGamepadMapping(pad)) return true;
  const probe = createFlightInput();
  sampleGamepad(pad, probe, scheme);
  if (Object.values(probe).some(Boolean)) return false;
  if (scheme === 'arcade') {
    const rt = triggerRawValue(pad, GAMEPAD_BINDINGS.arcadeFireTrigger);
    const lt = triggerRawValue(pad, GAMEPAD_BINDINGS.arcadeBombTrigger);
    if (rt > GAMEPAD_BINDINGS.arcadeTriggerRelease || lt > GAMEPAD_BINDINGS.arcadeTriggerRelease) {
      return false;
    }
  }
  return true;
}

export function hasDeliberateGamepadFlightInput(
  pad: GamepadLike | null | undefined,
  scheme: FlightControlScheme = 'classic',
): boolean {
  if (!pad || !pad.axes || !pad.buttons || pad.pendingInput || !isStandardGamepadMapping(pad)) {
    return false;
  }
  const probe = createFlightInput();
  sampleGamepad(pad, probe, scheme);
  return Object.values(probe).some(Boolean);
}

export function sampleGamepadLiveHighlights(pad: GamepadLike | null | undefined): Set<GamepadControlId> {
  const active = new Set<GamepadControlId>();
  if (!pad || !pad.axes || !pad.buttons || pad.pendingInput || !isStandardGamepadMapping(pad)) {
    return active;
  }
  const dz = GAMEPAD_BINDINGS.deadzone;
  if (Math.abs(pad.axes[0] ?? 0) > dz || Math.abs(pad.axes[1] ?? 0) > dz) active.add('ls');
  if (Math.abs(pad.axes[2] ?? 0) > dz || Math.abs(pad.axes[3] ?? 0) > dz) active.add('rs');
  if (buttonDown(pad, [12])) active.add('dpad-up');
  if (buttonDown(pad, [13])) active.add('dpad-down');
  if (buttonDown(pad, [14])) active.add('dpad-left');
  if (buttonDown(pad, [15])) active.add('dpad-right');
  if (buttonDown(pad, [4])) active.add('lb');
  if (buttonDown(pad, [5])) active.add('rb');
  if (triggerStrength(pad, 6) > 0) active.add('lt');
  if (triggerStrength(pad, 7) > 0) active.add('rt');
  if (buttonDown(pad, [0])) active.add('south');
  if (buttonDown(pad, [1])) active.add('east');
  if (buttonDown(pad, [2])) active.add('west');
  if (buttonDown(pad, [3])) active.add('north');
  if (buttonDown(pad, [9])) active.add('menu');
  return active;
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
