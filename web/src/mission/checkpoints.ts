import { WORLD_CONFIG } from '../core/config.ts';
import type { Vec3 } from '../core/state.ts';
import { PIAVE_RETURN, SUFFOLK_RETURN } from './campaignRunways.ts';
import { SEGUNDA_CONFIG } from './segundaSession.ts';
import { PISA_FINAL, PISA_RUNWAY, PISA_TAKEOFF } from './segundaRunway.ts';
import { getStateLabel, stateIndex, type CheckpointId, type MissionState } from './states.ts';

export interface CheckpointDef {
  id: CheckpointId;
  state: MissionState;
  stateIndex: number;
  displayName: string;
  order: number;
  spawnPosition: Vec3;
  spawnRotationDeg: Vec3;
  spawnSpeed: number;
  spawnAirborne: boolean;
  restoreFlags: { objectives: boolean; campaign: boolean };
  enabled: boolean;
  savable: boolean;
}

const RESTORE_MISSION = { objectives: true, campaign: true } as const;

function makeDefs(): CheckpointDef[] {
  const def = (
    id: CheckpointId,
    state: MissionState,
    displayName: string,
    order: number,
    spawnPosition: Vec3,
    spawnRotationDeg: Vec3,
    spawnSpeed: number,
    spawnAirborne: boolean,
    enabled: boolean,
    savable: boolean,
  ): CheckpointDef => ({
    id,
    state,
    stateIndex: stateIndex(state),
    displayName,
    order,
    spawnPosition,
    spawnRotationDeg,
    spawnSpeed,
    spawnAirborne,
    restoreFlags: { ...RESTORE_MISSION },
    enabled,
    savable,
  });

  // Ground truth: checkpoint_registry.gd (order, spawns, enabled/savable flags).
  return [
    def('takeoff', 'TAKEOFF', 'Decolagem', 0, { x: 0, y: 1.6, z: -690 }, { x: 0, y: 180, z: 0 }, 0, false, true, true),
    def('form_up', 'FORM_UP', 'Formação', 1, { x: 0, y: 100, z: 600 }, { x: 0, y: 180, z: 0 }, 60, true, true, true),
    def('navigate', 'NAVIGATE', 'Navegação', 2, { x: 0, y: 100, z: 1150 }, { x: 0, y: 180, z: 0 }, 60, true, true, true),
    // Faces +Z (yaw 180) toward the bridge (80, 2450): 850 m south, outside the 750 m suppress gate.
    def('target_run', 'TARGET_RUN', 'Corrida ao Alvo', 3, { x: 80, y: 100, z: 1600 }, { x: 0, y: 180, z: 0 }, 60, true, true, true),
    def('target_identified', 'TARGET_IDENTIFIED', 'Alvo Identificado', 4, { x: 80, y: 100, z: 1500 }, { x: 0, y: 180, z: 0 }, 60, true, false, false),
    def('attack_target', 'ATTACK_TARGET', 'Ataque ao Alvo', 5, { x: 80, y: 100, z: 1800 }, { x: 0, y: 180, z: 0 }, 60, true, false, false),
    def('egress', 'EGRESS', 'Romper Contato', 6, { x: 80, y: 145, z: 2050 }, { x: 0, y: 0, z: 0 }, 60, true, false, false),
    def('return_to_base', 'RETURN_TO_BASE', 'Retorno à Base', 7, { x: 0, y: 100, z: 1500 }, { x: 0, y: 0, z: 0 }, 60, true, false, false),
  ];
}

const DEFINITIONS: ReadonlyArray<CheckpointDef> = makeDefs();

function cloneDef(def: CheckpointDef): CheckpointDef {
  return {
    ...def,
    spawnPosition: { ...def.spawnPosition },
    spawnRotationDeg: { ...def.spawnRotationDeg },
    restoreFlags: { ...def.restoreFlags },
  };
}

export interface PhaseRespawnPose {
  position: Vec3;
  rotationDeg: Vec3;
  speed: number;
  airborne: boolean;
}

