import { SEGUNDA_TRAIN, SEGUNDA_WEST_TRAIN } from '../combat/segundaTrain.ts';
import { FIXED_DT } from '../core/clock.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import {
  MISSION_ID_PIAVE,
  MISSION_ID_SEGUNDA,
  SEGUNDA_EXIT_OBJECTIVE,
  PIAVE_COMPLETED_MISSION_INDEX,
  findMissionIndex,
  isChapterId,
} from '../mission/catalog.ts';
import { checkpointBelongsToChapter, resolveCheckpointDef } from '../mission/checkpointResolver.ts';
import { isMissionState, stateFromIndex, type MissionState } from '../mission/states.ts';

export const SAVE_VERSION = 1;
export const SAVE_TMP_SUFFIX = '.tmp';
export const MAX_SAVE_BYTES = 1_000_000;

export interface SavePlayerV1 {
  position: [number, number, number];
  rotation: [number, number, number];
  speed: number;
  health: number;
}

export interface SaveObjectivesV1 {
  progress: Record<string, number>;
  completed: string[];
}

export interface SaveCampaignV1 {
  mission_index: number;
  pilot_index: number;
  dead_pilots: string[];
  score: number;
  pilots_lost_this_mission?: number;
  completed?: boolean;
}

export interface SaveProgressDestroyedV1 {
  pillars: string[];
  flaks: string[];
  train: string[];
  trucks: string[];
  fighter: boolean;
}

export interface SaveProgressV1 {
  phase: MissionState;
  destroyed: SaveProgressDestroyedV1;
  train_started?: boolean;
  trucks_started?: boolean;
}

export interface SaveSnapshotV1 {
  version: 1;
  mission_id: string;
  checkpoint_id: string;
  state: number;
  player: SavePlayerV1;
  objectives: SaveObjectivesV1;
  campaign: SaveCampaignV1;
  deaths_at_checkpoint: number;
  flags: Record<string, unknown>;
  saved_at: number;
  progress?: SaveProgressV1;
}

interface SegundaRetryTrain {
  engineHealth: number;
  headS: number;
  speed: number;
  restTimeSec: number;
  departed: boolean;
  identified?: boolean;
}

export interface SegundaRetry {
  ammo?: number;
  opening: SegundaRetryTrain;
  west: SegundaRetryTrain;
  wagonDisabled: boolean;
  crossingDisabled: boolean;
}

