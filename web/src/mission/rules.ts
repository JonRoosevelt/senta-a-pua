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

export type StarRating = 1 | 2 | 3 | 4 | 5;
export type MissionOutcome = 'debrief' | 'game_over' | 'out_of_ordnance';
export type SecondaryGroupId = 'flak' | 'loco' | 'boxcars' | 'trucks' | 'fighters';

export const STAR_RANK_LABELS: Record<StarRating, string> = {
  1: 'RETORNO NO LIMITE',
  2: 'RETORNO COM AVARIAS',
  3: 'MISSÃO CUMPRIDA',
  4: 'PILOTO DISTINTO',
  5: 'ÁS DO PIAVE',
};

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
  rating: {
    weights: {
      objectives: 40,
      hull: 25,
      pilots: 20,
      efficiency: 15,
    },
    objectives: {
      bridgeBasePts: 16,
      perSecondaryPts: 4.8,
    },
    pilots: {
      cleanPts: 20,
      oneLostPts: 10,
    },
    efficiency: {
      bombsPts: 8,
      gunsPts: 7,
      fullGunAccuracy: 0.4,
    },
    tiers: {
      five: { minScore: 88, maxPilotsLost: 0, minIntegrityPct: 65, minSecondaries: 4 },
      four: { minScore: 72, maxPilotsLost: 1 },
      three: { minScore: 54, maxPilotsLost: 2 },
      two: { minScore: 36 },
      one: { minScore: 0 },
    },
    pilotLossCaps: {
      oneLostMaxStars: 4,
      twoLostMaxStars: 3,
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

export interface RatingSummary {
  outcome: MissionOutcome;
  bridgeDestroyed: boolean;
  flaksDestroyed: number;
  locomotiveDestroyed: boolean;
  boxcarsDestroyed: number;
  trucksDestroyed: number;
  fightersDestroyed: number;
  pilotsLost: number;
  integrityPct: number;
  minIntegrityPct?: number;
  roundsFired?: number;
  roundsHit?: number;
  bombsDropped?: number;
  bombsHit?: number;
}

export interface MissionRatingFactors {
  objectivesPts: number;
  objectivesPct: number;
  objectivesLabel: string;
  hullPts: number;
  hullPct: number;
  pilotsPts: number;
  pilotsLost: number;
  efficiencyPts: number;
  efficiencyPct: number;
}

export interface MissionRatingResult {
  stars: StarRating | null;
  rankLabel: string | null;
  score: number;
  secondariesHit: number;
  groups: Record<SecondaryGroupId, boolean>;
  factors: MissionRatingFactors;
}

export interface StarTier {
  stars: StarRating;
  rankLabel: string;
  minScore: number;
}

export const STAR_TIERS: ReadonlyArray<StarTier> = ([1, 2, 3, 4, 5] as const).map((stars) => {
  const tiers = MISSION_RULES.rating.tiers;
  const minScore =
    stars === 5
      ? tiers.five.minScore
      : stars === 4
        ? tiers.four.minScore
        : stars === 3
          ? tiers.three.minScore
          : stars === 2
            ? tiers.two.minScore
            : tiers.one.minScore;
  return { stars, rankLabel: STAR_RANK_LABELS[stars], minScore };
});

function thresholdOf(id: SecondaryGroupId): number {
  return SECONDARY_GROUPS.find((group) => group.id === id)!.threshold;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function evaluateSecondaryGroups(
  summary: Pick<
    RatingSummary,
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

export function computeMissionRating(summary: RatingSummary): MissionRatingResult {
  const cfg = MISSION_RULES.rating;
  const groups = evaluateSecondaryGroups(summary);
  const secondariesHit = Object.values(groups).filter(Boolean).length;
  const totalSecondaries = SECONDARY_GROUPS.length;

  const objectivesPts = summary.bridgeDestroyed
    ? Math.min(
        cfg.weights.objectives,
        cfg.objectives.bridgeBasePts + cfg.objectives.perSecondaryPts * secondariesHit,
      )
    : 0;

  const finalIntegrity = Math.max(0, Math.min(100, summary.integrityPct));
  const minIntegrity =
    summary.minIntegrityPct === undefined
      ? finalIntegrity
      : Math.max(0, Math.min(100, summary.minIntegrityPct));
  const hullPct = round1(Math.min(finalIntegrity, minIntegrity));
  const hullPts = (hullPct / 100) * cfg.weights.hull;

  const pilotsLost = Math.max(0, Math.floor(summary.pilotsLost));
  const pilotsPts = pilotsLost <= 0 ? cfg.pilots.cleanPts : pilotsLost === 1 ? cfg.pilots.oneLostPts : 0;

  const roundsFired = Math.max(0, summary.roundsFired ?? 0);
  const roundsHit = Math.max(0, Math.min(roundsFired, summary.roundsHit ?? 0));
  const bombsDropped = Math.max(0, summary.bombsDropped ?? 0);
  const bombsHit = Math.max(0, Math.min(bombsDropped, summary.bombsHit ?? 0));
  const bombsScore =
    bombsDropped === 0 ? cfg.efficiency.bombsPts : cfg.efficiency.bombsPts * (bombsHit / bombsDropped);
  const gunScore =
    roundsFired === 0
      ? cfg.efficiency.gunsPts
      : cfg.efficiency.gunsPts * clamp01(roundsHit / roundsFired / cfg.efficiency.fullGunAccuracy);
  const efficiencyPts = Math.min(cfg.weights.efficiency, bombsScore + gunScore);
  const efficiencyPct = round1((efficiencyPts / cfg.weights.efficiency) * 100);

  const score = round1(
    Math.max(0, Math.min(100, objectivesPts + hullPts + pilotsPts + efficiencyPts)),
  );
  const objectivesPct = round1((objectivesPts / cfg.weights.objectives) * 100);

  let stars: StarRating | null = null;
  if (summary.outcome === 'debrief' && summary.bridgeDestroyed) {
    if (
      score >= cfg.tiers.five.minScore &&
      pilotsLost <= cfg.tiers.five.maxPilotsLost &&
      hullPct >= cfg.tiers.five.minIntegrityPct &&
      secondariesHit >= cfg.tiers.five.minSecondaries
    ) {
      stars = 5;
    } else if (score >= cfg.tiers.four.minScore && pilotsLost <= cfg.tiers.four.maxPilotsLost) {
      stars = 4;
    } else if (score >= cfg.tiers.three.minScore) {
      stars = 3;
    } else if (score >= cfg.tiers.two.minScore) {
      stars = 2;
    } else {
      stars = 1;
    }
    if (pilotsLost >= 2) {
      stars = Math.min(stars, cfg.pilotLossCaps.twoLostMaxStars) as StarRating;
    } else if (pilotsLost >= 1) {
      stars = Math.min(stars, cfg.pilotLossCaps.oneLostMaxStars) as StarRating;
    }
  }

  return {
    stars,
    rankLabel: stars === null ? null : STAR_RANK_LABELS[stars],
    score,
    secondariesHit,
    groups,
    factors: {
      objectivesPts: round1(objectivesPts),
      objectivesPct,
      objectivesLabel: summary.bridgeDestroyed
        ? `Ponte + ${secondariesHit}/${totalSecondaries}`
        : 'Ponte intacta',
      hullPts: round1(hullPts),
      hullPct,
      pilotsPts: round1(pilotsPts),
      pilotsLost,
      efficiencyPts: round1(efficiencyPts),
      efficiencyPct,
    },
  };
}