// Safe airborne respawn pose + heading for every mission phase; restored progress uses these
// when the saved phase has advanced past the checkpoint's base phase.
const PHASE_RESPAWN: Record<MissionState, PhaseRespawnPose> = {
  TAKEOFF: { position: { x: 0, y: 1.6, z: -690 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 0, airborne: false },
  FORM_UP: { position: { x: 0, y: 100, z: 600 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 60, airborne: true },
  NAVIGATE: { position: { x: 0, y: 100, z: 1150 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 60, airborne: true },
  TARGET_RUN: { position: { x: 80, y: 100, z: 1600 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 60, airborne: true },
  TARGET_RUN_ANALYSIS: { position: { x: 80, y: 120, z: 1500 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  TARGET_IDENTIFIED: { position: { x: 80, y: 130, z: 1600 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 64, airborne: true },
  SUPPRESS_DEFENSES: { position: { x: 80, y: 140, z: 1500 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 64, airborne: true },
  ATTACK_TARGET: { position: { x: 80, y: 140, z: 1550 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 64, airborne: true },
  GERMAN_RESPONSE: { position: { x: 80, y: 150, z: 3300 }, rotationDeg: { x: 0, y: 0, z: 0 }, speed: 64, airborne: true },
  EGRESS: { position: { x: 80, y: 145, z: 2050 }, rotationDeg: { x: 0, y: 0, z: 0 }, speed: 64, airborne: true },
  RETURN_TO_BASE: {
    position: PIAVE_RETURN.final.pos,
    rotationDeg: { x: PIAVE_RETURN.final.pitch, y: PIAVE_RETURN.runway.headingDeg, z: 0 },
    speed: PIAVE_RETURN.final.speed,
    airborne: true,
  },
  DEBRIEFING: { position: { x: 0, y: 140, z: 600 }, rotationDeg: { x: 0, y: 0, z: 0 }, speed: 60, airborne: true },
  PROLOGUE_APPROACH: { position: { x: 0, y: 210, z: 220 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  PROLOGUE_SUPPRESS_FLAK: { position: { x: 0, y: 180, z: 900 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  PROLOGUE_DISABLE_SUPPORT: { position: { x: 0, y: 160, z: 1300 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  PROLOGUE_HANGAR_ATTACK: { position: { x: 0, y: 150, z: 1450 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  PROLOGUE_BLAST: { position: { x: 0, y: 150, z: 1550 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  FLASHBACK_LIFE: { position: { x: 0, y: 150, z: 1550 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 62, airborne: true },
  SUFFOLK_BRIEFING: { position: { x: 0, y: 1.6, z: -420 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 0, airborne: false },
  SUFFOLK_TAKEOFF: { position: { x: 0, y: 1.6, z: -420 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 0, airborne: false },
  SUFFOLK_WAYPOINTS: { position: { x: 0, y: 120, z: 300 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 58, airborne: true },
  SUFFOLK_GUNNERY: { position: { x: 0, y: 125, z: 2350 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 58, airborne: true },
  SUFFOLK_DIVE_BOMB: { position: { x: 0, y: 130, z: 3050 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 58, airborne: true },
  SUFFOLK_CLEARANCE: { position: { x: 0, y: 150, z: 3720 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 58, airborne: true },
  SUFFOLK_FINAL: {
    position: SUFFOLK_RETURN.final.pos,
    rotationDeg: { x: SUFFOLK_RETURN.final.pitch, y: SUFFOLK_RETURN.runway.headingDeg, z: 0 },
    speed: SUFFOLK_RETURN.final.speed,
    airborne: true,
  },
  SUFFOLK_DEBRIEF: { position: { x: 0, y: 150, z: 3950 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 58, airborne: true },
  PIAVE_BRIEFING: { position: { x: 0, y: 1.6, z: -690 }, rotationDeg: { x: 0, y: 180, z: 0 }, speed: 0, airborne: false },
  SEGUNDA_TAKEOFF: {
    position: PISA_TAKEOFF.pos,
    rotationDeg: { x: PISA_TAKEOFF.pitch, y: PISA_RUNWAY.headingDeg, z: 0 },
    speed: PISA_TAKEOFF.speed,
    airborne: false,
  },
  SEGUNDA_FINAL: {
    position: PISA_FINAL.pos,
    rotationDeg: { x: PISA_FINAL.pitch, y: PISA_RUNWAY.headingDeg, z: 0 },
    speed: PISA_FINAL.speed,
    airborne: true,
  },
  SEGUNDA_APPROACH: {
    position: SEGUNDA_CONFIG.searchPos,
    rotationDeg: { x: 0, y: 0, z: 0 },
    speed: SEGUNDA_CONFIG.approach.speed,
    airborne: true,
  },
  SEGUNDA_RETRY: {
    position: SEGUNDA_CONFIG.retryPos,
    rotationDeg: { x: 0, y: 0, z: 0 },
    speed: SEGUNDA_CONFIG.approach.speed,
    airborne: true,
  },
};

export function getPhaseRespawn(phase: MissionState): PhaseRespawnPose {
  const pose = PHASE_RESPAWN[phase] ?? PHASE_RESPAWN.NAVIGATE;
  return {
    position: { ...pose.position },
    rotationDeg: { ...pose.rotationDeg },
    speed: pose.speed,
    airborne: pose.airborne,
  };
}

export const CheckpointRegistry = {
  getAll(): CheckpointDef[] {
    return DEFINITIONS.map(cloneDef);
  },
  getEnabled(): CheckpointDef[] {
    return DEFINITIONS.filter((d) => d.enabled).map(cloneDef);
  },
  getById(id: string): CheckpointDef | null {
    const found = DEFINITIONS.find((d) => d.id === id);
    return found ? cloneDef(found) : null;
  },
  has(id: string): boolean {
    return DEFINITIONS.some((d) => d.id === id);
  },
  isEnabled(id: string): boolean {
    const found = DEFINITIONS.find((d) => d.id === id);
    return Boolean(found && found.enabled);
  },
  getEnabledByState(state: MissionState): CheckpointDef | null {
    const found = DEFINITIONS.find((d) => d.enabled && d.state === state);
    return found ? cloneDef(found) : null;
  },
  getAutosaveIds(): CheckpointId[] {
    return DEFINITIONS.filter((d) => d.enabled && d.savable).map((d) => d.id);
  },
  getStateDisplayName(state: MissionState): string {
    return getStateLabel(state);
  },
  formationPoint: WORLD_CONFIG.landmarks.formationPoint,
  formationRadius: WORLD_CONFIG.landmarks.formationRadius,
};