export interface SaveValidationResult {
  ok: boolean;
  snapshot: SaveSnapshotV1 | null;
  errors: string[];
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function parseRetryTrain(value: unknown, route: { startS: number; escapeS: number; searchHoldS: number }, startsDeparted: boolean): SegundaRetryTrain | null {
  if (!isPlainObject(value)) return null;
  const { engineHealth, headS, speed, restTimeSec, departed, identified } = value;
  const { engineHealth: maxHealth, cruiseSpeed, brakeTimeSec, restBeforeClearanceSec } = SEGUNDA_TRAIN;
  if (!isFiniteNumber(engineHealth) || engineHealth < 0 || engineHealth > maxHealth ||
      !isFiniteNumber(headS) || headS < route.startS || headS > route.escapeS + (identified === true ? route.searchHoldS - route.startS : 0) +
        cruiseSpeed * (brakeTimeSec / 2 + FIXED_DT) ||
      !isFiniteNumber(speed) || speed < 0 || speed > cruiseSpeed ||
      !isFiniteNumber(restTimeSec) || restTimeSec < 0 || restTimeSec > restBeforeClearanceSec ||
      typeof departed !== 'boolean' || (restTimeSec > 0 && (engineHealth !== 0 || speed !== 0))) return null;
  if (!departed && (startsDeparted || headS !== route.startS || speed !== 0)) return null;
  if (engineHealth > 0 && (departed !== startsDeparted || headS !== route.startS ||
      speed !== (startsDeparted ? cruiseSpeed : 0))) return null;
  if (identified !== undefined && typeof identified !== 'boolean') return null;
  if (identified === false && engineHealth !== maxHealth) return null;
  return { engineHealth, headS, speed, restTimeSec, departed, ...(identified === undefined ? {} : { identified }) };
}

export function parseSegundaRetry(value: unknown, allowUnstopped = false): SegundaRetry | null {
  if (!isPlainObject(value)) return null;
  const opening = parseRetryTrain(value.opening, SEGUNDA_TRAIN, true);
  const west = parseRetryTrain(value.west, SEGUNDA_WEST_TRAIN, false);
  const { wagonDisabled, crossingDisabled } = value;
  if (!opening || !west ||
      typeof wagonDisabled !== 'boolean' || typeof crossingDisabled !== 'boolean' ||
      (wagonDisabled && west.identified === false) ||
      (!allowUnstopped && Math.max(opening.restTimeSec, west.restTimeSec) < SEGUNDA_TRAIN.restBeforeClearanceSec)) return null;
  const ammo = value.ammo;
  if (ammo !== undefined && (!isInt(ammo) || ammo < 0 || ammo > WORLD_CONFIG.mission.maxAmmo)) return null;
  return { opening, west, wagonDisabled, crossingDisabled, ...(ammo === undefined ? {} : { ammo }) };
}

function validSegundaCheckpointFlags(id: string, value: unknown): boolean {
  if (id === 'segunda_approach') return value === undefined || parseSegundaRetry(value, true) !== null;
  if (id !== 'segunda_retry' && id !== 'segunda_final') return true;
  const retry = parseSegundaRetry(value);
  return !!retry && (id !== 'segunda_final' ||
    Math.min(retry.opening.restTimeSec, retry.west.restTimeSec) >= SEGUNDA_TRAIN.restBeforeClearanceSec);
}

function nonNegIntField(obj: Record<string, unknown>, key: string, errors: string[]): void {
  const value = obj[key];
  if (!isInt(value) || value < 0) errors.push(`${key}: inteiro >= 0 esperado`);
}

function validateProgressSchema(raw: unknown, errors: string[]): void {
  if (!isPlainObject(raw)) {
    errors.push('progress: objeto esperado');
    return;
  }
  if (!isMissionState(raw.phase)) errors.push('progress.phase: estado de missão inválido');
  const destroyed = raw.destroyed;
  if (!isPlainObject(destroyed)) {
    errors.push('progress.destroyed: objeto esperado');
  } else {
    for (const key of ['pillars', 'flaks', 'train', 'trucks']) {
      const list = destroyed[key];
      if (!Array.isArray(list) || !list.every((v) => typeof v === 'string')) {
        errors.push(`progress.destroyed.${key}: string[] esperado`);
      }
    }
    if (typeof destroyed.fighter !== 'boolean') {
      errors.push('progress.destroyed.fighter: booleano esperado');
    }
  }
  for (const key of ['train_started', 'trucks_started']) {
    if (hasOwn(raw, key) && typeof raw[key] !== 'boolean') {
      errors.push(`progress.${key}: booleano esperado`);
    }
  }
}

function normalizeProgress(raw: unknown, errors: string[]): SaveProgressV1 | null {
  const before = errors.length;
  validateProgressSchema(raw, errors);
  if (errors.length > before) return null;
  const obj = raw as Record<string, unknown>;
  const destroyed = obj.destroyed as Record<string, unknown>;
  const progress: SaveProgressV1 = {
    phase: obj.phase as MissionState,
    destroyed: {
      pillars: [...(destroyed.pillars as string[])],
      flaks: [...(destroyed.flaks as string[])],
      train: [...(destroyed.train as string[])],
      trucks: [...(destroyed.trucks as string[])],
      fighter: destroyed.fighter as boolean,
    },
  };
  if (hasOwn(obj, 'train_started')) progress.train_started = obj.train_started as boolean;
  if (hasOwn(obj, 'trucks_started')) progress.trucks_started = obj.trucks_started as boolean;
  return progress;
}

export function cloneProgress(progress: SaveProgressV1): SaveProgressV1 {
  const out: SaveProgressV1 = {
    phase: progress.phase,
    destroyed: {
      pillars: [...progress.destroyed.pillars],
      flaks: [...progress.destroyed.flaks],
      train: [...progress.destroyed.train],
      trucks: [...progress.destroyed.trucks],
      fighter: progress.destroyed.fighter,
    },
  };
  if (progress.train_started !== undefined) out.train_started = progress.train_started;
  if (progress.trucks_started !== undefined) out.trucks_started = progress.trucks_started;
  return out;
}

/** Structural validation only (mirrors save_schema.gd validate()); disabled checkpoints stay writable. */
export function validateSaveSchema(data: unknown): string[] {
  const errors: string[] = [];
  if (!isPlainObject(data)) {
    errors.push('raiz: objeto esperado');
    return errors;
  }
  if (data.version !== SAVE_VERSION || !isInt(data.version)) errors.push('version: esperado 1');
  if (!isNonEmptyString(data.mission_id)) errors.push('mission_id: string não vazia esperada');
  if (!isNonEmptyString(data.checkpoint_id)) errors.push('checkpoint_id: string não vazia esperada');
  nonNegIntField(data, 'state', errors);
  nonNegIntField(data, 'deaths_at_checkpoint', errors);
  nonNegIntField(data, 'saved_at', errors);

  const player = data.player;
  if (!isPlainObject(player)) {
    errors.push('player: objeto esperado');
  } else {
    const pos = player.position;
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(isFiniteNumber)) {
      errors.push('player.position: [x, y, z] esperado');
    }
    const rot = player.rotation;
    if (!Array.isArray(rot) || rot.length !== 3 || !rot.every(isFiniteNumber)) {
      errors.push('player.rotation: [x, y, z] esperado');
    }
    if (!isFiniteNumber(player.speed)) errors.push('player.speed: número esperado');
    if (!isFiniteNumber(player.health)) errors.push('player.health: número esperado');
  }

