import { describe, expect, it } from 'vitest';
import { BOMB_CONFIG, FLAK_CONFIG, TARGETS_CONFIG, TRAIN_CONFIG, TRUCKS_CONFIG } from '../src/combat/config.ts';
import { stepCombat } from '../src/combat/simulation.ts';
import {
  applyBlastDamage,
  countDestroyedBoxcars,
  countDestroyedFlaks,
  countDestroyedTrucks,
  createCombatState,
  damageFighter,
  damageFlak,
  damagePillar,
  damageTrainCar,
  damageTruck,
  getAimCandidates,
  isBridgeDestroyed,
  startTrucks,
  stepTrain,
  stepTrucks,
  trainCars,
} from '../src/combat/targets.ts';
import {
  bombReleaseState,
  predictBallisticImpact,
  type AimCandidate,
} from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput, type FlightInput } from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import { createInitialGameState, type GameState } from '../src/core/state.ts';
import { DEBRIEF_RESULT_TEXT } from '../src/mission/catalog.ts';
import {
  BANNER_FORM_UP,
  BANNER_MISSION_START,
  MISSION_FLOW_CONFIG,
  RADIO_LINES,
  advancePiaveRadio,
  clearRadio,
  createMissionFlowState,
  playRadio,
  stepMissionFlow,
  type MissionFlowState,
} from '../src/mission/missionFlow.ts';
import { createMissionSession, type MissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { landAtPiave } from './piaveLandingFixture.ts';

const GROUND_Y = 0.1;
const FIXED_NOW = 1_700_000_000;

function makeInput(partial: Partial<FlightInput> = {}): FlightInput {
  return { ...createFlightInput(), ...partial };
}

function makeSession(): { state: GameState; session: MissionSession; storage: MemoryStorage; mgr: SaveManager } {
  const state = createInitialGameState();
  const storage = new MemoryStorage();
  const mgr = new SaveManager(storage, { now: () => FIXED_NOW });
  const session = createMissionSession(state, { saveManager: mgr });
  session.bootToMenu();
  return { state, session, storage, mgr };
}

function stepFor(session: MissionSession, seconds: number, input: FlightInput = makeInput()): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) session.step(FIXED_DT, input);
}

function stepUntil(
  session: MissionSession,
  predicate: () => boolean,
  maxSeconds: number,
  inputFn: () => FlightInput = () => makeInput(),
): number {
  const maxSteps = Math.round(maxSeconds / FIXED_DT);
  for (let i = 0; i < maxSteps; i += 1) {
    if (predicate()) return i * FIXED_DT;
    session.step(FIXED_DT, inputFn());
  }
  return -1;
}

function teleportAir(
  session: MissionSession,
  x: number,
  y: number,
  z: number,
  rotY = 180,
): void {
  const p = session.state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.rotationDeg.x = 0;
  p.rotationDeg.y = rotY;
  p.rotationDeg.z = 0;
  p.prevRotationDeg.x = 0;
  p.prevRotationDeg.y = rotY;
  p.prevRotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.velocity.x = 0;
  p.velocity.y = 0;
  p.velocity.z = 0;
}

function flyToFormUp(session: MissionSession): void {
  teleportAir(session, 0, 40, 600, 180);
  stepFor(session, 0.1, makeInput());
}

function flyToNavigate(session: MissionSession): void {
  teleportAir(session, 0, 100, 975.778, 180);
  stepFor(session, 0.1, makeInput());
}

function flyToTargetRun(session: MissionSession): void {
  teleportAir(session, 0, 100, 1600, 180);
  stepFor(session, 0.1, makeInput());
}

