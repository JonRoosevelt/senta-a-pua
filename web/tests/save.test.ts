import { describe, expect, it } from 'vitest';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import {
  applySave,
  buildSnapshot,
  checkpointDeath,
  clearPendingCheckpoint,
  cloneSnapshot,
  completeMission,
  consumePendingCheckpoint,
  getCurrentPilot,
  getRemainingPilots,
  initObjectives,
  isCampaignOver,
  persistDeathState,
  persistMissionComplete,
  prepareDeathSnapshot,
  refreshSaveRuntime,
  reportObjective,
  restoreObjectives,
  saveCheckpoint,
  startCampaign,
  startMission,
  startNewGame,
} from '../src/mission/campaign.ts';
import { CheckpointRegistry } from '../src/mission/checkpoints.ts';
import { STATE_LABELS } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import {
  SAVE_VERSION,
  validateSaveSchema,
  validateAndNormalize,
  type SaveSnapshotV1,
} from '../src/save/saveSchema.ts';
import { MemoryStorage, type StorageAdapter } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;

function makeSnapshot(overrides: Partial<SaveSnapshotV1> = {}): SaveSnapshotV1 {
  return {
    version: 1,
    mission_id: 'piave',
    checkpoint_id: 'navigate',
    state: 2,
    player: { position: [0, 100, 2500], rotation: [0, 180, 0], speed: 60, health: 100 },
    objectives: { progress: { pillar_1: 0 }, completed: [] },
    campaign: { mission_index: 0, pilot_index: 0, dead_pilots: [], score: 0, pilots_lost_this_mission: 0 },
    deaths_at_checkpoint: 0,
    flags: {},
    saved_at: FIXED_NOW,
    ...overrides,
  };
}

function makeManager(storage: StorageAdapter = new MemoryStorage(), key?: string): SaveManager {
  return new SaveManager(storage, { now: () => FIXED_NOW, ...(key ? { key } : {}) });
}

interface FaultPlan {
  failSetOnCall?: number;
  failGetOnCall?: number;
  corruptTmpReadBack?: boolean;
  badJsonTmpReadBack?: boolean;
  failMainSet?: boolean;
  readOnly?: boolean;
}

class FaultyStorage implements StorageAdapter {
  readonly kind = 'localStorage' as const;
  readonly inner = new MemoryStorage();
  private setCalls = 0;
  private getCalls = 0;
  faults: FaultPlan = {};

  getItem(key: string): string | null {
    this.getCalls += 1;
    if (this.faults.failGetOnCall === this.getCalls) throw new Error('get failure');
    const value = this.inner.getItem(key);
    if (value !== null && key.endsWith('.tmp') && this.faults.corruptTmpReadBack) {
      return value.replace('"navigate"', '"form_up"');
    }
    if (value !== null && key.endsWith('.tmp') && this.faults.badJsonTmpReadBack) {
      return value.slice(0, 10);
    }
    return value;
  }

  setItem(key: string, value: string): void {
    this.setCalls += 1;
    if (this.faults.readOnly) throw new Error('quota');
    if (this.faults.failSetOnCall === this.setCalls) throw new Error('set failure');
    if (this.faults.failMainSet && !key.endsWith('.tmp')) throw new Error('main set failure');
    this.inner.setItem(key, value);
  }

  removeItem(key: string): void {
    this.inner.removeItem(key);
  }

  keys(): string[] {
    return this.inner.keys();
  }
}