  const objectives = data.objectives;
  if (!isPlainObject(objectives)) {
    errors.push('objectives: objeto esperado');
  } else {
    if (!isPlainObject(objectives.progress)) {
      errors.push('objectives.progress: objeto esperado');
    } else {
      for (const key of Object.keys(objectives.progress)) {
        if (!isFiniteNumber(objectives.progress[key])) {
          errors.push(`objectives.progress.${key}: número esperado`);
        }
      }
    }
    if (!Array.isArray(objectives.completed) || !objectives.completed.every((v) => typeof v === 'string')) {
      errors.push('objectives.completed: string[] esperado');
    }
  }

  const campaign = data.campaign;
  if (!isPlainObject(campaign)) {
    errors.push('campaign: objeto esperado');
  } else {
    if (!isInt(campaign.mission_index)) errors.push('campaign.mission_index: inteiro esperado');
    if (!isInt(campaign.pilot_index)) errors.push('campaign.pilot_index: inteiro esperado');
    if (!isInt(campaign.score)) errors.push('campaign.score: inteiro esperado');
    if (!Array.isArray(campaign.dead_pilots) || !campaign.dead_pilots.every((v) => typeof v === 'string')) {
      errors.push('campaign.dead_pilots: string[] esperado');
    }
    if (hasOwn(campaign, 'pilots_lost_this_mission')) {
      const pl = campaign.pilots_lost_this_mission;
      if (!isInt(pl) || pl < 0) errors.push('campaign.pilots_lost_this_mission: inteiro >= 0 esperado');
    }
    if (hasOwn(campaign, 'completed') && typeof campaign.completed !== 'boolean') {
      errors.push('campaign.completed: booleano esperado');
    }
  }

