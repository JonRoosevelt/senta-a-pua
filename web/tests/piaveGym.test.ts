// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { BOMB_CONFIG, TARGETS_CONFIG, WEAPONS_CONFIG } from '../src/combat/config.ts';
import { inspectOrdnance } from '../src/combat/ordnance.ts';
import { countDestroyedPillars, damagePillar, isBridgeDestroyed } from '../src/combat/targets.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { TIPS_STORAGE_KEY } from '../src/core/spotterGuidance.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { controls } from '../src/debug/labControls.ts';
import { PIAVE_GYM_LOW_AMMO, installPiaveGym } from '../src/debug/piaveGym.ts';
import {
  MISSION_ID_PIAVE,
  MISSION_ID_PROLOGUE,
  MISSION_ID_SUFFOLK,
  PIAVE_BRIDGE_OBJECTIVE,
  getMissionDefById,
} from '../src/mission/catalog.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { MISSION_FLOW_CONFIG } from '../src/mission/missionFlow.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { MemoryStorage } from '../src/save/storage.ts';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const prior =
  getMissionDefById(MISSION_ID_PROLOGUE)!.objectives.length +
  getMissionDefById(MISSION_ID_SUFFOLK)!.objectives.length;

function open(entry: string) {
  const storage = new MemoryStorage();
  storage.setItem(WORLD_CONFIG.storageKey, 'campaign');
  storage.setItem(WORLD_CONFIG.storageKey + '.chapters', 'piave');
  storage.setItem(TIPS_STORAGE_KEY, 'tips');
  vi.stubGlobal('localStorage', storage);
  const session = createMissionSession(createInitialGameState(), { storage: new MemoryStorage() });
  session.bootToMenu();
  const gym = installPiaveGym(session, { onLaunch: () => session.launchMission() }, vi.fn());
  const menu = document.querySelector<HTMLDialogElement>('#piave-gym')!;
  const tools = document.querySelector<HTMLDetailsElement>('#piave-tools')!;
  const select = (name: string) => menu.querySelector<HTMLButtonElement>(`[data-entry="${name}"]`)!.click();
  expect(gym.choosing()).toBe(true);
  select(entry);
  tools.open = true;
  expect(gym.choosing()).toBe(false);
  expect(tools.querySelector('a')!.getAttribute('href')).toBe('/?gym=lab');
  return { session, gym, tools, menu, select, storage };
}

it('opens Piave orders before takeoff and keeps the first save in memory', () => {
  const { session, tools, storage } = open('orders');
  expect(getChapter(session.state)).toBe(MISSION_ID_PIAVE);
  expect(session.state.mission.screen).toBe('briefing');
  expect(session.state.mission.score).toBe(prior);
  expect(session.save.saveFileExists()).toBe(false);
  expect(tools.querySelector('output')!.textContent).toContain(`Simulação inicial · ${prior} pts`);
  session.launchMission();
  expect(session.state.player.isOnGround).toBe(true);
  expect(session.save.loadSave()?.campaign.score).toBe(prior);
  expect(storage.dump()).toEqual({
    [WORLD_CONFIG.storageKey]: 'campaign',
    [WORLD_CONFIG.storageKey + '.chapters']: 'piave',
    [TIPS_STORAGE_KEY]: 'tips',
  });
});