describe('SaveManager v1 atomic write & load', () => {
  it('round-trips a valid snapshot: tmp key cleared, integers preserved, status valid', () => {
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    expect(mgr.key).toBe('senta_a_pua_save.v1');
    expect(mgr.tmpKey).toBe('senta_a_pua_save.v1.tmp');

    const snapshot = makeSnapshot({ deaths_at_checkpoint: 2, saved_at: FIXED_NOW });
    expect(mgr.saveSnapshot(snapshot)).toBe(true);
    expect(storage.getItem('senta_a_pua_save.v1')).not.toBeNull();
    expect(storage.getItem('senta_a_pua_save.v1.tmp')).toBeNull();
    expect(mgr.saveFileExists()).toBe(true);
    expect(mgr.hasSave()).toBe(true);
    expect(mgr.getLastCheckpoint()).toBe('navigate');

    const loaded = mgr.loadSave();
    expect(loaded).toEqual(snapshot);
    expect(Number.isInteger(loaded!.version)).toBe(true);
    expect(Number.isInteger(loaded!.state)).toBe(true);
    expect(Number.isInteger(loaded!.deaths_at_checkpoint)).toBe(true);
    expect(Number.isInteger(loaded!.saved_at)).toBe(true);
    expect(Number.isInteger(loaded!.campaign.mission_index)).toBe(true);
    expect(Number.isInteger(loaded!.campaign.pilot_index)).toBe(true);
    expect(Number.isInteger(loaded!.campaign.score)).toBe(true);

    const raw = JSON.parse(storage.getItem('senta_a_pua_save.v1')!);
    expect(raw.state).toBe(2);
    expect(raw.version).toBe(SAVE_VERSION);

    const status = mgr.readStatus();
    expect(status).toMatchObject({
      status: 'valid',
      fileExists: true,
      lastCheckpointId: 'navigate',
      lastCheckpointState: 'NAVIGATE',
      savedAt: FIXED_NOW,
      schemaVersion: 1,
    });
  });

  it('validates structural schema and rejects bad snapshots without touching storage', () => {
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    const bad: unknown[] = [
      null,
      [],
      'save',
      42,
      {},
      { ...makeSnapshot(), version: 2 },
      { ...makeSnapshot(), version: 99 },
      { ...makeSnapshot(), version: 1.5 },
      { ...makeSnapshot(), mission_id: '' },
      { ...makeSnapshot(), mission_id: '   ' },
      { ...makeSnapshot(), checkpoint_id: '' },
      { ...makeSnapshot(), state: -1 },
      { ...makeSnapshot(), state: 1.9 },
      { ...makeSnapshot(), state: 'NAVIGATE' },
      { ...makeSnapshot(), player: null },
      { ...makeSnapshot(), player: { position: [0, 0], rotation: [0, 0, 0], speed: 0, health: 100 } },
      { ...makeSnapshot(), player: { position: [0, 'x', 0], rotation: [0, 0, 0], speed: 0, health: 100 } },
      { ...makeSnapshot(), player: { position: [0, 0, 0], rotation: [0, 0], speed: 0, health: 100 } },
      { ...makeSnapshot(), player: { position: [0, 0, 0], rotation: [0, 0, 0], speed: 'fast', health: 100 } },
      { ...makeSnapshot(), player: { position: [0, 0, 0], rotation: [0, 0, 0], speed: 0, health: null } },
      { ...makeSnapshot(), objectives: { progress: { pillar_1: '1' }, completed: [] } },
      { ...makeSnapshot(), objectives: { progress: {}, completed: [1] } },
      { ...makeSnapshot(), objectives: { progress: [], completed: [] } },
      { ...makeSnapshot(), campaign: { ...makeSnapshot().campaign, mission_index: 0.5 } },
      { ...makeSnapshot(), campaign: { ...makeSnapshot().campaign, dead_pilots: 'none' } },
      { ...makeSnapshot(), campaign: { ...makeSnapshot().campaign, pilots_lost_this_mission: -1 } },
      { ...makeSnapshot(), deaths_at_checkpoint: -1 },
      { ...makeSnapshot(), deaths_at_checkpoint: 1.5 },
      { ...makeSnapshot(), flags: [] },
      { ...makeSnapshot(), saved_at: 'now' },
      { ...makeSnapshot(), saved_at: 1.2 },
    ];
    for (const candidate of bad) {
      expect(validateSaveSchema(candidate).length).toBeGreaterThan(0);
      expect(mgr.saveSnapshot(candidate)).toBe(false);
    }
    expect(storage.keys()).toEqual([]);
    expect(mgr.saveFileExists()).toBe(false);
    expect(mgr.hasSave()).toBe(false);
    expect(mgr.readStatus().status).toBe('none');
  });

  it('structural save accepts a disabled checkpoint (semantic load rejects it)', () => {
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    const disabled = makeSnapshot({ checkpoint_id: 'attack_target', state: 6 });
    expect(validateSaveSchema(disabled)).toEqual([]);
    expect(mgr.saveSnapshot(disabled)).toBe(true);
    expect(mgr.loadSave()).toBeNull();
    expect(mgr.hasSave()).toBe(false);
    expect(mgr.readStatus().status).toBe('invalid');
  });

  it('atomic write: tmp-key failure preserves previous save and cleans up', () => {
    const storage = new FaultyStorage();
    const mgr = makeManager(storage);
    const first = makeSnapshot({ checkpoint_id: 'form_up', state: 1 });
    expect(mgr.saveSnapshot(first)).toBe(true);
    const before = storage.inner.dump();

    // Calls so far: 1 = tmp, 2 = main (first save). Next tmp write is call 3.
    storage.faults = { failSetOnCall: 3 };
    expect(mgr.saveSnapshot(makeSnapshot({ checkpoint_id: 'target_run', state: 3 }))).toBe(false);
    expect(storage.inner.dump()).toEqual(before);
    expect(storage.inner.getItem(mgr.tmpKey)).toBeNull();
  });

  it('atomic write: main-key failure rolls back and removes tmp', () => {
    const storage = new FaultyStorage();
    const mgr = makeManager(storage);
    expect(mgr.saveSnapshot(makeSnapshot({ checkpoint_id: 'form_up', state: 1 }))).toBe(true);
    const before = storage.inner.dump();
    storage.faults = { failMainSet: true };
    expect(mgr.saveSnapshot(makeSnapshot({ checkpoint_id: 'navigate', state: 2 }))).toBe(false);
    expect(storage.inner.dump()).toEqual(before);
    expect(storage.inner.getItem(mgr.tmpKey)).toBeNull();
  });

  it('atomic write: corrupted or unparsable read-back is rejected before swap', () => {
    const storage = new FaultyStorage();
    const mgr = makeManager(storage);
    expect(mgr.saveSnapshot(makeSnapshot({ checkpoint_id: 'form_up', state: 1 }))).toBe(true);
    const before = storage.inner.dump();

    storage.faults = { corruptTmpReadBack: true };
    expect(mgr.saveSnapshot(makeSnapshot({ checkpoint_id: 'navigate', state: 2 }))).toBe(false);
    expect(storage.inner.dump()).toEqual(before);

    storage.faults = { badJsonTmpReadBack: true };
    expect(mgr.saveSnapshot(makeSnapshot({ checkpoint_id: 'navigate', state: 2 }))).toBe(false);
    expect(storage.inner.dump()).toEqual(before);
    expect(storage.inner.getItem(mgr.tmpKey)).toBeNull();
  });

  it('deleteSave removes both main and tmp keys; idempotent', () => {
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    storage.setItem(mgr.tmpKey, 'junk');
    expect(mgr.saveSnapshot(makeSnapshot())).toBe(true);
    expect(storage.keys().length).toBe(1);
    mgr.deleteSave();
    expect(storage.getItem(mgr.key)).toBeNull();
    expect(storage.getItem(mgr.tmpKey)).toBeNull();
    mgr.deleteSave();
    expect(mgr.loadSave()).toBeNull();
  });

  it('corrupt JSON and malformed files return null, keep the file, report invalid', () => {
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    const corruptPayloads = [
      '{not json',
      '',
      '   ',
      'null',
      '[]',
      '"just a string"',
      '123',
      '{"version":1}',
    ];
    for (const payload of corruptPayloads) {
      storage.setItem(mgr.key, payload);
      expect(mgr.loadSave()).toBeNull();
      expect(mgr.hasSave()).toBe(false);
      expect(mgr.saveFileExists()).toBe(true);
      expect(mgr.getLastCheckpoint()).toBe('');
      const status = mgr.readStatus();
      expect(status.status).toBe('invalid');
      expect(status.fileExists).toBe(true);
    }
  });

  it('oversized files are rejected without throwing', () => {
    const storage = new MemoryStorage();
    const mgr = makeManager(storage, undefined);
    storage.setItem(mgr.key, 'x'.repeat(5_000_000));
    expect(mgr.loadSave()).toBeNull();
    expect(mgr.readStatus().status).toBe('invalid');
  });

  it('semantic validation rejects every load_save rule violation', () => {
    const base = makeSnapshot();
    const cases: SaveSnapshotV1[] = [
      { ...base, mission_id: 'outra_missao' },
      { ...base, checkpoint_id: 'nao_existe' },
      { ...base, checkpoint_id: 'target_run', state: 2 },
      { ...base, checkpoint_id: 'navigate', state: 3 },
      { ...base, deaths_at_checkpoint: 3 },
      { ...base, deaths_at_checkpoint: 9 },
      { ...base, campaign: { ...base.campaign, pilot_index: 6 } },
      { ...base, campaign: { ...base.campaign, pilot_index: 7 } },
      { ...base, campaign: { ...base.campaign, mission_index: 2 } },
      { ...base, campaign: { ...base.campaign, dead_pilots: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] } },
      { ...base, player: { ...base.player, health: -1 } },
      { ...base, player: { ...base.player, speed: -0.1 } },
      { ...base, objectives: { progress: { pillar_1: -1 }, completed: [] } },
      { ...base, objectives: { progress: { pillar_1: 0.5 }, completed: [] } },
      { ...base, checkpoint_id: 'target_identified', state: 5 },
      { ...base, checkpoint_id: 'attack_target', state: 6 },
      { ...base, checkpoint_id: 'egress', state: 7 },
      { ...base, checkpoint_id: 'return_to_base', state: 8 },
      { ...base, checkpoint_id: 'debriefing', state: 9 },
    ];
    for (const snapshot of cases) {
      const storage = new MemoryStorage();
      const mgr = makeManager(storage);
      expect(validateSaveSchema(snapshot)).toEqual([]);
      expect(mgr.saveSnapshot(snapshot)).toBe(true);
      expect(mgr.loadSave()).toBeNull();
      expect(mgr.hasSave()).toBe(false);
    }
  });

  it('accepts exact-integer floats and rejects fractional/string ints from raw JSON', () => {
    const raw = JSON.stringify(makeSnapshot());
    const withFloats = raw.replace('"state":2', '"state":2.0').replace('"saved_at":1700000000', '"saved_at":1700000000.0');
    const parsed = JSON.parse(withFloats);
    expect(validateAndNormalize(parsed).ok).toBe(true);
    const fractional = raw.replace('"state":2', '"state":2.5');
    expect(validateAndNormalize(JSON.parse(fractional)).ok).toBe(false);
    const stringState = raw.replace('"state":2', '"state":"2"');
    expect(validateAndNormalize(JSON.parse(stringState)).ok).toBe(false);
  });

  it('progress keys are copied as own properties without prototype pollution', () => {
    const makeRaw = (progressJson: string): string =>
      '{"version":1,"mission_id":"piave","checkpoint_id":"navigate","state":2,' +
      '"player":{"position":[0,100,2500],"rotation":[0,180,0],"speed":60,"health":100},' +
      `"objectives":{"progress":${progressJson},"completed":[]},` +
      '"campaign":{"mission_index":0,"pilot_index":0,"dead_pilots":[],"score":0},' +
      '"deaths_at_checkpoint":0,"flags":{},"saved_at":1700000000}';

    // Non-numeric __proto__ payload is rejected as a non-integer progress value, without polluting.
    const rejected = validateAndNormalize(JSON.parse(makeRaw('{"pillar_1":0,"__proto__":{"polluted":true}}')));
    expect(rejected.ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // Numeric __proto__ stays an own data property on the copied progress map.
    const accepted = validateAndNormalize(JSON.parse(makeRaw('{"pillar_1":0,"__proto__":0}')));
    expect(accepted.ok).toBe(true);
    const progress = accepted.snapshot!.objectives.progress;
    expect(Object.getPrototypeOf(progress)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(progress, '__proto__')).toBe(true);
    expect(progress['pillar_1']).toBe(0);
  });

  it('localStorage failure during read returns no save instead of throwing', () => {
    const storage = new FaultyStorage();
    const mgr = makeManager(storage);
    storage.faults = { failGetOnCall: 1 };
    expect(mgr.loadSave()).toBeNull();
    expect(mgr.saveFileExists()).toBe(false);
    storage.faults = { readOnly: true };
    expect(mgr.saveSnapshot(makeSnapshot())).toBe(false);
  });
});