describe('Mission 1 flow state machine (full arc)', () => {
  it('runs TAKEOFF -> FORM_UP -> NAVIGATE -> TARGET_RUN -> SUPPRESS_DEFENSES -> ATTACK_TARGET -> GERMAN_RESPONSE -> EGRESS -> RETURN_TO_BASE -> DEBRIEFING', () => {
    const state = createInitialGameState();
    const combat = createCombatState();
    const flow: MissionFlowState = createMissionFlowState('TAKEOFF');
    const player = state.player;
    const transition = (): string | null => stepMissionFlow(flow, state, combat, FIXED_DT).transition;

    // TAKEOFF: on the ground stays put.
    expect(transition()).toBeNull();
    expect(flow.state).toBe('TAKEOFF');

    // On-ground flag blocks even at altitude.
    player.pos.y = 60;
    player.isOnGround = true;
    expect(transition()).toBeNull();

    // Boundary: y = runwayY + 15 (= 15.1) does not transition; anything above does.
    player.isOnGround = false;
    player.pos.y = GROUND_Y + 15;
    expect(transition()).toBeNull();
    expect(flow.state).toBe('TAKEOFF');

    player.pos.y = GROUND_Y + 15.01;
    expect(transition()).toBe('FORM_UP');
    expect(state.mission.state).toBe('FORM_UP');
    expect(state.mission.stateLabel).toBe('Formação');
    expect(flow.radio?.text).toBe(RADIO_LINES.formUp.text);
    expect(flow.banner).toMatchObject({ title: BANNER_FORM_UP.title, text: BANNER_FORM_UP.text });
    // The formation cue is still on air; the next cue queues behind it.
    clearRadio(flow);

    // FORM_UP: radius 200 around formation point (0, 80, 975.778).
    const fp = { x: 0, y: 80, z: 975.778 };
    player.pos = { x: fp.x + 200.5, y: fp.y, z: fp.z };
    expect(transition()).toBeNull();
    player.pos = { x: fp.x + 200, y: fp.y, z: fp.z };
    expect(transition()).toBe('NAVIGATE');
    expect(state.mission.stateLabel).toBe('Navegação');
    expect(flow.radio?.text).toBe(RADIO_LINES.navigate.text);
    clearRadio(flow);

    // NAVIGATE: radius 200 around IP (0, 80, 1600), south of the bridge.
    player.pos = { x: 0, y: 80, z: 1600 - 200.4 };
    expect(transition()).toBeNull();
    player.pos = { x: 0, y: 80, z: 1600 - 200 };
    expect(transition()).toBe('TARGET_RUN');
    expect(state.mission.stateLabel).toBe('Corrida ao Alvo');
    // Entering the IP radius also brings the rolling train inside the 950 m sighting radius, so its
    // callout takes the radio slot and the target-run cue queues right behind it.
    expect(flow.radio?.text).toBe(RADIO_LINES.discoverTrain.text);
    expect(flow.queuedRadio.some((q) => q.id === RADIO_LINES.targetRun.id)).toBe(true);
    clearRadio(flow);

    // TARGET_RUN: natural northbound entry (z = 1400, ~1053 m south of the bridge) stays put, as does
    // the restored spawn (80, 100, 1600) at 850 m; crossing the 750 m southern gate suppresses.
    player.pos = { x: 0, y: 100, z: 1400 };
    expect(transition()).toBeNull();
    expect(transition()).toBeNull();
    player.pos = { x: 80, y: 100, z: 1600 };
    expect(transition()).toBeNull();
    player.pos = { x: 80, y: 100, z: 2450 - 751 };
    expect(transition()).toBeNull();
    player.pos = { x: 80, y: 100, z: 2450 - 750 };
    expect(transition()).toBe('SUPPRESS_DEFENSES');
    expect(state.mission.stateLabel).toBe('Supressão das Defesas');
    expect(flow.radio?.text).toBe(RADIO_LINES.suppress.text);
    clearRadio(flow);

    // SUPPRESS_DEFENSES: far from bridge with 0 Flak down stays; 651 m stays; 650 commits.
    player.pos = { x: 80, y: 100, z: 2450 - 2000 };
    expect(transition()).toBeNull();
    player.pos = { x: 80, y: 100, z: 2450 - 651 };
    expect(transition()).toBeNull();
    player.pos = { x: 80, y: 100, z: 2450 - 650 };
    expect(transition()).toBe('ATTACK_TARGET');
    expect(state.mission.stateLabel).toBe('Ataque ao Alvo');
    expect(flow.radio?.text).toBe(RADIO_LINES.attack.text);
    clearRadio(flow);

    // ATTACK_TARGET: one pillar down is not enough; two makes the bridge inoperable.
    player.pos = { x: 80, y: 120, z: 2450 };
    damagePillar(combat, combat.pillars[0]!, 999, 'bomb');
    expect(transition()).toBeNull();
    expect(isBridgeDestroyed(combat)).toBe(false);
    // The first-hit cue lands in the free radio slot; clear it so the transition cue is immediate.
    clearRadio(flow);
    damagePillar(combat, combat.pillars[2]!, 999, 'bomb');
    expect(isBridgeDestroyed(combat)).toBe(true);
    expect(transition()).toBe('GERMAN_RESPONSE');
    expect(state.mission.stateLabel).toBe('Reação Alemã');
    expect(flow.radio?.text).toBe(RADIO_LINES.germanResponse.text);

    // GERMAN_RESPONSE: Egress waits for any call already on air.
    flow.queuedRadio.push({ ...RADIO_LINES.flakCleared });
    stepForFlow(flow, state, combat, 7.8);
    expect(flow.state).toBe('GERMAN_RESPONSE');
    let sawEgress = false;
    for (let i = 0; i < 30 && flow.state === 'GERMAN_RESPONSE'; i += 1) {
      const res = stepMissionFlow(flow, state, combat, FIXED_DT);
      if (res.transition === 'EGRESS') sawEgress = true;
    }
    expect(sawEgress).toBe(true);
    expect(flow.state).toBe('EGRESS');
    expect(flow.radio?.id).toBe(RADIO_LINES.flakCleared.id);
    expect(flow.queuedRadio).toEqual([RADIO_LINES.egress]);
    expect(state.mission.stateLabel).toBe('Romper Contato');
    clearRadio(flow);

    // EGRESS: disengage south past z <= 1650 (~800 m south of the bridge).
    player.pos = { x: 80, y: 120, z: 1650.5 };
    expect(transition()).toBeNull();
    player.pos = { x: 80, y: 120, z: 1650 };
    expect(transition()).toBe('RETURN_TO_BASE');
    expect(state.mission.stateLabel).toBe('Retorno à Base');
    expect(flow.radio?.text).toBe(RADIO_LINES.returnToBase.text);
    expect(flow.banner).toBeNull();
    clearRadio(flow);

    stepForFlow(flow, state, combat, 5);
    expect(flow.state).toBe('RETURN_TO_BASE');
    expect(stepMissionFlow(flow, state, combat, FIXED_DT, true).transition).toBeNull();
    player.isOnGround = true;
    player.speed = 0;
    expect(stepMissionFlow(flow, state, combat, FIXED_DT, true).transition).toBe('DEBRIEFING');
    expect(flow.state).toBe('DEBRIEFING');
    expect(state.mission.stateLabel).toBe('Debriefing');

    // DEBRIEFING is terminal.
    expect(transition()).toBeNull();
    expect(flow.state).toBe('DEBRIEFING');
  });

  it('SUPPRESS_DEFENSES advances early when a safe corridor exists (2 Flak destroyed)', () => {
    const state = createInitialGameState();
    const combat = createCombatState();
    const flow = createMissionFlowState('SUPPRESS_DEFENSES');
    state.player.isOnGround = false;
    state.player.pos = { x: 80, y: 100, z: 4500 };
    expect(stepMissionFlow(flow, state, combat, FIXED_DT).transition).toBeNull();
    damageFlak(combat, combat.flaks[0]!, 999);
    expect(stepMissionFlow(flow, state, combat, FIXED_DT).transition).toBeNull();
    damageFlak(combat, combat.flaks[1]!, 999);
    expect(stepMissionFlow(flow, state, combat, FIXED_DT).transition).toBe('ATTACK_TARGET');
    expect(flow.radio?.text).toBe(RADIO_LINES.attack.text);
  });

  it('TARGET_RUN jumps to SUPPRESS_DEFENSES once a Flak is hit and skips ahead if the bridge falls', () => {
    const state = createInitialGameState();
    const combat = createCombatState();
    const flow = createMissionFlowState('TARGET_RUN');
    state.player.isOnGround = false;
    state.player.pos = { x: 0, y: 100, z: 3800 };
    damageFlak(combat, combat.flaks[0]!, 10);
    expect(stepMissionFlow(flow, state, combat, FIXED_DT).transition).toBe('SUPPRESS_DEFENSES');

    const flow2 = createMissionFlowState('TARGET_RUN');
    damagePillar(combat, combat.pillars[0]!, 999, 'bomb');
    damagePillar(combat, combat.pillars[1]!, 999, 'bomb');
    expect(stepMissionFlow(flow2, state, combat, FIXED_DT).transition).toBe('GERMAN_RESPONSE');
  });

  it('finishes the active call before priority traffic and takes a queued boundary warning first', () => {
    const state = createInitialGameState();
    const flow = createMissionFlowState('TAKEOFF');
    const combat = createCombatState();
    playRadio(flow, RADIO_LINES.formUp);
    playRadio(flow, RADIO_LINES.fighterDown);
    playRadio(flow, RADIO_LINES.attack);
    expect(flow.radio?.id).toBe(RADIO_LINES.formUp.id);
    expect(flow.radioSerial).toBe(1);
    expect(flow.queuedRadio).toEqual([RADIO_LINES.attack, RADIO_LINES.fighterDown]);
    playRadio(flow, RADIO_LINES.outOfBounds);
    expect(flow.radio?.id).toBe(RADIO_LINES.formUp.id);
    expect(flow.queuedRadio).toEqual([RADIO_LINES.outOfBounds, RADIO_LINES.attack, RADIO_LINES.fighterDown]);

    stepMissionFlow(flow, state, combat, RADIO_LINES.formUp.durationSec);
    expect(flow.radio?.id).toBe(RADIO_LINES.outOfBounds.id);
    expect(flow.radioSerial).toBe(2);
    stepMissionFlow(flow, state, combat, RADIO_LINES.outOfBounds.durationSec);
    expect(flow.radio?.id).toBe(RADIO_LINES.attack.id);
    expect(flow.radioSerial).toBe(3);
  });

  it('drops a queued call from the old phase when its turn coincides with a transition', () => {
    const state = createInitialGameState();
    const flow = createMissionFlowState('TAKEOFF');
    playRadio(flow, RADIO_LINES.takeoff);
    playRadio(flow, RADIO_LINES.fighterDown);
    flow.radio!.remainingSec = FIXED_DT;
    state.player.isOnGround = false;
    state.player.pos.y = 200;

    const result = stepMissionFlow(flow, state, createCombatState(), FIXED_DT);
    expect(result.transition).toBe('FORM_UP');
    expect(flow.radio?.id).toBe(RADIO_LINES.formUp.id);
    expect(flow.queuedRadio).toEqual([]);
  });

  it('queues radio lines, emits one-shot cues and expires banners', () => {
    const state = createInitialGameState();
    const combat = createCombatState();
    const flow = createMissionFlowState('ATTACK_TARGET');
    state.player.isOnGround = false;
    state.player.pos = { x: 80, y: 150, z: 2600 };
    const serial0 = flow.radioSerial;
    damagePillar(combat, combat.pillars[0]!, 10, 'gun');
    stepMissionFlow(flow, state, combat, FIXED_DT);
    expect(flow.firstHitCuePlayed).toBe(true);
    expect(flow.radio?.text).toBe(RADIO_LINES.firstHit.text);
    expect(flow.radioSerial).toBe(serial0 + 1);
    stepForFlow(flow, state, combat, 3.9);
    expect(flow.radio).toBeNull();

    // Three Flaks and the fighter queue further radio lines behind the active cue.
    combat.flaks[2]!.hidden = false;
    combat.flaks[2]!.revealed = true;
    damageFlak(combat, combat.flaks[0]!, 999);
    damageFlak(combat, combat.flaks[1]!, 999);
    damageFlak(combat, combat.flaks[2]!, 999);
    stepMissionFlow(flow, state, combat, FIXED_DT);
    expect(flow.radio?.text).toBe(RADIO_LINES.flakCleared.text);
    combat.fighter.active = true;
    combat.fighter.alive = true;
    damageFighter(combat, 999);
    expect(flow.fighterCuePlayed).toBe(false);
    stepMissionFlow(flow, state, combat, FIXED_DT);
    expect(flow.fighterCuePlayed).toBe(true);
    expect(flow.queuedRadio.some((q) => q.id === 'fighter_down')).toBe(true);
    // Duplicate cue ids are not queued twice.
    clearRadio(flow);
    flow.fighterCuePlayed = false;
    stepMissionFlow(flow, state, combat, FIXED_DT);
    expect(JSON.parse(JSON.stringify(flow.radio)).id).toBe('fighter_down');
    stepMissionFlow(flow, state, combat, FIXED_DT);
    expect(flow.queuedRadio).toHaveLength(0);

    // Banner fades after its duration.
    const state2 = createInitialGameState();
    const flow2 = createMissionFlowState('TAKEOFF');
    state2.player.isOnGround = false;
    state2.player.pos = { x: 0, y: 200, z: 0 };
    stepMissionFlow(flow2, state2, createCombatState(), FIXED_DT);
    expect(flow2.banner?.title).toBe('MISSÃO');
    stepForFlow(flow2, state2, createCombatState(), 3.6);
    expect(flow2.banner).toBeNull();
  });
});