  if (!isPlainObject(data.flags)) errors.push('flags: objeto esperado');
  else if (typeof data.checkpoint_id === 'string' && !validSegundaCheckpointFlags(data.checkpoint_id, data.flags.segunda_retry)) {
    errors.push(data.checkpoint_id === 'segunda_final' ? 'checkpoint de pouso inválido' : 'checkpoint de reaproximação inválido');
  }
  if (hasOwn(data, 'progress')) validateProgressSchema(data.progress, errors);
  return errors;
}

/** Strict integer normalization: rejects fractional/string/boolean numbers instead of coercing. */
export function normalizeSave(data: unknown): SaveValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(data)) return { ok: false, snapshot: null, errors: ['raiz: objeto esperado'] };

  const intField = (obj: Record<string, unknown>, key: string, nonNeg: boolean): number | null => {
    const value = obj[key];
    if (!isInt(value)) {
      errors.push(`${key}: inteiro esperado`);
      return null;
    }
    if (nonNeg && value < 0) {
      errors.push(`${key}: inteiro >= 0 esperado`);
      return null;
    }
    return value;
  };

  const version = data.version === SAVE_VERSION ? SAVE_VERSION : null;
  if (version === null) errors.push('version: esperado 1');
  const missionId = isNonEmptyString(data.mission_id) ? data.mission_id.trim() : null;
  if (missionId === null) errors.push('mission_id: string não vazia esperada');
  const checkpointId = isNonEmptyString(data.checkpoint_id) ? data.checkpoint_id.trim() : null;
  if (checkpointId === null) errors.push('checkpoint_id: string não vazia esperada');
  const state = intField(data, 'state', true);
  const deaths = intField(data, 'deaths_at_checkpoint', true);
  const savedAt = intField(data, 'saved_at', false);

  let player: SavePlayerV1 | null = null;
  const rawPlayer = data.player;
  if (!isPlainObject(rawPlayer)) {
    errors.push('player: objeto esperado');
  } else {
    const rawPos = rawPlayer.position;
    const rawRot = rawPlayer.rotation;
    const posOk = Array.isArray(rawPos) && rawPos.length === 3 && rawPos.every(isFiniteNumber);
    const rotOk = Array.isArray(rawRot) && rawRot.length === 3 && rawRot.every(isFiniteNumber);
    const speed = isFiniteNumber(rawPlayer.speed) ? rawPlayer.speed : null;
    const health = isFiniteNumber(rawPlayer.health) ? rawPlayer.health : null;
    if (!posOk) errors.push('player.position: [x, y, z] esperado');
    if (!rotOk) errors.push('player.rotation: [x, y, z] esperado');
    if (speed === null) errors.push('player.speed: número esperado');
    if (health === null) errors.push('player.health: número esperado');
    if (posOk && rotOk && speed !== null && health !== null) {
      const p = rawPos as number[];
      const r = rawRot as number[];
      player = {
        position: [p[0]!, p[1]!, p[2]!],
        rotation: [r[0]!, r[1]!, r[2]!],
        speed,
        health,
      };
    }
  }

  let objectives: SaveObjectivesV1 | null = null;
  const rawObj = data.objectives;
  if (!isPlainObject(rawObj)) {
    errors.push('objectives: objeto esperado');
  } else {
    const rawProgress = rawObj.progress;
    const progress: Record<string, number> = {};
    let progressOk = isPlainObject(rawProgress);
    if (!progressOk) {
      errors.push('objectives.progress: objeto esperado');
    } else if (isPlainObject(rawProgress)) {
      for (const key of Object.keys(rawProgress)) {
        const value = rawProgress[key];
        if (!isInt(value) || value < 0) {
          errors.push(`objectives.progress.${key}: inteiro >= 0 esperado`);
          progressOk = false;
          continue;
        }
        Object.defineProperty(progress, key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    const rawCompleted = rawObj.completed;
    let completedOk = Array.isArray(rawCompleted) && rawCompleted.every((v) => typeof v === 'string');
    if (!completedOk) errors.push('objectives.completed: string[] esperado');
    if (progressOk && completedOk) {
      objectives = { progress, completed: [...(rawCompleted as string[])] };
    }
  }

  let campaign: SaveCampaignV1 | null = null;
  const rawCampaign = data.campaign;
  if (!isPlainObject(rawCampaign)) {
    errors.push('campaign: objeto esperado');
  } else {
    const missionIndex = intField(rawCampaign, 'mission_index', false);
    const pilotIndex = intField(rawCampaign, 'pilot_index', true);
    const score = intField(rawCampaign, 'score', false);
    const rawDead = rawCampaign.dead_pilots;
    const deadOk = Array.isArray(rawDead) && rawDead.every((v) => typeof v === 'string');
    if (!deadOk) errors.push('campaign.dead_pilots: string[] esperado');
    let pilotsLost: number | undefined;
    if (hasOwn(rawCampaign, 'pilots_lost_this_mission')) {
      const pl = rawCampaign.pilots_lost_this_mission;
      if (!isInt(pl) || pl < 0) errors.push('campaign.pilots_lost_this_mission: inteiro >= 0 esperado');
      else pilotsLost = pl;
    }
    let completed: boolean | undefined;
    if (hasOwn(rawCampaign, 'completed')) {
      if (typeof rawCampaign.completed !== 'boolean') {
        errors.push('campaign.completed: booleano esperado');
      } else {
        completed = rawCampaign.completed;
      }
    }
    if (
      missionIndex !== null &&
      pilotIndex !== null &&
      score !== null &&
      deadOk &&
      !errors.some((e) => e.startsWith('campaign.pilots') || e.startsWith('campaign.completed'))
    ) {
      campaign = {
        mission_index: missionIndex,
        pilot_index: pilotIndex,
        dead_pilots: [...(rawDead as string[])],
        score,
        ...(pilotsLost !== undefined ? { pilots_lost_this_mission: pilotsLost } : {}),
        ...(completed !== undefined ? { completed } : {}),
      };
    }
  }
  // Legacy v1 rule: a Piave save at index 1 without an explicit flag is a closed campaign.
  if (
    campaign &&
    campaign.completed === undefined &&
    missionId === MISSION_ID_PIAVE &&
    campaign.mission_index === PIAVE_COMPLETED_MISSION_INDEX
  ) {
    campaign.completed = true;
  }

  if (!isPlainObject(data.flags)) errors.push('flags: objeto esperado');

  let progress: SaveProgressV1 | null = null;
  if (hasOwn(data, 'progress')) {
    progress = normalizeProgress(data.progress, errors);
  }

  if (
    errors.length > 0 ||
    version === null ||
    missionId === null ||
    checkpointId === null ||
    state === null ||
    deaths === null ||
    savedAt === null ||
    player === null ||
    objectives === null ||
    campaign === null
  ) {
    return { ok: false, snapshot: null, errors };
  }

  const flags: Record<string, unknown> = {};
  if (isPlainObject(data.flags)) {
    for (const key of Object.keys(data.flags)) {
      Object.defineProperty(flags, key, {
        value: data.flags[key],
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }

  return {
    ok: true,
    snapshot: {
      version: SAVE_VERSION,
      mission_id: missionId,
      checkpoint_id: checkpointId,
      state,
      player,
      objectives,
      campaign,
      deaths_at_checkpoint: deaths,
      flags,
      saved_at: savedAt,
      ...(progress !== null ? { progress } : {}),
    },
    errors: [],
  };
}

/** Semantic rules from game_manager.gd load_save(): known mission, enabled checkpoint, live campaign. */
/**
 * campaign.mission_index mapping (save v1, backward compatible):
 * - Piave: 0 = active, 1 = completed and eligible for the December briefing.
 * - Other chapters use 0, including the December result checkpoint.
 * Legacy saves with mission_id 'piave' and mission_index 0 load exactly as before.
 */
export function validateSaveSemantics(snapshot: SaveSnapshotV1): string[] {
  const errors: string[] = [];
  const chapterId = isChapterId(snapshot.mission_id) ? snapshot.mission_id : null;
  if (chapterId === null || findMissionIndex(snapshot.mission_id) < 0) {
    errors.push(`mission_id desconhecida: ${snapshot.mission_id}`);
  }
  const completed = snapshot.campaign.completed === true;
  if (completed) {
    if (chapterId !== null && chapterId !== MISSION_ID_PIAVE) {
      errors.push('campanha concluída incompleta');
    } else if (snapshot.campaign.mission_index !== PIAVE_COMPLETED_MISSION_INDEX) {
      errors.push('campanha concluída incompleta');
    }
  } else if (snapshot.campaign.mission_index !== 0) {
    errors.push('campanha encerrada');
  }
  const def = resolveCheckpointDef(snapshot.checkpoint_id);
  if (!def) {
    errors.push(`checkpoint desconhecido: ${snapshot.checkpoint_id}`);
  } else {
    if (chapterId !== null && !checkpointBelongsToChapter(snapshot.checkpoint_id, chapterId)) {
      errors.push('checkpoint de outra missão');
    }
    if (!def.enabled) errors.push(`checkpoint desabilitado: ${snapshot.checkpoint_id}`);
    const legacyTerminalState = completed && stateFromIndex(snapshot.state) === 'DEBRIEFING';
    if (!legacyTerminalState && (snapshot.state !== def.stateIndex || stateFromIndex(snapshot.state) !== def.state)) {
      errors.push('state divergente do checkpoint');
    }
  }
  if (chapterId === MISSION_ID_SEGUNDA) {
    const isResult = snapshot.checkpoint_id === 'segunda_debrief';
    if (!validSegundaCheckpointFlags(snapshot.checkpoint_id, snapshot.flags.segunda_retry)) {
      errors.push(snapshot.checkpoint_id === 'segunda_final' ? 'checkpoint de pouso inválido' : 'checkpoint de reaproximação inválido');
    }
    const progress = snapshot.objectives.progress[SEGUNDA_EXIT_OBJECTIVE] ?? 0;
    const credited = snapshot.objectives.completed.includes(SEGUNDA_EXIT_OBJECTIVE);
    if (credited !== isResult || progress !== Number(isResult)) {
      errors.push('crédito de dezembro divergente do checkpoint');
    }
  }
  const maxDeaths = WORLD_CONFIG.mission.maxDeathsAtCheckpoint;
  if (snapshot.deaths_at_checkpoint < 0 || snapshot.deaths_at_checkpoint >= maxDeaths) {
    errors.push('deaths_at_checkpoint fora do intervalo');
  }
  const totalPilots = WORLD_CONFIG.mission.totalPilots;
  if (snapshot.campaign.pilot_index < 0 || snapshot.campaign.pilot_index >= totalPilots) {
    errors.push('pilotos esgotados');
  }
  if (snapshot.campaign.dead_pilots.length > totalPilots) errors.push('dead_pilots excede o efetivo');
  if (snapshot.player.health < 0) errors.push('player.health negativo');
  if (snapshot.player.speed < 0) errors.push('player.speed negativo');
  for (const key of Object.keys(snapshot.objectives.progress)) {
    const value = snapshot.objectives.progress[key];
    if (!isInt(value) || (value as number) < 0) errors.push(`objectives.progress.${key}: inteiro >= 0 esperado`);
  }
  return errors;
}

export function validateAndNormalize(raw: unknown): SaveValidationResult {
  const normalized = normalizeSave(raw);
  if (!normalized.ok || normalized.snapshot === null) return normalized;
  const semanticErrors = validateSaveSemantics(normalized.snapshot);
  if (semanticErrors.length > 0) {
    return { ok: false, snapshot: null, errors: semanticErrors };
  }
  return normalized;
}

export function snapshotStateKey(snapshot: SaveSnapshotV1): MissionState | null {
  return stateFromIndex(snapshot.state);
}
