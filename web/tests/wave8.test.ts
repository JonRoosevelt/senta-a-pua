import { landAtPiave } from './piaveLandingFixture.ts';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  ENEMY_CONFIG,
  FLAK_CONFIG,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
  WEAPONS_CONFIG,
} from '../src/combat/config.ts';
import { isMissionWinnable } from '../src/combat/ordnance.ts';
import {
  createCombatState,
  damageFlak,
  damagePillar,
  damageTrainCar,
  startTrucks,
  type CombatState,
} from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createInitialGameState, type GameState, type MissionState } from '../src/core/state.ts';
import {
  RADIO_LINES,
  clearRadio,
  createMissionFlowState,
  discoverGroup,
  stepMissionFlow,
  type MissionFlowState,
} from '../src/mission/missionFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { buildHudOverlay, type HudOverlayData } from '../src/ui/hudData.ts';

const FIXED_NOW = 1_700_000_000;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeFlowWorld(
  flowState: MissionState,
  pos: { x: number; y: number; z: number } = { x: 0, y: 100, z: 600 },
  onGround = false,
): { state: GameState; combat: CombatState; flow: MissionFlowState } {
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  state.player.isOnGround = onGround;
  state.player.isDead = false;
  state.player.pos = { ...pos };
  state.player.prevPos = { ...pos };
  state.player.velocity = { x: 0, y: 0, z: 0 };
  return { state, combat: createCombatState(), flow: createMissionFlowState(flowState) };
}

function stepFlow(
  flow: MissionFlowState,
  state: GameState,
  combat: CombatState,
  seconds: number,
): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) stepMissionFlow(flow, state, combat, FIXED_DT);
}

function cameraAt(
  px: number,
  py: number,
  pz: number,
  lx: number,
  ly: number,
  lz: number,
): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 12000);
  camera.position.set(px, py, pz);
  camera.lookAt(lx, ly, lz);
  camera.updateMatrixWorld();
  return camera;
}

function overlayFor(
  state: GameState,
  combat: CombatState,
  flow: MissionFlowState,
  camera: THREE.PerspectiveCamera,
): HudOverlayData {
  return buildHudOverlay(state, combat, flow, camera, 1280, 720, 0);
}

function makeCampaignSession(): {
  state: GameState;
  session: MissionSession;
  storage: MemoryStorage;
  manager: SaveManager;
} {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const manager = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: manager });
  session.bootToMenu();
  session.newGame();
  session.launchMission();
  return { state, session, storage, manager };
}