function stepForFlow(flow: MissionFlowState, state: GameState, combat: ReturnType<typeof createCombatState>, seconds: number): void {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i += 1) stepMissionFlow(flow, state, combat, FIXED_DT);
}

describe('Wave 12 Piave approach geometry (south-to-north IP)', () => {
  it('orders formation, IP, and bridge strictly south to north inside the operations area', () => {
    const { formationPoint, ipPoint, piaveBridgePos } = WORLD_CONFIG.landmarks;
    expect(formationPoint.z).toBeLessThan(ipPoint.z);
    expect(ipPoint.z).toBeLessThan(piaveBridgePos.z);
    expect(ipPoint).toEqual({ x: 0, y: 80, z: 1600 });
    expect(ipPoint.z).toBeLessThanOrEqual(WORLD_CONFIG.operationsArea.maxZ - 2000);
  });

  it('reaches TARGET_RUN, SUPPRESS_DEFENSES and ATTACK_TARGET on natural northbound flight without overshooting the bridge', () => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    state.mission.invincible = true;
    const player = state.player;
    const bridge = WORLD_CONFIG.landmarks.piaveBridgePos;
    const maxZ = WORLD_CONFIG.operationsArea.maxZ;

    teleportAir(session, 0, 40, 300, 180);
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('FORM_UP');

    teleportAir(session, 0, 100, WORLD_CONFIG.landmarks.formationPoint.z, 180);
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('NAVIGATE');

    let z = 1100;
    for (let i = 0; i < 900 && session.flow.state === 'NAVIGATE'; i += 1) {
      z += 60 * FIXED_DT;
      teleportAir(session, 0, 100, z, 180);
      session.step(FIXED_DT, makeInput());
    }
    expect(session.flow.state).toBe('TARGET_RUN');
    expect(session.flow.reconSmokeCuePlayed).toBe(true);
    expect(player.pos.z).toBeGreaterThan(WORLD_CONFIG.landmarks.formationPoint.z);
    expect(player.pos.z).toBeLessThan(bridge.z);
    expect(player.pos.z).toBeLessThan(maxZ);

    const targetRunZ = player.pos.z;
    for (let i = 0; i < 900 && session.flow.state === 'TARGET_RUN'; i += 1) {
      z += 60 * FIXED_DT;
      teleportAir(session, 0, 100, z, 180);
      session.step(FIXED_DT, makeInput());
    }
    expect(session.flow.state).toBe('SUPPRESS_DEFENSES');
    expect(player.pos.z).toBeGreaterThan(targetRunZ);
    expect(player.pos.z).toBeLessThan(bridge.z);
    expect(player.pos.z).toBeLessThan(maxZ);

    damageFlak(session.combat, session.combat.flaks[0]!, 999);
    damageFlak(session.combat, session.combat.flaks[1]!, 999);
    z += 60 * FIXED_DT;
    teleportAir(session, 0, 100, z, 180);
    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('ATTACK_TARGET');
    expect(player.pos.z).toBeLessThan(bridge.z);
    expect(player.pos.z).toBeLessThan(maxZ);
  });

  it.each(['idle', 'busy', 'declined'] as const)('reports the selected suppression call when recon is %s', scenario => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    state.mission.invincible = true;
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    session.flow.discovered.train = true;
    clearRadio(session.flow);
    session.takeEvents();

    if (scenario === 'busy') playRadio(session.flow, RADIO_LINES.targetRun);
    const { bridgeMarkerPos, suppressGateRadius } = MISSION_FLOW_CONFIG;
    teleportAir(session, bridgeMarkerPos.x, 100, bridgeMarkerPos.z - suppressGateRadius + 25);
    session.step(FIXED_DT, makeInput(), () => scenario !== 'declined');
    expect(session.flow.state).toBe('SUPPRESS_DEFENSES');
    const selected = scenario === 'declined' ? RADIO_LINES.suppress : RADIO_LINES.spotterRecon;
    const radioEvents = () => session.takeEvents().filter(event => event.type === 'radio');
    if (scenario === 'busy') {
      expect(radioEvents().map(event => event.id)).toEqual([RADIO_LINES.targetRun.id]);
      expect(session.flow.queuedRadio).toEqual([selected]);
      advancePiaveRadio(session.flow, RADIO_LINES.targetRun.durationSec);
      session.step(FIXED_DT, makeInput());
    }
    expect(session.flow.radio?.id).toBe(selected.id);
    expect(radioEvents()).toEqual([{ type: 'radio', id: selected.id, serial: session.flow.radioSerial }]);
  });

  it('keeps a restored target_run checkpoint in TARGET_RUN facing the bridge from 850 m south', () => {
    const { state, session } = makeSession();
    session.newGame();
    session.launchMission();
    state.mission.invincible = true;
    expect(session.jumpToCheckpoint('target_run')).toBe(true);
    const bridge = WORLD_CONFIG.landmarks.piaveBridgePos;
    expect(state.player.pos.x).toBe(80);
    expect(state.player.pos.z).toBe(1600);
    expect(state.player.rotationDeg.y).toBe(180);
    expect(2450 - state.player.pos.z).toBe(850);
    expect(
      Math.hypot(state.player.pos.x - bridge.x, state.player.pos.z - bridge.z),
    ).toBeGreaterThan(750);

    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('TARGET_RUN');
    for (let i = 0; i < Math.round(0.9 / FIXED_DT); i += 1) session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('TARGET_RUN');
    expect(state.player.pos.z).toBeGreaterThan(1600);
    expect(state.player.pos.z).toBeLessThan(bridge.z);
  });
});