it.each([
  ['takeoff', 'TAKEOFF', 0, BOMB_CONFIG.count, WORLD_CONFIG.mission.maxAmmo, prior, false],
  ['approach', 'TARGET_RUN', 0, BOMB_CONFIG.count, WORLD_CONFIG.mission.maxAmmo, prior, false],
  ['attack', 'ATTACK_TARGET', 0, BOMB_CONFIG.count, WORLD_CONFIG.mission.maxAmmo, prior, false],
  ['partial', 'ATTACK_TARGET', 1, BOMB_CONFIG.count - 1, WORLD_CONFIG.mission.maxAmmo, prior, false],
  ['ordnance', 'ATTACK_TARGET', 0, 0, PIAVE_GYM_LOW_AMMO, prior, false],
  ['egress', 'EGRESS', TARGETS_CONFIG.bridgeDestroyThreshold, 0, WORLD_CONFIG.mission.maxAmmo, prior + 1, true],
  ['final', 'RETURN_TO_BASE', TARGETS_CONFIG.bridgeDestroyThreshold, 0, WORLD_CONFIG.mission.maxAmmo, prior + 1, true],
  ['around', 'RETURN_TO_BASE', TARGETS_CONFIG.bridgeDestroyThreshold, 0, WORLD_CONFIG.mission.maxAmmo, prior + 1, true],
  ['stop', 'RETURN_TO_BASE', TARGETS_CONFIG.bridgeDestroyThreshold, 0, WORLD_CONFIG.mission.maxAmmo, prior + 1, true],
] as const)(
  'stages %s with accurate phase, pillars, stores, score and Portuguese disclosure',
  (entry, phase, pillars, bombs, ammo, score, bridgeDown) => {
    const { session, tools, storage } = open(entry);
    const { mission, player } = session.state;
    const { combat, flow } = session;
    const output = tools.querySelector('output')!.textContent!;
    expect(mission.screen).toBe('mission');
    expect(flow.state).toBe(phase);
    expect(countDestroyedPillars(combat)).toBe(pillars);
    if (entry === 'partial' || entry === 'egress') {
      expect(combat.pillars.map(p => p.destroyed)).toEqual([true, entry === 'egress', false]);
    }
    expect(isBridgeDestroyed(combat)).toBe(bridgeDown);
    expect(combat.bombsRemaining).toBe(bombs);
    expect(player.ammo).toBe(ammo);
    expect(mission.score).toBe(score);
    expect(mission.objectives.completed).toEqual(bridgeDown ? [PIAVE_BRIDGE_OBJECTIVE] : []);
    expect(player.health).toBe(player.maxHealth);
    expect(player.isDead).toBe(false);
    expect(player.isOnGround).toBe(entry === 'takeoff' || entry === 'stop');
    expect(output).toContain(`Simulação inicial · ${score} pts`);
    expect(output).toContain(`Pilares ${pillars}/${TARGETS_CONFIG.pillarIds.length}`);
    expect(output).toContain(`Munição ${ammo} · Bombas ${bombs}`);
    if (entry === 'partial') expect(output).toContain('1 pilar simulado');
    if (entry === 'ordnance') expect(output).toContain('Munição reduzida simulada');
    if (bridgeDown) {
      expect(output).toContain('Ponte destruída simulada');
      expect(output).toContain('Ponte creditada');
    }
    if (entry === 'final') expect(flow.runwayReturn.phase).toBe('final');
    if (entry === 'around') {
      expect(flow.runwayReturn).toEqual({ phase: 'go_around', circuitLeg: 0, call: 'go_around' });
      expect(output).toContain('Arremetida · Trecho 1');
    }
    if (entry === 'stop') {
      expect(flow.runwayReturn.phase).toBe('rollout');
      expect(output).toContain('Toque simulado');
    }
    expect(storage.dump()).toEqual({
      [WORLD_CONFIG.storageKey]: 'campaign',
      [WORLD_CONFIG.storageKey + '.chapters']: 'piave',
      [TIPS_STORAGE_KEY]: 'tips',
    });
  },
);

it('credits the bridge in live play from partial when a second pillar falls', () => {
  const { session, gym, tools } = open('partial');
  const { combat, flow, state } = session;
  const second = combat.pillars.find(pillar => !pillar.destroyed)!;
  damagePillar(combat, second, second.maxHealth, 'bomb');
  session.step(FIXED_DT, createFlightInput());
  expect(isBridgeDestroyed(combat)).toBe(true);
  expect(state.mission.score).toBe(prior + 1);
  expect(state.mission.objectives.completed).toEqual([PIAVE_BRIDGE_OBJECTIVE]);
  expect(flow.state).toBe('GERMAN_RESPONSE');
  expect(gym.choosing()).toBe(false);
  const output = tools.querySelector('output')!.textContent!;
  expect(output).toContain('Pilares 2/3 · Ponte inoperante');
  expect(output).toContain('Ponte creditada');
});

it('restores staged partial stores on pause checkpoint restart', () => {
  const { session } = open('partial');
  session.step(FIXED_DT, createFlightInput());
  session.step(FIXED_DT, { ...createFlightInput(), bomb: true });
  expect(session.combat.bombsRemaining).toBe(0);
  expect(session.pause()).toBe(true);
  expect(session.restartCheckpointFromPause()).toBe(true);
  expect(session.flow.state).toBe('ATTACK_TARGET');
  expect(countDestroyedPillars(session.combat)).toBe(1);
  expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
  expect(session.state.player.ammo).toBe(WORLD_CONFIG.mission.maxAmmo);
  expect(session.state.mission.score).toBe(prior);
});

