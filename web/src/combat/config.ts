import { WORLD_CONFIG } from '../core/config.ts';
import type { Vec3 } from '../core/state.ts';

export interface GunMount {
  x: number;
  y: number;
  z: number;
}

function buildGunMounts(): GunMount[] {
  const mounts: GunMount[] = [];
  for (const side of [-1, 1]) {
    for (let g = 0; g < 4; g += 1) {
      mounts.push({
        x: side * (2.6 + g * 0.34),
        y: -0.14 + g * 0.02,
        z: -3.0 - g * 0.05,
      });
    }
  }
  return mounts;
}

export const WEAPONS_CONFIG = {
  gunMounts: buildGunMounts(),
  volleyIntervalSec: 0.07, // ~12 salvos/s after 60 Hz quantization
  roundsPerVolley: 8, // one round per .50 cal
  bulletPoolSize: 256,
  enemyBulletPoolSize: 24,
  bulletSpeed: 420, // m/s
  bulletTtlSec: 2.2, // ~924 m effective range
  bulletDamage: 3,
  bulletRadius: 0.5,
  bulletSpreadRad: 0.0025,
  convergenceDistance: 260, // m when no aim-assist lock
  aimAssistDeg: 5.5,
  aimAssistMaxDist: 950,
  touchAimAssistDeg: 14, // generous mobile cone
  touchAimAssistMaxDist: 920, // within the 2.2 s bullet TTL flight range
  enemyBulletSpeed: 330,
  enemyBulletTtlSec: 2.4,
  enemyBulletDamage: 6,
  enemyBulletRadius: 0.6,
  playerHitRadius: 7.0,
  hitMarkerSec: 0.14,
} as const;

export const BOMB_CONFIG = {
  count: 2, // 2x 500 lb under-wing
  poolSize: 4,
  launchOffset: { x: 0, y: -1.3, z: 0.2 } as Vec3,
  gravity: 9.81,
  dragK: 0.00012,
  ttlSec: 14,
  radius: 1.2,
  blastRadius: 42,
  maxDamage: 160,
  minDamageRatio: 0.35,
  touchAssistRadius: 95, // horizontal miss radius pulled onto the nearest target on mobile
  touchAssistPull: 0.7, // fraction of the predicted miss corrected
  touchAssistMaxDeltaSpeed: 26, // m/s cap on the velocity correction
  shakeRange: 220, // player distance for bomb blast camera shake impulse
  shakeMax: 0.9,
  shakeDecayPerSec: 2.4,
} as const;

export const FLAK_CONFIG = {
  detectRange: 1300,
  maxHealth: 48,
  hitRadius: 5.5,
  hitOffsetY: 9.0, // elevated gun deck (tower deck y = 8.4 -> target center ~9.1 m)
  fireIntervalSec: 3.0,
  firstShotDelaySec: 1.4,
  shellSpeed: 320,
  shellPoolSize: 8,
  burstRadius: 28,
  maxDamage: 15,
  minDamageRatio: 0.12,
  leadFactor: 0.84,
  spreadMeters: 46,
  warningLeadSec: 1.25,
  hudWarningRange: 85,
  minBurstHeight: 25,
  burstVisualDurationSec: 1.1,
  revealRange: 900, // hidden emplacement reveals when the player gets this close
  revealStrikeRange: 520, // or when a bomb detonates this close
  // Dynamic barrage schedule: each gun cycles fast bursts then a slow pause, staggered per emplacement.
  barrageFastIntervalSec: 2.1,
  barrageSlowIntervalSec: 5.2,
  barrageCycleSec: 14,
  barrageWindowSec: 8,
  barrageStaggerSec: 2.0,
  shakeRange: 180, // player distance for flak burst camera shake impulse
  shakeMax: 0.75,
} as const;

export const ENEMY_CONFIG = {
  speed: 52,
  turnSpeed: 1.6, // rad/s
  maxHealth: 36,
  shootRange: 480,
  fireRate: 0.55,
  shootAngleRad: 0.26,
  closeRange: 65,
  extendDurationSec: 3.2,
  extendSpeed: 78,
  returnTurnFactor: 0.55,
  reacquireDot: 0.82,
  reacquireMinTimeSec: 1.8,
  mergeMinChaseTimeSec: 1.5,
  hitRadius: 8,
  spawnDelaySec: 1.2, // scramble reaction after GERMAN_RESPONSE begins
  spawnPos: { x: 620, y: 320, z: 2950 } as Vec3,
  groundCrashMargin: 6,
  aimLeadFactor: 0.6,
} as const;

export interface FlakDef {
  id: string;
  label: string;
  pos: Vec3;
  hidden: boolean;
}

export const TARGETS_CONFIG = {
  bridgePos: WORLD_CONFIG.landmarks.piaveBridgePos,
  pillarCenterY: 8,
  pillarRadius: 11,
  pillarHealth: 100,
  pillarOffsetsZ: [-80, 0, 80] as const,
  pillarIds: ['pillar_south', 'pillar_center', 'pillar_north'] as const,
  pillarLabels: ['Pilar Sul', 'Pilar Central', 'Pilar Norte'] as const,
  bridgeDestroyThreshold: 2,
  deckHitY: 15.2,
  deckHalfWidth: 9,
  deckHalfLength: 170,
  flakPositions: [
    { id: 'flak_south', label: 'Flak Sul', pos: { x: -15, y: 0.1, z: 2210 }, hidden: false },
    { id: 'flak_north', label: 'Flak Norte', pos: { x: 220, y: 0.1, z: 2695 }, hidden: false },
    { id: 'flak_east', label: 'Flak Leste', pos: { x: 315, y: 0.1, z: 2185 }, hidden: true },
  ] as ReadonlyArray<FlakDef>,
} as const;