describe('MissionSession full-loop playthrough with timed train & truck events', () => {
  it('flies takeoff -> debrief with real controls, autosaves and timed dynamic events', () => {
    const { state, session, storage, mgr } = makeSession();
    expect(state.mission.screen).toBe('menu');
    session.newGame();
    expect(state.mission.screen).toBe('briefing');
    expect(state.mission.campaignStarted).toBe(true);
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(state.mission.checkpointId).toBe('takeoff');
    expect(session.flow.radio?.text).toBe(RADIO_LINES.takeoff.text);
    expect(session.flow.banner).toMatchObject({ title: BANNER_MISSION_START.title, text: BANNER_MISSION_START.text });
    expect(mgr.hasSave()).toBe(true);
    expect(mgr.getLastCheckpoint()).toBe('takeoff');
    expect(state.save.writeCount).toBe(1);
    expect(state.save.continueVisible).toBe(true);
    expect(session.getCheckpointHud()).toMatchObject({ displayName: 'Decolagem', hasSave: true, deathsAtCheckpoint: 0 });
    // Flak hidden until approach, train rolling from t = 0, trucks idle.
    expect(session.combat.flaks[2]!.hidden).toBe(true);
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.escaped).toBe(false);
    expect(session.combat.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(session.combat.trucksStarted).toBe(false);

    const seenStates: string[] = ['TAKEOFF'];
    const recordState = (): void => {
      const label = state.mission.state;
      if (seenStates[seenStates.length - 1] !== label) seenStates.push(label);
    };
    const runUntil = (
      predicate: () => boolean,
      maxSeconds: number,
      inputFn: () => FlightInput,
    ): number => {
      const maxSteps = Math.round(maxSeconds / FIXED_DT);
      for (let i = 0; i < maxSteps; i += 1) {
        if (predicate()) return i * FIXED_DT;
        session.step(FIXED_DT, inputFn());
        recordState();
      }
      return -1;
    };
    // Invincible for the flow run so flak/fighter damage cannot abort the single pass.
    state.mission.invincible = true;

    // -------- TAKEOFF → FORM_UP → NAVIGATE → TARGET_RUN with real flight controls --------
    const DEG = Math.PI / 180;
    const flightBot = (): FlightInput => {
      const p = state.player;
      if (p.isOnGround) {
        return makeInput({ throttleDelta: 1, pitch: p.speed >= 35 ? 1 : 0 });
      }
      const targetPitchDeg = Math.max(-14, Math.min(16, (100 - p.pos.y) * 0.3));
      const desiredRate = (targetPitchDeg - p.rotationDeg.x) * DEG * 1.6;
      const pitchCmd = Math.max(-0.6, Math.min(0.6, (desiredRate - p.pitchRate) * 2.2));
      const thr = p.speed < 52 ? 1 : p.speed > 62 ? -1 : 0;
      return makeInput({ pitch: pitchCmd, throttleDelta: thr });
    };
    const toTargetRun = runUntil(() => session.flow.state === 'TARGET_RUN', 120, flightBot);
    expect(toTargetRun).toBeGreaterThanOrEqual(0);
    recordState();
    expect(state.mission.state).toBe('TARGET_RUN');
    expect(state.mission.stateLabel).toBe('Corrida ao Alvo');
    let sawTargetRunCue = session.flow.radio?.text === RADIO_LINES.targetRun.text;
    for (let i = 0; i < Math.round(4 / FIXED_DT) && !sawTargetRunCue; i += 1) {
      session.step(FIXED_DT, flightBot());
      if (session.flow.radio?.text === RADIO_LINES.targetRun.text) sawTargetRunCue = true;
    }
    expect(sawTargetRunCue).toBe(true);
    // Autosaves happened for each natural transition.
    expect(mgr.getLastCheckpoint()).toBe('target_run');
    expect(storage.getItem(mgr.tmpKey)).toBeNull();
    expect(state.save.writeCount).toBe(4);
    const savedAtTargetRun = mgr.loadSave()!;
    expect(savedAtTargetRun.checkpoint_id).toBe('target_run');
    expect(savedAtTargetRun.state).toBe(3);
    expect(savedAtTargetRun.objectives).toEqual({ progress: { pillar_1: 0 }, completed: [] });
    expect(savedAtTargetRun.campaign.pilot_index).toBe(0);

    // Steam train + 5 boxcars is already rolling on the rail line at the target run.
    const train = session.combat.train;
    expect(train.started).toBe(true);
    expect(train.boxcars).toHaveLength(5);
    expect(trainCars(train)).toHaveLength(6);
    const headStart = train.headS;
    stepFor(session, 1, makeInput());
    expect(train.headS - headStart).toBeCloseTo(TRAIN_CONFIG.speed, 1);
    expect(train.boxcars[0]!.s).toBeCloseTo(
      train.loco.s - (TRAIN_CONFIG.firstBoxcarOffset - TRAIN_CONFIG.locoCenterOffset),
      3,
    );
    for (let i = 0; i < Math.round(30 / FIXED_DT); i += 1) {
      teleportAir(session, 0, 150, 3500, 180);
      session.step(FIXED_DT, makeInput());
    }
    expect(session.flow.state).toBe('TARGET_RUN');
    expect(train.headS - headStart).toBeCloseTo(TRAIN_CONFIG.speed * 31, 0);
    expect(train.escaped).toBe(false);

    // -------- Turn south toward the bridge: SUPPRESS_DEFENSES → ATTACK_TARGET --------
    teleportAir(session, 80, 150, 3600, 0);
    const levelFlight = (): FlightInput => {
      const p = state.player;
      const pitchCmd = Math.max(-0.6, Math.min(0.7, (150 - p.pos.y) * 0.05));
      const thr = p.speed < 55 ? 1 : p.speed > 63 ? -1 : 0;
      return makeInput({ pitch: pitchCmd, throttleDelta: thr });
    };
    const toSuppress = runUntil(() => session.flow.state === 'SUPPRESS_DEFENSES', 30, levelFlight);
    expect(toSuppress).toBeGreaterThanOrEqual(0);
    recordState();
    expect(session.flow.radio?.text).toBe(RADIO_LINES.suppress.text);

    // Bombsight-guided bombing: drop on a live pillar once the predicted impact matches it.
    let bombPressed = false;
    const bombBot = (): FlightInput => {
      const base = levelFlight();
      const p = state.player;
      let drop = false;
      const activeBomb = session.combat.bombs.items.some((b) => b.active);
      if (!bombPressed && !activeBomb && session.combat.bombsRemaining > 0 && !p.isOnGround) {
        const release = bombReleaseState(p);
        const impact = predictBallisticImpact(
          release.pos,
          release.vel,
          TARGETS_CONFIG.deckHitY,
          BOMB_CONFIG.ttlSec,
        );
        drop =
          impact.pos.z >= 0 &&
          session.combat.pillars.some(
            (pl) =>
              !pl.destroyed &&
              Math.abs(impact.pos.z - pl.pos.z) <= 5 &&
              Math.abs(impact.pos.x - pl.pos.x) <= 8,
          );
      }
      bombPressed = drop;
      return drop ? makeInput({ ...base, bomb: true }) : base;
    };
    const toAttack = runUntil(() => session.flow.state === 'ATTACK_TARGET', 30, bombBot);
    expect(toAttack).toBeGreaterThanOrEqual(0);
    recordState();
    expect([session.flow.radio, ...session.flow.queuedRadio].map((line) => line?.id)).toContain(RADIO_LINES.attack.id);

    for (let pass = 0; pass < 3 && session.flow.state === 'ATTACK_TARGET'; pass += 1) {
      if (pass > 0) {
        teleportAir(session, 80, 150, 3600, 0);
        bombPressed = false;
      }
      runUntil(() => session.flow.state === 'GERMAN_RESPONSE', 25, bombBot);
    }
    expect(session.flow.state).toBe('GERMAN_RESPONSE');
    recordState();
    expect(isBridgeDestroyed(session.combat)).toBe(true);
    expect(session.combat.pillars.filter((p) => p.destroyed).length).toBeGreaterThanOrEqual(2);
    expect(state.mission.objectives.completed).toEqual(['pillar_1']);
    expect(state.mission.score).toBe(1);
    expect([session.flow.radio, ...session.flow.queuedRadio].map((line) => line?.id)).toContain(RADIO_LINES.germanResponse.id);

    // Timed event 2: 6 supply trucks flee once the bridge is attacked.
    expect(session.combat.strikeStarted).toBe(true);
    expect(session.combat.trucksStarted).toBe(true);
    const trucks = session.combat.trucks;
    expect(trucks).toHaveLength(6);
    expect(trucks.every((t) => t.active && !t.destroyed && !t.escaped)).toBe(true);
    const truckHeadX = trucks[0]!.pos.x;
    stepFor(session, 1, makeInput());
    expect(trucks[0]!.pos.x).toBeLessThan(truckHeadX - 10);

    // Timed event 3: Bf-109 scrambles on GERMAN_RESPONSE after spawnDelay.
    expect(session.combat.attackStarted).toBe(true);
    stepFor(session, 1.4, makeInput());
    expect(session.combat.fighter.active).toBe(true);
    expect(session.combat.fighter.alive).toBe(true);

    // Secondary targets knocked out for the debrief counters.
    damageTruck(session.combat, trucks[0]!, 999, 'bomb');
    expect(countDestroyedTrucks(session.combat)).toBe(1);
    const trainLiveAtDebrief = !session.combat.train.escaped;
    if (trainLiveAtDebrief) {
      damageTrainCar(session.combat, session.combat.train.boxcars[0]!, 999, 'gun');
      damageTrainCar(session.combat, session.combat.train.loco, 999, 'gun');
    }
    damageFlak(session.combat, session.combat.flaks[0]!, 999);
    // The earlier bomb blast on the deck may also have caught a boxcar.
    const boxcarsDestroyedBeforeEgress = countDestroyedBoxcars(session.combat);
    const locoDestroyedAtDebrief = session.combat.train.loco.destroyed;
    expect(boxcarsDestroyedBeforeEgress).toBeGreaterThanOrEqual(1);

    // -------- GERMAN_RESPONSE (8 s) → EGRESS → RETURN_TO_BASE → DEBRIEFING --------
    const toEgress = runUntil(() => session.flow.state === 'EGRESS', 12, levelFlight);
    expect(toEgress).toBeGreaterThanOrEqual(0);
    recordState();
    expect([session.flow.radio, ...session.flow.queuedRadio].map((line) => line?.id)).toContain(RADIO_LINES.egress.id);
    expect(mgr.loadSave()!.checkpoint_id).toBe('target_run');
    const writesAtEgress = state.save.writeCount;

    // Let the egress cue finish so the return-to-base call is heard immediately.
    for (let i = 0; i < Math.round(4.6 / FIXED_DT); i += 1) {
      teleportAir(session, 80, 150, 3000, 0);
      session.step(FIXED_DT, levelFlight());
    }
    expect(session.flow.state).toBe('EGRESS');
    expect(session.flow.banner).toBeNull();
    teleportAir(session, 80, 150, 1600, 0);
    const toReturn = runUntil(() => session.flow.state === 'RETURN_TO_BASE', 5, levelFlight);
    expect(toReturn).toBeGreaterThanOrEqual(0);
    recordState();
    expect([session.flow.radio, ...session.flow.queuedRadio].map((line) => line?.id)).toContain(RADIO_LINES.returnToBase.id);
    expect(session.flow.banner).toBeNull();
    expect(state.save.writeCount).toBe(writesAtEgress + 1);
    expect(mgr.loadSave()!.progress?.phase).toBe('RETURN_TO_BASE');

    landAtPiave(session);
    recordState();
    expect(seenStates).toEqual([
      'TAKEOFF',
      'FORM_UP',
      'NAVIGATE',
      'TARGET_RUN',
      'SUPPRESS_DEFENSES',
      'ATTACK_TARGET',
      'GERMAN_RESPONSE',
      'EGRESS',
      'RETURN_TO_BASE',
      'DEBRIEFING',
    ]);
    expect(state.mission.screen).toBe('debrief');
    expect(state.mission.missionIndex).toBe(1);

    const debrief = session.getDebrief()!;
    expect(debrief).toMatchObject({
      outcome: 'debrief',
      bridgeDestroyed: true,
      locomotiveDestroyed: locoDestroyedAtDebrief,
      boxcarsDestroyed: boxcarsDestroyedBeforeEgress,
      boxcarsTotal: 5,
      flaksDestroyed: 1,
      flaksTotal: 3,
      trucksDestroyed: 1,
      trucksTotal: 6,
      fightersDestroyed: 0,
      integrityPct: 100,
      resultText: DEBRIEF_RESULT_TEXT,
    });
    expect(debrief).not.toHaveProperty('grade');
    expect(debrief.rating.stars).toBeGreaterThanOrEqual(1);
    expect(debrief.rating.stars).toBeLessThanOrEqual(5);
    expect(debrief.rating.rankLabel).toBeTruthy();
    expect(debrief.rating.factors.hullPct).toBe(100);
    expect(debrief.rating.factors.pilotsLost).toBe(0);
    expect(debrief.rating.secondariesHit).toBeGreaterThanOrEqual(locoDestroyedAtDebrief ? 1 : 0);
    expect(debrief.rating.groups.flak).toBe(false);
    expect(debrief.rating.groups.boxcars).toBe(false);
    expect(debrief.rating.groups.trucks).toBe(false);
    expect(debrief.rating.groups.fighters).toBe(false);
    expect(debrief.rating.groups.loco).toBe(locoDestroyedAtDebrief);
    expect(debrief.telemetry).toMatchObject({
      roundsFired: 0,
      roundsHit: 0,
      bombsHitPct: 100,
      minIntegrityPct: 100,
      damageTakenPct: 0,
    });
    expect(debrief.telemetry.bombsDropped).toBeGreaterThanOrEqual(1);
    expect(debrief.telemetry.bombsHit).toBeGreaterThanOrEqual(1);
    expect(debrief.missionTimeText).toMatch(/^\d{2}:\d{2}$/);

    expect(mgr.saveFileExists()).toBe(true);
    expect(mgr.hasSave()).toBe(false);
    expect(mgr.loadSave()?.campaign.completed).toBe(true);
    expect(state.save.fileExists).toBe(true);
    expect(state.save.status).toBe('valid');
    expect(state.save.continueVisible).toBe(true);
    expect(state.save.invalidSaveNotice).toBe(false);
    expect(state.save.completedNotice).toBe(false);
    expect(state.mission.checkpointId).toBe('target_run');

    // VOAR NOVAMENTE starts a separate sortie and preserves the completed campaign.
    const bytes = storage.dump();
    session.retryMissionFromDebrief();
    expect(state.mission.screen).toBe('briefing');
    expect(state.mission.missionIndex).toBe(0);
    expect(storage.dump()).toEqual(bytes);
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(session.flow.banner).toMatchObject({ title: 'MISSÃO', text: 'Decole da pista' });
    expect(mgr.hasSave()).toBe(false);
    expect(storage.dump()).toEqual(bytes);
    expect(state.save.continueVisible).toBe(true);
    expect(state.save.invalidSaveNotice).toBe(false);
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.escaped).toBe(false);
    expect(session.combat.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(session.combat.trucksStarted).toBe(false);
  });

  it('train keeps rolling across the bridge and escapes; trucks escape after travelling their route', () => {
    const combat = createCombatState();
    const train = combat.train;
    expect(train.started).toBe(true);
    let t = 0;
    let enteredDeck = false;
    let passedDeck = false;
    while (t < 240 && !train.escaped) {
      stepTrain(combat, FIXED_DT);
      t += FIXED_DT;
      expect(train.stopped).toBe(false);
      if (train.loco.pos.z >= 2280 && train.loco.pos.z <= 2620) {
        enteredDeck = true;
        expect(train.loco.pos.x).toBeCloseTo(TRAIN_CONFIG.trackX, 5);
        expect(train.loco.pos.y).toBeCloseTo(TRAIN_CONFIG.y, 5);
      }
      if (enteredDeck && train.loco.pos.z > 2620) passedDeck = true;
    }
    expect(enteredDeck).toBe(true);
    expect(passedDeck).toBe(true);
    expect(train.escaped).toBe(true);
    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    expect(candidates.some((c) => c.id.startsWith('train:'))).toBe(false);

    const combat2 = createCombatState();
    expect(startTrucks(combat2)).toBe(true);
    expect(startTrucks(combat2)).toBe(false);
    expect(Math.hypot(TRUCKS_CONFIG.fleeDir.x, TRUCKS_CONFIG.fleeDir.z)).toBeCloseTo(1, 2);
    for (let i = 0; i < Math.ceil(140 / FIXED_DT); i += 1) stepTrucks(combat2, FIXED_DT);
    expect(combat2.trucks.every((t) => t.escaped && !t.active)).toBe(true);
    // Route stays on the south bank, never crossing the river channel (z < 2300).
    expect(combat2.trucks.every((t) => t.pos.z < 2300)).toBe(true);
  });
});

