import { WORLD_CONFIG } from '../core/config.ts';
import type { GameState } from '../core/state.ts';
import {
  MISSION_ID_PIAVE,
  MISSION_ID_SEGUNDA,
  MISSION_ID_SUFFOLK,
  PIAVE_BRIDGE_OBJECTIVE,
  PIAVE_COMPLETED_MISSION_INDEX,
  PILOTS,
  findMissionIndex,
  getMissionDefById,
  type ChapterId,
} from './catalog.ts';
import { getChapter, getChapterForMissionId, setChapter } from './chapter.ts';
import { checkpointBelongsToChapter, resolveCheckpointDef } from './checkpointResolver.ts';
import type { CheckpointDef } from './checkpoints.ts';
import {
  SAVE_VERSION,
  cloneProgress,
  type SegundaRetry,
  type SaveObjectivesV1,
  type SaveProgressV1,
  type SaveSnapshotV1,
} from '../save/saveSchema.ts';
import type { SaveManager } from '../save/saveManager.ts';
import { getStateLabel, type CheckpointId } from './states.ts';

export const SUBSTITUTE_PILOT = 'Piloto Substituto';

export function getCurrentPilot(state: GameState): string {
  return PILOTS[state.mission.pilotIndex] ?? SUBSTITUTE_PILOT;
}

export function getRemainingPilots(state: GameState): number {
  const total = WORLD_CONFIG.mission.totalPilots;
  return Math.max(0, total - state.mission.pilotIndex);
}

export function isCampaignOver(state: GameState): boolean {
  return state.mission.pilotIndex >= WORLD_CONFIG.mission.totalPilots;
}