describe('Checkpoint registry parity (Appendix A)', () => {
  it('exposes 4 enabled checkpoints in registry order and 4 disabled ones', () => {
    const enabled = CheckpointRegistry.getEnabled();
    expect(enabled.map((d) => d.id)).toEqual(['takeoff', 'form_up', 'navigate', 'target_run']);
    expect(enabled.map((d) => d.displayName)).toEqual(['Decolagem', 'Formação', 'Navegação', 'Corrida ao Alvo']);
    expect(enabled.map((d) => d.state)).toEqual(['TAKEOFF', 'FORM_UP', 'NAVIGATE', 'TARGET_RUN']);
    expect(enabled.map((d) => d.stateIndex)).toEqual([0, 1, 2, 3]);
    expect(enabled.every((d) => d.enabled && d.savable)).toBe(true);

    const all = CheckpointRegistry.getAll();
    expect(all).toHaveLength(8);
    const disabled = all.filter((d) => !d.enabled);
    expect(disabled.map((d) => d.id)).toEqual([
      'target_identified',
      'attack_target',
      'egress',
      'return_to_base',
    ]);
    expect(disabled.map((d) => d.stateIndex)).toEqual([5, 6, 7, 8]);
    for (const d of disabled) {
      expect(CheckpointRegistry.isEnabled(d.id)).toBe(false);
      expect(CheckpointRegistry.getEnabled().some((e) => e.id === d.id)).toBe(false);
    }
    expect(CheckpointRegistry.has('debriefing')).toBe(false);
    expect(CheckpointRegistry.getById('debriefing')).toBeNull();
    expect(CheckpointRegistry.getAutosaveIds()).toEqual(['takeoff', 'form_up', 'navigate', 'target_run']);
    for (const d of all) {
      expect(d.restoreFlags).toEqual({ objectives: true, campaign: true });
      expect(CheckpointRegistry.getStateDisplayName(d.state)).toBe(STATE_LABELS[d.state]);
    }
  });

  it('matches Appendix A spawn data and returns defensive copies', () => {
    expect(CheckpointRegistry.getById('takeoff')).toMatchObject({
      spawnPosition: { x: 0, y: 1.6, z: -690 },
      spawnRotationDeg: { x: 0, y: 180, z: 0 },
      spawnSpeed: 0,
      spawnAirborne: false,
    });
    expect(CheckpointRegistry.getById('form_up')).toMatchObject({
      spawnPosition: { x: 0, y: 100, z: 600 },
      spawnSpeed: 60,
      spawnAirborne: true,
    });
    expect(CheckpointRegistry.getById('navigate')).toMatchObject({
      spawnPosition: { x: 0, y: 100, z: 1150 },
      spawnRotationDeg: { x: 0, y: 180, z: 0 },
      spawnSpeed: 60,
    });
    const targetRunDef = CheckpointRegistry.getById('target_run')!;
    expect(targetRunDef).toMatchObject({
      spawnPosition: { x: 80, y: 100, z: 1600 },
      spawnRotationDeg: { x: 0, y: 180, z: 0 },
      spawnSpeed: 60,
      spawnAirborne: true,
    });
    // Spawn faces +Z (yaw 180) toward the bridge (80, 2450), 850 m south, outside the 750 m suppress gate.
    expect(targetRunDef.spawnPosition.x).toBe(80);
    expect(2450 - targetRunDef.spawnPosition.z).toBe(850);
    expect(Math.abs(targetRunDef.spawnRotationDeg.y)).toBe(180);
    expect(CheckpointRegistry.getById('egress')).toMatchObject({
      spawnPosition: { x: 80, y: 145, z: 2050 },
      spawnRotationDeg: { x: 0, y: 0, z: 0 },
    });
    expect(CheckpointRegistry.getById('return_to_base')).toMatchObject({
      spawnPosition: { x: 0, y: 100, z: 1500 },
      spawnRotationDeg: { x: 0, y: 0, z: 0 },
    });
    const copy = CheckpointRegistry.getById('navigate')!;
    copy.spawnPosition.x = 999;
    copy.displayName = 'hack';
    expect(CheckpointRegistry.getById('navigate')!.spawnPosition.x).toBe(0);
    expect(CheckpointRegistry.getById('navigate')!.displayName).toBe('Navegação');
    expect(CheckpointRegistry.getEnabledByState('FORM_UP')?.id).toBe('form_up');
    expect(CheckpointRegistry.getEnabledByState('ATTACK_TARGET')).toBeNull();
  });
});

