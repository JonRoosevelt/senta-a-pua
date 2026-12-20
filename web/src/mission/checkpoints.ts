import { WORLD_CONFIG } from '../core/config.ts';
import type { Vec3 } from '../core/state.ts';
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
  RETURN_TO_BASE: { position: { x: 0, y: 140, z: 600 }, rotationDeg: { x: 0, y: 0, z: 0 }, speed: 60, airborne: true },
  DEBRIEFING: { position: { x: 0, y: 140, z: 600 }, rotationDeg: { x: 0, y: 0, z: 0 }, speed: 60, airborne: true },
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
