// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { BOMB_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { TIPS_STORAGE_KEY } from '../src/core/spotterGuidance.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { installSuzzaraGym } from '../src/debug/suzzaraGym.ts';
import { PROLOGUE_CONFIG } from '../src/mission/prologueConfig.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { MemoryStorage } from '../src/save/storage.ts';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function open(entry: string) {
  vi.stubGlobal('localStorage', new MemoryStorage());
  localStorage.setItem(WORLD_CONFIG.storageKey, 'campaign');
  localStorage.setItem(TIPS_STORAGE_KEY, 'tips');
  const save = new SaveManager(new MemoryStorage());
  const session = createMissionSession(createInitialGameState(), { saveManager: save });
  session.bootToMenu();
  const reset = vi.fn();
  const gym = installSuzzaraGym(session, {
    onNewGame: () => session.newCampaign(),
    onLaunch: () => session.launchMission(),
  }, reset, vi.fn(), vi.fn());
  const menu = document.querySelector('dialog')!;
  const tools = document.querySelector('details')!;
  const select = (name: string) => menu.querySelector<HTMLButtonElement>(`[data-entry="${name}"]`)!.click();
  expect(gym.choosing()).toBe(true);
  select(entry);
  expect(gym.choosing()).toBe(false);
  expect(tools.querySelector('a')!.getAttribute('href')).toBe('/?gym=lab');
  return { session, save, gym, select, reset, menu, tools };
}

it('opens campaign orders without launching or writing a checkpoint', () => {
  const { session, save } = open('orders');
  expect(session.state.mission.screen).toBe('briefing');
  expect(session.isPrologueChapter()).toBe(true);
  expect(save.saveFileExists()).toBe(false);
});

it('keeps the approach clean and the exercise checkpoint in memory', () => {
  const { session, save } = open('approach');
  expect(session.prologue.phase).toBe('APPROACH');
  expect(session.prologue.destroyedTargetIds.size).toBe(0);
  expect(session.state.player.pos).toEqual(PROLOGUE_CONFIG.airStart);
  expect(save.saveFileExists()).toBe(true);
  expect(localStorage.getItem(WORLD_CONFIG.storageKey)).toBe('campaign');
  expect(localStorage.getItem(TIPS_STORAGE_KEY)).toBe('tips');
});

it('keeps collateral, correction and remaining stores on the same roof run', () => {
  const { session, gym, tools } = open('roof');
  const { combat } = session.prologue;
  expect(session.prologue.phase).toBe('HANGAR_ATTACK');
  expect(session.state.mission.objectives.completed).toEqual(['prologue_approach', 'prologue_flak', 'prologue_trucks']);
  expect(session.prologue.destroyedTargetIds.size).toBe(PROLOGUE_CONFIG.flakRequired + PROLOGUE_CONFIG.trucksRequired);
  expect(combat.bombsRemaining).toBe(BOMB_CONFIG.count);
  session.step(FIXED_DT, { ...createFlightInput(), bomb: true });
  const bomb = combat.bombs.items.find(item => item.active)!;
  const truck = combat.trucks.find(item => !item.destroyed)!;
  Object.assign(bomb.pos, truck.pos, { y: 0.001 });
  Object.assign(bomb.vel, { x: 0, y: -10, z: 60 });
  session.step(FIXED_DT, createFlightInput());
  tools.open = true;
  expect(gym.choosing()).toBe(false);
  expect(tools.textContent).toContain('Lançadas 1 · Com dano 1');
  expect(tools.textContent).toContain('Depósito intacto');
  expect(tools.textContent).toContain('Objetivo pendente');
  expect(tools.textContent).toContain('Sem explosão');
  expect(combat.missReason).toBeTruthy();
  expect(combat.bombsRemaining).toBe(BOMB_CONFIG.count - 1);
  expect(session.prologue.phase).toBe('HANGAR_ATTACK');
});

it('plays the simulated blast into the diary and clears wrecks for the next approach', () => {
  const { session, gym, menu, select, reset } = open('diary');
  expect(session.prologue.phase).toBe('HANGAR_ATTACK');
  session.step(FIXED_DT, createFlightInput());
  expect(session.prologue.phase).toBe('BLAST');
  expect(session.prologue.consumeBlastStart()).toBe(true);
  expect(session.prologue.flow.radio?.id).toBe('pro_hit_blind');
  for (let t = 0; t < PROLOGUE_CONFIG.blastDurationSec + 1; t += FIXED_DT) session.step(FIXED_DT, createFlightInput());
  expect(session.isFlashbackActive()).toBe(true);
  session.returnToMenu();
  expect(gym.choosing()).toBe(true);
  expect(menu.textContent).toContain('Impacto simulado');
  expect(menu.textContent).toContain('Lançadas 0 · Com dano 0');
  expect(menu.textContent).toContain('Depósito destruído');
  expect(menu.textContent).toContain('Objetivo cumprido');
  expect(menu.textContent).toContain('Explosão acionada');
  select('approach');
  expect(reset).toHaveBeenCalledTimes(2);
  expect(session.prologue.destroyedTargetIds.size).toBe(0);
  expect(session.state.mission.objectives.completed).toEqual([]);
});
