import { ENEMY_CONFIG, LIVE_EVENTS_CONFIG } from '../combat/config.ts';
import { RAIL_POINTS } from '../combat/railPath.ts';
import {
  activateSmokeColumn,
  countKilledFighters,
  isBridgeDestroyed,
  startTrucks,
  trainCars,
  type CombatState,
} from '../combat/targets.ts';
import { samplePoValleyHeight } from '../world/poValleyHeight.ts';
import type { SaveProgressV1 } from '../save/saveSchema.ts';
import type { MissionState } from './states.ts';

const PHASE_RANK: Record<MissionState, number> = {
  TAKEOFF: 0,
  FORM_UP: 1,
  NAVIGATE: 2,
  TARGET_RUN: 3,
  TARGET_RUN_ANALYSIS: 3,
  TARGET_IDENTIFIED: 3,
  SUPPRESS_DEFENSES: 4,
  ATTACK_TARGET: 5,
  GERMAN_RESPONSE: 6,
  EGRESS: 7,
  RETURN_TO_BASE: 8,
  DEBRIEFING: 9,
  PROLOGUE_APPROACH: 0,
  PROLOGUE_SUPPRESS_FLAK: 1,
  PROLOGUE_DISABLE_SUPPORT: 2,
  PROLOGUE_HANGAR_ATTACK: 3,
  PROLOGUE_BLAST: 4,
  FLASHBACK_LIFE: 5,
  SUFFOLK_BRIEFING: 0,
  SUFFOLK_TAKEOFF: 1,
  SUFFOLK_WAYPOINTS: 2,
  SUFFOLK_GUNNERY: 3,
  SUFFOLK_DIVE_BOMB: 4,
  SUFFOLK_CLEARANCE: 5,
  SUFFOLK_FINAL: 6,
  SUFFOLK_DEBRIEF: 7,
  PIAVE_BRIEFING: 0,
  SEGUNDA_APPROACH: 0,
  SEGUNDA_RETRY: 0,
  SEGUNDA_TAKEOFF: 0,
  SEGUNDA_FINAL: 0,
};

export function captureMissionProgress(combat: CombatState, phase: MissionState): SaveProgressV1 {
  const pillars = combat.pillars.filter((p) => p.destroyed).map((p) => p.id).sort();
  const flaks = combat.flaks.filter((f) => f.destroyed).map((f) => f.id).sort();
  const train = trainCars(combat.train)
    .filter((c) => c.destroyed)
    .map((c) => c.id)
    .sort();
  const trucks = combat.trucks.filter((t) => t.destroyed).map((t) => t.id).sort();
  const progress: SaveProgressV1 = {
    phase,
    destroyed: {
      pillars,
      flaks,
      train,
      trucks,
      fighter: countKilledFighters(combat) >= 1,
    },
  };
  if (combat.train.started) progress.train_started = true;
  if (combat.trucksStarted) progress.trucks_started = true;
  return progress;
}

export function progressSignature(progress: SaveProgressV1): string {
  return JSON.stringify([
    progress.phase,
    progress.destroyed.pillars,
    progress.destroyed.flaks,
    progress.destroyed.train,
    progress.destroyed.trucks,
    progress.destroyed.fighter,
  ]);
}

export function applyMissionProgress(
  combat: CombatState,
  progress: SaveProgressV1,
  phase: MissionState,
): void {
  const destroyed = progress.destroyed;
  for (const pillar of combat.pillars) {
    if (!destroyed.pillars.includes(pillar.id)) continue;
    pillar.health = 0;
    pillar.destroyed = true;
    pillar.destroyedAtSec = 0;
    pillar.destroyedBy = 'bomb';
  }
  for (const flak of combat.flaks) {
    if (!destroyed.flaks.includes(flak.id)) continue;
    flak.health = 0;
    flak.destroyed = true;
    flak.destroyedAtSec = 0;
    flak.hidden = false;
    flak.revealed = true;
  }
  if (destroyed.pillars.length > 0 || destroyed.flaks.length > 0) combat.strikeStarted = true;

  for (const car of trainCars(combat.train)) {
    if (!destroyed.train.includes(car.id)) continue;
    car.health = 0;
    car.destroyed = true;
    car.destroyedAtSec = 0;
    car.destroyedPos = { x: car.pos.x, y: car.pos.y, z: car.pos.z };
  }
  const train = combat.train;
  if (train.loco.destroyed) {
    train.stopRequested = true;
  } else if (isBridgeDestroyed(combat)) {
    const liveOnDeck = trainCars(train).some(
      (car) =>
        !car.destroyed &&
        car.pos.z >= RAIL_POINTS.deckStartZ &&
        car.pos.z <= RAIL_POINTS.deckEndZ,
    );
    if (liveOnDeck) train.stopRequested = true;
  }

  if (progress.trucks_started || destroyed.trucks.length > 0) {
    combat.strikeStarted = true;
    startTrucks(combat, samplePoValleyHeight);
    for (const truck of combat.trucks) {
      if (!destroyed.trucks.includes(truck.id)) continue;
      truck.health = 0;
      truck.destroyed = true;
      truck.active = false;
      truck.destroyedAtSec = 0;
    }
  }

  if (destroyed.fighter) {
    const f = combat.fighter;
    f.active = true;
    f.alive = false;
    f.health = 0;
    combat.attackStarted = true;
  }
  if (phase === 'GERMAN_RESPONSE' || phase === 'EGRESS') {
    combat.attackStarted = true;
    if (phase !== 'GERMAN_RESPONSE') combat.attackElapsedSec = ENEMY_CONFIG.spawnDelaySec;
  }

  const rank = PHASE_RANK[phase];
  if (rank >= 3) {
    for (const id of LIVE_EVENTS_CONFIG.reconSmokeIds) activateSmokeColumn(combat, id);
    for (const id of LIVE_EVENTS_CONFIG.reconFlakIds) activateSmokeColumn(combat, id);
  }
}