describe('Campaign, 3-death pilot loss & save semantics', () => {
  function stateWithManager(storage = new MemoryStorage()): { state: GameState; mgr: SaveManager; storage: MemoryStorage } {
    const state = createInitialGameState();
    const mgr = makeManager(storage);
    return { state, mgr, storage };
  }

  it('pilot roster order matches game_manager.gd and three deaths lose a named pilot', () => {
    const { state } = stateWithManager();
    expect(getCurrentPilot(state)).toBe('Ten. Rui Moreira Lima');
    expect(getRemainingPilots(state)).toBe(6);
    expect(checkpointDeath(state)).toBe(false);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(checkpointDeath(state)).toBe(false);
    expect(state.mission.deathsAtCheckpoint).toBe(2);
    expect(checkpointDeath(state)).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.deadPilots).toEqual(['Ten. Rui Moreira Lima']);
    expect(state.mission.pilotIndex).toBe(1);
    expect(state.mission.pilotsLostThisMission).toBe(1);
    expect(state.mission.pilotsRemaining).toBe(5);
    expect(getCurrentPilot(state)).toBe('Cap. Joel Miranda');
    expect(isCampaignOver(state)).toBe(false);
  });

  it('losing all 6 pilots ends the campaign in roster order', () => {
    const { state } = stateWithManager();
    const names: string[] = [];
    for (let pilot = 0; pilot < 6; pilot += 1) {
      names.push(getCurrentPilot(state));
      checkpointDeath(state);
      checkpointDeath(state);
      expect(checkpointDeath(state)).toBe(true);
    }
    expect(names).toEqual([
      'Ten. Rui Moreira Lima',
      'Cap. Joel Miranda',
      'Ten. Alberto Torres',
      'Ten. Danilo Moura',
      'Cap. Newton Lagares',
      'Ten. Josino Maia',
    ]);
    expect(state.mission.deadPilots).toEqual(names);
    expect(state.mission.pilotIndex).toBe(6);
    expect(state.mission.pilotsRemaining).toBe(0);
    expect(isCampaignOver(state)).toBe(true);
    expect(getCurrentPilot(state)).toBe('Piloto Substituto');
  });

  it('saveCheckpoint autosaves only when campaignStarted and resets deaths to 0', () => {
    const { state, mgr, storage } = stateWithManager();
    // F6/direct run: campaignStarted false → never writes.
    state.mission.deathsAtCheckpoint = 2;
    expect(saveCheckpoint(state, mgr, 'form_up')).toBe(false);
    expect(storage.keys()).toEqual([]);
    expect(state.mission.deathsAtCheckpoint).toBe(2);

    startCampaign(state);
    initObjectives(state);
    state.mission.state = 'NAVIGATE';
    state.player.pos.x = 12;
    state.mission.deathsAtCheckpoint = 2;
    state.mission.deathsTotal = 2;
    state.mission.pilotIndex = 1;
    state.mission.deadPilots = ['Ten. Rui Moreira Lima'];
    state.mission.pilotsLostThisMission = 1;
    state.mission.score = 3;
    expect(saveCheckpoint(state, mgr, 'navigate')).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.save.lastWriteOk).toBe(true);
    expect(state.save.writeCount).toBe(1);
    expect(state.save.continueVisible).toBe(true);
    expect(state.save.lastCheckpointId).toBe('navigate');
    expect(state.save.lastCheckpointState).toBe('NAVIGATE');
    expect(state.save.invalidSaveNotice).toBe(false);
    const saved = mgr.loadSave()!;
    expect(saved.checkpoint_id).toBe('navigate');
    expect(saved.state).toBe(2);
    expect(saved.deaths_at_checkpoint).toBe(0);
    expect(saved.saved_at).toBe(FIXED_NOW);
    expect(saved.campaign).toMatchObject({
      pilot_index: 1,
      dead_pilots: ['Ten. Rui Moreira Lima'],
      pilots_lost_this_mission: 1,
      score: 3,
    });
    expect(saved.player.position[0]).toBe(12);
    expect(saved.objectives.progress).toEqual({ pillar_1: 0 });

    // Disabled checkpoints are rejected and write nothing.
    const writeCountBefore = state.save.writeCount;
    expect(saveCheckpoint(state, mgr, 'attack_target')).toBe(false);
    expect(saveCheckpoint(state, mgr, 'unknown')).toBe(false);
    expect(state.save.writeCount).toBe(writeCountBefore);
  });

  it('persistDeathState updates only campaign/deaths/saved_at in the existing snapshot', () => {
    const { state, mgr } = stateWithManager();
    startCampaign(state);
    state.mission.state = 'NAVIGATE';
    state.player.health = 42;
    state.mission.objectives = { progress: { pillar_1: 1 }, completed: ['pillar_1'] };
    state.mission.deathsAtCheckpoint = 1;
    saveCheckpoint(state, mgr, 'navigate').valueOf();
    // saveCheckpoint resets deaths to 0; simulate one non-fatal crash then persistence.
    state.mission.deathsAtCheckpoint = 1;
    const before = mgr.loadSave()!;
    expect(persistDeathState(state, mgr)).toBe(true);
    const after = mgr.loadSave()!;
    expect(after.checkpoint_id).toBe(before.checkpoint_id);
    expect(after.state).toBe(before.state);
    expect(after.player).toEqual(before.player);
    expect(after.objectives).toEqual(before.objectives);
    expect(after.deaths_at_checkpoint).toBe(1);
    expect(after.campaign.pilot_index).toBe(0);
    expect(after.saved_at).toBe(FIXED_NOW);

    // Third death: pilot lost persisted.
    state.mission.deathsAtCheckpoint = 2;
    expect(checkpointDeath(state)).toBe(true);
    expect(persistDeathState(state, mgr)).toBe(true);
    const lost = mgr.loadSave()!;
    expect(lost.deaths_at_checkpoint).toBe(0);
    expect(lost.campaign.dead_pilots).toEqual(['Ten. Rui Moreira Lima']);
    expect(lost.campaign.pilot_index).toBe(1);
    expect(lost.campaign.pilots_lost_this_mission).toBe(1);
    // Checkpoint/player payload untouched.
    expect(lost.checkpoint_id).toBe('navigate');
    expect(lost.player.health).toBe(42);

    // Direct run never writes.
    state.mission.campaignStarted = false;
    expect(persistDeathState(state, mgr)).toBe(false);

    // No existing valid save → false.
    const fresh = stateWithManager();
    startCampaign(fresh.state);
    expect(persistDeathState(fresh.state, fresh.mgr)).toBe(false);
    expect(fresh.storage.keys()).toEqual([]);
  });

  it('6th pilot loss writes a closed-campaign snapshot: file kept, Continue hidden, loadSave null', () => {
    const { state, mgr, storage } = stateWithManager();
    startCampaign(state);
    state.mission.state = 'NAVIGATE';
    saveCheckpoint(state, mgr, 'navigate');
    state.mission.pilotIndex = 5;
    state.mission.deadPilots = ['a', 'b', 'c', 'd', 'e'];
    checkpointDeath(state);
    checkpointDeath(state);
    expect(checkpointDeath(state)).toBe(true);
    expect(isCampaignOver(state)).toBe(true);
    expect(persistDeathState(state, mgr)).toBe(true);
    expect(mgr.saveFileExists()).toBe(true);
    expect(storage.getItem(mgr.key)).not.toBeNull();
    expect(mgr.loadSave()).toBeNull();
    expect(mgr.hasSave()).toBe(false);
    refreshSaveRuntime(state, mgr);
    expect(state.save.status).toBe('invalid');
    expect(state.save.fileExists).toBe(true);
    expect(state.save.continueVisible).toBe(false);
    expect(state.save.invalidSaveNotice).toBe(true);
  });

  it('only New Game deletes the save; startCampaign/reorganize keeps the file', () => {
    const { state, mgr, storage } = stateWithManager();
    state.mission.pilotIndex = 6;
    state.mission.deadPilots = ['a', 'b', 'c', 'd', 'e', 'f'];
    startCampaign(state);
    state.mission.state = 'NAVIGATE';
    saveCheckpoint(state, mgr, 'navigate');
    // Close the campaign on disk.
    state.mission.pilotIndex = 5;
    checkpointDeath(state);
    checkpointDeath(state);
    checkpointDeath(state);
    persistDeathState(state, mgr);
    const bytes = storage.dump();
    expect(bytes[mgr.key]).toBeDefined();

    // Reorganize: campaign reset in memory, disk untouched.
    startCampaign(state);
    expect(state.mission.pilotIndex).toBe(0);
    expect(state.mission.deadPilots).toEqual([]);
    expect(state.mission.score).toBe(0);
    expect(state.mission.missionIndex).toBe(0);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.campaignStarted).toBe(true);
    expect(storage.dump()).toEqual(bytes);

    // Continue path (applySave) keeps the file.
    refreshSaveRuntime(state, mgr);
    expect(state.save.continueVisible).toBe(false);

    // New Game is the only place that deletes.
    startNewGame(state, mgr);
    expect(mgr.saveFileExists()).toBe(false);
    expect(mgr.getUnlockedChapters()).toEqual(['prologue', 'suffolk', 'piave']);
    expect(state.save.status).toBe('none');
    expect(state.save.continueVisible).toBe(false);
    expect(state.save.invalidSaveNotice).toBe(false);
  });

  it('applySave restores campaign, deaths, objectives and requests a one-shot pending restore', () => {
    const { state } = stateWithManager();
    const snapshot = makeSnapshot({
      checkpoint_id: 'navigate',
      state: 2,
      deaths_at_checkpoint: 2,
      objectives: { progress: { pillar_1: 1 }, completed: ['pillar_1'] },
      campaign: {
        mission_index: 0,
        pilot_index: 2,
        dead_pilots: ['Ten. Rui Moreira Lima', 'Cap. Joel Miranda'],
        score: 4,
        pilots_lost_this_mission: 1,
      },
    });
    expect(applySave(state, snapshot)).toBe(true);
    expect(state.mission.campaignStarted).toBe(true);
    expect(state.mission.pilotIndex).toBe(2);
    expect(state.mission.pilotsRemaining).toBe(4);
    expect(state.mission.deadPilots).toEqual(['Ten. Rui Moreira Lima', 'Cap. Joel Miranda']);
    expect(state.mission.pilotsLostThisMission).toBe(1);
    expect(state.mission.score).toBe(4);
    expect(state.mission.deathsAtCheckpoint).toBe(2);
    expect(state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    expect(state.mission.hasPendingRestore).toBe(true);
    expect(state.mission.pendingCheckpointId).toBe('navigate');

    // Defensive copies: mutating the source snapshot does not affect state.
    snapshot.player.position[0] = 999;
    snapshot.objectives.completed.push('x');
    const consumed = consumePendingCheckpoint(state)!;
    expect(consumed.checkpoint_id).toBe('navigate');
    expect(consumed.objectives.completed).toEqual(['pillar_1']);
    expect(state.mission.hasPendingRestore).toBe(false);
    expect(state.mission.pendingCheckpointId).toBe('');
    expect(consumePendingCheckpoint(state)).toBeNull();

    // Unknown mission or disabled/missing checkpoint rejected.
    expect(applySave(state, makeSnapshot({ mission_id: 'nope' }))).toBe(false);
    expect(applySave(state, makeSnapshot({ checkpoint_id: 'attack_target', state: 6 }))).toBe(false);
    expect(applySave(state, makeSnapshot({ checkpoint_id: 'missing' }))).toBe(false);

    // Missing pilots_lost_this_mission defaults to 0.
    expect(applySave(state, makeSnapshot())).toBe(true);
    expect(state.mission.pilotsLostThisMission).toBe(0);
    clearPendingCheckpoint(state);
    expect(state.mission.hasPendingRestore).toBe(false);
  });

  it('restoreObjectives never marks the mission complete and ignores invalid input', () => {
    const { state } = stateWithManager();
    initObjectives(state);
    expect(state.mission.objectives.progress).toEqual({ pillar_1: 0 });
    expect(state.mission.objectives.completed).toEqual([]);
    restoreObjectives(state, { progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    expect(state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    restoreObjectives(state, null);
    restoreObjectives(state, { progress: { pillar_1: -5 }, completed: [3 as unknown as string] });
    expect(state.mission.objectives).toEqual({ progress: {}, completed: [] });
  });

  it('reportObjective tracks pillar_1, completes once and adds score', () => {
    const { state } = stateWithManager();
    startCampaign(state);
    initObjectives(state);
    expect(reportObjective(state, 'other_type')).toBe(false);
    expect(reportObjective(state, 'bridge_pillar')).toBe(true);
    expect(state.mission.objectives.progress.pillar_1).toBe(1);
    expect(state.mission.objectives.completed).toEqual(['pillar_1']);
    expect(state.mission.score).toBe(1);
    expect(reportObjective(state, 'bridge_pillar')).toBe(false);
    expect(state.mission.score).toBe(1);
  });

  it('prepareDeathSnapshot restores full health without mutating the source', () => {
    const source = makeSnapshot({ player: { position: [1, 2, 3], rotation: [0, 180, 0], speed: 55, health: 17 } });
    const prepared = prepareDeathSnapshot(source);
    expect(prepared.player.health).toBe(100);
    expect(prepared.player.position).toEqual([1, 2, 3]);
    expect(prepared.player.speed).toBe(55);
    expect(source.player.health).toBe(17);
    prepared.campaign.dead_pilots.push('x');
    expect(source.campaign.dead_pilots).toEqual([]);
  });

  it('clean mission start resets deaths/objectives; pending start preserves them', () => {
    const { state } = stateWithManager();
    startCampaign(state);
    state.mission.deathsAtCheckpoint = 2;
    state.mission.pilotsLostThisMission = 1;
    state.mission.objectives = { progress: { pillar_1: 1 }, completed: ['pillar_1'] };
    startMission(state);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.pilotsLostThisMission).toBe(0);
    expect(state.mission.objectives).toEqual({ progress: { pillar_1: 0 }, completed: [] });
    expect(state.mission.pilotIndex).toBe(0);

    state.mission.deathsAtCheckpoint = 2;
    state.mission.objectives = { progress: { pillar_1: 1 }, completed: ['pillar_1'] };
    state.mission.pendingCheckpointId = 'navigate';
    state.mission.hasPendingRestore = true;
    startMission(state, { preserveObjectives: true });
    expect(state.mission.deathsAtCheckpoint).toBe(2);
    expect(state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
  });

  it('mission completion increments missionIndex and writes a valid completed Piave save eligible for the December briefing', () => {
    const { state, mgr, storage } = stateWithManager();
    startCampaign(state);
    state.mission.state = 'NAVIGATE';
    saveCheckpoint(state, mgr, 'navigate');
    state.mission.state = 'DEBRIEFING';
    completeMission(state);
    expect(state.mission.missionIndex).toBe(1);
    expect(persistMissionComplete(state, mgr)).toBe(true);
    expect(storage.getItem(mgr.key)).not.toBeNull();
    const loaded = mgr.loadSave();
    expect(loaded).not.toBeNull();
    expect(loaded!.campaign.completed).toBe(true);
    expect(loaded!.campaign.mission_index).toBe(1);
    expect(mgr.hasSave()).toBe(false);
    const status = mgr.readStatus();
    expect(status.status).toBe('valid');
    expect(status.completed).toBe(true);
    expect(status.canContinue).toBe(true);
    expect(status.isInvalid).toBe(false);
    refreshSaveRuntime(state, mgr);
    expect(state.save.status).toBe('valid');
    expect(state.save.continueVisible).toBe(true);
    expect(state.save.invalidSaveNotice).toBe(false);
    expect(state.save.completedNotice).toBe(false);
    expect(state.save.fileExists).toBe(true);
    // Direct run never writes terminal save.
    const direct = stateWithManager();
    direct.state.mission.campaignStarted = false;
    direct.state.mission.state = 'DEBRIEFING';
    completeMission(direct.state);
    expect(persistMissionComplete(direct.state, direct.mgr)).toBe(false);
    expect(direct.storage.keys()).toEqual([]);
  });

  it('buildSnapshot uses the checkpoint state index and integer fields', () => {
    const { state, mgr } = stateWithManager();
    startCampaign(state);
    const def = CheckpointRegistry.getById('target_run')!;
    state.mission.state = def.state;
    state.player.pos = { x: 1, y: 100, z: 3800 };
    state.player.health = 77;
    state.player.speed = 60;
    const snap = buildSnapshot(state, def, FIXED_NOW);
    expect(snap.version).toBe(1);
    expect(snap.mission_id).toBe('piave');
    expect(snap.checkpoint_id).toBe('target_run');
    expect(snap.state).toBe(3);
    expect(snap.player).toEqual({ position: [1, 100, 3800], rotation: [0, 180, 0], speed: 60, health: 77 });
    expect(snap.saved_at).toBe(FIXED_NOW);
    expect(validateSaveSchema(snap)).toEqual([]);
    expect(validateAndNormalize(snap).ok).toBe(true);
    // cloneSnapshot is a deep copy.
    const clone = cloneSnapshot(snap);
    clone.player.position[0] = 500;
    expect(snap.player.position[0]).toBe(1);
    // Manager can persist it directly.
    expect(mgr.saveSnapshot(snap)).toBe(true);
    expect(mgr.loadSave()!.checkpoint_id).toBe('target_run');
  });
});