describe('Combat timed events: train, boxcars, trucks and hidden Flak hit rules', () => {
  function combatHarness() {
    const state = createInitialGameState();
    state.mission.screen = 'mission';
    const combat = createCombatState();
    const rng = createRng(99);
    let damageTaken = 0;
    return {
      state,
      combat,
      step(input: Partial<FlightInput>, frames = 1) {
        for (let i = 0; i < frames; i += 1) {
          stepCombat(state, combat, { ...createFlightInput(), ...input }, FIXED_DT, rng, GROUND_Y, {
            onPlayerDamage: (a) => {
              damageTaken += a;
            },
          });
        }
      },
      get damageTaken() {
        return damageTaken;
      },
    };
  }

  it('airborne guns lock and destroy the crossing locomotive', () => {
    const h = combatHarness();
    for (let i = 0; i < Math.ceil(60 / FIXED_DT); i += 1) stepTrain(h.combat, FIXED_DT);
    const loco = h.combat.train.loco;
    const p = h.state.player;
    p.isOnGround = false;
    p.takeoffMode = false;
    p.altitudeAgl = 100;
    p.pos.x = loco.pos.x;
    p.pos.y = loco.pos.y;
    p.pos.z = loco.pos.z + 140;
    p.rotationDeg.x = 0;
    p.rotationDeg.y = 0;
    p.rotationDeg.z = 0;
    h.step({ fire: true }, 24);
    expect(h.combat.lockedTargetId.startsWith('train:')).toBe(true);
    expect(loco.health).toBeLessThan(loco.maxHealth);
    expect(h.combat.strikeStarted).toBe(true);
    let sawTrainExplosion = false;
    for (let i = 0; i < 240 && !loco.destroyed; i += 1) {
      h.step({ fire: true }, 1);
      if (h.combat.explosions.some((e) => e.kind === 'train')) sawTrainExplosion = true;
    }
    expect(loco.destroyed).toBe(true);
    expect(loco.destroyedPos).not.toBeNull();
    expect(sawTrainExplosion).toBe(true);
  });

  it('gunfire and blast damage destroy fleeing trucks and boxcars', () => {
    const h = combatHarness();
    damagePillar(h.combat, h.combat.pillars[0]!, 1, 'gun');
    expect(h.combat.strikeStarted).toBe(true);
    h.step({}, 1);
    expect(h.combat.trucksStarted).toBe(true);
    const leadTruck = h.combat.trucks[0]!;
    const before = { ...leadTruck.pos };
    h.step({}, 30);
    expect(leadTruck.pos.x).toBeLessThan(before.x);
    expect(leadTruck.pos.z).toBeLessThan(before.z);

    // Blast on the convoy and on the train.
    const loco = h.combat.train.loco;
    const boxcar = h.combat.train.boxcars[0]!;
    applyBlastDamage(h.combat, { x: boxcar.pos.x, y: boxcar.pos.y, z: boxcar.pos.z }, 42, 160, 0.35, 'bomb');
    expect(boxcar.destroyed).toBe(true);
    expect(loco.health).toBeLessThan(loco.maxHealth);
    const survivor = h.combat.trucks.find((t) => t.active && !t.destroyed)!;
    applyBlastDamage(h.combat, { x: survivor.pos.x, y: survivor.pos.y + 1.6, z: survivor.pos.z }, 42, 160, 0.35, 'bomb');
    expect(survivor.destroyed).toBe(true);
    expect(survivor.active).toBe(false);
    const destroyedPos = { ...survivor.pos };
    h.step({}, 30);
    expect(survivor.pos).toEqual(destroyedPos);
  });

  it('hidden third Flak reveals on close approach and joins the 3-emplacement count', () => {
    const combat = createCombatState();
    expect(combat.flaks).toHaveLength(3);
    expect(combat.flaks.map((f) => f.id)).toEqual(['flak_south', 'flak_north', 'flak_east']);
    expect(combat.flaks[2]!.hidden).toBe(true);
    expect(combat.flaks[2]!.revealed).toBe(false);
    const candidates: AimCandidate[] = [];
    getAimCandidates(combat, candidates);
    expect(candidates.some((c) => c.id === 'flak:flak_east')).toBe(false);

    const state = createInitialGameState();
    state.player.isOnGround = false;
    // 1624 m from the hidden gun: far beyond revealRange (900) and detectRange (1300).
    state.player.pos = { x: 0, y: 200, z: 600 };
    const rng = createRng(5);
    for (let i = 0; i < 180; i += 1) {
      stepCombat(state, combat, createFlightInput(), FIXED_DT, rng, GROUND_Y, { onPlayerDamage: () => undefined });
    }
    expect(combat.flaks[2]!.shotsFired).toBe(0);
    expect(combat.flaks[2]!.hidden).toBe(true);

    state.player.pos = { x: 260, y: 180, z: 2250 };
    for (let i = 0; i < 60 * 4; i += 1) {
      stepCombat(state, combat, createFlightInput(), FIXED_DT, rng, GROUND_Y, { onPlayerDamage: () => undefined });
    }
    expect(combat.flaks[2]!.hidden).toBe(false);
    expect(combat.flaks[2]!.revealed).toBe(true);
    expect(combat.flaks[2]!.shotsFired).toBeGreaterThan(0);
    damageFlak(combat, combat.flaks[0]!, 999);
    damageFlak(combat, combat.flaks[1]!, 999);
    damageFlak(combat, combat.flaks[2]!, 999);
    expect(countDestroyedFlaks(combat)).toBe(3);
    expect(FLAK_CONFIG.revealRange).toBe(900);
  });
});