export function cloneObjectives(obj: SaveObjectivesV1): SaveObjectivesV1 {
  const progress: Record<string, number> = {};
  for (const key of Object.keys(obj.progress)) {
    Object.defineProperty(progress, key, {
      value: obj.progress[key]!,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { progress, completed: [...obj.completed] };
}

export function initObjectives(state: GameState): void {
  const def = getMissionDefById(getChapter(state));
  const progress: Record<string, number> = {};
  if (def) {
    for (const objective of def.objectives) progress[objective.id] = 0;
  }
  state.mission.objectives = { progress, completed: [] };
}

export function restoreObjectives(state: GameState, objectives: SaveObjectivesV1 | null | undefined): void {
  if (!objectives) return;
  if (typeof objectives.progress !== 'object' || objectives.progress === null) return;
  if (!Array.isArray(objectives.completed)) return;
  const progress: Record<string, number> = {};
  for (const key of Object.keys(objectives.progress)) {
    const value = objectives.progress[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
      Object.defineProperty(progress, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  state.mission.objectives = {
    progress,
    completed: objectives.completed.filter((v): v is string => typeof v === 'string'),
  };
}

export function requestCheckpointRestore(state: GameState, checkpointId: string, snapshot: SaveSnapshotV1): void {
  state.mission.pendingCheckpointId = checkpointId;
  state.mission.pendingSnapshot = cloneSnapshot(snapshot);
  state.mission.hasPendingRestore = true;
}

export function hasPendingCheckpoint(state: GameState): boolean {
  return state.mission.pendingCheckpointId.length > 0;
}

export function consumePendingCheckpoint(state: GameState): SaveSnapshotV1 | null {
  const snapshot = state.mission.pendingSnapshot;
  state.mission.pendingCheckpointId = '';
  state.mission.pendingSnapshot = null;
  state.mission.hasPendingRestore = false;
  return snapshot;
}

export function clearPendingCheckpoint(state: GameState): void {
  state.mission.pendingCheckpointId = '';
  state.mission.pendingSnapshot = null;
  state.mission.hasPendingRestore = false;
}

export function startCampaign(state: GameState, chapterId: ChapterId = MISSION_ID_PIAVE): void {
  const m = state.mission;
  m.pilotIndex = 0;
  m.pilotsRemaining = WORLD_CONFIG.mission.totalPilots;
  m.deadPilots = [];
  m.pilotsLostThisMission = 0;
  m.missionIndex = 0;
  m.score = 0;
  m.deathsAtCheckpoint = 0;
  m.deathsTotal = 0;
  m.campaignStarted = true;
  setChapter(state, chapterId);
  clearPendingCheckpoint(state);
}

export function startMission(state: GameState, options: { preserveObjectives?: boolean } = {}): void {
  const m = state.mission;
  if (!hasPendingCheckpoint(state)) {
    m.deathsAtCheckpoint = 0;
    m.pilotsLostThisMission = 0;
  }
  if (!options.preserveObjectives) initObjectives(state);
}

/** Only New Game clears the save: deleteSave() then startCampaign(). Defaults to Piave direct-run. */
export function startNewGame(
  state: GameState,
  saveManager: SaveManager,
  chapterId: ChapterId = MISSION_ID_PIAVE,
): void {
  saveManager.deleteSave();
  startCampaign(state, chapterId);
  refreshSaveRuntime(state, saveManager);
}

export function applySave(state: GameState, snapshot: SaveSnapshotV1): boolean {
  if (snapshot.campaign.completed === true) return false;
  const missionIdx = findMissionIndex(snapshot.mission_id);
  if (missionIdx < 0) return false;
  const def = resolveCheckpointDef(snapshot.checkpoint_id);
  if (!def || !def.enabled) return false;
  const m = state.mission;
  const chapter = getChapterForMissionId(snapshot.mission_id);
  if (!checkpointBelongsToChapter(snapshot.checkpoint_id, chapter)) return false;
  setChapter(state, chapter);
  m.missionIndex = snapshot.campaign.mission_index;
  m.pilotIndex = snapshot.campaign.pilot_index;
  m.pilotsRemaining = getRemainingPilots(state);
  m.score = snapshot.campaign.score;
  m.pilotsLostThisMission = snapshot.campaign.pilots_lost_this_mission ?? 0;
  m.deadPilots = [...snapshot.campaign.dead_pilots];
  m.deathsAtCheckpoint = snapshot.deaths_at_checkpoint;
  m.campaignStarted = true;
  restoreObjectives(state, snapshot.objectives);
  requestCheckpointRestore(state, snapshot.checkpoint_id, snapshot);
  return true;
}

export function killCurrentPilot(state: GameState): void {
  const m = state.mission;
  const name = PILOTS[m.pilotIndex] ?? SUBSTITUTE_PILOT;
  m.deadPilots = [...m.deadPilots, name];
  m.pilotsLostThisMission += 1;
  m.pilotIndex += 1;
  m.pilotsRemaining = getRemainingPilots(state);
}

/** Returns true when the death exhausts the checkpoint budget and a pilot is lost. */
export function checkpointDeath(state: GameState): boolean {
  const m = state.mission;
  m.deathsTotal += 1;
  m.deathsAtCheckpoint += 1;
  if (m.deathsAtCheckpoint >= m.maxDeathsAtCheckpoint) {
    killCurrentPilot(state);
    m.deathsAtCheckpoint = 0;
    return true;
  }
  return false;
}

export function reportObjective(state: GameState, type: string): boolean {
  const def = getMissionDefById(getChapter(state));
  if (!def) return false;
  const m = state.mission;
  for (const objective of def.objectives) {
    if (objective.type !== type) continue;
    if (m.objectives.completed.includes(objective.id)) return false;
    const next = (m.objectives.progress[objective.id] ?? 0) + 1;
    m.objectives.progress[objective.id] = next;
    if (next >= objective.target) {
      m.objectives.completed = [...m.objectives.completed, objective.id];
      m.score += 1;
      return true;
    }
    return false;
  }
  return false;
}

export function cloneSnapshot(snapshot: SaveSnapshotV1): SaveSnapshotV1 {
  return {
    version: snapshot.version,
    mission_id: snapshot.mission_id,
    checkpoint_id: snapshot.checkpoint_id,
    state: snapshot.state,
    player: {
      position: [snapshot.player.position[0], snapshot.player.position[1], snapshot.player.position[2]],
      rotation: [snapshot.player.rotation[0], snapshot.player.rotation[1], snapshot.player.rotation[2]],
      speed: snapshot.player.speed,
      health: snapshot.player.health,
    },
    objectives: cloneObjectives(snapshot.objectives),
    campaign: {
      mission_index: snapshot.campaign.mission_index,
      pilot_index: snapshot.campaign.pilot_index,
      dead_pilots: [...snapshot.campaign.dead_pilots],
      score: snapshot.campaign.score,
      ...(snapshot.campaign.pilots_lost_this_mission !== undefined
        ? { pilots_lost_this_mission: snapshot.campaign.pilots_lost_this_mission }
        : {}),
      ...(snapshot.campaign.completed !== undefined ? { completed: snapshot.campaign.completed } : {}),
    },
    deaths_at_checkpoint: snapshot.deaths_at_checkpoint,
    flags: { ...snapshot.flags },
    saved_at: snapshot.saved_at,
    ...(snapshot.progress ? { progress: cloneProgress(snapshot.progress) } : {}),
  };
}

export function buildSnapshot(
  state: GameState,
  checkpoint: CheckpointDef,
  savedAt: number,
  progress?: SaveProgressV1 | null,
): SaveSnapshotV1 {
  const p = state.player;
  const m = state.mission;
  return {
    version: SAVE_VERSION,
    mission_id: getChapter(state),
    checkpoint_id: checkpoint.id,
    state: checkpoint.stateIndex,
    player: {
      position: [p.pos.x, p.pos.y, p.pos.z],
      rotation: [p.rotationDeg.x, p.rotationDeg.y, p.rotationDeg.z],
      speed: p.speed,
      health: p.health,
    },
    objectives: cloneObjectives(m.objectives),
    campaign: {
      mission_index: m.missionIndex,
      pilot_index: m.pilotIndex,
      dead_pilots: [...m.deadPilots],
      score: m.score,
      pilots_lost_this_mission: m.pilotsLostThisMission,
    },
    deaths_at_checkpoint: m.deathsAtCheckpoint,
    flags: {},
    saved_at: savedAt,
    ...(progress ? { progress: cloneProgress(progress) } : {}),
  };
}

export function refreshSaveRuntime(
  state: GameState,
  saveManager: SaveManager,
  rememberUnlocks = state.mission.campaignStarted,
): void {
  const status = saveManager.readStatus(rememberUnlocks);
  const s = state.save;
  s.status = status.status;
  s.fileExists = status.fileExists;
  s.continueVisible = status.canContinue;
  s.invalidSaveNotice = status.status === 'invalid';
  s.completedNotice = status.status === 'valid' && status.completed && !status.canContinue;
  s.lastCheckpointId = status.lastCheckpointId as CheckpointId | '';
  s.lastCheckpointState = status.lastCheckpointState;
  s.savedAt = status.savedAt;
  s.schemaVersion = status.schemaVersion;
  s.storage = saveManager.storageKind === 'localStorage' ? 'localStorage' : 'unavailable';
}

export function saveRecoveryText(save: GameState['save']): string {
  if (!save.continueVisible) return 'Se sair agora, você terá que começar de novo.';
  if (save.lastCheckpointId === 'prologue_approach') return '“Continuar” ainda leva a Suzzara.';
  const destination = save.lastCheckpointState === 'SUFFOLK_DEBRIEF' ? 'Resultados de Suffolk'
    : save.lastCheckpointState ? getStateLabel(save.lastCheckpointState) : 'o último ponto salvo';
  return 'No menu, “Continuar” abre ' + destination + '.';
}

function recordWrite(state: GameState, saveManager: SaveManager, ok: boolean, savedAt: number): void {
  const s = state.save;
  s.lastWriteOk = ok;
  s.lastWriteAt = saveManager.nowSeconds() * 1000;
  if (ok) s.writeCount += 1;
  refreshSaveRuntime(state, saveManager, true);
  if (ok) {
    s.savedAt = savedAt;
    s.schemaVersion = SAVE_VERSION;
    s.lastWriteOk = true;
  }
}

/** Autosave at an enabled, savable checkpoint. Never called from debug jumps. */
export function saveCheckpoint(
  state: GameState,
  saveManager: SaveManager,
  checkpointId: string,
  progress?: SaveProgressV1 | null,
  options: { flags?: SaveSnapshotV1['flags']; preserveDeaths?: boolean } = {},
): boolean {
  const m = state.mission;
  if (!m.campaignStarted) return false;
  const def = resolveCheckpointDef(checkpointId);
  if (!def || !def.enabled || !def.savable) return false;
  if (!checkpointBelongsToChapter(checkpointId, getChapter(state))) return false;
  if (!options.preserveDeaths) m.deathsAtCheckpoint = 0;
  const savedAt = saveManager.nowSeconds();
  const snapshot = buildSnapshot(state, def, savedAt, progress);
  if (options.flags) snapshot.flags = options.flags;
  const ok = saveManager.saveSnapshot(snapshot);
  recordWrite(state, saveManager, ok, savedAt);
  return ok;
}

export function persistSegundaProgress(state: GameState, saveManager: SaveManager, retry: SegundaRetry): boolean {
  const m = state.mission;
  if (!m.campaignStarted) return false;
  const snapshot = saveManager.loadSave(true);
  if (!snapshot || snapshot.mission_id !== MISSION_ID_SEGUNDA || snapshot.checkpoint_id !== m.checkpointId) return false;
  const savedAt = saveManager.nowSeconds();
  const ok = saveManager.saveSnapshot({
    ...snapshot,
    flags: { ...snapshot.flags, segunda_retry: retry },
    saved_at: savedAt,
  });
  recordWrite(state, saveManager, ok, savedAt);
  return ok;
}

/** Updates campaign/deaths/saved_at inside the existing checkpoint snapshot on death. */
export function persistDeathState(state: GameState, saveManager: SaveManager, retry?: SegundaRetry | null): boolean {
  const m = state.mission;
  if (!m.campaignStarted) return false;
  const existing = saveManager.loadSave(true);
  if (!existing || existing.mission_id !== getChapter(state)) return false;
  const savedSortieProgress = m.checkpointId === 'segunda_retry' || m.checkpointId === 'segunda_final';
  const suffolk = existing.mission_id === MISSION_ID_SUFFOLK;
  const sameCheckpoint = suffolk
    ? existing.checkpoint_id === m.checkpointId && (existing.progress?.phase ?? 'SUFFOLK_TAKEOFF') === m.state
    : existing.mission_id !== MISSION_ID_SEGUNDA || existing.checkpoint_id === m.checkpointId;
  if (suffolk && !sameCheckpoint && existing.campaign.pilot_index === m.pilotIndex) return false;
  const deaths = sameCheckpoint ? m.deathsAtCheckpoint
    : existing.campaign.pilot_index === m.pilotIndex ? existing.deaths_at_checkpoint : 0;
  const savedAt = saveManager.nowSeconds();
  const piaveCreditMismatch =
    existing.mission_id === MISSION_ID_PIAVE &&
    existing.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE) !==
      m.objectives.completed.includes(PIAVE_BRIDGE_OBJECTIVE);
  const updated: SaveSnapshotV1 = {
    ...cloneSnapshot(existing),
    campaign: {
      mission_index: m.missionIndex,
      pilot_index: m.pilotIndex,
      dead_pilots: [...m.deadPilots],
      score: suffolk || piaveCreditMismatch ? existing.campaign.score : m.score,
      pilots_lost_this_mission: m.pilotsLostThisMission,
    },
    deaths_at_checkpoint: deaths,
    flags: sameCheckpoint && retry && (savedSortieProgress || m.checkpointId === 'segunda_approach')
      ? { ...existing.flags, segunda_retry: retry } : existing.flags,
    saved_at: savedAt,
  };
  const ok = saveManager.saveSnapshot(updated);
  recordWrite(state, saveManager, ok, savedAt);
  if (!sameCheckpoint) state.save.lastWriteOk = false;
  return ok;
}

export function prepareDeathSnapshot(snapshot: SaveSnapshotV1): SaveSnapshotV1 {
  const copy = cloneSnapshot(snapshot);
  copy.player.health = WORLD_CONFIG.mission.maxHealth;
  return copy;
}

export function completeMission(state: GameState): void {
  if (getChapter(state) === MISSION_ID_PIAVE) state.mission.missionIndex = PIAVE_COMPLETED_MISSION_INDEX;
}

export function advanceToSegunda(
  state: GameState,
  saveManager: SaveManager,
  completedPiave?: SaveSnapshotV1,
): boolean {
  const takeoff = resolveCheckpointDef('segunda_takeoff')!;
  const staged = { ...state, mission: { ...state.mission } };
  setChapter(staged, MISSION_ID_SEGUNDA);
  initObjectives(staged);
  const snapshot = buildSnapshot(staged, takeoff, saveManager.nowSeconds());
  snapshot.player = {
    position: [takeoff.spawnPosition.x, takeoff.spawnPosition.y, takeoff.spawnPosition.z],
    rotation: [0, 0, 0],
    speed: takeoff.spawnSpeed,
    health: WORLD_CONFIG.mission.maxHealth,
  };
  const { pilot_index, dead_pilots, score } = completedPiave?.campaign ?? snapshot.campaign;
  snapshot.campaign = { mission_index: 0, pilot_index, dead_pilots, score, pilots_lost_this_mission: 0 };
  snapshot.deaths_at_checkpoint = 0;
  const shouldSave = Boolean(completedPiave || state.mission.campaignStarted);
  if (shouldSave) {
    const ok = saveManager.saveSnapshot(snapshot);
    recordWrite(state, saveManager, ok, snapshot.saved_at);
    if (!ok) return false;
  }
  applySave(state, snapshot);
  state.mission.campaignStarted = shouldSave;
  return true;
}

/**
 * One-shot chapter boundary write (e.g. Prologue flashback end/skip -> Suffolk briefing).
 * Switches the active chapter to the destination and saves its briefing checkpoint once.
 */
export function persistChapterBoundary(
  state: GameState,
  saveManager: SaveManager,
  chapterId: ChapterId,
  checkpointId: string,
): boolean {
  const m = state.mission;
  if (!m.campaignStarted) return false;
  if (!checkpointBelongsToChapter(checkpointId, chapterId)) return false;
  const def = resolveCheckpointDef(checkpointId);
  if (!def || !def.enabled || !def.savable) return false;
  const prevChapter = getChapter(state);
  if (prevChapter === chapterId) {
    // Boundary already persisted for this chapter.
    return false;
  }
  setChapter(state, chapterId);
  m.checkpointId = def.id;
  m.checkpointLabel = def.displayName;
  m.deathsAtCheckpoint = 0;
  const savedAt = saveManager.nowSeconds();
  const snapshot = buildSnapshot(state, def, savedAt, null);
  snapshot.player = {
    position: [def.spawnPosition.x, def.spawnPosition.y, def.spawnPosition.z],
    rotation: [def.spawnRotationDeg.x, def.spawnRotationDeg.y, def.spawnRotationDeg.z],
    speed: def.spawnSpeed,
    health: WORLD_CONFIG.mission.maxHealth,
  };
  const ok = saveManager.saveSnapshot(snapshot);
  if (!ok) setChapter(state, prevChapter);
  recordWrite(state, saveManager, ok, savedAt);
  return ok;
}

/** Piave victory uses its v1 completion format until the player advances. */
export function persistMissionComplete(
  state: GameState,
  saveManager: SaveManager,
  progress?: SaveProgressV1 | null,
): boolean {
  const m = state.mission;
  if (!m.campaignStarted) return false;
  const checkpointId = m.checkpointId || 'takeoff';
  const def =
    resolveCheckpointDef(checkpointId) ?? resolveCheckpointDef('takeoff')!;
  const savedAt = saveManager.nowSeconds();
  const snapshot = buildSnapshot(state, def, savedAt, progress);
  snapshot.campaign.mission_index = m.missionIndex;
  snapshot.campaign.completed = true;
  const ok = saveManager.saveSnapshot(snapshot);
  recordWrite(state, saveManager, ok, savedAt);
  return ok;
}
