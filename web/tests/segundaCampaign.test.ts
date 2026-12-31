// @vitest-environment happy-dom
import { PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SEGUNDA_DIARY } from '../src/audio/segundaAudio.ts';
import { WEAPONS_CONFIG } from '../src/combat/config.ts';
import { SEGUNDA_DEFENSE } from '../src/combat/segundaDefense.ts';
import { SEGUNDA_RAIL } from '../src/combat/segundaRail.ts';
import { SEGUNDA_TRAIN, SEGUNDA_WEST_TRAIN, segundaCarHitCenter } from '../src/combat/segundaTrain.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { WORLD_CONFIG } from '../src/core/config.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { SEGUNDA_EXIT_OBJECTIVE } from '../src/mission/catalog.ts';
import { getChapter } from '../src/mission/chapter.ts';
import { MISSION_FLOW_CONFIG } from '../src/mission/missionFlow.ts';
import { PISA_FINAL, PISA_TAKEOFF } from '../src/mission/segundaRunway.ts';
import { confirmCargo, flyPisaDeparture, landAtPisa } from './segundaFlightFixture.ts';
import { SEGUNDA_CONFIG } from '../src/mission/segundaSession.ts';
import { createMissionSession, type MissionSession, type SegundaLaunchStatus } from '../src/mission/session.ts';
import { stateIndex } from '../src/mission/states.ts';
import { TouchControls } from '../src/platform/touchControls.ts';
import { SaveManager } from '../src/save/saveManager.ts';
import { validateAndNormalize, type SaveSnapshotV1 } from '../src/save/saveSchema.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { BRIEFING_SLIDES, CUTSCENE_TAIL_SEC, SEGUNDA_BRIEFING_SLIDES } from '../src/ui/briefingScript.ts';
import { buildSegundaHudOverlay } from '../src/ui/segundaHud.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

const idle = createFlightInput();

class StorageWithWriteFailure extends MemoryStorage {
  failKey: string | null = null;

  override setItem(key: string, value: string): void {
    if (key === this.failKey) throw new Error('Storage write failed');
    super.setItem(key, value);
  }
}

function legacyPiaveSave(save: SaveManager, missionIndex = 1, pilotIndex = 2): SaveSnapshotV1 {
  return {
    version: 1,
    mission_id: 'piave',
    checkpoint_id: 'target_run',
    state: stateIndex('TARGET_RUN'),
    player: { position: [80, 100, 1600], rotation: [0, 180, 0], speed: 60, health: 100 },
    objectives: { progress: { pillar_1: 1 }, completed: ['pillar_1'] },
    campaign: { mission_index: missionIndex, pilot_index: pilotIndex, dead_pilots: ['Pilot A', 'Pilot B'], score: 9 },
    deaths_at_checkpoint: 1,
    flags: {},
    saved_at: save.nowSeconds(),
  };
}

function mountScreens(session: MissionSession) {
  const root = document.createElement('div');
  let muted = false;
  const callbacks: ScreenCallbacks = {
    onContinue: () => { session.continueFromMenu(); },
    getSelectableChapters: () => session.getSelectableChapters(),
    onSelectChapter: (chapter) => { session.startChapterReplay(chapter); },
    onNewGame: vi.fn(),
    onQuit: vi.fn(),
    onLaunch: () => session.launchMission(),
    onBackToMenu: () => session.returnToMenu(),
    onRetry: () => session.retryMissionFromDebrief(),
    onReorganize: vi.fn(),
    onFarewellBack: vi.fn(),
    onResume: () => { session.resume(); },
    onRestartCheckpoint: () => { session.restartCheckpointFromPause(); },
    onToggleSound: () => { muted = !muted; },
    onToggleInvertPitch: vi.fn(),
    onPauseMenu: vi.fn(),
    onRewindCheckpoint: vi.fn(),
    onRestartMission: () => { session.restartSegundaFromDebrief(); },
    onToggleInputMode: vi.fn(),
    onPreloadBriefingAudio: vi.fn(),
    onPlayBriefingAudio: vi.fn(),
    onStopBriefingAudio: vi.fn(),
  };
  const screens = new AppScreens(root, callbacks);
  const overlay = () =>
    buildSegundaHudOverlay(session.state, session.segunda, new PerspectiveCamera(), 640, 320, true, 'touch', 'generic');
  const render = () => {
    screens.sync(session.state, session.getDebrief(), muted, null, null, {
      segundaDebrief: session.segundaDebrief,
      segundaLaunchStatus: session.segundaLaunchStatus,
      pauseDetails: { ...overlay(), recentRadio: [] },
    });
    if (session.takeEvents().some((event) => event.type === 'mission_complete' && event.chapter === 'segunda')) {
      screens.playSegundaDiary(session.state.mission.campaignStarted && !session.isReplay);
    }
  };
  const button = (action: string) => {
    const scope = action === 'launch' || action === 'back'
      ? '[data-screen="briefing"]:not([hidden]) [data-role="briefing-card"]:not([hidden]) ' : '';
    return root.querySelector<HTMLButtonElement>(`${scope}[data-action="${action}"]`)!;
  };
  const click = (action: string): void => {
    button(action).click();
    render();
  };
  render();
  return { root, screens, callbacks, render, click, button };
}

function crossExit(session: MissionSession, agl: number): void {
  const { x, z } = SEGUNDA_CONFIG.exit;
  const player = session.state.player;
  player.pos = { x: x - 0.5, y: SEGUNDA_RAIL.groundY + FLIGHT_CONFIG.wheelHeight + agl, z };
  player.rotationDeg = { x: 0, y: -90, z: 0 };
  const before = { ...player.pos };
  const { speed, throttle, health, ammo } = player;
  const { revision, formation } = session.segunda;
  const wings = formation.wingmen.map(w => ({ ...w.pos }));
  session.step(FIXED_DT, idle);
  expect(player.pos.x).toBeGreaterThan(x);
  if (!session.segunda.atPisa) return;
  expect(session.segunda.phase).toBe('inbound');
  expect(session.segunda.revision).toBe(revision);
  expect(player.prevPos).toEqual(before);
  expect(player.pos.x - before.x).toBeLessThan(1.5);
  expect(Math.abs(player.pos.y - before.y)).toBeLessThan(0.1);
  expect(Math.abs(player.pos.z - before.z)).toBeLessThan(0.1);
  expect(player.rotationDeg.y).toBeCloseTo(-90, 0);
  expect(Math.abs(player.speed - speed)).toBeLessThan(0.5);
  expect(player).toMatchObject({ throttle, health, ammo });
  for (const [i, w] of formation.wingmen.entries()) {
    expect(w.prevPos).toEqual(wings[i]);
    expect(w.pos).not.toEqual(w.prevPos);
  }
}