describe('MissionSession save, restore, death, continue and menu semantics', () => {
  function launchNewGame(session: MissionSession): void {
    session.newGame();
    session.launchMission();
  }

  it('Continue restores the checkpoint snapshot without rewriting the save', () => {
    const first = makeSession();
    launchNewGame(first.session);
    flyToFormUp(first.session);
    expect(first.session.flow.state).toBe('FORM_UP');
    first.state.mission.pilotIndex = 1;
    first.state.mission.deadPilots = ['Ten. Rui Moreira Lima'];
    first.state.mission.pilotsLostThisMission = 1;
    first.state.mission.pilotsRemaining = 5;
    first.state.mission.score = 2;
    first.state.mission.objectives = { progress: { pillar_1: 1 }, completed: ['pillar_1'] };
    first.state.player.health = 63;
    flyToNavigate(first.session);
    expect(first.state.mission.state).toBe('NAVIGATE');
    expect(first.state.save.writeCount).toBe(3);
    expect(first.mgr.getLastCheckpoint()).toBe('navigate');
    // One non-fatal crash persists deaths_at_checkpoint = 1 in the navigate snapshot, then reloads in place.
    first.session.killPlayer();
    expect(first.state.mission.deathsAtCheckpoint).toBe(1);
    stepUntil(first.session, () => !first.state.player.isDead, 2);
    expect(first.state.player.isDead).toBe(false);
    const snapshot = first.mgr.loadSave()!;
    expect(snapshot.checkpoint_id).toBe('navigate');
    expect(snapshot.state).toBe(2);
    expect(snapshot.deaths_at_checkpoint).toBe(1);
    expect(snapshot.player.health).toBe(63);
    expect(snapshot.player.position[1]).toBeGreaterThan(95);
    expect(snapshot.player.position[1]).toBeLessThan(105);
    expect(snapshot.player.position[2]).toBeGreaterThan(975);
    expect(snapshot.campaign.pilot_index).toBe(1);
    expect(snapshot.campaign.dead_pilots).toEqual(['Ten. Rui Moreira Lima']);
    expect(snapshot.campaign.pilots_lost_this_mission).toBe(1);
    expect(snapshot.campaign.score).toBe(2);
    expect(snapshot.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    const savedBefore = first.storage.dump();
    expect(first.state.save.writeCount).toBe(4);

    // New browsing session sharing localStorage.
    const second = makeSession();
    second.storage.restore(savedBefore);
    second.session.bootToMenu();
    expect(second.state.save.continueVisible).toBe(true);
    expect(second.state.save.invalidSaveNotice).toBe(false);
    expect(second.session.continueFromMenu()).toBe(true);
    expect(second.state.mission.screen).toBe('briefing');
    expect(second.state.mission.pilotIndex).toBe(1);
    expect(second.state.mission.deadPilots).toEqual(['Ten. Rui Moreira Lima']);
    expect(second.state.mission.deathsAtCheckpoint).toBe(1);
    expect(second.state.mission.score).toBe(2);
    expect(second.state.mission.hasPendingRestore).toBe(true);
    expect(second.state.mission.pendingCheckpointId).toBe('navigate');
    expect(second.state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    expect(second.storage.dump()).toEqual(savedBefore);

    second.session.launchMission();
    expect(second.state.mission.screen).toBe('mission');
    expect(second.state.mission.state).toBe('NAVIGATE');
    expect(second.state.mission.stateLabel).toBe('Navegação');
    expect(second.state.mission.checkpointId).toBe('navigate');
    expect(second.state.mission.hasPendingRestore).toBe(false);
    expect(second.session.flow.state).toBe('NAVIGATE');
    expect(second.session.flow.radio).toBeNull();
    expect(second.session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: 'Navegação' });
    expect(second.state.player.pos.x).toBeCloseTo(snapshot.player.position[0], 3);
    expect(second.state.player.pos.y).toBeCloseTo(snapshot.player.position[1], 3);
    expect(second.state.player.pos.z).toBeCloseTo(snapshot.player.position[2], 3);
    expect(second.state.player.speed).toBeCloseTo(snapshot.player.speed, 3);
    expect(second.state.player.health).toBe(63);
    expect(second.state.player.isOnGround).toBe(false);
    expect(second.state.player.rotationDeg.y).toBeCloseTo(180, 3);
    expect(second.state.mission.deathsAtCheckpoint).toBe(1);
    expect(second.state.mission.pilotIndex).toBe(1);
    expect(second.state.mission.pilotsRemaining).toBe(5);
    expect(second.state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    // No save write happened on Continue/launch.
    expect(second.storage.dump()).toEqual(savedBefore);
    expect(second.state.save.writeCount).toBe(0);
    expect(second.session.getCheckpointHud()).toMatchObject({
      displayName: 'Navegação',
      deathsAtCheckpoint: 1,
      maxDeathsAtCheckpoint: 3,
      hasSave: true,
    });
    // Restored checkpoint does not re-trigger the next transition by itself.
    stepFor(second.session, 0.5, makeInput());
    expect(second.session.flow.state).toBe('NAVIGATE');
  });

  it('disabled or unknown pending checkpoints fall back to the takeoff checkpoint banner', () => {
    const { state, session, storage } = makeSession();
    launchNewGame(session);
    const before = storage.dump();
    const writeCount = state.save.writeCount;
    state.mission.pendingCheckpointId = 'attack_target';
    state.mission.hasPendingRestore = true;
    state.mission.pendingSnapshot = null;
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(state.mission.checkpointId).toBe('takeoff');
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: 'Decolagem' });
    expect(session.flow.radio).toBeNull();
    expect(storage.dump()).toEqual(before);
    expect(state.save.writeCount).toBe(writeCount);
    expect(state.mission.hasPendingRestore).toBe(false);
  });

  it('death reloads in place from the last autosave with full health, keeping live deaths and losing pilots on the 3rd', () => {
    const { state, session, mgr } = makeSession();
    launchNewGame(session);
    flyToFormUp(session);
    flyToNavigate(session);
    flyToTargetRun(session);
    expect(session.flow.state).toBe('TARGET_RUN');
    const snapshot = mgr.loadSave()!;
    expect(snapshot.checkpoint_id).toBe('target_run');
    const writesAfterAutosave = state.save.writeCount;
    expect(writesAfterAutosave).toBe(4);

    // Injure aircraft, then crash (real crash path).
    state.player.health = 37;
    session.killPlayer();
    expect(state.player.isDead).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(state.mission.screen).toBe('mission');
    expect(state.save.writeCount).toBe(writesAfterAutosave + 1);
    const persisted = mgr.loadSave()!;
    expect(persisted.checkpoint_id).toBe('target_run');
    expect(persisted.deaths_at_checkpoint).toBe(1);
    // persistDeathState only rewrites campaign/deaths/saved_at; the snapshot payload stays intact.
    expect(persisted.player.health).toBe(snapshot.player.health);
    expect(persisted.player.position).toEqual(snapshot.player.position);

    // 1.5 s death delay, then in-place restore: full health, saved spawn, CHECKPOINT banner, same deaths.
    stepFor(session, 1.4, makeInput());
    expect(state.player.isDead).toBe(true);
    const waited = stepUntil(session, () => !state.player.isDead, 1);
    expect(waited).toBeGreaterThanOrEqual(0);
    expect(state.player.health).toBe(100);
    expect(state.player.pos.x).toBeCloseTo(snapshot.player.position[0], 3);
    expect(state.player.pos.y).toBeCloseTo(snapshot.player.position[1], 3);
    expect(state.player.pos.z).toBeCloseTo(snapshot.player.position[2], 3);
    expect(state.mission.state).toBe('TARGET_RUN');
    expect(session.flow.state).toBe('TARGET_RUN');
    expect(session.flow.radio).toBeNull();
    expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: 'Corrida ao Alvo' });
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(state.mission.pilotIndex).toBe(0);
    expect(state.save.writeCount).toBe(writesAfterAutosave + 1);
    expect(session.getCheckpointHud()).toMatchObject({
      displayName: 'Corrida ao Alvo',
      deathsAtCheckpoint: 1,
      hasSave: true,
    });

    // Deaths 2 and 3: the third loses the named pilot and resets the counter.
    session.killPlayer();
    stepUntil(session, () => !state.player.isDead, 2);
    expect(state.mission.deathsAtCheckpoint).toBe(2);
    expect(state.player.isDead).toBe(false);
    expect(state.player.health).toBe(100);

    session.killPlayer();
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.deadPilots).toEqual(['Ten. Rui Moreira Lima']);
    expect(state.mission.pilotIndex).toBe(1);
    expect(state.mission.pilotsLostThisMission).toBe(1);
    expect(state.mission.pilotsRemaining).toBe(5);
    expect(mgr.loadSave()!.campaign.dead_pilots).toEqual(['Ten. Rui Moreira Lima']);
    expect(mgr.loadSave()!.deaths_at_checkpoint).toBe(0);
    stepUntil(session, () => !state.player.isDead, 2);
    expect(state.player.isDead).toBe(false);
    expect(state.player.health).toBe(100);
    expect(state.mission.pilotIndex).toBe(1);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.state).toBe('TARGET_RUN');
    expect(session.getCheckpointHud()).toMatchObject({ deathsAtCheckpoint: 0, hasSave: true });
  });

  it('losing the sixth pilot ends in GAME_OVER; Continue hidden; Reorganize resets without deleting', () => {
    const { state, session, storage, mgr } = makeSession();
    launchNewGame(session);
    flyToFormUp(session);
    expect(session.flow.state).toBe('FORM_UP');
    state.mission.pilotIndex = 5;
    state.mission.pilotsRemaining = 1;
    state.mission.deadPilots = ['a', 'b', 'c', 'd', 'e'];
    state.mission.deathsAtCheckpoint = 2;
    session.killPlayer();
    expect(state.mission.pilotIndex).toBe(6);
    expect(state.mission.deadPilots).toHaveLength(6);
    expect(state.mission.deadPilots[5]).toBe('Ten. Josino Maia');
    expect(state.mission.screen).toBe('mission');
    expect(mgr.loadSave()).toBeNull();
    expect(mgr.saveFileExists()).toBe(true);
    stepUntil(session, () => state.mission.screen === 'game_over', 2);
    expect(state.mission.screen).toBe('game_over');
    expect(session.getDebrief()!).toMatchObject({ outcome: 'game_over' });
    expect(state.save.continueVisible).toBe(false);
    expect(state.save.invalidSaveNotice).toBe(true);
    expect(state.save.fileExists).toBe(true);
    expect(storage.getItem(mgr.key)).not.toBeNull();

    session.returnToMenu();
    expect(state.mission.screen).toBe('menu');
    expect(state.save.continueVisible).toBe(false);
    expect(session.continueFromMenu()).toBe(false);
    expect(state.mission.screen).toBe('menu');

    // Reorganizar: campaign reset in memory, disk file byte-identical.
    const bytesOnDisk = storage.dump();
    session.organizeSquadronFromGameOver();
    expect(state.mission.screen).toBe('briefing');
    expect(state.mission.pilotIndex).toBe(0);
    expect(state.mission.deadPilots).toEqual([]);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(state.mission.pilotsRemaining).toBe(6);
    expect(state.mission.campaignStarted).toBe(true);
    expect(storage.dump()).toEqual(bytesOnDisk);
    session.launchMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.state).toBe('TAKEOFF');
    expect(session.flow.banner).toMatchObject({ title: 'MISSÃO', text: 'Decole da pista' });
    expect(mgr.hasSave()).toBe(true);
    expect(mgr.loadSave()!.checkpoint_id).toBe('takeoff');
    expect(state.mission.pilotIndex).toBe(0);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
  });

  it('clears the save on New Game and restores the saved checkpoint on direct-run death without writing', () => {
    const { state, session, storage, mgr } = makeSession();
    launchNewGame(session);
    flyToFormUp(session);
    expect(mgr.getLastCheckpoint()).toBe('form_up');
    const saved = storage.dump();

    // New Game clears the campaign save and retains chapter unlocks.
    session.newGame();
    expect(mgr.saveFileExists()).toBe(false);
    expect(mgr.getUnlockedChapters()).toEqual(['prologue', 'suffolk', 'piave']);
    expect(state.save.continueVisible).toBe(false);
    expect(state.mission.campaignStarted).toBe(true);

    // Direct run (QA F6): no writes even with transitions, deaths and savable states.
    storage.restore(saved);
    session.bootToMenu();
    const writeCountBefore = state.save.writeCount;
    expect(mgr.hasSave()).toBe(true);
    session.beginDirectMission();
    expect(state.mission.screen).toBe('mission');
    expect(state.mission.campaignStarted).toBe(false);
    expect(state.mission.state).toBe('TAKEOFF');
    expect(session.flow.banner).toMatchObject({ title: 'MISSÃO', text: 'Decole da pista' });
    expect(session.flow.radio?.text).toBe(RADIO_LINES.takeoff.text);
    expect(session.getCheckpointHud().displayName).toBe('Decolagem');
    expect(session.getCheckpointHud().hasSave).toBe(true);
    const bytes = storage.dump();
    flyToFormUp(session);
    expect(session.flow.state).toBe('FORM_UP');
    flyToNavigate(session);
    expect(session.flow.state).toBe('NAVIGATE');
    expect(storage.dump()).toEqual(bytes);
    expect(state.save.writeCount).toBe(writeCountBefore);
    session.killPlayer();
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    stepUntil(session, () => !state.player.isDead, 2);
    expect(state.player.isDead).toBe(false);
    expect(state.player.health).toBe(100);
    // Death restore in a direct run still loads the checkpoint from the valid save on disk
    // (the pre-existing form_up snapshot here), and never writes.
    expect(state.mission.state).toBe('FORM_UP');
    expect(state.mission.checkpointId).toBe('form_up');
    expect(storage.dump()).toEqual(bytes);
  });
});

