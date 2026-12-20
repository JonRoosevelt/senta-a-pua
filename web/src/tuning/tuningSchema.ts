export type TuningGroup = 'fog' | 'lighting' | 'flight';

export interface LiveTuning {
  fogNear: number;
  fogFar: number;
  mistStrength: number;
  mistCloseBase: number;
  mistHeightFalloff: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  hemiIntensity: number;
  exposure: number;
  propBlurOpacity: number;
  cameraFov: number;
}

export type TuningKey = keyof LiveTuning;

export interface TuningFieldSpec {
  readonly key: TuningKey;
  readonly group: TuningGroup;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit: string;
}

export const DEFAULT_LIVE_TUNING: Readonly<LiveTuning> = {
  fogNear: 280,
  fogFar: 3100,
  mistStrength: 1.0,
  mistCloseBase: 0.07,
  mistHeightFalloff: 0.012,
  sunElevationDeg: 11.5,
  sunAzimuthDeg: 130.5,
  sunIntensity: 2.85,
  hemiIntensity: 0.85,
  exposure: 1.0,
  propBlurOpacity: 0.56,
  cameraFov: 56,
};

export const TUNING_SPEC: ReadonlyArray<TuningFieldSpec> = [
  { key: 'fogNear', group: 'fog', label: 'Fog Near', min: 50, max: 1200, step: 10, unit: 'm' },
  { key: 'fogFar', group: 'fog', label: 'Fog Far', min: 1000, max: 8000, step: 50, unit: 'm' },
  { key: 'mistStrength', group: 'fog', label: 'Mist Strength', min: 0, max: 2.0, step: 0.05, unit: '×' },
  { key: 'mistCloseBase', group: 'fog', label: 'Ground Mist Base', min: 0, max: 0.35, step: 0.01, unit: '' },
  {
    key: 'mistHeightFalloff',
    group: 'fog',
    label: 'Mist Height Falloff',
    min: 0.004,
    max: 0.03,
    step: 0.001,
    unit: '',
  },
  {
    key: 'sunElevationDeg',
    group: 'lighting',
    label: 'Sun Elevation',
    min: 5,
    max: 45,
    step: 0.5,
    unit: '°',
  },
  {
    key: 'sunAzimuthDeg',
    group: 'lighting',
    label: 'Sun Azimuth',
    min: 60,
    max: 270,
    step: 1,
    unit: '°',
  },
  { key: 'sunIntensity', group: 'lighting', label: 'Sun Intensity', min: 1.0, max: 4.5, step: 0.05, unit: '' },
  { key: 'hemiIntensity', group: 'lighting', label: 'Ambient Sky', min: 0.2, max: 1.8, step: 0.05, unit: '' },
  { key: 'exposure', group: 'lighting', label: 'Exposure', min: 0.6, max: 1.6, step: 0.02, unit: '' },
  {
    key: 'propBlurOpacity',
    group: 'flight',
    label: 'Prop Blur Opacity',
    min: 0,
    max: 0.9,
    step: 0.02,
    unit: '',
  },
  { key: 'cameraFov', group: 'flight', label: 'Camera FOV', min: 45, max: 80, step: 1, unit: '°' },
];

export function sanitizeLiveTuning(input: unknown): Partial<LiveTuning> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const src = input as Record<string, unknown>;
  const out: Partial<LiveTuning> = {};
  for (const field of TUNING_SPEC) {
    if (!Object.prototype.hasOwnProperty.call(src, field.key)) continue;
    const raw = src[field.key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    out[field.key] = Math.min(field.max, Math.max(field.min, raw));
  }
  return out;
}

export function mergeLiveTuning(overrides?: Partial<LiveTuning> | unknown): LiveTuning {
  return {
    ...DEFAULT_LIVE_TUNING,
    ...sanitizeLiveTuning(overrides),
  };
}
