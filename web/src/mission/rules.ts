import {
  BOMB_CONFIG,
  ENEMY_CONFIG,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
  WEAPONS_CONFIG,
} from '../combat/config.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { MISSION_FLOW_CONFIG } from './missionFlow.ts';

export type MissionGrade = 'ouro' | 'prata' | 'bronze';
export type MissionOutcome = 'debrief' | 'game_over' | 'out_of_ordnance';
export type SecondaryGroupId = 'flak' | 'loco' | 'boxcars' | 'trucks' | 'fighters';

export interface SecondaryGroupRule {
  id: SecondaryGroupId;
  label: string;
  total: number;
  threshold: number;
}

export const SECONDARY_GROUPS: ReadonlyArray<SecondaryGroupRule> = [
  { id: 'flak', label: 'Flak', total: TARGETS_CONFIG.flakPositions.length, threshold: 2 },
  { id: 'loco', label: 'Locomotiva', total: 1, threshold: 1 },
  { id: 'boxcars', label: 'Vagões', total: TRAIN_CONFIG.boxcarCount, threshold: 3 },
  { id: 'trucks', label: 'Comboio', total: TRUCKS_CONFIG.count, threshold: 3 },
  { id: 'fighters', label: 'Caças', total: ENEMY_CONFIG.fighterCount, threshold: 1 },
];

export const MISSION_RULES = {
  victory: {
    pillarsToDestroy: TARGETS_CONFIG.bridgeDestroyThreshold,
    pillarsTotal: TARGETS_CONFIG.pillarIds.length,
    pillarHealth: TARGETS_CONFIG.pillarHealth,
    egressExitZ: MISSION_FLOW_CONFIG.egressExitZ,
    returnConfirmDelaySec: MISSION_FLOW_CONFIG.returnConfirmDelaySec,
    baseReturnRadius: MISSION_FLOW_CONFIG.baseReturnRadius,
  },
  failure: {
    pilotsTotal: WORLD_CONFIG.mission.totalPilots,
    deathsPerPilot: WORLD_CONFIG.mission.maxDeathsAtCheckpoint,
    outOfOrdnanceBeforeBridgeDown: true,
  },
  resources: {
    hullPct: 100,
    ammo: WORLD_CONFIG.mission.maxAmmo,
    roundsPerVolley: WEAPONS_CONFIG.roundsPerVolley,
    bulletDamage: WEAPONS_CONFIG.bulletDamage,
    bombs: BOMB_CONFIG.count,
    bombDamage: BOMB_CONFIG.maxDamage,
    bombBlastRadius: BOMB_CONFIG.blastRadius,
  },
  secondaries: SECONDARY_GROUPS,
  secondariesRequired: SECONDARY_GROUPS.length,
  grade: {
    ouro: { maxPilotsLost: 0, minIntegrityPct: 60, minSecondaries: 4 },
    prata: { maxPilotsLost: 1, minIntegrityPct: 0, minSecondaries: 2 },
    bronze: {
      maxPilotsLost: WORLD_CONFIG.mission.totalPilots,
      minIntegrityPct: 0,
      minSecondaries: 0,
    },
  },
  train: {
    speed: TRAIN_CONFIG.speed,
    brakeTimeSec: TRAIN_CONFIG.brakeTimeSec,
    escapeZ: TRAIN_CONFIG.escapeZ,
    deckStartZ: TARGETS_CONFIG.bridgePos.z - TARGETS_CONFIG.deckHalfLength,
    deckEndZ: TARGETS_CONFIG.bridgePos.z + TARGETS_CONFIG.deckHalfLength,
  },
} as const;

export interface GradeSummary {
  outcome: MissionOutcome;
  bridgeDestroyed: boolean;
  flaksDestroyed: number;
  locomotiveDestroyed: boolean;
  boxcarsDestroyed: number;
  trucksDestroyed: number;
  fightersDestroyed: number;
  pilotsLost: number;
  integrityPct: number;
}

export interface MissionGradeResult {
  grade: MissionGrade | null;
  secondariesHit: number;
  groups: Record<SecondaryGroupId, boolean>;
}

function thresholdOf(id: SecondaryGroupId): number {
  return SECONDARY_GROUPS.find((group) => group.id === id)!.threshold;
}

export function evaluateSecondaryGroups(
  summary: Pick<
    GradeSummary,
    | 'flaksDestroyed'
    | 'locomotiveDestroyed'
    | 'boxcarsDestroyed'
    | 'trucksDestroyed'
    | 'fightersDestroyed'
  >,
): Record<SecondaryGroupId, boolean> {
  return {
    flak: summary.flaksDestroyed >= thresholdOf('flak'),
    loco: summary.locomotiveDestroyed,
    boxcars: summary.boxcarsDestroyed >= thresholdOf('boxcars'),
    trucks: summary.trucksDestroyed >= thresholdOf('trucks'),
    fighters: summary.fightersDestroyed >= thresholdOf('fighters'),
  };
}

export function computeMissionGrade(summary: GradeSummary): MissionGradeResult {
  const groups = evaluateSecondaryGroups(summary);
  const secondariesHit = Object.values(groups).filter(Boolean).length;
  if (summary.outcome !== 'debrief' || !summary.bridgeDestroyed) {
    return { grade: null, secondariesHit, groups };
  }
  const { ouro, prata } = MISSION_RULES.grade;
  if (
    summary.pilotsLost <= ouro.maxPilotsLost &&
    summary.integrityPct >= ouro.minIntegrityPct &&
    secondariesHit >= ouro.minSecondaries
  ) {
    return { grade: 'ouro', secondariesHit, groups };
  }
  if (summary.pilotsLost <= prata.maxPilotsLost && secondariesHit >= prata.minSecondaries) {
    return { grade: 'prata', secondariesHit, groups };
  }
  return { grade: 'bronze', secondariesHit, groups };
}