export const TRAIN_CONFIG = {
  trackX: WORLD_CONFIG.landmarks.piaveBridgePos.x,
  y: 16.4,
  headStartZ: 2268,
  speed: 8.5,
  escapeZ: 3150,
  trackMinZ: 2240, // south causeway approach
  trackMaxZ: TARGETS_CONFIG.bridgePos.z + TARGETS_CONFIG.deckHalfLength, // north deck end (2620)
  locoLength: 16,
  locoCenterOffset: 8,
  locoHealth: 60,
  locoRadius: 7,
  boxcarCount: 5,
  boxcarLength: 14,
  boxcarGap: 1.8,
  boxcarHealth: 24,
  boxcarRadius: 6.5,
  firstBoxcarOffset: 24.8, // 16 + 1.8 + 7
  boxcarSpacing: 15.8,
  triggerRadius: 2000,
} as const;

export const TRUCKS_CONFIG = {
  count: 6,
  maxHealth: 14,
  hitRadius: 4.5,
  hitOffsetY: 1.6,
  speed: 17,
  spacing: 26,
  lateralJitter: 6.5,
  escapeDistance: 1500,
  spawn: { x: -150, y: 0.1, z: 2130 },
  fleeDir: { x: -0.98, y: 0, z: -0.2 }, // normalized at use; stays on the south bank
  triggerRadius: 450, // a bomb landing this close to the bridge counts as an attack
} as const;

export interface WingmanDef {
  id: 'wing2' | 'wing3';
  callsign: string;
  slot: Vec3; // local offset from the player (+x right, +y up, +z behind)
  runwayX: number;
  runwayZ: number;
  weaveAmp: number;
  weaveFreq: number;
  weavePhase: number;
}

export const WINGMEN_CONFIG = {
  defs: [
    { id: 'wing2', callsign: 'Ala 2', slot: { x: -24, y: 3, z: -18 }, runwayX: -12, runwayZ: -640, weaveAmp: 16, weaveFreq: 1.35, weavePhase: 0 },
    { id: 'wing3', callsign: 'Ala 3', slot: { x: 26, y: 2, z: -22 }, runwayX: 12, runwayZ: -600, weaveAmp: 18, weaveFreq: 1.1, weavePhase: 2.1 },
  ] as ReadonlyArray<WingmanDef>,
  wheelY: 1.6,
  takeoffAccel: 7.5,
  takeoffSpeed: 56,
  takeoffClimbSpeed: 42,
  takeoffClimbRate: 13, // m/s vertical once rotating
  joinAltitude: 70,
  joinRadius: 42,
  joinGain: 1.1,
  formationGain: 2.6,
  combatGain: 1.9,
  snapDistance: 650,
  snapDelayZ: 250, // on checkpoints past the airfield, wingmen start already joined
  groundClearance: 8,
  combatStates: ['TARGET_RUN', 'SUPPRESS_DEFENSES', 'ATTACK_TARGET', 'GERMAN_RESPONSE'] as ReadonlyArray<string>,
} as const;

export interface SmokeColumnDef {
  id: string;
  kind: 'depot' | 'beacon';
  label: string;
  pos: Vec3;
}

export const LIVE_EVENTS_CONFIG = {
  reconSmokeDelaySec: 1.5, // after entering NAVIGATE
  reconFlakDelaySec: 1.0, // after entering TARGET_RUN
  wingTargetDelaySec: 2.4, // after entering TARGET_RUN
  reconSmokeIds: ['depot_south', 'depot_west', 'beacon_loco'] as ReadonlyArray<string>,
  reconFlakIds: ['beacon_flak'] as ReadonlyArray<string>,
  smokeColumns: [
    { id: 'depot_south', kind: 'depot', label: 'Depósito sul em chamas', pos: { x: -230, y: 0.1, z: 1620 } },
    { id: 'depot_west', kind: 'depot', label: 'Depósito oeste em chamas', pos: { x: 330, y: 0.1, z: 1950 } },
    { id: 'beacon_loco', kind: 'beacon', label: 'Fumaça da locomotiva', pos: { x: 80, y: 16.4, z: 2360 } },
    { id: 'beacon_flak', kind: 'beacon', label: 'Fumaça da margem norte', pos: { x: 220, y: 0.1, z: 2695 } },
  ] as ReadonlyArray<SmokeColumnDef>,
} as const;

export const EXPLOSION_VISUALS: Record<
  string,
  { radius: number; durationSec: number; puffs: number }
> = {
  bomb: { radius: 46, durationSec: 1.5, puffs: 14 },
  pillar: { radius: 42, durationSec: 1.7, puffs: 16 },
  flak: { radius: 26, durationSec: 1.15, puffs: 8 },
  flak_hit: { radius: 36, durationSec: 1.5, puffs: 12 },
  fighter: { radius: 32, durationSec: 1.5, puffs: 14 },
  player: { radius: 38, durationSec: 1.7, puffs: 18 },
  train: { radius: 34, durationSec: 1.5, puffs: 12 },
  truck: { radius: 24, durationSec: 1.2, puffs: 8 },
};