it('reaches out_of_ordnance via live fire from ordnance and rewinds to a winnable checkpoint', () => {
  const { session, gym, tools } = open('ordnance');
  expect(inspectOrdnance(session.combat, session.state.player).winnable).toBe(true);
  session.step(FIXED_DT, { ...createFlightInput(), fire: true });
  expect(session.state.player.ammo).toBe(PIAVE_GYM_LOW_AMMO - WEAPONS_CONFIG.roundsPerVolley);
  const steps = Math.ceil((WEAPONS_CONFIG.bulletTtlSec + 0.5) / FIXED_DT);
  for (let i = 0; i < steps && session.state.mission.screen === 'mission'; i += 1) {
    session.step(FIXED_DT, createFlightInput());
  }
  expect(session.state.mission.screen).toBe('out_of_ordnance');
  expect(gym.choosing()).toBe(false);
  expect(tools.querySelector('output')!.textContent).toContain('Munição esgotada');
  expect(session.returnToCheckpointFromOutOfOrdnance()).toBe(true);
  expect(session.state.mission.screen).toBe('mission');
  expect(session.flow.state).toBe('ATTACK_TARGET');
  expect(session.state.player.ammo).toBe(WORLD_CONFIG.mission.maxAmmo);
  expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
  expect(countDestroyedPillars(session.combat)).toBe(0);
  expect(session.state.mission.score).toBe(prior);
});

it('transitions naturally from egress across the exit line into return_to_base', () => {
  const { session } = open('egress');
  const maxSteps = Math.ceil(12 / FIXED_DT);
  for (let i = 0; i < maxSteps && session.flow.state === 'EGRESS'; i += 1) {
    session.step(FIXED_DT, createFlightInput());
  }
  expect(session.flow.state).toBe('RETURN_TO_BASE');
  expect(session.state.player.pos.z).toBeLessThanOrEqual(MISSION_FLOW_CONFIG.egressExitZ);
  expect(session.state.mission.score).toBe(prior + 1);
});

it('rolls out to debrief on stop, keeps browser storage untouched, and resets for the next entry', () => {
  const { session, gym, menu, select, storage } = open('stop');
  expect(session.flow.runwayReturn.phase).toBe('rollout');
  expect(session.getDebrief()).toBeNull();
  expect(session.state.player.speed).toBeGreaterThan(0);
  for (let t = 0; t < 20 && !session.getDebrief(); t += FIXED_DT) {
    session.step(FIXED_DT, createFlightInput());
  }
  expect(session.state.player.speed).toBe(0);
  expect(session.flow.state).toBe('DEBRIEFING');
  expect(session.getDebrief()).toMatchObject({
    outcome: 'debrief',
    bridgeDestroyed: true,
    score: prior + 1,
  });
  expect(session.save.getUnlockedChapters()).toContain('segunda');
  session.returnToMenu();
  expect(gym.choosing()).toBe(true);
  expect(menu.textContent).toContain('Parado na pista');
  select('attack');
  expect(countDestroyedPillars(session.combat)).toBe(0);
  expect(session.combat.bombsRemaining).toBe(BOMB_CONFIG.count);
  expect(session.state.player.ammo).toBe(WORLD_CONFIG.mission.maxAmmo);
  expect(session.state.mission.score).toBe(prior);
  expect(storage.dump()).toEqual({
    [WORLD_CONFIG.storageKey]: 'campaign',
    [WORLD_CONFIG.storageKey + '.chapters']: 'piave',
    [TIPS_STORAGE_KEY]: 'tips',
  });
});

it('wires the Piave button in labControls to exercise=piave', () => {
  const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const experiment = {
    name: 'Test',
    detail: 'Detail',
    rate: 1,
    state: { planes: [] },
    reset: vi.fn(),
    destroy: vi.fn(),
  };
  controls([experiment as never], canvas, vi.fn(), vi.fn());
  const button = document.querySelector<HTMLButtonElement>('#lab-tools [data-piave]')!;
  expect(button).not.toBeNull();
  expect(button.textContent).toBe('Piave');
  button.click();
  expect(assign).toHaveBeenCalledWith('/?gym=lab&exercise=piave');
});
