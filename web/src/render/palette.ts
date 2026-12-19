export const PALETTE = {
  skyZenith: 0x6e96b8,
  skyMid: 0xb9c8d0,
  horizonFog: 0xdfd5c2,
  sunColor: 0xffe9c8,
  ambientSky: 0x82aed0,
  ambientGround: 0x967228,
  skyRimColor: 0xa6c8e8,

  dolomitesBody: 0x8b7d9b,
  dolomitesShade: 0x6e637d,
  dolomitesSnow: 0xe8e4ef,

  piaveRiver: 0x6b8e7b,
  riverGravel: 0xb5afa2,

  fieldWheat: 0xd1b052,
  fieldOchre: 0xb89640,
  fieldEarth: 0x9e7128,
  fieldOlive: 0x6d7d47,
  airfieldApron: 0x9c8866,
  roadDirt: 0xb89f74,

  poplarWarm: 0xcc5500,
  poplarDark: 0x8b4513,
  poplarGold: 0xc27a24,
  cypressGreen: 0x3a4d32,
  trunkBrown: 0x5c4028,

  runwayAsphalt: 0x56595e,
  runwayMarking: 0xd8d0bc,
  ironBridge: 0x4e5052,
  bridgePier: 0xaba38f,
  bunkerConcrete: 0x6e6c66,

  hangarWood: 0x7a6852,
  hangarRoof: 0x554c42,
  hangarDark: 0x252422,
  tentCanvas: 0x5f6448,
  sandbag: 0xb8a37e,
  windsockAmber: 0xe0b020,

  villagePlasterA: 0xddd2ba,
  villagePlasterB: 0xd1c4a8,
  villagePlasterC: 0xe3d8c2,
  villageRoofA: 0xc86234,
  villageRoofB: 0xb35228,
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
  // Lower sun drops NdotL on flat ground; intensity nudged up to keep the P-47 olive readable.
  sunIntensity: 3.1,
  sunElevationDeg: 20,
  sunAzimuthDeg: 235,
  hemiIntensity: 1.0,
  rimIntensity: 0.6,
  fogNear: 600,
  fogFar: 7000,
  shadowMapSize: 2048,
  shadowFrustumHalf: 85,
} as const;