describe('Wave 8 dynamic hidden -> discovered secondary objectives', () => {
  it('starts with zero discovered groups on TAKEOFF, FORM_UP and early NAVIGATE', () => {
    const none = { flak: false, train: false, trucks: false, fighters: false };
    const takeoff = makeFlowWorld('TAKEOFF', { x: 0, y: 1.6, z: -690 }, true);
    stepFlow(takeoff.flow, takeoff.state, takeoff.combat, 2);
    expect(takeoff.flow.discovered).toEqual(none);

    const formUp = makeFlowWorld('FORM_UP', { x: 0, y: 100, z: 300 });
    stepFlow(formUp.flow, formUp.state, formUp.combat, 2);
    expect(formUp.flow.discovered).toEqual(none);

    const navigate = makeFlowWorld('NAVIGATE', { x: 0, y: 100, z: 600 });
    stepFlow(navigate.flow, navigate.state, navigate.combat, 0.5);
    expect(navigate.flow.discovered).toEqual(none);
    const camera = cameraAt(0, 150, -400, 80, 20, 2450);
    const overlay = overlayFor(navigate.state, navigate.combat, navigate.flow, camera);
    expect(overlay.secondaryReveals).toEqual([]);
    expect(overlay.secondary).toEqual([]);
    expect(overlay.flakMarkers).toEqual([]);
  });

  it('discovers train via recon smoke at NAVIGATE + 1.5 s and flak via recon at TARGET_RUN + 1 s', () => {
    const nav = makeFlowWorld('NAVIGATE', { x: 0, y: 100, z: 500 });
    stepFlow(nav.flow, nav.state, nav.combat, 1.6);
    expect(nav.flow.reconSmokeCuePlayed).toBe(true);
    expect(nav.flow.discovered.train).toBe(true);
    expect(nav.flow.discoverySeq.train).toBe(1);
    expect(nav.flow.discoveryAtSec.train).not.toBeNull();
    expect(nav.flow.radio?.text).toBe(RADIO_LINES.reconSmoke.text);
    for (const id of ['depot_south', 'depot_west']) {
      expect(nav.combat.smokeColumns.find((c) => c.id === id)!.active).toBe(true);
    }
    const camera = cameraAt(0, 150, -400, 80, 20, 2450);
    let overlay = overlayFor(nav.state, nav.combat, nav.flow, camera);
    expect(overlay.secondaryReveals).toHaveLength(1);
    expect(overlay.secondaryReveals[0]).toMatchObject({
      id: 'train',
      label: 'Trem de suprimentos',
      countLabel: 'Loco – · 0/5',
      isNew: true,
      discoverySeq: 1,
    });
    stepFlow(nav.flow, nav.state, nav.combat, 2.5);
    overlay = overlayFor(nav.state, nav.combat, nav.flow, camera);
    expect(overlay.secondaryReveals[0]!.isNew).toBe(false);

    const run = makeFlowWorld('TARGET_RUN', { x: 80, y: 100, z: 3300 });
    stepFlow(run.flow, run.state, run.combat, 1.1);
    expect(run.flow.reconFlakCuePlayed).toBe(true);
    expect(run.flow.discovered.flak).toBe(true);
    expect(run.flow.discoveryAtSec.flak).not.toBeNull();
    expect(run.flow.radio?.text).toBe(RADIO_LINES.reconFlak.text);
    expect(run.combat.smokeColumns.find((c) => c.id === 'beacon_flak')!.active).toBe(true);
    const runOverlay = overlayFor(run.state, run.combat, run.flow, camera);
    expect(runOverlay.secondaryReveals.map((r) => r.id)).toEqual(['flak']);
    expect(runOverlay.secondaryReveals[0]).toMatchObject({
      label: 'Baterias Flak',
      countLabel: '0/3',
      isNew: true,
    });
  });

  it('discovers groups from proximity, observed fire, damage, recon, suppress, trucks and fighters', () => {
    // Train proximity (<= 950 m) during NAVIGATE, with its own callout.
    const near = makeFlowWorld('NAVIGATE', { x: 80, y: 40, z: 1500 });
    stepFlow(near.flow, near.state, near.combat, 0.1);
    expect(near.flow.discovered.train).toBe(true);
    expect(near.flow.radio?.text).toBe(RADIO_LINES.discoverTrain.text);

    // Visible Flak opening fire reveals the flak group via the wingman callout.
    const firing = makeFlowWorld('TARGET_RUN', { x: 80, y: 100, z: 3300 });
    firing.combat.flaks[0]!.shotsFired = 1;
    stepFlow(firing.flow, firing.state, firing.combat, 0.05);
    expect(firing.flow.discovered.flak).toBe(true);
    expect(firing.flow.wingFlakCuePlayed).toBe(true);
    expect(firing.flow.radio?.text).toBe(RADIO_LINES.wingFlak.text);

    // Flak damage reveals silently (no extra radio line).
    const hit = makeFlowWorld('NAVIGATE', { x: 0, y: 100, z: 500 });
    damageFlak(hit.combat, hit.combat.flaks[0]!, 10);
    stepFlow(hit.flow, hit.state, hit.combat, 0.05);
    expect(hit.flow.discovered.flak).toBe(true);
    expect(hit.flow.radio).toBeNull();

    // Spotter Recon ("Olho do Ala") reveals flak + train without queuing radio chatter.
    const recon = makeFlowWorld('NAVIGATE', { x: 0, y: 100, z: 500 });
    recon.state.mission.reconActive = true;
    stepFlow(recon.flow, recon.state, recon.combat, 0.05);
    expect(recon.flow.discovered.flak).toBe(true);
    expect(recon.flow.discovered.train).toBe(true);
    expect(recon.flow.radio).toBeNull();

    // Train damage reveals silently.
    const trainHit = makeFlowWorld('NAVIGATE', { x: 0, y: 100, z: 500 });
    damageTrainCar(trainHit.combat, trainHit.combat.train.loco, 6, 'gun');
    stepFlow(trainHit.flow, trainHit.state, trainHit.combat, 0.05);
    expect(trainHit.flow.discovered.train).toBe(true);
    expect(trainHit.flow.discoveryAtSec.train).not.toBeNull();
    // Train damage reveals silently: only the existing first-hit cue plays, no extra discovery line.
    expect(trainHit.flow.radio?.text).toBe(RADIO_LINES.firstHit.text);
    expect(trainHit.flow.queuedRadio.some((q) => q.id === 'discover_train')).toBe(false);

    // Entering SUPPRESS_DEFENSES reveals flak, with the suppress callout (700 m from the bridge).
    const suppress = makeFlowWorld('TARGET_RUN', { x: 80, y: 100, z: 3150 });
    stepFlow(suppress.flow, suppress.state, suppress.combat, 0.05);
    expect(suppress.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(suppress.flow.discovered.flak).toBe(true);
    expect(suppress.flow.radio?.text).toBe(RADIO_LINES.suppress.text);

    // Trucks starting (trucksFleeing) reveals the convoy and plays its callout.
    const trucks = makeFlowWorld('SUPPRESS_DEFENSES', { x: 80, y: 100, z: 4500 });
    startTrucks(trucks.combat);
    stepFlow(trucks.flow, trucks.state, trucks.combat, 0.05);
    expect(trucks.flow.discovered.trucks).toBe(true);
    expect(trucks.flow.discoveryAtSec.trucks).not.toBeNull();
    expect(trucks.flow.radio?.text).toBe(RADIO_LINES.trucksFleeing.text);

    // Entering GERMAN_RESPONSE reveals fighters + trucks with the germanResponse callout.
    const german = makeFlowWorld('ATTACK_TARGET', { x: 80, y: 150, z: 3000 });
    damagePillar(german.combat, german.combat.pillars[0]!, 999, 'bomb');
    damagePillar(german.combat, german.combat.pillars[1]!, 999, 'bomb');
    stepFlow(german.flow, german.state, german.combat, 0.05);
    expect(german.flow.state).toBe('GERMAN_RESPONSE');
    expect(german.flow.discovered.fighters).toBe(true);
    expect(german.flow.discovered.trucks).toBe(true);
    expect(german.flow.radio?.text).toBe(RADIO_LINES.germanResponse.text);

    // A Bf-109 spawning before the response cue reveals fighters via its own callout.
    const spawn = makeFlowWorld('ATTACK_TARGET', { x: 80, y: 150, z: 3000 });
    spawn.combat.fighter.active = true;
    spawn.combat.fighter.alive = true;
    stepFlow(spawn.flow, spawn.state, spawn.combat, 0.05);
    expect(spawn.flow.discovered.fighters).toBe(true);
    expect(spawn.flow.radio?.text).toBe(RADIO_LINES.discoverFighter.text);
  });

  it('renders discovered rows in canonical order and gates TREM/COMBOIO markers and Flak brackets', () => {
    const world = makeFlowWorld('NAVIGATE', { x: -194, y: 60, z: 1500 });
    const trainCam = cameraAt(-194, 90, 1300, -194, 10, 1610);
    expect(overlayFor(world.state, world.combat, world.flow, trainCam).secondary).toEqual([]);
    discoverGroup(world.flow, 'fighters');
    discoverGroup(world.flow, 'train');
    const captured = overlayFor(world.state, world.combat, world.flow, trainCam);
    expect(captured.secondaryReveals.map((r) => r.id)).toEqual(['train', 'fighters']);
    expect(captured.secondaryReveals.map((r) => r.label)).toEqual([
      'Trem de suprimentos',
      'Caça inimigo',
    ]);
    expect(captured.secondaryReveals.map((r) => r.countLabel)).toEqual(['Loco – · 0/5', '0/1']);
    expect(captured.secondaryReveals.every((r) => r.isNew && r.discoverySeq > 0)).toBe(true);
    expect(captured.secondary.map((m) => m.kind)).toEqual(['train']);

    const truckWorld = makeFlowWorld('TARGET_RUN', { x: -120, y: 60, z: 1950 });
    startTrucks(truckWorld.combat);
    const truckCam = cameraAt(-120, 50, 1800, -120, 2, 2150);
    expect(overlayFor(truckWorld.state, truckWorld.combat, truckWorld.flow, truckCam).secondary).toEqual([]);
    discoverGroup(truckWorld.flow, 'trucks');
    const convoy = overlayFor(truckWorld.state, truckWorld.combat, truckWorld.flow, truckCam);
    expect(convoy.secondary.map((m) => m.kind)).toEqual(['convoy']);
    expect(convoy.secondaryReveals[0]).toMatchObject({
      id: 'trucks',
      label: 'Comboio de caminhões',
      countLabel: '0/6 · 6 fuga',
    });
  });

  it('keeps checkpoint jumps and restores consistent without replaying stale NOVO ALVO flashes', () => {
    const { state, session, manager } = makeCampaignSession();
    state.mission.invincible = true;
    const none = { flak: false, train: false, trucks: false, fighters: false };

    for (const id of ['takeoff', 'form_up', 'navigate'] as const) {
      expect(session.jumpToCheckpoint(id)).toBe(true);
      expect(session.flow.discovered).toEqual(none);
    }

    // target_run jump spawns 850 m south of the bridge: the rolling train is inside the 950 m
    // sighting radius immediately, then reconFlak discovers flak naturally at +1 s.
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    clearRadio(session.flow);
    expect(session.flow.discovered).toEqual(none);
    for (let i = 0; i < Math.round(0.5 / FIXED_DT); i += 1) session.step(FIXED_DT, makeInput());
    expect(session.flow.discovered).toEqual({ flak: false, train: true, trucks: false, fighters: false });
    expect(session.flow.radio?.text).toBe(RADIO_LINES.discoverTrain.text);
    clearRadio(session.flow);
    for (let i = 0; i < Math.round(0.6 / FIXED_DT); i += 1) session.step(FIXED_DT, makeInput());
    expect(session.flow.discovered.flak).toBe(true);
    expect(session.flow.discoveryAtSec.flak).not.toBeNull();
    expect(session.flow.radio?.text).toBe(RADIO_LINES.reconFlak.text);

    // Progress with destroyed secondaries restores those groups as already-known (no flash).
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    damageFlak(session.combat, session.combat.flaks[0]!, 999);
    damageTrainCar(session.combat, session.combat.train.loco, 999, 'gun');
    startTrucks(session.combat);
    session.step(FIXED_DT, makeInput());
    expect(manager.loadSave()!.progress!.destroyed.flaks).toEqual(['flak_south']);
    expect(session.flow.discovered).toMatchObject({ flak: true, train: true, trucks: true });

    session.killPlayer();
    for (let i = 0; i < 180 && state.player.isDead; i += 1) session.step(FIXED_DT, makeInput());
    expect(state.player.isDead).toBe(false);
    // Destroying the Flak also advanced the live phase to SUPPRESS_DEFENSES in the autosave.
    expect(session.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(session.flow.discovered).toEqual({ flak: true, train: true, trucks: true, fighters: false });
    expect(session.flow.discoveryAtSec.flak).toBeNull();
    expect(session.flow.discoveryAtSec.train).toBeNull();
    expect(session.flow.discoveryAtSec.trucks).toBeNull();
    expect(session.flow.discoverySeq.flak).toBeGreaterThan(0);
    expect(session.flow.discoverySeq.train).toBeGreaterThan(0);
    expect(session.flow.discoverySeq.trucks).toBeGreaterThan(0);
    const camera = cameraAt(80, 170, 2000, 80, 140, 2450);
    const overlay = overlayFor(state, session.combat, session.flow, camera);
    expect(overlay.secondaryReveals.map((r) => r.id)).toEqual(['flak', 'train', 'trucks']);
    expect(overlay.secondaryReveals.every((r) => !r.isNew)).toBe(true);
    expect(overlay.secondaryReveals.find((r) => r.id === 'train')?.countLabel).toBe(
      'Loco ✓ · 0/5',
    );
  });

  it('locks a TTS-safe pt-BR radio inventory with Controle / Ala 2 / Ala 3 speakers', () => {
    const lines = Object.values(RADIO_LINES);
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
    const forbidden = /\b(flak|bf|bf-?109|bf[\s-]?109|gavca|1º|gavca)\b/i;
    for (const line of lines) {
      expect(['Controle', 'Ala 2', 'Ala 3']).toContain(line.speaker);
      expect(line.text.length).toBeGreaterThan(0);
      const minimum = line.id === 'attack' ? 1.728 : line.id === 'suppress' ? 2.136 : 2.4;
      expect(line.durationSec).toBeGreaterThanOrEqual(minimum);
      if (line.id === 'piave_spotter_recon') {
        expect(line.speaker).toBe('Ala 2');
        expect(line.text).toBe('Antiaérea nas margens. De olho na ponte!');
        continue;
      }
      expect(line.text).not.toMatch(/[0-9]/);
      expect(line.text).not.toMatch(forbidden);
      expect(line.text).not.toMatch(/^Ala (Dois|Três):/);
      if (line.speaker === 'Controle') expect(line.text.startsWith('Ala ')).toBe(false);
    }
    expect(RADIO_LINES.takeoff.speaker).toBe('Controle');
    expect(RADIO_LINES.takeoff.text).toContain('Jambock');
    expect(RADIO_LINES.takeoff.text).toContain('Controle');
    expect(RADIO_LINES.outOfBounds.speaker).toBe('Controle');
    expect(RADIO_LINES.outOfBounds.priority).toBe(true);
  });
});

describe('Wave 8 conservative ordnance balance and combat telemetry', () => {
  it('sizes 720 rounds (90 volleys) to cover the bridge plus every secondary group at ~40% accuracy', () => {
    const maxAmmo = WORLD_CONFIG.mission.maxAmmo;
    expect(maxAmmo).toBe(720);
    expect(maxAmmo / WEAPONS_CONFIG.roundsPerVolley).toBe(90);
    expect(maxAmmo % WEAPONS_CONFIG.roundsPerVolley).toBe(0);

    const secondaryHp =
      TARGETS_CONFIG.flakPositions.length * FLAK_CONFIG.maxHealth +
      TRAIN_CONFIG.locoHealth +
      TRAIN_CONFIG.boxcarCount * TRAIN_CONFIG.boxcarHealth +
      TRUCKS_CONFIG.count * TRUCKS_CONFIG.maxHealth +
      ENEMY_CONFIG.fighterCount * ENEMY_CONFIG.maxHealth;
    expect(secondaryHp).toBe(444);
    const maxGunDamage = maxAmmo * WEAPONS_CONFIG.bulletDamage;
    expect(maxGunDamage).toBe(2160);
    // Disciplined pilots (~40% hits) clear every discovered secondary with plenty of spare rounds.
    expect(maxGunDamage * 0.4).toBeGreaterThan(secondaryHp);

    // Bridge stays bomb-first: 2 bombs cover the 2 pillars even if guns are spent elsewhere.
    const combat = createCombatState();
    const state = createInitialGameState();
    state.player.maxAmmo = maxAmmo;
    state.player.ammo = 0;
    expect(isMissionWinnable(combat, state.player)).toBe(true);

    // Gunfire-only reserve also covers bridge + all secondaries at 40% accuracy.
    const bridgeBullets = TARGETS_CONFIG.bridgeDestroyThreshold * Math.ceil(TARGETS_CONFIG.pillarHealth / WEAPONS_CONFIG.bulletDamage);
    expect(maxGunDamage * 0.4).toBeGreaterThan(bridgeBullets * WEAPONS_CONFIG.bulletDamage + secondaryHp);
  });

  it('triggers out_of_ordnance only for an unwinnable primary bridge, never for skipped secondaries', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    state.mission.invincible = true;
    expect(session.jumpToCheckpoint('target_run')).toBe(true);

    // Bridge destroyed, all secondary groups still alive, zero ammo/bombs: mission remains playable.
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    damagePillar(session.combat, session.combat.pillars[1]!, 999, 'bomb');
    state.player.ammo = 0;
    session.combat.bombsRemaining = 0;
    for (let i = 0; i < Math.round(0.2 / FIXED_DT); i += 1) session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('mission');
    expect(session.flow.state).toBe('GERMAN_RESPONSE');
    expect(session.takeEvents().some((e) => e.type === 'ordnance_empty')).toBe(false);
    expect(session.combat.flaks.every((f) => !f.destroyed)).toBe(true);
    expect(isMissionWinnable(session.combat, state.player)).toBe(true);

    // With the bridge intact and no bombs/ammo, the primary objective is unwinnable.
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    state.player.ammo = 0;
    session.combat.bombsRemaining = 0;
    session.step(FIXED_DT, makeInput());
    expect(state.mission.screen).toBe('out_of_ordnance');
    expect(session.takeEvents().some((e) => e.type === 'ordnance_empty')).toBe(true);
  });

  it('tracks per-mission accuracy, bombs hit and worst hull integrity, resetting on rewind', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    expect(session.getTelemetry()).toEqual({
      roundsFired: 0,
      roundsHit: 0,
      roundsHitPct: 0,
      bombsDropped: 0,
      bombsHit: 0,
      bombsHitPct: 0,
      minIntegrityPct: 100,
      damageTakenPct: 0,
    });

    session.applyPlayerDamage(25);
    expect(session.getTelemetry()).toMatchObject({ minIntegrityPct: 75, damageTakenPct: 25 });
    session.applyPlayerDamage(15);
    expect(session.getTelemetry()).toMatchObject({ minIntegrityPct: 60, damageTakenPct: 40 });

    // Rewind resets telemetry cleanly (fresh attempt from full hull).
    expect(session.jumpToCheckpoint('navigate')).toBe(true);
    expect(session.getTelemetry()).toMatchObject({ minIntegrityPct: 100, damageTakenPct: 0 });

    session.killPlayer();
    expect(session.getTelemetry()).toMatchObject({ minIntegrityPct: 0, damageTakenPct: 100 });
  });

  it('exposes telemetry on the debrief summary', () => {
    const { state, session } = makeCampaignSession();
    state.mission.invincible = true;
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    state.player.ammo = WORLD_CONFIG.mission.maxAmmo - 16;
    session.combat.stats.roundsFired = 16;
    session.combat.stats.roundsHit = 8;
    session.combat.stats.bombsDropped = 2;
    session.combat.stats.bombsHit = 1;

    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    damagePillar(session.combat, session.combat.pillars[1]!, 999, 'bomb');
    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('GERMAN_RESPONSE');
    for (let i = 0; i < Math.round(8.2 / FIXED_DT); i += 1) session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('EGRESS');
    state.player.pos.z = 1600;
    state.player.prevPos.z = 1600;
    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('RETURN_TO_BASE');
    landAtPiave(session);

    expect(state.mission.screen).toBe('debrief');
    const debrief = session.getDebrief();
    expect(debrief).not.toBeNull();
    expect(debrief!.telemetry).toEqual({
      roundsFired: 16,
      roundsHit: 8,
      roundsHitPct: 50,
      bombsDropped: 2,
      bombsHit: 1,
      bombsHitPct: 50,
      minIntegrityPct: 100,
      damageTakenPct: 0,
    });
  });
});
