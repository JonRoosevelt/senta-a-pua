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
    def('navigate', 'NAVIGATE', 'Navegação', 2, { x: 0, y: 100, z: 2500 }, { x: 0, y: 180, z: 0 }, 60, true, true, true),
    // Faces -Z (yaw 0) toward the bridge (80, 2450): ~850 m out, outside the 750 m suppress gate.
    def('target_run', 'TARGET_RUN', 'Corrida ao Alvo', 3, { x: 80, y: 100, z: 3300 }, { x: 0, y: 0, z: 0 }, 60, true, true, true),
    def('target_identified', 'TARGET_IDENTIFIED', 'Alvo Identificado', 4, { x: 0, y: 100, z: 4000 }, { x: 0, y: 180, z: 0 }, 60, true, false, false),
    def('attack_target', 'ATTACK_TARGET', 'Ataque ao Alvo', 5, { x: 0, y: 100, z: 4200 }, { x: 0, y: 180, z: 0 }, 60, true, false, false),
    def('egress', 'EGRESS', 'Romper Contato', 6, { x: 0, y: 100, z: 4200 }, { x: 0, y: 0, z: 0 }, 60, true, false, false),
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
