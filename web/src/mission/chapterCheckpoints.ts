import { PROLOGUE_LAYOUT, SUFFOLK_LAYOUT } from '../world/theatreHeights.ts';
import type { ChapterId } from './catalog.ts';
import { MISSION_ID_PIAVE, MISSION_ID_PROLOGUE, MISSION_ID_SEGUNDA, MISSION_ID_SUFFOLK } from './catalog.ts';
import { getPhaseRespawn, type CheckpointDef } from './checkpoints.ts';
import { stateIndex, type CheckpointId } from './states.ts';

function chapterDef(
  id: CheckpointId,
  _chapter: ChapterId,
  state: CheckpointDef['state'],
  displayName: string,
  spawnPosition: { x: number; y: number; z: number },
  spawnRotationDeg: { x: number; y: number; z: number },
  spawnSpeed: number,
  spawnAirborne: boolean,
): CheckpointDef {
  return {
    id,
    state,
    stateIndex: stateIndex(state),
    displayName,
    order: 0,
    spawnPosition,
    spawnRotationDeg,
    spawnSpeed,
    spawnAirborne,
    restoreFlags: { objectives: true, campaign: true },
    enabled: true,
    savable: true,
  };
}

const PROLOGUE_CHECKPOINTS: ReadonlyArray<CheckpointDef> = [
  chapterDef(
    'prologue_approach',
    MISSION_ID_PROLOGUE,
    'PROLOGUE_APPROACH',
    'Aproximação — Suzzara',
    { ...PROLOGUE_LAYOUT.airStartPos },
    { x: 0, y: 180, z: 0 },
    62,
    true,
  ),
];

const SUFFOLK_CHECKPOINTS: ReadonlyArray<CheckpointDef> = [
  chapterDef(
    'suffolk_briefing',
    MISSION_ID_SUFFOLK,
    'SUFFOLK_BRIEFING',
    'Briefing — Suffolk Field',
    { x: 0, y: 1.6, z: -420 },
    { x: 0, y: 180, z: 0 },
    0,
    false,
  ),
  chapterDef(
    'suffolk_takeoff',
    MISSION_ID_SUFFOLK,
    'SUFFOLK_TAKEOFF',
    'Decolagem — Suffolk Field',
    { x: SUFFOLK_LAYOUT.runwayStart.x, y: 1.6, z: SUFFOLK_LAYOUT.runwayStart.z },
    { x: 0, y: 180, z: 0 },
    0,
    false,
  ),
];

// Campaign checkpoint written once when Suffolk debrief hands off to the Piave briefing.
const PIAVE_BRIEFING_CHECKPOINTS: ReadonlyArray<CheckpointDef> = [
  chapterDef(
    'piave_briefing',
    MISSION_ID_PIAVE,
    'PIAVE_BRIEFING',
    'Briefing — Piave',
    { x: 0, y: 1.6, z: -690 },
    { x: 0, y: 180, z: 0 },
    0,
    false,
  ),
];

const pisaTakeoff = getPhaseRespawn('SEGUNDA_TAKEOFF');
const pisaFinal = getPhaseRespawn('SEGUNDA_FINAL');
const segundaPose = getPhaseRespawn('SEGUNDA_APPROACH');
const segundaRetryPose = getPhaseRespawn('SEGUNDA_RETRY');
const SEGUNDA_CHECKPOINTS: ReadonlyArray<CheckpointDef> = [
  chapterDef(
    'segunda_takeoff',
    MISSION_ID_SEGUNDA,
    'SEGUNDA_TAKEOFF',
    'Decolagem — Pisa',
    pisaTakeoff.position,
    pisaTakeoff.rotationDeg,
    pisaTakeoff.speed,
    pisaTakeoff.airborne,
  ),
  chapterDef(
    'segunda_final',
    MISSION_ID_SEGUNDA,
    'SEGUNDA_FINAL',
    'Aproximação final — Pisa',
    pisaFinal.position,
    pisaFinal.rotationDeg,
    pisaFinal.speed,
    pisaFinal.airborne,
  ),
  chapterDef(
    'segunda_approach',
    MISSION_ID_SEGUNDA,
    'SEGUNDA_APPROACH',
    'Reconhecimento — Ostiglia',
    segundaPose.position,
    segundaPose.rotationDeg,
    segundaPose.speed,
    segundaPose.airborne,
  ),
  chapterDef(
    'segunda_retry',
    MISSION_ID_SEGUNDA,
    'SEGUNDA_RETRY',
    'Reconhecimento a oeste — Ostiglia',
    segundaRetryPose.position,
    segundaRetryPose.rotationDeg,
    segundaRetryPose.speed,
    segundaRetryPose.airborne,
  ),
  chapterDef(
    'segunda_debrief',
    MISSION_ID_SEGUNDA,
    'DEBRIEFING',
    'Retorno confirmado — Ostiglia',
    segundaPose.position,
    segundaPose.rotationDeg,
    segundaPose.speed,
    segundaPose.airborne,
  ),
];

const CHAPTER_CHECKPOINTS: ReadonlyArray<CheckpointDef> = [
  ...PROLOGUE_CHECKPOINTS,
  ...SUFFOLK_CHECKPOINTS,
  ...PIAVE_BRIEFING_CHECKPOINTS,
  ...SEGUNDA_CHECKPOINTS,
];

function cloneDef(def: CheckpointDef): CheckpointDef {
  return {
    ...def,
    spawnPosition: { ...def.spawnPosition },
    spawnRotationDeg: { ...def.spawnRotationDeg },
    restoreFlags: { ...def.restoreFlags },
  };
}

export function getChapterCheckpoints(): CheckpointDef[] {
  return CHAPTER_CHECKPOINTS.map(cloneDef);
}

export function getChapterCheckpointById(id: string): CheckpointDef | null {
  const found = CHAPTER_CHECKPOINTS.find((d) => d.id === id);
  return found ? cloneDef(found) : null;
}

export function getChapterCheckpointByState(state: string): CheckpointDef | null {
  const found = CHAPTER_CHECKPOINTS.find((d) => d.enabled && d.state === state);
  return found ? cloneDef(found) : null;
}

export function chapterForCheckpointId(id: string): ChapterId | null {
  if (PROLOGUE_CHECKPOINTS.some((d) => d.id === id)) return MISSION_ID_PROLOGUE;
  if (SUFFOLK_CHECKPOINTS.some((d) => d.id === id)) return MISSION_ID_SUFFOLK;
  if (PIAVE_BRIEFING_CHECKPOINTS.some((d) => d.id === id)) return MISSION_ID_PIAVE;
  if (SEGUNDA_CHECKPOINTS.some((d) => d.id === id)) return MISSION_ID_SEGUNDA;
  return null;
}