describe('F9 debug jump invariants (jumpToCheckpoint)', () => {
  it('jumps to enabled checkpoints in-memory only, leaving save, deaths, campaign, pending and objectives untouched', () => {
    const { state, session, storage, mgr } = makeSession();
    session.newGame();
    session.launchMission();
    const radioBefore = session.flow.radio?.text;
    const remainingBefore = session.flow.radio?.remainingSec ?? 0;

    flyToFormUp(session);
    expect(session.flow.state).toBe('FORM_UP');
    flyToNavigate(session);
    expect(session.flow.state).toBe('NAVIGATE');
    const dumpBefore = storage.dump();
    const writeCountBefore = state.save.writeCount;
    expect(writeCountBefore).toBe(3);
    const queueDepthBefore = session.flow.queuedRadio.length;
    session.flow.queuedRadio.push({ ...RADIO_LINES.fighterDown });
    state.mission.deathsAtCheckpoint = 2;
    state.mission.pilotIndex = 1;
    state.mission.deadPilots = ['Ten. Rui Moreira Lima'];
    state.mission.objectives = { progress: { pillar_1: 1 }, completed: ['pillar_1'] };
    state.mission.score = 4;
    state.mission.pendingCheckpointId = 'form_up';
    state.mission.hasPendingRestore = true;

    const jump = (id: string): boolean => session.jumpToCheckpoint(id);

    // Disabled / unknown / non-registry ids are rejected without side effects.
    for (const bad of ['target_identified', 'attack_target', 'egress', 'return_to_base', 'debriefing', 'nope', '']) {
      const prevState = session.flow.state;
      expect(jump(bad)).toBe(false);
      expect(session.flow.state).toBe(prevState);
      expect(state.mission.state).toBe(prevState);
    }

    const cases: Array<{ id: string; state: string; label: string; pos: [number, number, number]; ground: boolean }> = [
      { id: 'form_up', state: 'FORM_UP', label: 'Formação', pos: [0, 100, 600], ground: false },
      { id: 'navigate', state: 'NAVIGATE', label: 'Navegação', pos: [0, 100, 1150], ground: false },
      { id: 'target_run', state: 'TARGET_RUN', label: 'Corrida ao Alvo', pos: [80, 100, 1600], ground: false },
      { id: 'takeoff', state: 'TAKEOFF', label: 'Decolagem', pos: [0, 1.6, -690], ground: true },
      { id: 'form_up', state: 'FORM_UP', label: 'Formação', pos: [0, 100, 600], ground: false },
      { id: 'form_up', state: 'FORM_UP', label: 'Formação', pos: [0, 100, 600], ground: false },
    ];
    for (const c of cases) {
      expect(jump(c.id)).toBe(true);
      expect(state.mission.screen).toBe('mission');
      expect(state.mission.state).toBe(c.state);
      expect(session.flow.state).toBe(c.state);
      expect(state.mission.checkpointId).toBe(c.id);
      expect(state.mission.checkpointLabel).toBe(c.label);
      expect(state.player.pos.x).toBeCloseTo(c.pos[0], 3);
      expect(state.player.pos.y).toBeCloseTo(c.pos[1], 3);
      expect(state.player.pos.z).toBeCloseTo(c.pos[2], 3);
      expect(state.player.isOnGround).toBe(c.ground);
      expect(state.player.isDead).toBe(false);
      expect(state.player.health).toBe(state.player.maxHealth);
      expect(state.player.ammo).toBe(state.player.maxAmmo);
      expect(session.flow.banner).toMatchObject({ title: 'CHECKPOINT', text: c.label });
      expect(session.flow.radio?.text).toBe(radioBefore);
      expect(session.flow.queuedRadio).toHaveLength(queueDepthBefore + 1);
      expect(state.mission.deathsAtCheckpoint).toBe(2);
      expect(state.mission.pilotIndex).toBe(1);
      expect(state.mission.deadPilots).toEqual(['Ten. Rui Moreira Lima']);
      expect(state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
      expect(state.mission.score).toBe(4);
      expect(state.mission.pendingCheckpointId).toBe('form_up');
      expect(state.mission.hasPendingRestore).toBe(true);
      expect(storage.dump()).toEqual(dumpBefore);
      expect(state.save.writeCount).toBe(writeCountBefore);
      expect(session.getCheckpointHud()).toMatchObject({
        displayName: c.label,
        deathsAtCheckpoint: 2,
        maxDeathsAtCheckpoint: 3,
        hasSave: true,
      });
    }
    expect(remainingBefore).toBeGreaterThan(0);

    // Every checkpoint jump restarts the always-running train schedule at t = 0.
    expect(jump('form_up')).toBe(true);
    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('FORM_UP');
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.loco.pos.z).toBeGreaterThan(TRAIN_CONFIG.startLocoZ);
    expect(jump('target_run')).toBe(true);
    // Spawn faces +Z toward the bridge (80, 2450), 850 m south and closing.
    expect(state.player.rotationDeg.y).toBeCloseTo(180, 3);
    expect(state.player.pos.z).toBeCloseTo(1600, 3);
    session.step(FIXED_DT, makeInput());
    expect(session.flow.state).toBe('TARGET_RUN');
    expect(state.player.pos.z).toBeGreaterThan(1600);
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.loco.pos.z).toBeGreaterThan(TRAIN_CONFIG.startLocoZ);
    expect(session.combat.train.escaped).toBe(false);

    // Jump resets combat targets while objectives remain untouched.
    damagePillar(session.combat, session.combat.pillars[0]!, 999, 'bomb');
    damageTrainCar(session.combat, session.combat.train.loco, 999, 'gun');
    expect(jump('navigate')).toBe(true);
    expect(session.combat.pillars[0]!.destroyed).toBe(false);
    expect(session.combat.train.started).toBe(true);
    expect(session.combat.train.loco.destroyed).toBe(false);
    expect(session.combat.train.stopRequested).toBe(false);
    expect(session.combat.train.loco.pos.z).toBeCloseTo(TRAIN_CONFIG.startLocoZ, 0);
    expect(state.mission.objectives).toEqual({ progress: { pillar_1: 1 }, completed: ['pillar_1'] });
    expect(state.mission.deathsAtCheckpoint).toBe(2);
    expect(session.combat.flaks[0]!.shotsFired).toBe(0);
    expect(mgr.getLastCheckpoint()).toBe('navigate');

    // Jump is rejected outside the mission screen.
    session.returnToMenu();
    expect(session.jumpToCheckpoint('navigate')).toBe(false);
    expect(state.mission.screen).toBe('menu');
  });

  it('a later natural autosave after a jump resets deaths through the real checkpoint path', () => {
    const { state, session, mgr } = makeSession();
    session.newGame();
    session.launchMission();
    state.mission.deathsAtCheckpoint = 2;
    expect(session.jumpToCheckpoint('form_up')).toBe(true);
    expect(state.mission.deathsAtCheckpoint).toBe(2);
    expect(mgr.getLastCheckpoint()).toBe('takeoff');
    // FORM_UP → NAVIGATE natural autosave resets deaths and writes navigate.
    teleportAir(session, 0, 100, 975.778, 180);
    stepFor(session, 0.1, makeInput());
    expect(session.flow.state).toBe('NAVIGATE');
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    expect(mgr.getLastCheckpoint()).toBe('navigate');
    expect(state.save.writeCount).toBe(2);
  });
});
