import { DEFAULT_LIVE_TUNING } from '../tuning/tuningSchema.ts';

export const PALETTE = {
  skyZenith: 0x6e96b8,
  skyMid: 0xb9c8d0,
  horizonFog: 0xe5dbc6,
  valleyMist: 0xece3ce,
  sunColor: 0xffe0a8,
  ambientSky: 0x7b8fa6,
  ambientGround: 0x8a724e,
  skyRimColor: 0xb8cae0,

  foothillsLow: 0x8c846e,
  foothillsHigh: 0x847f8a,
  dolomitesBody: 0x8e849c,
  dolomitesShade: 0x6d667b,
  dolomitesScree: 0xb8b2c4,
  dolomitesSnow: 0xeceaf2,
  dolomitesHighHaze: 0xc7ccd6,

  piaveRiver: 0x6b8e7b,
  riverGravel: 0xb5afa2,

  fieldWheat: 0xc4a454,
  fieldOchre: 0xa6863e,
  fieldEarth: 0x8c6830,
  fieldOlive: 0x6e7b4a,
  fieldMeadow: 0x8a8d4c,
  fieldHedgerow: 0x46502d,
  airfieldApron: 0xa8936c,
  roadDirt: 0xb89f74,

  poplarWarm: 0xcc5500,
  poplarDark: 0x8b4513,
  poplarGold: 0xc27a24,
  cypressGreen: 0x3a4d32,
  trunkBrown: 0x5c4028,

  runwayAsphalt: 0x4e5256,
  runwayAsphaltWear: 0x43464a,
  runwayMarking: 0xcfc8b6,
  runwayAmber: 0xb08a48,
  ironBridge: 0x4e5052,
  bridgePier: 0xaba38f,
  bunkerConcrete: 0x6e6c66,

  hangarWood: 0x7a6852,
  hangarRoof: 0x554c42,
  hangarDark: 0x252422,
  tentCanvas: 0x5f6448,
  sandbag: 0xb8a37e,
  windsockAmber: 0xe0b020,

  villagePlasterA: 0xdfd5be,
  villagePlasterB: 0xd1c4a8,
  villagePlasterC: 0xe3d8c2,
  villageRoofA: 0xc46233,
  villageRoofB: 0xb15027,
  villageTrim: 0x4e6e46,
  villageStoneBase: 0xaba38f,

  p47Fuselage: 0x4b5338,
  p47Cowl: 0xe0b020,
  p47Canopy: 0x3c4d59,
  p47DarkMetal: 0x2a2c2e,
  rudderGreen: 0x1b5e20,
  rudderYellow: 0xfbc02d,
  rudderBlue: 0x1565c0,
  roundelWhite: 0xe6dec8,
  roundelBlue: 0x223a5e,
} as const;

export const LIGHTING_CONFIG = {
  sunIntensity: DEFAULT_LIVE_TUNING.sunIntensity,
  sunElevationDeg: DEFAULT_LIVE_TUNING.sunElevationDeg,
  sunAzimuthDeg: DEFAULT_LIVE_TUNING.sunAzimuthDeg,
  hemiIntensity: DEFAULT_LIVE_TUNING.hemiIntensity,
  rimIntensity: 0.45,
  fogNear: DEFAULT_LIVE_TUNING.fogNear,
  fogFar: DEFAULT_LIVE_TUNING.fogFar,
  shadowMapSize: 2048,
  shadowFrustumHalf: 115,
} as const;

export function computeSunDirectionTuple(
  elevationDeg: number,
  azimuthDeg: number,
): readonly [number, number, number] {
  const elev = (elevationDeg * Math.PI) / 180;
  const azim = (azimuthDeg * Math.PI) / 180;
  return [
    Math.cos(elev) * Math.sin(azim),
    Math.sin(elev),
    Math.cos(elev) * Math.cos(azim),
  ];
}

export function getSunDirectionTuple(): readonly [number, number, number] {
  return computeSunDirectionTuple(LIGHTING_CONFIG.sunElevationDeg, LIGHTING_CONFIG.sunAzimuthDeg);
}