function confirmStop(session: MissionSession, train: 'train' | 'westTrain'): void {
  session.segunda[train].engineHealth = 0;
  for (let n = 0; n < Math.ceil((SEGUNDA_TRAIN.brakeTimeSec + SEGUNDA_TRAIN.restBeforeClearanceSec) / FIXED_DT) + 2; n++) {
    session.step(FIXED_DT, idle);
  }
}

function settleCrash(session: MissionSession): void {
  session.step(MISSION_FLOW_CONFIG.respawnDelaySec, idle);
}

describe('December campaign entry and replay', () => {
  it.each([false, true])('discloses the actual retry on loss with second stop credited=%s', credited => {
    const session = createMissionSession(createInitialGameState(), { getSegundaLaunchStatus: () => 'ready' });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    confirmCargo(session, 'opening');
    confirmStop(session, 'train');
    confirmCargo(session, 'west');
    session.segunda.westTrain.engineHealth = 0;
    session.step(FIXED_DT, idle);
    expect(session.segunda.breakingEast).toBe(true);
    expect(session.segunda.requiredStops).toBe(1);
    expect(session.segunda.defenses?.wagon.disabled).toBe(false);
    if (credited) confirmStop(session, 'westTrain');
    session.killPlayer();
    settleCrash(session);
    const ui = mountScreens(session);
    expect(ui.root.querySelector('[data-role="debrief-result"]')?.textContent)
      .toContain(credited ? 'saída a leste · 2 trens parados' : 'trem freando · 1 trem parado');
    ui.click('retry');
    expect(session.segunda.requiredStops).toBe(credited ? 2 : 1);
    expect(session.segunda.phase).toBe(credited ? 'departure' : 'braking');
  });

  it('resumes unrecognized approaches from either search checkpoint without revealing the target', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state, { getSegundaLaunchStatus: () => 'ready' });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    const ui = mountScreens(session);
    for (const target of ['opening', 'west'] as const) {
      session.killPlayer();
      settleCrash(session);
      ui.render();
      expect(ui.button('retry').textContent).toBe('RETOMAR A BUSCA');
      expect(ui.root.querySelector('[data-role="debrief-table"]')?.textContent).not.toContain('/2');
      ui.click('retry');
      expect(session.segunda.searchTarget).toBe(target);
      if (target === 'opening') {
        confirmCargo(session, target);
        confirmStop(session, 'train');
      }
    }
  });

  it.each([
    { cause: 'ground', label: 'Colisão com o solo.' },
    { cause: 'flak', label: 'Fogo antiaéreo.' },
  ])('queues one fatal blast before showing $label and clears it on retry', ({ cause, label }) => {
    const state = createInitialGameState();
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(state, { saveManager: save, getSegundaLaunchStatus: () => 'ready' });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    session.segunda.start(state, true, null, 'rail');
    const { player } = state;
    const { enemyBulletDamage, enemyBulletRadius, enemyBulletSpeed, enemyBulletTtlSec, playerHitRadius } = WEAPONS_CONFIG;
    const fireIncoming = (damage: number) => spawnBullet(session.segunda.defenses!.bullets,
      { ...player.pos, x: player.pos.x - playerHitRadius - enemyBulletRadius - 2 },
      { x: enemyBulletSpeed, y: 0, z: 0 }, enemyBulletTtlSec, damage);

    fireIncoming(enemyBulletDamage);
    session.step(FIXED_DT, idle);
    expect(player.health).toBe(player.maxHealth - enemyBulletDamage);
    expect(session.segunda.defenses!.playerHit).not.toBeNull();
    expect(session.segunda.fatalImpact).toBeNull();
    expect(session.takeEvents()).toEqual([{ type: 'explosion', kind: 'flak_hit' }]);
    expect(session.combat.explosions).toHaveLength(0);

    if (cause === 'ground') {
      player.pos.y = SEGUNDA_RAIL.groundY + FLIGHT_CONFIG.wheelHeight;
      player.rotationDeg.x = -45;
    } else {
      fireIncoming(player.health);
      fireIncoming(player.health);
    }
    session.step(FIXED_DT, idle);
    expect(state.player.isDead).toBe(true);
    expect(state.mission.screen).toBe('mission');
    expect(session.segundaDebrief).toBeNull();
    expect(session.segunda.fatalImpact?.cause).toBe(cause);
    const impact = session.segunda.fatalImpact!;
    if (cause === 'ground') expect(impact.pos.y).toBe(SEGUNDA_RAIL.groundY);
    else {
      expect(impact.pos.y).toBeGreaterThan(SEGUNDA_RAIL.groundY);
      expect(impact.pos.x).toBeLessThan(player.pos.x);
    }
    expect(session.takeEvents()).toEqual([{ type: 'player_crash' }]);
    expect(session.combat.explosions).toHaveLength(1);
    expect(session.combat.explosions[0]).toMatchObject({ kind: 'player', pos: impact.pos, ageSec: 0 });
    expect(save.load()?.deaths_at_checkpoint).toBe(1);
    const halfDelay = MISSION_FLOW_CONFIG.respawnDelaySec / 2;
    session.step(halfDelay, { ...idle, reset: true });
    expect(session.pause()).toBe(false);
    expect(state.mission.screen).toBe('mission');
    expect(session.combat.explosions[0]?.ageSec).toBe(halfDelay);
    session.crashPlayer('ground');
    session.step(halfDelay, idle);
    expect(session.segunda.fatalImpact).toBe(impact);
    expect(session.takeEvents()).toEqual([]);
    expect(save.load()?.deaths_at_checkpoint).toBe(1);

    const ui = mountScreens(session);
    const result = ui.root.querySelector('[data-role="debrief-result"]')?.textContent;
    expect(result).toContain(label);
    expect(result).toContain('Retomada');
    if (cause === 'flak') expect(result).toContain('canhão do vagão');
    ui.click('retry');
    expect(state.mission.screen).toBe('mission');
    expect(player.health).toBe(player.maxHealth);
    expect(session.segunda.fatalImpact).toBeNull();
    expect(session.combat.explosions).toEqual([]);
    expect(save.load()?.deaths_at_checkpoint).toBe(1);
  });

  it('continues a legacy Piave win through the menu and retries a failed checkpoint write', () => {
    const storage = new StorageWithWriteFailure();
    const save = new SaveManager(storage);
    expect(save.saveSnapshot(legacyPiaveSave(save))).toBe(true);
    const previous = storage.getItem(save.key);
    const state = createInitialGameState();
    let status: SegundaLaunchStatus = 'loading';
    const session = createMissionSession(state, { saveManager: save, getSegundaLaunchStatus: () => status });
    session.bootToMenu();
    const ui = mountScreens(session);
    expect(storage.getItem(save.key)).toBe(previous);
    expect(ui.button('continue').hidden).toBe(false);

    storage.failKey = save.key;
    ui.click('continue');
    expect(state.mission.screen).toBe('menu');
    expect(getChapter(state)).toBe('piave');
    expect(storage.getItem(save.key)).toBe(previous);
    expect(ui.root.querySelector('[data-role="notice"]')?.textContent).toContain('Tente continuar');

    storage.failKey = null;
    ui.click('continue');
    expect(state.mission.screen).toBe('briefing');
    expect(getChapter(state)).toBe('segunda');
    expect(ui.root.querySelector('[data-role="cutscene-stamp"]')?.textContent).toContain('3 DE DEZEMBRO');
    expect(ui.button('launch')).toBeNull();
    expect(ui.screens.handleGamepadCancel()).toBe(true);
    expect(ui.root.querySelector('.cutscene-plate.is-active')?.getAttribute('src')).toContain('/segunda/map.svg');
    expect(ui.root.querySelector('[data-role="cutscene-stamp"]')?.textContent).toContain('Ostiglia–Verona · 10 de dezembro de 1944');
    expect(ui.button('launch')).toBeNull();
    ui.click('cutscene-skip');
    expect(ui.button('launch').textContent).toBe('PREPARANDO…');
    const map = ui.root.querySelector<HTMLImageElement>('[data-role="segunda-map"]');
    expect(map?.hidden).toBe(false);
    expect(map?.alt).toContain('trilhos dos dois lados do canal');
    expect(ui.root.querySelector('[data-role="pilot-line"]')?.textContent).toBe('Pilotos restantes: 4');
    expect(ui.callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(2);
    expect(ui.callbacks.onStopBriefingAudio).toHaveBeenCalledTimes(1);
    expect(save.load()).toMatchObject({
      mission_id: 'segunda',
      checkpoint_id: 'segunda_takeoff',
      deaths_at_checkpoint: 0,
      objectives: { progress: { [SEGUNDA_EXIT_OBJECTIVE]: 0 }, completed: [] },
      campaign: { mission_index: 0, pilot_index: 2, dead_pilots: ['Pilot A', 'Pilot B'], score: 9 },
    });

    const approachSave = storage.getItem(save.key);
    expect(ui.button('launch').disabled).toBe(true);
    expect(ui.root.querySelector('[data-role="segunda-launch-status"]')?.textContent).toContain('Carregando');
    ui.click('launch');
    session.launchMission();
    expect(state.mission.screen).toBe('briefing');
    expect(state.mission.pendingCheckpointId).toBe('segunda_takeoff');
    expect(storage.getItem(save.key)).toBe(approachSave);

    status = 'ready';
    ui.render();
    expect(ui.button('launch').textContent).toBe('INICIAR VOO');
    expect(ui.button('launch').disabled).toBe(false);
    ui.click('launch');
    expect(state.mission.screen).toBe('mission');
    expect(session.segunda.defenses).toBeDefined();
    expect(state.player.pos).toEqual(PISA_TAKEOFF.pos);
    flyPisaDeparture(session);
    expect(state.player.pos).toEqual(SEGUNDA_CONFIG.searchPos);
    session.pause();
    ui.render();
    const searchPause = ui.root.querySelector('[data-role="pause-instruction"]')?.textContent;
    expect(ui.root.querySelector('#pause-mission')?.textContent).toContain('Siga a ferrovia');
    expect(searchPause).toBe('Siga a fumaça até a origem. Mantenha a carga à vista.');
    ui.click('resume');
    confirmCargo(session, 'opening');
    session.step(FIXED_DT, idle);
    session.step(FIXED_DT, { ...idle, fire: true });
    expect(state.player.ammo).toBe(state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley);
    const beforePause = session.segunda.train.headS;
    session.pause();
    session.step(FIXED_DT, { ...idle, fire: true });
    expect(session.segunda.train.headS).toBe(beforePause);
    ui.render();
    expect(ui.root.querySelector('#pause-mission')?.textContent).toContain('Pare a locomotiva');
    ui.click('resume');
    session.step(FIXED_DT, { ...idle, fire: true });
    expect(state.player.ammo).toBe(state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley);
    session.segunda.train.engineHealth = 0;
    session.step(FIXED_DT, idle);
    expect(session.segunda.phase).toBe('braking');
    session.pause();
    ui.render();
    expect(ui.root.querySelector('[data-role="pause-instruction"]')?.textContent).toBe('Locomotiva atingida. Cesse fogo.');
    ui.click('resume');
    confirmStop(session, 'train');
    const wreckStation = session.segunda.train.headS;
    expect(session.segunda.radio?.key).toBe('stop');
    session.pause();
    ui.render();
    expect(ui.root.querySelector('[data-role="pause-instruction"]')?.textContent)
      .toBe('Procure a fumaça a oeste do canal. Mantenha a carga à vista.');
    ui.click('restart-checkpoint');
    ui.click('confirm-accept');
    expect(session.segunda.train.headS).toBe(wreckStation);
    expect(session.segunda.westTrain.headS).toBe(SEGUNDA_WEST_TRAIN.startS);
    expect(state.player.ammo).toBe(state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley);
    expect(session.segunda.radio).toBeNull();

    const escapeWest = () => {
      confirmCargo(session, 'west');
      session.segunda.westTrain.headS = session.segunda.westTrain.escapeS;
      session.step(FIXED_DT, idle);
      ui.render();
    };
    escapeWest();
    expect(session.segundaDebrief).toMatchObject({ outcome: 'escaped', stops: 1 });
    expect(ui.root.querySelector('[data-role="debrief-table"]')?.textContent).toContain('1/2');
    expect(ui.root.querySelector('[data-role="debrief-result"]')?.textContent).toContain('O trem escapou');
    expect(ui.root.querySelector('[data-role="debrief-result"]')?.textContent).toContain('ataque · 1 trem parado');
    expect(ui.button('retry').textContent).toBe('TENTAR DE NOVO');
    expect(ui.root.querySelector<HTMLImageElement>('[data-role="segunda-diary"]')?.hidden).toBe(true);
    expect(save.load()).toMatchObject({ checkpoint_id: 'segunda_retry', deaths_at_checkpoint: 0 });
    ui.click('retry');
    expect(state.mission.screen).toBe('mission');
    expect(state.player.pos).toEqual(SEGUNDA_CONFIG.retryPos);
    expect(session.segunda.requiredStops).toBe(1);

    session.step(FIXED_DT, idle);
    const retrySave = storage.getItem(save.key);
    session.step(FIXED_DT, { ...idle, reset: true, fire: true });
    expect(state.player.pos).toEqual(SEGUNDA_CONFIG.retryPos);
    expect(session.segunda.train.headS).toBe(wreckStation);
    session.step(FIXED_DT, { ...idle, reset: true, fire: true });
    expect(state.player.pos).not.toEqual(SEGUNDA_CONFIG.retryPos);
    expect(state.player.ammo).toBe(state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley);
    expect(storage.getItem(save.key)).toBe(retrySave);

    escapeWest();
    ui.click('restart-mission');
    expect(state.mission.screen).toBe('mission');
    expect(state.player.pos).toEqual(PISA_TAKEOFF.pos);
    expect(session.segunda.requiredStops).toBe(0);
    expect(save.load()?.checkpoint_id).toBe('segunda_takeoff');
    expect(state.mission.score).toBe(9);
    expect(state.mission.pilotIndex).toBe(2);
    expect(ui.callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(SEGUNDA_BRIEFING_SLIDES.length);
  });

  it('keeps a slow defense load recoverable across menu visits without launching or saving', ({ onTestFinished }) => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
    onTestFinished(() => { clock.mockRestore(); });
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    expect(save.saveSnapshot(legacyPiaveSave(save, 0))).toBe(true);
    const bytes = storage.getItem(save.key);
    let status: SegundaLaunchStatus = 'idle';
    const session = createMissionSession(createInitialGameState(), {
      saveManager: save, previewMissions: true, getSegundaLaunchStatus: () => status,
    });
    session.bootToMenu();
    const ui = mountScreens(session);
    const open = () => {
      ui.click('open-missions');
      ui.root.querySelector<HTMLButtonElement>('[data-action="select-chapter"][data-chapter="segunda"]')!.click();
      ui.render();
      ui.screens.skipCutscene();
      ui.screens.skipCutscene();
    };
    open();
    const notice = ui.root.querySelector<HTMLElement>('[data-role="segunda-launch-status"]')!;
    status = 'loading';
    clock.mockReturnValue(9_999);
    ui.render();
    expect(notice.textContent).toBe('Carregando os recursos da missão…');
    clock.mockReturnValue(10_000);
    ui.render();
    expect(notice.textContent).toContain('Verifique a conexão');
    expect(notice.textContent).toContain('recarregue a página');
    expect(ui.button('launch').disabled).toBe(true);
    ui.click('launch');
    expect(session.state.mission.screen).toBe('briefing');
    ui.click('back');
    expect(session.state.mission.screen).toBe('menu');
    open();
    expect(notice.textContent).toBe('Carregando os recursos da missão…');
    clock.mockReturnValue(20_000);
    ui.render();
    expect(notice.textContent).toContain('Ainda carregando');
    const text = notice.firstChild;
    clock.mockReturnValue(30_000);
    ui.render();
    expect(notice.firstChild).toBe(text);
    session.state.save.lastWriteOk = false;
    ui.render();
    expect(notice.textContent).toContain('progresso não salvo');
    expect(notice.textContent).not.toMatch(/recarreg/i);
    status = 'ready';
    ui.render();
    expect(notice.hidden).toBe(true);
    expect(ui.button('launch').disabled).toBe(false);
    expect(session.state.mission.screen).toBe('briefing');
    expect(storage.getItem(save.key)).toBe(bytes);
    ui.click('launch');
    expect(session.segunda.defenses).toBeDefined();
  });

  it('lets a failed Mission Select load return to the menu with campaign save bytes intact', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    expect(save.saveSnapshot(legacyPiaveSave(save, 0))).toBe(true);
    const bytes = storage.getItem(save.key);
    const session = createMissionSession(createInitialGameState(), {
      saveManager: save, previewMissions: true, getSegundaLaunchStatus: () => 'failed',
    });
    session.bootToMenu();
    const ui = mountScreens(session);
    ui.click('open-missions');
    ui.root.querySelector<HTMLButtonElement>('[data-action="select-chapter"][data-chapter="segunda"]')!.click();
    ui.render();
    ui.screens.skipCutscene();
    ui.screens.skipCutscene();
    expect(ui.button('launch').disabled).toBe(true);
    const notice = ui.root.querySelector<HTMLElement>('[data-role="segunda-launch-status"]')!;
    expect(notice.textContent).toContain('Verifique a conexão');
    expect(notice.textContent).not.toMatch(/recarreg/i);
    session.state.save.lastWriteOk = false;
    ui.render();
    expect(notice.textContent).toContain('progresso não salvo');
    expect(notice.textContent).not.toMatch(/recarreg/i);
    expect(ui.button('retry-assets').disabled).toBe(false);
    ui.callbacks.onRetryAssets = vi.fn();
    ui.click('retry-assets');
    expect(ui.callbacks.onRetryAssets).toHaveBeenCalledOnce();
    expect(storage.getItem(save.key)).toBe(bytes);
    ui.click('launch');
    expect(session.state.mission.screen).toBe('briefing');
    ui.click('back');
    expect(session.state.mission.screen).toBe('menu');
    expect(session.isReplay).toBe(false);
    expect(storage.getItem(save.key)).toBe(bytes);
    expect(ui.button('continue').hidden).toBe(false);
  });

  it('renders every caption without an audio clock and waits for INICIAR VOO', () => {
    const session = createMissionSession(createInitialGameState(), { saveManager: new SaveManager(new MemoryStorage()) });
    session.newGame('segunda');
    const ui = mountScreens(session);
    ui.click('toggle-sound');
    expect(ui.root.querySelector('[data-role="cutscene-sound"]')?.textContent).toBe('SOM: MUDO');

    expect(ui.callbacks.onPreloadBriefingAudio).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('/03-rail-briefing-recon-dry.mp3'),
    );
    expect(SEGUNDA_BRIEFING_SLIDES[1]?.captions).toEqual([
      { startSec: 0, endSec: 6, text: 'Faça o reconhecimento entre Ostiglia e Verona.\nHá trilhos dos dois lados do canal.' },
      { startSec: 6, endSec: 8.765, text: 'Confirme a carga militar antes de atirar.' },
      { startSec: 8.765, endSec: 12.024, text: 'Pare os trens militares que encontrar e volte a Pisa.' },
    ]);
    for (const [index, slide] of SEGUNDA_BRIEFING_SLIDES.entries()) {
      expect(ui.callbacks.onPlayBriefingAudio).toHaveBeenLastCalledWith(
        expect.stringContaining(slide.audio), expect.any(Function), expect.any(Function), expect.any(Function),
      );
      expect(ui.callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(index + 1);
      let elapsed = 0;
      const displayed = slide.captions.map((cue) => {
        const time = cue.startSec + 0.01;
        ui.screens.tickBriefing(time - elapsed);
        elapsed = time;
        return ui.root.querySelector('[data-role="cutscene-caption"]')?.textContent;
      });
      expect(displayed.join(' ').replaceAll('\n', ' ')).toBe(slide.ttsText);
      ui.screens.tickBriefing(slide.durationSec + CUTSCENE_TAIL_SEC + 0.01 - elapsed);
    }

    expect(ui.screens.isCutsceneActive()).toBe(false);
    expect(session.state.mission.screen).toBe('briefing');
    expect(ui.button('launch').textContent).toBe('INICIAR VOO');
    expect(ui.screens.handleGamepadConfirm()).toBe(true);
    expect(session.state.mission.screen).toBe('mission');
    expect(session.state.player.isOnGround).toBe(true);
  });

  it('keeps an unfinished Piave save and rejects a completed save with no pilots', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    expect(save.saveSnapshot(legacyPiaveSave(save, 0))).toBe(true);
    const bytes = storage.getItem(save.key);
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.bootToMenu();
    const ui = mountScreens(session);
    ui.click('continue');
    expect(getChapter(session.state)).toBe('piave');
    expect(ui.screens.isCutsceneActive()).toBe(true);
    expect(ui.root.querySelectorAll('.cutscene-dot')).toHaveLength(BRIEFING_SLIDES.length);
    ui.click('cutscene-skip');
    expect(ui.button('launch').textContent).toBe('DECOLAR');
    expect(ui.root.querySelector<HTMLImageElement>('[data-role="segunda-map"]')?.hidden).toBe(true);
    expect(session.state.mission.pendingCheckpointId).toBe('target_run');
    expect(storage.getItem(save.key)).toBe(bytes);

    expect(save.saveSnapshot(legacyPiaveSave(save, 1, WORLD_CONFIG.mission.totalPilots))).toBe(true);
    session.returnToMenu();
    expect(session.state.save.continueVisible).toBe(false);
    expect(session.continueFromMenu()).toBe(false);
    expect(getChapter(session.state)).toBe('piave');
  });

  it('persists crash attempts, restores December, and credits two stops followed by a full stop on the runway', () => {
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.newGame('segunda');
    session.launchMission();
    session.killPlayer();
    settleCrash(session);
    expect(session.segundaDebrief?.outcome).toBe('crashed');
    expect(save.load()?.deaths_at_checkpoint).toBe(1);

    const state = createInitialGameState();
    const resumed = createMissionSession(state, { saveManager: save });
    resumed.bootToMenu();
    expect(resumed.continueFromMenu()).toBe(true);
    resumed.launchMission();
    expect(state.mission.deathsAtCheckpoint).toBe(1);
    expect(resumed.segunda.phase).toBe('takeoff');
    flyPisaDeparture(resumed);
    expect(resumed.segunda.phase).toBe('intercept');
    const exit = SEGUNDA_CONFIG.exit;
    crossExit(resumed, exit.minAgl + 10);
    expect(state.mission.score).toBe(0);
    expect(save.load()?.checkpoint_id).toBe('segunda_approach');

    confirmStop(resumed, 'train');
    expect(resumed.segunda.requiredStops).toBe(1);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    crossExit(resumed, exit.minAgl + 10);
    expect(resumed.segunda.phase).toBe('intercept');
    expect(state.mission.score).toBe(0);
    expect(save.load()?.checkpoint_id).toBe('segunda_retry');

    state.player.pos.x = 0;
    confirmStop(resumed, 'westTrain');
    expect(resumed.segunda.phase).toBe('departure');
    expect(resumed.segunda.requiredStops).toBe(2);
    expect(state.mission.score).toBe(0);
    expect(save.load()?.checkpoint_id).toBe('segunda_retry');
    const finished = mountScreens(resumed);
    const pauseInstruction = () => finished.root.querySelector('[data-role="pause-instruction"]')?.textContent;
    resumed.pause();
    finished.render();
    expect(pauseInstruction()).toBe('Saia a leste a 75 m ou mais.');
    finished.click('resume');
    crossExit(resumed, exit.minAgl - 10);
    expect(resumed.segunda.getGuidance(state.player)?.kind).toBe('regain_exit');
    expect(state.mission.score).toBe(0);

    resumed.pause();
    finished.render();
    expect(pauseInstruction()).toBe('Volte para oeste e cruze de novo a 75 m ou mais.');
    finished.click('resume');
    finished.callbacks.onToggleSound();
    state.player.health -= 20;
    state.player.ammo -= WEAPONS_CONFIG.roundsPerVolley;
    crossExit(resumed, exit.minAgl + 10);
    expect(state.player.health).toBe(state.player.maxHealth - 20);
    expect(state.player.ammo).toBe(state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley);
    expect(state.mission.score).toBe(0);
    expect(save.load()?.checkpoint_id).toBe('segunda_final');
    expect(resumed.segundaDebrief).toBeNull();
    landAtPisa(resumed);
    expect(resumed.segundaDebrief).toMatchObject({ outcome: 'complete', stopped: true, stops: 2 });
    finished.render();
    finished.render();
    expect(finished.callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(1);
    expect(finished.callbacks.onPlayBriefingAudio).toHaveBeenLastCalledWith(
      expect.stringContaining(SEGUNDA_DIARY.url), expect.any(Function), expect.any(Function), expect.any(Function),
    );
    const caption = finished.root.querySelector('[data-role="segunda-diary-caption"]');
    let elapsed = 0;
    for (const cue of SEGUNDA_DIARY.captions) {
      const time = cue.startSec + 0.01;
      finished.screens.tickBriefing(time - elapsed);
      elapsed = time;
      expect(caption?.textContent).toBe(cue.text);
    }
    const diary = finished.root.querySelector<HTMLImageElement>('[data-role="segunda-diary"]')!;
    expect(diary.hidden).toBe(false);
    expect(diary.src).not.toContain('#summary');
    finished.screens.tickBriefing(SEGUNDA_DIARY.durationSec);
    finished.render();
    expect(finished.screens.flashbackSlideId).toBe('suzzara-return');
    const beforeMarch = save.load();
    finished.click('flashback-next');
    expect(finished.screens.flashbackSlideId).toBe('inspection');
    expect(finished.root.querySelector('[data-role="fb-caption"]')?.textContent).toContain('53 furos e rasgos');
    const playMarch = vi.mocked(finished.callbacks.onPlayBriefingAudio!);
    expect(playMarch.mock.calls.at(-1)![0]).toContain('/suzzara/ramos-inspecao.mp3');
    playMarch.mock.calls.at(-1)![1]();
    finished.screens.tickBriefing(CUTSCENE_TAIL_SEC);
    expect(finished.screens.flashbackSlideId).toBe('ring');
    expect(finished.root.querySelector('[data-role="fb-caption"]')?.textContent).toContain('nascimento da Ruth');
    expect(playMarch).toHaveBeenCalledTimes(2);
    finished.click('flashback-skip');
    expect(finished.screens.flashbackSlideId).toBeUndefined();
    expect(save.load()).toEqual(beforeMarch);
    expect(diary.src).toContain('#summary');
    expect(finished.button('diary-retry-audio').hidden).toBe(false);
    finished.click('diary-retry-audio');
    expect(diary.src).not.toContain('#summary');
    expect(caption?.textContent).toBe(SEGUNDA_DIARY.captions[0].text);
    expect(finished.root.querySelector('[data-role="debrief-table"]')?.textContent)
      .toContain(`${resumed.segundaDebrief?.integrityPct}%`);
    expect(finished.root.querySelector('[data-role="debrief-table"]')?.textContent).toContain('2/2');
    expect(state.mission.score).toBe(1);
    expect(save.load()).toMatchObject({
      mission_id: 'segunda',
      checkpoint_id: 'segunda_debrief',
      campaign: { mission_index: 0, score: 1 },
      objectives: { completed: [SEGUNDA_EXIT_OBJECTIVE] },
    });

    finished.screens.tickBriefing(SEGUNDA_DIARY.durationSec);
    expect(finished.screens.flashbackSlideId).toBeUndefined();
    finished.click('menu');
    expect(finished.screens.flashbackSlideId).toBeUndefined();
    expect(caption?.textContent).toBe('');
    finished.click('continue');
    expect(finished.callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(3);

    let status: SegundaLaunchStatus = 'failed';
    const reloaded = createMissionSession(createInitialGameState(), { saveManager: save, getSegundaLaunchStatus: () => status });
    reloaded.bootToMenu();
    const ui = mountScreens(reloaded);
    ui.click('continue');
    expect(reloaded.state.mission.screen).toBe('debrief');
    expect(reloaded.segundaDebrief).toMatchObject({ outcome: 'complete', stops: null });
    expect(ui.root.querySelector('[data-role="debrief-result"]')?.textContent).toContain('O retorno à base foi confirmado.');
    expect(ui.root.querySelector('[data-role="debrief-table"]')?.textContent).not.toContain('2/2');
    expect(ui.root.querySelector<HTMLImageElement>('[data-role="segunda-diary"]')?.hidden).toBe(false);
    expect(ui.button('retry').disabled).toBe(true);
    reloaded.retryMissionFromDebrief();
    expect(reloaded.state.mission.screen).toBe('debrief');
    expect(reloaded.isReplay).toBe(false);
    expect(save.load()?.checkpoint_id).toBe('segunda_debrief');
    status = 'unconfigured';
    ui.render();
    ui.click('retry');
    expect(getChapter(reloaded.state)).toBe('segunda');
    expect(reloaded.state.mission.screen).toBe('mission');
    expect(reloaded.state.mission.score).toBe(0);
    expect(save.load()?.checkpoint_id).toBe('segunda_debrief');
    expect(ui.callbacks.onPlayBriefingAudio).not.toHaveBeenCalled();

    flyPisaDeparture(reloaded);
    confirmStop(reloaded, 'train');
    confirmStop(reloaded, 'westTrain');
    crossExit(reloaded, exit.minAgl + 10);
    const touch = new TouchControls(document.createElement('div'), {
      base: { sample: createFlightInput },
      getThrottle: () => reloaded.state.player.throttle,
    });
    try {
      touch.setVisible(true);
      const stick = touch.root.querySelector('.touch-stick')!;
      stick.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch' }));
      landAtPisa(reloaded);
      ui.render();
      touch.setVisible(false);
      stick.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'touch' }));
      const release = new TouchEvent('touchend', { bubbles: true, cancelable: true });
      // Happy DOM does not synthesize the browser's click after an uncanceled touchend.
      if (stick.dispatchEvent(release)) ui.click('retry');
      expect(reloaded.state.mission.screen).toBe('debrief');
      expect(ui.callbacks.onPlayBriefingAudio).toHaveBeenCalledTimes(1);
      expect(save.load()?.campaign.score).toBe(1);

      const before = save.load();
      const audio = ui.button('diary-retry-audio');
      expect(audio.hidden).toBe(true);
      const play = vi.mocked(ui.callbacks.onPlayBriefingAudio!);
      play.mock.calls[0]![2]();
      ui.screens.tickBriefing(SEGUNDA_DIARY.durationSec + 1);
      expect(audio.hidden).toBe(false);
      ui.click('diary-retry-audio');
      expect(audio.hidden).toBe(true);
      expect(play).toHaveBeenCalledTimes(2);
      expect(play.mock.calls[1]![0]).toContain(SEGUNDA_DIARY.url);
      expect(ui.root.querySelector('.segunda-diary-caption')?.textContent).toBe(SEGUNDA_DIARY.captions[0].text);
      expect(reloaded.state.mission.screen).toBe('debrief');
      expect(save.load()).toEqual(before);

      ui.callbacks.onGetBriefingAudioTime = () => SEGUNDA_DIARY.durationSec;
      ui.screens.tickBriefing(0.016);
      expect(ui.callbacks.onStopBriefingAudio).not.toHaveBeenCalled();
      play.mock.calls[1]![1]();
      expect(ui.callbacks.onStopBriefingAudio).toHaveBeenCalledOnce();

      const replay = ui.button('retry');
      expect(replay.textContent).toBe('VOAR NOVAMENTE');
      expect(replay.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true }))).toBe(true);
      ui.click('retry');
      expect(reloaded.state.mission.screen).toBe('mission');
      expect(save.load()?.campaign.score).toBe(1);
    } finally {
      touch.dispose();
    }
    expect(ui.callbacks.onStopBriefingAudio).toHaveBeenCalledTimes(1);
    expect(ui.root.querySelector('[data-role="segunda-diary-caption"]')?.textContent).toBe('');
  });

  it('reloads a legacy approach, retries a failed landing in one action and preserves final progress', () => {
    const save = new SaveManager(new MemoryStorage());
    const seed = createMissionSession(createInitialGameState(), { saveManager: save });
    seed.newGame('segunda');
    seed.launchMission();
    const legacy = { ...save.load()!, checkpoint_id: 'segunda_approach', state: stateIndex('SEGUNDA_APPROACH') };
    expect(save.saveSnapshot(legacy)).toBe(true);

    const restore = () => {
      const session = createMissionSession(createInitialGameState(), {
        saveManager: save, getSegundaLaunchStatus: () => 'ready',
      });
      session.bootToMenu();
      expect(session.continueFromMenu()).toBe(true);
      session.launchMission();
      return session;
    };
    const session = restore();
    expect(session.state.player.pos).toEqual(SEGUNDA_CONFIG.approach.pos);
    expect(session.segunda.searchTarget).toBeNull();
    expect(session.segunda.train.identified).toBe(true);
    expect(session.segunda.westTrain.identified).toBe(true);
    confirmStop(session, 'train');
    const oneStop = save.load()!.flags;
    confirmStop(session, 'westTrain');
    crossExit(session, SEGUNDA_CONFIG.exit.minAgl + 10);
    const final = save.load()!;
    expect(final.checkpoint_id).toBe('segunda_final');
    expect(validateAndNormalize({ ...final, flags: oneStop }).ok).toBe(false);
    const retry = session.segunda.captureRetry();
    const { identified: _opening, ...opening } = retry.opening;
    const { identified: _west, ...west } = retry.west;
    expect(save.saveSnapshot({ ...final, flags: { segunda_retry: { ...retry, opening, west } } })).toBe(true);

    const resumed = restore();
    expect(resumed.segunda.phase).toBe('final');
    expect(resumed.segunda.requiredStops).toBe(2);
    const { player } = resumed.state;
    expect(player.pos).toEqual(PISA_FINAL.pos);
    player.pos.y = PISA_TAKEOFF.pos.y + 0.01;
    resumed.step(FIXED_DT, idle);
    settleCrash(resumed);
    expect(save.load()).toMatchObject({ checkpoint_id: 'segunda_final', deaths_at_checkpoint: 1 });
    const ui = mountScreens(resumed);
    expect(ui.button('retry').textContent).toBe('TENTAR O POUSO DE NOVO');
    ui.click('retry');
    expect(resumed.state.mission.screen).toBe('mission');
    expect(resumed.segunda.requiredStops).toBe(2);
    expect(player.pos).toEqual(PISA_FINAL.pos);
    expect(player.health).toBe(player.maxHealth);
    expect(player.ammo).toBe(player.maxAmmo);
    expect(ui.callbacks.onPlayBriefingAudio).not.toHaveBeenCalled();
  });

  it('restores a west-first wreck, disabled gun and live campaign after a pilot loss', () => {
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(createInitialGameState(), { saveManager: save, getSegundaLaunchStatus: () => 'ready' });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    const { state } = session;
    session.segunda.start(state, true, null, 'rail');
    session.segunda.defenses!.damage('wagon', SEGUNDA_DEFENSE.health);
    state.mission.score = 4;
    const savedAmmo = 2 * WEAPONS_CONFIG.roundsPerVolley;
    state.player.ammo = savedAmmo;
    state.player.health -= 20;
    confirmStop(session, 'westTrain');
    const wreck = session.segunda.westTrain.headS;
    expect(state.player.health).toBe(state.player.maxHealth - 20);
    expect(state.player.ammo).toBe(savedAmmo);
    expect(session.segunda.requiredStops).toBe(1);
    expect(session.segunda.getGuidance(state.player)?.pos).toEqual(
      segundaCarHitCenter(SEGUNDA_TRAIN.cars[0], session.segunda.train.headS, 0, 'opening'),
    );

    const saved = save.load()!;
    expect(saved).toMatchObject({ checkpoint_id: 'segunda_retry', campaign: { score: 4 } });
    expect(validateAndNormalize({ ...saved, flags: {} }).ok).toBe(false);
    const { bullets } = session.segunda.defenses!;
    spawnBullet(bullets, state.player.pos, state.player.velocity, 1, 1);
    const revision = session.segunda.revision;
    session.pause();
    session.restartCheckpointFromPause();
    expect(session.segunda.revision).toBe(revision + 1);
    expect(session.segunda.defenses!.bullets.items.some(round => round.active)).toBe(false);
    expect(session.segunda.defenses!.wagon.shotAge).toBe(Infinity);

    for (let i = 0; i < state.mission.maxDeathsAtCheckpoint; i++) {
      session.killPlayer();
      settleCrash(session);
      if (i + 1 < state.mission.maxDeathsAtCheckpoint) session.retryMissionFromDebrief();
    }
    const { root } = mountScreens(session);
    expect(root.querySelector('[data-role="debrief-pilot"]')?.textContent).toBe('Seu voo');
    expect(root.querySelector('[data-role="debrief-result"]')?.textContent)
      .toContain(`A campanha perdeu um piloto. Restam ${WORLD_CONFIG.mission.totalPilots - 1}.`);
    const resumed = createMissionSession(createInitialGameState(), { saveManager: save, getSegundaLaunchStatus: () => 'ready' });
    resumed.bootToMenu();
    expect(resumed.continueFromMenu()).toBe(true);
    resumed.launchMission();
    expect(resumed.state.mission).toMatchObject({ pilotIndex: 1, pilotsLostThisMission: 1, score: 4 });
    expect(resumed.state.player.pos).toEqual(SEGUNDA_CONFIG.approach.pos);
    expect(resumed.state.player.health).toBe(resumed.state.player.maxHealth);
    expect(resumed.segunda.train.headS).toBe(SEGUNDA_TRAIN.startS);
    expect(resumed.segunda.westTrain.headS).toBe(wreck);
    expect(resumed.segunda.requiredStops).toBe(1);
    expect(resumed.segunda.defenses?.wagon.disabled).toBe(true);
    expect(resumed.segunda.defenses?.crossing.disabled).toBe(false);
    expect(resumed.takeEvents()).toEqual([]);
    resumed.step(FIXED_DT, { ...idle, fire: true });
    expect(resumed.state.player.ammo).toBe(savedAmmo);
    resumed.step(FIXED_DT, idle);
    resumed.step(FIXED_DT, { ...idle, fire: true });
    expect(resumed.state.player.ammo).toBe(savedAmmo - WEAPONS_CONFIG.roundsPerVolley);
  });

  it.each(['first rest', 'full restart'] as const)('keeps deaths with the saved checkpoint after a failed %s write', (failure) => {
    const storage = new StorageWithWriteFailure();
    const save = new SaveManager(storage);
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    if (failure === 'full restart') confirmStop(session, 'train');
    session.killPlayer();
    settleCrash(session);
    expect(save.load()?.deaths_at_checkpoint).toBe(1);
    storage.failKey = `${save.key}.tmp`;
    if (failure === 'first rest') {
      session.retryMissionFromDebrief();
      confirmStop(session, 'train');
    } else {
      expect(session.restartSegundaFromDebrief()).toBe(true);
    }
    expect(session.state.save.lastWriteOk).toBe(false);
    session.pause();
    const ui = mountScreens(session);
    expect(ui.root.querySelector('#pause-mission')?.textContent).toContain('Não foi possível salvar o checkpoint atual.');
    session.resume();

    storage.failKey = null;
    session.killPlayer();
    settleCrash(session);
    session.retryMissionFromDebrief();
    session.killPlayer();
    settleCrash(session);
    ui.render();
    expect(ui.root.querySelector('[data-role="debrief-result"]')?.textContent).toContain('último checkpoint salvo');
    expect(session.state.mission.deathsAtCheckpoint).toBe(2);
    expect(save.load()?.deaths_at_checkpoint).toBe(1);

    const resumed = createMissionSession(createInitialGameState(), { saveManager: save });
    resumed.bootToMenu();
    expect(resumed.continueFromMenu()).toBe(true);
    resumed.launchMission();
    expect(resumed.segunda.requiredStops).toBe(failure === 'first rest' ? 0 : 1);
    expect(resumed.state.mission.deathsAtCheckpoint).toBe(1);
  });

  it('rejects retry train motion inconsistent with a fresh or undeparted consist', () => {
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    confirmStop(session, 'train');
    const saved = save.load()!;
    const retry = session.segunda.captureRetry();
    const withWest = (west: typeof retry.west) => ({ ...saved, flags: { segunda_retry: { ...retry, west } } });
    expect(validateAndNormalize(withWest({ ...retry.west, engineHealth: 0 })).ok).toBe(true);
    expect(validateAndNormalize(withWest({ ...retry.west, engineHealth: 0, speed: SEGUNDA_TRAIN.cruiseSpeed })).ok).toBe(false);
    expect(validateAndNormalize(withWest({ ...retry.west, headS: retry.west.headS + 1 })).ok).toBe(false);
  });

  it('keeps the approach when the first stop leaves no ammo for the second engine', () => {
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    session.state.player.ammo = 0;
    session.segunda.train.engineHealth = 0;
    session.step(FIXED_DT, idle);
    expect(session.state.mission.screen).toBe('mission');
    expect(save.load()?.checkpoint_id).toBe('segunda_approach');
    confirmStop(session, 'train');
    expect(session.segundaDebrief).toMatchObject({ outcome: 'empty', stops: 1 });
    expect(save.load()).toMatchObject({ checkpoint_id: 'segunda_approach', deaths_at_checkpoint: 0 });
    session.retryMissionFromDebrief();
    expect(session.segunda.requiredStops).toBe(0);
    expect(session.state.player.ammo).toBe(session.state.player.maxAmmo);
  });

  it('keeps held fire and roll active across the first-rest autosave', () => {
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    const { state, segunda } = session;
    session.step(FIXED_DT, idle);
    const held = { ...idle, roll: 1, fire: true };
    session.step(FIXED_DT, held);
    expect(state.player.ammo).toBe(state.player.maxAmmo - WEAPONS_CONFIG.roundsPerVolley);

    segunda.train.engineHealth = 0;
    segunda.train.speed = 0;
    segunda.train.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec - FIXED_DT / 2;
    const revision = segunda.revision;
    session.step(FIXED_DT, held);
    expect(save.load()?.checkpoint_id).toBe('segunda_retry');
    expect(segunda.revision).toBe(revision);
    const { ammo, rotationDeg: { z: bank } } = state.player;
    for (let n = 0; n < Math.ceil(WEAPONS_CONFIG.volleyIntervalSec / FIXED_DT); n++) {
      session.step(FIXED_DT, held);
    }
    expect(state.player.ammo).toBe(ammo - WEAPONS_CONFIG.roundsPerVolley);
    expect(state.player.rotationDeg.z).not.toBe(bank);
  });

  it('waits for the last airborne round and retries exhausted ammo without touching the campaign save', () => {
    const storage = new MemoryStorage();
    const save = new SaveManager(storage);
    expect(save.saveSnapshot(legacyPiaveSave(save, 0))).toBe(true);
    const before = storage.getItem(save.key);
    const session = createMissionSession(createInitialGameState(), { saveManager: save, previewMissions: true });
    session.bootToMenu();
    expect(session.startChapterReplay('segunda')).toBe(true);
    session.launchMission();
    flyPisaDeparture(session);
    confirmStop(session, 'train');
    const { state, segunda } = session;
    const west = segunda.westTrain;
    state.player.ammo = WEAPONS_CONFIG.roundsPerVolley - 1;
    const miss = spawnBullet(segunda.bullets, state.player.pos, { x: 0, y: 1, z: 0 }, FIXED_DT * 2.5, 1);
    session.step(FIXED_DT, idle);
    expect(miss.active).toBe(true);
    expect(state.mission.screen).toBe('mission');
    session.step(FIXED_DT, idle);
    session.step(FIXED_DT, idle);
    expect(session.segundaDebrief?.outcome).toBe('empty');
    expect(state.player.isDead).toBe(false);
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    const ui = mountScreens(session);
    expect(ui.root.querySelector('[data-role="debrief-result"]')?.textContent).toContain('Munição insuficiente');
    ui.click('retry');
    expect(segunda.requiredStops).toBe(1);
    expect(segunda.westTrain.headS).toBeLessThan(west.headS);
    expect(storage.getItem(save.key)).toBe(before);

    state.player.ammo = 0;
    const engine = segundaCarHitCenter(SEGUNDA_TRAIN.cars[0], segunda.westTrain.headS, 0, 'west');
    spawnBullet(segunda.bullets, { ...engine, x: engine.x - 12 }, { x: WEAPONS_CONFIG.bulletSpeed, y: 0, z: 0 }, 1, SEGUNDA_TRAIN.engineHealth);
    session.step(FIXED_DT, idle);
    expect(state.mission.screen).toBe('mission');
    session.step(FIXED_DT, idle);
    expect(segunda.westTrain.engineHealth).toBe(0);
    confirmStop(session, 'westTrain');
    expect(segunda.phase).toBe('departure');
    expect(state.mission.deathsAtCheckpoint).toBe(0);
    crossExit(session, SEGUNDA_CONFIG.exit.minAgl + 10);
    expect(storage.getItem(save.key)).toBe(before);
    landAtPisa(session);
    expect(storage.getItem(save.key)).toBe(before);
  });

  it('keeps a December game over in December and rejects Continue after reload', () => {
    const save = new SaveManager(new MemoryStorage());
    const session = createMissionSession(createInitialGameState(), { saveManager: save });
    session.newGame('segunda');
    session.launchMission();
    flyPisaDeparture(session);
    session.state.mission.pilotIndex = WORLD_CONFIG.mission.totalPilots - 1;
    session.state.mission.deathsAtCheckpoint = WORLD_CONFIG.mission.maxDeathsAtCheckpoint - 1;
    session.state.player.pos.y = SEGUNDA_RAIL.groundY + FLIGHT_CONFIG.wheelHeight;
    session.state.player.rotationDeg.x = -45;
    session.step(FIXED_DT, idle);
    expect(session.state.mission.screen).toBe('mission');
    expect(save.load()).toBeNull();
    settleCrash(session);
    expect(session.state.mission.screen).toBe('game_over');
    const ui = mountScreens(session);
    const gameOver = ui.root.querySelector('[data-role="gameover-text"]')?.textContent;
    expect(gameOver).toContain('Não há mais pilotos disponíveis na campanha.');
    expect(gameOver).toContain('Colisão com o solo.');
    expect(gameOver).not.toContain('1º GAvCa');

    const reloaded = createMissionSession(createInitialGameState(), { saveManager: save });
    reloaded.bootToMenu();
    expect(reloaded.continueFromMenu()).toBe(false);
    session.organizeSquadronFromGameOver();
    expect(getChapter(session.state)).toBe('segunda');
    expect(session.state.mission.screen).toBe('briefing');
  });
});
