import * as fs from 'node:fs';
import { SPRINT2_RADIO_DURATIONS, SPRINT2_RADIO_MANIFEST } from '../src/audio/sprint2AudioManifest.ts';
import { PROLOGUE_RADIO_LINES } from '../src/mission/prologueConfig.ts';
import { describe, expect, it } from 'vitest';
import { createInitialGameState } from '../src/core/state.ts';
import {
  applySave,
  buildSnapshot,
  completeMission,
  initObjectives,
  persistChapterBoundary,
  saveCheckpoint,
  startCampaign,
  startNewGame,
} from '../src/mission/campaign.ts';
import {
  CAMPAIGN_ORDER,
  MISSION_ID_PIAVE,
  MISSION_ID_SEGUNDA,
  MISSION_ID_PROLOGUE,
  MISSION_ID_SUFFOLK,
  MISSIONS,
  PIAVE_COMPLETED_MISSION_INDEX,
  findMissionIndex,
  getMissionDefById,
  nextChapterId,
} from '../src/mission/catalog.ts';
import { getChapter, setChapter } from '../src/mission/chapter.ts';
import {
  chapterForCheckpointId,
  getChapterCheckpointById,
} from '../src/mission/chapterCheckpoints.ts';
import { CheckpointRegistry } from '../src/mission/checkpoints.ts';
import { resolveCheckpointDef } from '../src/mission/checkpointResolver.ts';
import { MISSION_STATE_ORDER, stateFromIndex, stateIndex } from '../src/mission/states.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import {
  SAVE_VERSION,
  validateAndNormalize,
  validateSaveSchema,
  validateSaveSemantics,
  type SaveSnapshotV1,
} from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';

const FIXED_NOW = 1_700_000_000;

function makeManager(storage = new MemoryStorage()): SaveManager {
  return new SaveManager(storage, { now: () => FIXED_NOW });
}

function piaveSnapshot(overrides: Partial<SaveSnapshotV1> = {}): SaveSnapshotV1 {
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

describe('Sprint 2 campaign catalog & order', () => {
  it('orders prologue, suffolk, piave, and segunda while keeping MISSION_ID_PIAVE and Piave metadata intact', () => {
    expect(CAMPAIGN_ORDER).toEqual([MISSION_ID_PROLOGUE, MISSION_ID_SUFFOLK, MISSION_ID_PIAVE, MISSION_ID_SEGUNDA]);
    expect(MISSIONS.map((m) => m.id)).toEqual([...CAMPAIGN_ORDER]);
    expect(MISSION_ID_PIAVE).toBe('piave');
    expect(findMissionIndex('prologue')).toBe(0);
    expect(findMissionIndex('suffolk')).toBe(1);
    expect(findMissionIndex('piave')).toBe(2);
    expect(nextChapterId('prologue')).toBe('suffolk');
    expect(nextChapterId('suffolk')).toBe('piave');
    expect(nextChapterId('piave')).toBe('segunda');
    expect(nextChapterId('segunda')).toBeNull();
    expect(getMissionDefById('piave')?.title).toBe('Missão 1: Batismo de Fogo');
    expect(getMissionDefById('piave')?.objectives.map((o) => o.id)).toEqual(['pillar_1']);
    expect(getMissionDefById('prologue')?.objectives.map((o) => o.id)).toEqual([
      'prologue_approach',
      'prologue_flak',
      'prologue_trucks',
      'prologue_hangar',
    ]);
    expect(getMissionDefById('suffolk')?.objectives.map((o) => o.id)).toContain('suffolk_rings');
    expect(getMissionDefById('nope')).toBeNull();
  });

  it('keeps legacy MISSION_STATE_ORDER indices 0..11 stable and appends chapter states after', () => {
    const legacy = [
      'TAKEOFF',
      'FORM_UP',
      'NAVIGATE',
      'TARGET_RUN',
      'TARGET_RUN_ANALYSIS',
      'TARGET_IDENTIFIED',
      'ATTACK_TARGET',
      'EGRESS',
      'RETURN_TO_BASE',
      'DEBRIEFING',
      'SUPPRESS_DEFENSES',
      'GERMAN_RESPONSE',
    ] as const;
    legacy.forEach((state, i) => expect(stateIndex(state)).toBe(i));
    expect(MISSION_STATE_ORDER.slice(12)).toEqual([
      'PROLOGUE_APPROACH',
      'PROLOGUE_SUPPRESS_FLAK',
      'PROLOGUE_DISABLE_SUPPORT',
      'PROLOGUE_HANGAR_ATTACK',
      'PROLOGUE_BLAST',
      'FLASHBACK_LIFE',
      'SUFFOLK_BRIEFING',
      'SUFFOLK_TAKEOFF',
      'SUFFOLK_WAYPOINTS',
      'SUFFOLK_GUNNERY',
      'SUFFOLK_DIVE_BOMB',
      'SUFFOLK_CLEARANCE',
      'SUFFOLK_DEBRIEF',
      'PIAVE_BRIEFING',
      'SEGUNDA_APPROACH',
      'SEGUNDA_RETRY',
      'SEGUNDA_TAKEOFF',
      'SEGUNDA_FINAL',
      'SUFFOLK_FINAL',
    ]);
    for (const state of MISSION_STATE_ORDER) {
      expect(stateFromIndex(stateIndex(state))).toBe(state);
    }
  });

  it('keeps the Piave CheckpointRegistry untouched and resolves chapter checkpoints separately', () => {
    expect(CheckpointRegistry.getEnabled().map((d) => d.id)).toEqual([
      'takeoff',
      'form_up',
      'navigate',
      'target_run',
    ]);
    expect(CheckpointRegistry.getById('prologue_approach')).toBeNull();
    expect(CheckpointRegistry.getById('suffolk_briefing')).toBeNull();
    const approach = resolveCheckpointDef('prologue_approach')!;
    expect(approach.state).toBe('PROLOGUE_APPROACH');
    expect(approach.enabled && approach.savable).toBe(true);
    expect(approach.stateIndex).toBe(stateIndex('PROLOGUE_APPROACH'));
    const briefing = resolveCheckpointDef('suffolk_briefing')!;
    expect(briefing.state).toBe('SUFFOLK_BRIEFING');
    expect(briefing.enabled && briefing.savable).toBe(true);
    expect(chapterForCheckpointId('prologue_approach')).toBe('prologue');
    expect(chapterForCheckpointId('suffolk_briefing')).toBe('suffolk');
    expect(chapterForCheckpointId('navigate')).toBeNull();
    expect(getChapterCheckpointById('missing')).toBeNull();
    expect(resolveCheckpointDef('navigate')?.id).toBe('navigate');
  });
});

describe('Sprint 2 save compatibility & chapter normalization', () => {
  it('keeps legacy Piave active saves (mission_index 0) valid and loadable exactly as before', () => {
    const snapshot = piaveSnapshot();
    expect(validateSaveSchema(snapshot)).toEqual([]);
    expect(validateSaveSemantics(snapshot)).toEqual([]);
    expect(validateAndNormalize(snapshot).ok).toBe(true);

    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    expect(mgr.saveSnapshot(snapshot)).toBe(true);
    const loaded = mgr.load()!;
    expect(loaded.mission_id).toBe('piave');
    expect(loaded.campaign.mission_index).toBe(0);
    expect(mgr.hasSave()).toBe(true);

    const state = createInitialGameState();
    expect(applySave(state, loaded)).toBe(true);
    expect(getChapter(state)).toBe('piave');
    expect(state.mission.missionIndex).toBe(0);
    expect(state.mission.pendingCheckpointId).toBe('navigate');
  });

  it('migrates legacy closed-campaign Piave saves (mission_index 1, no completed flag)', () => {
    const legacy = piaveSnapshot({
      checkpoint_id: 'target_run',
      state: 9,
      progress: {
        phase: 'DEBRIEFING',
        destroyed: { pillars: ['pillar_south', 'pillar_north'], flaks: [], train: [], trucks: [], fighter: false },
      },
      campaign: {
        mission_index: PIAVE_COMPLETED_MISSION_INDEX,
        pilot_index: 0,
        dead_pilots: [],
        score: 1,
        pilots_lost_this_mission: 0,
      },
    });
    const result = validateAndNormalize(legacy);
    expect(result.ok).toBe(true);
    expect(result.snapshot!.campaign.completed).toBe(true);
    const storage = new MemoryStorage();
    storage.setItem('senta_a_pua_save.v1', JSON.stringify(legacy));
    const mgr = makeManager(storage);
    expect(mgr.load()!.campaign.completed).toBe(true);
    expect(mgr.hasSave()).toBe(false);
    expect(mgr.readStatus().completed).toBe(true);
  });

  it('rejects invalid campaign.mission_index and cross-chapter checkpoints', () => {
    const base = piaveSnapshot();
    const invalid: SaveSnapshotV1[] = [
      { ...base, campaign: { ...base.campaign, mission_index: 2 } },
      { ...base, campaign: { ...base.campaign, mission_index: -1 } },
      { ...base, checkpoint_id: 'prologue_approach', state: stateIndex('PROLOGUE_APPROACH') },
      {
        ...base,
        mission_id: 'prologue',
        checkpoint_id: 'navigate',
        state: 2,
      },
      {
        ...base,
        mission_id: 'suffolk',
        checkpoint_id: 'suffolk_briefing',
        state: stateIndex('SUFFOLK_BRIEFING'),
        campaign: { ...base.campaign, completed: true },
      },
      { ...base, mission_id: 'outra' },
    ];
    for (const snapshot of invalid) {
      expect(validateAndNormalize(snapshot).ok, JSON.stringify(snapshot)).toBe(false);
    }
    expect(validateAndNormalize({ ...base, campaign: { ...base.campaign, mission_index: 2 } }).ok).toBe(false);
    // Legacy mission_index 1 on Piave is promoted to completed (campaign closed) as before.
    const legacyClosed = validateAndNormalize({ ...base, campaign: { ...base.campaign, mission_index: 1 } });
    expect(legacyClosed.ok).toBe(true);
    expect(legacyClosed.snapshot!.campaign.completed).toBe(true);
  });

  it('validates and applies new prologue saves through SaveManager, writing mission_id prologue', () => {
    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    startNewGame(state, mgr, 'prologue');
    expect(getChapter(state)).toBe('prologue');
    expect(state.mission.missionIndex).toBe(0);
    state.mission.campaignStarted = true;
    initObjectives(state);
    expect(Object.keys(state.mission.objectives.progress).sort()).toEqual([
      'prologue_approach',
      'prologue_flak',
      'prologue_hangar',
      'prologue_trucks',
    ]);
    expect(saveCheckpoint(state, mgr, 'prologue_approach')).toBe(true);
    expect(saveCheckpoint(state, mgr, 'navigate')).toBe(false);

    const raw = JSON.parse(storage.getItem(mgr.key)!);
    expect(raw.mission_id).toBe('prologue');
    expect(raw.checkpoint_id).toBe('prologue_approach');
    expect(raw.state).toBe(stateIndex('PROLOGUE_APPROACH'));
    expect(raw.campaign.mission_index).toBe(0);

    const loaded = mgr.load()!;
    expect(loaded.mission_id).toBe('prologue');
    expect(validateAndNormalize(raw).ok).toBe(true);
    expect(mgr.hasSave()).toBe(true);
    expect(mgr.readStatus().lastCheckpointId).toBe('prologue_approach');

    const resumed = createInitialGameState();
    expect(applySave(resumed, loaded)).toBe(true);
    expect(getChapter(resumed)).toBe('prologue');
    expect(resumed.mission.pendingCheckpointId).toBe('prologue_approach');
    expect(resumed.mission.objectives.progress.prologue_flak).toBe(0);
  });

  it('validates Suffolk flight saves (progress phase) and the piave_briefing handoff save', () => {
    const suffolkFlight = piaveSnapshot({
      mission_id: 'suffolk',
      checkpoint_id: 'suffolk_takeoff',
      state: stateIndex('SUFFOLK_TAKEOFF'),
      objectives: {
        progress: { suffolk_takeoff: 1, suffolk_rings: 4, suffolk_gunnery: 0, suffolk_bomb: 0, suffolk_clearance: 0 },
        completed: ['suffolk_takeoff', 'suffolk_rings'],
      },
      progress: {
        phase: 'SUFFOLK_GUNNERY',
        destroyed: { pillars: [], flaks: [], train: [], trucks: [], fighter: false },
      },
    });
    const loadedSuffolk = validateAndNormalize(suffolkFlight);
    expect(loadedSuffolk.ok).toBe(true);
    expect(loadedSuffolk.snapshot!.progress?.phase).toBe('SUFFOLK_GUNNERY');
    const resumed = createInitialGameState();
    expect(applySave(resumed, loadedSuffolk.snapshot!)).toBe(true);
    expect(getChapter(resumed)).toBe('suffolk');
    expect(resumed.mission.pendingCheckpointId).toBe('suffolk_takeoff');

    const piaveBriefing = piaveSnapshot({
      mission_id: 'piave',
      checkpoint_id: 'piave_briefing',
      state: stateIndex('PIAVE_BRIEFING'),
      objectives: { progress: { suffolk_takeoff: 1 }, completed: ['suffolk_takeoff'] },
    });
    const loadedBriefing = validateAndNormalize(piaveBriefing);
    expect(loadedBriefing.ok).toBe(true);
    const resumedPiave = createInitialGameState();
    expect(applySave(resumedPiave, loadedBriefing.snapshot!)).toBe(true);
    expect(getChapter(resumedPiave)).toBe('piave');
    expect(resumedPiave.mission.pendingCheckpointId).toBe('piave_briefing');

    // Cross-chapter checkpoints are still rejected.
    expect(
      validateAndNormalize({ ...piaveBriefing, mission_id: 'prologue' }).ok,
    ).toBe(false);
    expect(
      validateAndNormalize({ ...suffolkFlight, mission_id: 'prologue' }).ok,
    ).toBe(false);
    expect(
      validateAndNormalize({ ...suffolkFlight, checkpoint_id: 'piave_briefing', state: stateIndex('SUFFOLK_TAKEOFF') }).ok,
    ).toBe(false);
    // Legacy Piave save still validates alongside the new checkpoint ids.
    expect(validateAndNormalize(piaveSnapshot()).ok).toBe(true);
  });

  it('buildSnapshot uses the active chapter instead of a hardcoded piave fallback', () => {
    const state = createInitialGameState();
    startCampaign(state, 'prologue');
    initObjectives(state);
    const def = resolveCheckpointDef('prologue_approach')!;
    const snap = buildSnapshot(state, def, FIXED_NOW);
    expect(snap.mission_id).toBe('prologue');
    expect(snap.campaign.mission_index).toBe(0);
    expect(validateSaveSemantics(snap)).toEqual([]);

    setChapter(state, 'suffolk');
    const boundary = buildSnapshot(state, resolveCheckpointDef('suffolk_briefing')!, FIXED_NOW);
    expect(boundary.mission_id).toBe('suffolk');

    startCampaign(state);
    expect(getChapter(state)).toBe('piave');
    const piaveSnap = buildSnapshot(state, resolveCheckpointDef('takeoff')!, FIXED_NOW);
    expect(piaveSnap.mission_id).toBe('piave');
  });

  it('persists the prologue -> suffolk boundary once and keeps Piave completion semantics', () => {
    const state = createInitialGameState();
    const storage = new MemoryStorage();
    const mgr = makeManager(storage);
    startNewGame(state, mgr, 'prologue');
    expect(state.mission.campaignStarted).toBe(true);
    expect(saveCheckpoint(state, mgr, 'prologue_approach')).toBe(true);
    const writesBefore = state.save.writeCount;

    state.mission.state = 'SUFFOLK_BRIEFING';
    expect(persistChapterBoundary(state, mgr, 'suffolk', 'suffolk_briefing')).toBe(true);
    expect(getChapter(state)).toBe('suffolk');
    expect(state.save.writeCount).toBe(writesBefore + 1);
    const boundary = mgr.load()!;
    expect(boundary.mission_id).toBe('suffolk');
    expect(boundary.checkpoint_id).toBe('suffolk_briefing');
    expect(boundary.state).toBe(stateIndex('SUFFOLK_BRIEFING'));
    expect(boundary.campaign.mission_index).toBe(0);
    expect(boundary.campaign.completed).toBeUndefined();
    expect(validateAndNormalize(boundary).ok).toBe(true);
    expect(mgr.hasSave()).toBe(true);

    // Repeating the boundary write is a no-op (once per chapter boundary).
    expect(persistChapterBoundary(state, mgr, 'suffolk', 'suffolk_briefing')).toBe(false);
    expect(state.save.writeCount).toBe(writesBefore + 1);

    // Continue into suffolk restores the saved chapter.
    const resumed = createInitialGameState();
    expect(applySave(resumed, boundary)).toBe(true);
    expect(getChapter(resumed)).toBe('suffolk');
    expect(resumed.mission.pendingCheckpointId).toBe('suffolk_briefing');

    // Piave completion still uses legacy mission_index 1.
    startCampaign(resumed, 'piave');
    saveCheckpoint(resumed, mgr, 'navigate');
    completeMission(resumed);
    expect(resumed.mission.missionIndex).toBe(1);
    expect(resumed.mission.missionIndex).toBe(PIAVE_COMPLETED_MISSION_INDEX);
    expect(SAVE_VERSION).toBe(1);
  });
});

describe('Sprint 2 staged assets', () => {
  it('ships all 12 slides, 28 audio files and 5 emblems under web/public/', () => {
    const slides = [
      'flashback_01_blast',
      'flashback_02_roots_inah',
      'flashback_03_realengo',
      'flashback_04_fab_career',
      'flashback_05_northbound',
      'flashback_06_suffolk',
      'prologue_brief_01',
      'prologue_brief_02',
      'prologue_brief_03',
      'suffolk_brief_01',
      'suffolk_brief_02',
      'suffolk_brief_03',
    ];
    for (const name of slides) {
      const url = new URL(`../public/briefing/sprint2/${name}.webp`, import.meta.url);
      const image = fs.readFileSync(url);
      expect(image.length, name).toBeLessThanOrEqual(130_000);
      expect(image.toString('latin1', 0, 4), name).toBe('RIFF');
      expect(image.toString('latin1', 8, 16), name).toBe('WEBPVP8 ');
      expect(image.readUInt32LE(4) + 8, name).toBe(image.length);
      const frameBytes = image.readUInt32LE(16);
      expect(20 + frameBytes + (frameBytes & 1), name).toBe(image.length);
      expect(frameBytes, name).toBeGreaterThan(10);
      const frameTag = image.readUIntLE(20, 3);
      expect(frameTag & 1, name).toBe(0);
      expect(image.readUIntBE(23, 3), name).toBe(0x9d012a);
      expect(image.readUInt16LE(26) & 0x3fff, name).toBe(1280);
      expect(image.readUInt16LE(28) & 0x3fff, name).toBe(720);
      const firstPartitionBytes = frameTag >>> 5;
      expect(firstPartitionBytes, name).toBeGreaterThan(0);
      expect(10 + firstPartitionBytes, name).toBeLessThan(frameBytes);
    }
    const hit = SPRINT2_RADIO_MANIFEST.pro_hit_blind;
    expect(hit).toBe('/audio/suzzara/pro_hit_blind.mp3');
    expect(fs.statSync(new URL(`../public${hit}`, import.meta.url)).size).toBe(30_764);
    expect(SPRINT2_RADIO_DURATIONS.pro_hit_blind).toBe(1.203);
    expect(PROLOGUE_RADIO_LINES.pro_hit_blind).toMatchObject({ durationSec: 1.203, text: 'Impacto direto!' });
    const audio: Array<[string, string]> = [
      ...['prologue_brief_01', 'prologue_brief_02', 'prologue_brief_03', 'suffolk_brief_01', 'suffolk_brief_02', 'suffolk_brief_03'].map(
        (n): [string, string] => [`audio/briefing/${n}.mp3`, n],
      ),
      ...Array.from({ length: 6 }, (_, i): [string, string] => [
        `audio/flashback/flashback_${String(i + 1).padStart(2, '0')}.mp3`,
        `flashback_${i + 1}`,
      ]),
      ...['pro_contact', 'pro_flak', 'pro_wing_flak', 'pro_trucks', 'pro_hangar_attack', 'pro_hit_blind', 'suf_takeoff', 'suf_rings', 'suf_wingman', 'suf_gunnery', 'suf_bombing', 'suf_clearance'].map(
        (n): [string, string] => [`audio/radio/${n}.mp3`, n],
      ),
      ...['explosion_munitions_hangar', 'oil_canopy_hit', 'nav_ring_pass', 'range_bullseye_hit'].map(
        (n): [string, string] => [`audio/sfx/${n}.mp3`, n],
      ),
    ];
    expect(audio).toHaveLength(28);
    for (const [rel] of audio) {
      const url = new URL(`../public/${rel}`, import.meta.url);
      expect(fs.existsSync(url), rel).toBe(true);
      expect(fs.statSync(url).size, rel).toBeGreaterThan(4_000);
    }
    for (const emblem of [
      'emblem_senta_a_pua.png',
      'emblem_fab_roundel.png',
      'emblem_exercito_brasileiro.png',
      'flag_brazil_1944.png',
      'flag_usa_1944.png',
    ]) {
      expect(fs.existsSync(new URL(`../public/emblems/${emblem}`, import.meta.url))).toBe(true);
    }
  });
});
