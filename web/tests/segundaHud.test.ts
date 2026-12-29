// @vitest-environment happy-dom
import { flyPisaDeparture } from './segundaFlightFixture.ts';
import { PerspectiveCamera } from 'three';
import { expect, it, vi } from 'vitest';
import { SEGUNDA_RADIO } from '../src/audio/segundaAudio.ts';
import { WEAPONS_CONFIG } from '../src/combat/config.ts';
import { spawnEnemyBullet } from '../src/combat/weapons.ts';
import { SEGUNDA_TRAIN, segundaCarHitCenter } from '../src/combat/segundaTrain.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { RAD_TO_DEG } from '../src/core/math.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { MISSION_FLOW_CONFIG } from '../src/mission/missionFlow.ts';
import { SEGUNDA_CONFIG, SegundaSession } from '../src/mission/segundaSession.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { HudShell } from '../src/ui/hud.ts';
import { formatDistance, touchControlRects } from '../src/ui/hudData.ts';
import { projectHudPoint } from '../src/ui/hudProjection.ts';
import { buildSegundaHudOverlay, tickStopDetail } from '../src/ui/segundaHud.ts';

it('flashes the FLAK arrow for a rear-quarter hull hit during a muted bank', () => {
  const width = 640;
  const height = 320;
  const state = createInitialGameState();
  const mission = createMissionSession(state, {
    previewMissions: true, getSegundaLaunchStatus: () => 'ready',
  });
  mission.bootToMenu();
  expect(mission.startChapterReplay('segunda')).toBe(true);
  mission.launchMission();
  flyPisaDeparture(mission);
  const session = mission.segunda;
  const player = state.player;
  player.rotationDeg.z = 55;
  const defenses = session.defenses!;
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const camera = new PerspectiveCamera(60, width / height, 0.1, 12000);
  camera.position.set(player.pos.x, player.pos.y, player.pos.z);
  const render = () => {
    const overlay = buildSegundaHudOverlay(state, session, camera, width, height, true, 'touch', 'generic');
    hud.update(buildWorldRenderState(state, 1), overlay, 'touch');
    return overlay;
  };
  const badge = root.querySelector('.hud-warning--flak')!;
  const arrow = root.querySelector<HTMLSpanElement>('.hud-flak-arrow')!;
  const step = (dt: number, invincible = false) => {
    defenses.step(player, dt, 0, 0, false, (_from, _to, _source, swept) => swept ? Infinity : 0, invincible);
  };
  const fire = (heightOffset: number) => spawnEnemyBullet(
    session.defenses!.bullets,
    { x: player.pos.x + 8, y: player.pos.y + heightOffset, z: player.pos.z + 8 },
    { x: -1, y: 0, z: -1 },
  );
  expect(projectHudPoint({ ...player.pos, x: player.pos.x + 8, z: player.pos.z + 8 },
    camera, width, height).onScreen).toBe(false);

  fire(8);
  step(0.05);
  defenses.wagon.warning = true;
  expect(render().flakWarning).toBe(true);
  expect(player.health).toBe(player.maxHealth);
  expect(badge.matches('.is-visible:not(.is-player-hit)')).toBe(true);
  defenses.wagon.warning = false;

  fire(0);
  step(0.05, true);
  expect(render().playerHitAngleRad).toBeUndefined();
  expect(player.health).toBe(player.maxHealth);

  fire(0);
  step(0.05);
  const hit = render();
  expect(hit.flakWarning).toBe(false);
  expect(hit.hitMarker).toBe(false);
  expect(hit.playerHitAngleRad).toBeCloseTo(Math.PI / 2);
  expect(player.health).toBe(player.maxHealth - WEAPONS_CONFIG.enemyBulletDamage);
  expect(badge.matches('.is-visible.is-player-hit')).toBe(true);
  expect(arrow.style.transform).toBe(`rotate(${hit.playerHitAngleRad}rad)`);

  camera.rotateZ(Math.PI / 4);
  expect(render().playerHitAngleRad).toBeCloseTo(3 * Math.PI / 4);
  step(0.31);
  expect(render().playerHitAngleRad).toBeUndefined();
  expect(badge.classList.contains('is-visible')).toBe(false);
  expect(arrow.style.transform).toBe('');

  fire(0);
  step(0.05);
  expect(render().playerHitAngleRad).toBeDefined();
  expect(mission.pause()).toBe(true);
  expect(defenses.playerHit).toBeNull();
  expect(render().playerHitAngleRad).toBeUndefined();
  expect(badge.classList.contains('is-player-hit')).toBe(false);
  expect(mission.resume()).toBe(true);
  expect(render().playerHitAngleRad).toBeUndefined();

  fire(0);
  step(0.05);
  expect(render().playerHitAngleRad).toBeDefined();
  mission.step(FIXED_DT, { ...createFlightInput(), reset: true });
  expect(session.defenses).not.toBe(defenses);
  expect(render().playerHitAngleRad).toBeUndefined();

  session.start(state, true, null, 'rail');
  const retryDefenses = session.defenses!;
  player.health = WEAPONS_CONFIG.enemyBulletDamage;
  fire(0);
  mission.step(FIXED_DT, createFlightInput());
  expect(player.isDead).toBe(true);
  expect(retryDefenses.playerHit).toBeNull();
  expect(render().playerHitAngleRad).toBeUndefined();
  expect(root.querySelector('.hud-dead.is-visible')).toBeNull();
  mission.step(MISSION_FLOW_CONFIG.respawnDelaySec, createFlightInput());
  mission.retryMissionFromDebrief();
  expect(player.isDead).toBe(false);
  expect(render().playerHitAngleRad).toBeUndefined();
});

it('replaces the December train marker with its lead circle and moves turn and exit arrows above touch controls', () => {
  const width = 640;
  const height = 320;
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state);
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const camera = new PerspectiveCamera(60, width / height, 0.1, 12000);
  const render = () => {
    const overlay = buildSegundaHudOverlay(state, session, camera, width, height, true, 'touch', 'generic');
    hud.update(buildWorldRenderState(state, 1), overlay, 'touch');
    return overlay;
  };
  const marker = root.querySelector('.hud-waypoint')!;
  const sight = root.querySelector('.hud-gun-sight')!;
  const train = session.getGuidance(state.player)!.pos;
  camera.position.set(train.x, train.y, train.z + 300);
  camera.lookAt(train.x, train.y, train.z);
  session.gunAim = { id: 'loco', pos: train, aligned: true, errorDeg: 0, timeSec: 1 };

  const intercept = render();
  const trainPoint = projectHudPoint(train, camera, width, height);
  expect(intercept.task?.label).toBe('Pare a locomotiva');
  expect(intercept.waypoint?.onScreen).toBe(true);
  expect(Math.abs(intercept.waypoint!.x - trainPoint.x)).toBeGreaterThan(40);
  expect(intercept.task?.detail).toBe(`0/2 · ${formatDistance(intercept.waypoint!.distanceM)}`);
  expect(marker.classList.contains('is-visible')).toBe(false);
  expect(sight.matches('.is-visible.is-aligned')).toBe(true);
  expect(sight.textContent).toBe('LOCOMOTIVA');
  session.gunAim.id = 'wagon_gun';
  const threat = render();
  expect(threat.gunSight?.label).toContain('OPCIONAL');
  expect(threat.task?.label).toBe('Pare a locomotiva');
  expect(threat.replaceTaskWithRadio).toBe(false);
  expect(marker.classList.contains('is-visible')).toBe(true);

  state.player.rotationDeg.y = 180;
  session.suppressHeldInput();
  const recover = render();
  expect(recover.task?.label).toBe('Volte pela curva');
  const agl = state.player.altitudeAgl;
  state.player.altitudeAgl = 39;
  expect(render().task?.label).toBe('Puxe para cima');
  state.player.altitudeAgl = agl;
  expect(recover.waypoint?.onScreen).toBe(false);
  expect(recover.aimLock).toBeNull();
  expect(sight.classList.contains('is-visible')).toBe(false);
  expect(marker.classList.contains('is-offscreen')).toBe(true);

  session.phase = 'braking';
  const idle = createFlightInput();
  session.train.engineHealth = 0;
  const west = session.getTrainRenderSample(1, 'west');
  const westEngine = segundaCarHitCenter(SEGUNDA_TRAIN.cars[0], west.headS, west.compression, 'west');
  camera.position.set(westEngine.x, westEngine.y, westEngine.z + 300);
  camera.lookAt(westEngine.x, westEngine.y, westEngine.z);
  session.gunAim = { id: 'west_loco', pos: westEngine, aligned: true, errorDeg: 0, timeSec: 1 };
  expect(render().gunSight?.label).toBe('LOCOMOTIVA');

  session.train.speed = 0;
  session.train.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec;
  const westTarget = session.getGuidance(state.player)!.pos;
  state.player.rotationDeg.y = Math.atan2(state.player.pos.x - westTarget.x, state.player.pos.z - westTarget.z) * RAD_TO_DEG;
  session.step(state, idle, FIXED_DT);
  const turn = render();
  expect(turn.task?.label).toBe('Pare a locomotiva a oeste');
  expect(turn.waypoint!.bearingDeg).toBeGreaterThan(180);
  expect(turn.waypoint!.bearingDeg).toBeLessThan(360);
  expect(turn.primaryObjectives[0]).toMatchObject({ done: false, detail: '1/2' });
  expect(turn.radio?.text).toBe(SEGUNDA_RADIO.stop.text);

  state.player.rotationDeg.y += 180;
  const westRecover = render();
  expect(westRecover.task?.label).toBe('Volte pela curva');
  expect(westRecover.task?.detail).toBe(turn.task?.detail);
  expect(westRecover.waypoint?.onScreen).toBe(false);
  expect(root.querySelector('.hud-state .hud-objective-label')?.textContent).toBe('Volte pela curva');

  const approachSpeed = state.player.speed;
  state.player.speed = FLIGHT_CONFIG.liftFullSpeed - 7;
  expect(render().task?.label).toBe('Puxe para cima');
  state.player.speed = approachSpeed;

  const stop = SEGUNDA_RADIO.stop;
  const task = root.querySelector<HTMLElement>('.hud-state')!;
  const caption = root.querySelector('.hud-radio-text');
  expect(session.radio?.key).toBe('stop');
  expect(render().radio?.text).toBe(stop.text);
  expect(caption?.textContent).toBe(stop.text);
  expect(task.style.visibility).toBe('');
  state.mission.paused = true;
  const remaining = session.radio!.remainingSec;
  session.step(state, idle, FIXED_DT);
  expect(session.radio?.remainingSec).toBe(remaining);
  expect(render().radio).toBeNull();
  state.mission.paused = false;
  expect(render().radio?.text).toBe(stop.text);

  session.westTrain.engineHealth = 0;
  session.gunAim = { id: 'wagon_gun', pos: westEngine, aligned: true, errorDeg: 0, timeSec: 1 };
  const braking = render();
  expect(braking.gunMode).toBe(false);
  expect(braking.waypoint).not.toBeNull();
  expect(braking.task).toEqual({ label: 'Saia a leste a 75 m ou mais', detail: 'Trem freando' });
  expect(braking.waypoint?.label).toBe('SAÍDA LESTE');
  expect(braking.gunSight).toBeNull();
  expect(braking.aimLock).toBeNull();
  expect(braking.replaceTaskWithRadio).toBe(false);
  expect(braking.primaryObjectives[0]?.detail).toBe('1/2');
  session.westTrain.speed = 0;
  session.westTrain.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec;
  session.step(state, idle, FIXED_DT);
  const exit = session.getGuidance(state.player)!.pos;
  camera.position.set(exit.x - 300, exit.y + 45, exit.z + 100);
  camera.rotation.set(0, 0, 0);
  const projectedExit = projectHudPoint(exit, camera, width, height);
  const throttleZone = touchControlRects(width, height)[1]!;
  expect(projectedExit.x).toBeGreaterThan(throttleZone.left);
  expect(projectedExit.y).toBeGreaterThan(throttleZone.top);

  const { minAgl } = SEGUNDA_CONFIG.exit;
  state.player.altitudeAgl = minAgl - 0.01;
  expect(render()).toMatchObject({ altitudeM: minAgl - 1, task: { label: 'Puxe para cima' } });
  state.player.altitudeAgl = minAgl;
  const departure = render();
  expect(departure.altitudeM).toBe(minAgl);
  expect(departure.radio?.text).toBe(SEGUNDA_RADIO.stop_east.text);
  expect(task.style.visibility).toBe('');
  expect(departure.primaryObjectives[0]).toMatchObject({ done: true, detail: '2/2' });
  expect(departure.task?.label).toBe('Saia a leste a 75 m ou mais');
  expect(departure.task?.detail).toBe('2 trens parados');
  expect(departure.waypoint).toMatchObject({
    x: projectedExit.x, onScreen: false, angleRad: projectedExit.angleRad, label: 'SAÍDA LESTE',
  });
  expect(departure.waypoint!.y).toBeLessThan(throttleZone.top);
  expect(marker.classList.contains('is-segunda')).toBe(true);
  expect(root.querySelector<HTMLElement>('.hud-waypoint-arrow')?.style.transform).toContain('rotate(');

  state.player.speed = FLIGHT_CONFIG.liftFullSpeed - 7;
  session.step(state, idle, FIXED_DT);
  const unsafeDeparture = render();
  expect(unsafeDeparture.task?.label).toBe('Puxe para cima');
  expect(unsafeDeparture.waypoint?.label).toBe('SAÍDA LESTE');
  expect(root.querySelector('.hud-warning--stall.is-visible')).not.toBeNull();
  expect(render().radio).toBeNull();
  expect(root.querySelector('.hud-radio.is-visible')).toBeNull();
  state.player.speed = approachSpeed;
  session.step(state, idle, FIXED_DT);
  expect(render().radio?.text).toBe(SEGUNDA_RADIO.stop_east.text);
  expect(session.radio?.audio.offsetSec).toBeGreaterThan(0);
});

it('orders an immediate eastern break and calls for heading changes only under fire above the climb floor', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state, true);
  const camera = new PerspectiveCamera();
  const task = (height: number) => {
    state.player.altitudeAgl = height;
    return buildSegundaHudOverlay(state, session, camera, 640, 320, true, 'touch', 'generic').task;
  };
  Object.assign(session.train, { engineHealth: 0, speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec });
  session.westTrain.engineHealth = 0;
  const { wagon, crossing } = session.defenses!;
  state.player.pos.x = session.defenses!.baseAt('wagon', session.westTrain.headS, 0).pos.x;
  wagon.engaged = true;
  expect(task(39)).toEqual({ label: 'Puxe para cima e saia a leste', detail: 'Trem freando' });
  expect(task(40)).toEqual({ label: 'Saia a leste a 75 m ou mais', detail: 'Varie o rumo' });
  Object.assign(session.westTrain, { speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec });
  session.step(state, createFlightInput(), FIXED_DT);
  wagon.engaged = false;
  crossing.engaged = true;
  expect(task(39)?.label).toBe('Puxe para cima');
  expect(task(SEGUNDA_CONFIG.exit.minAgl)?.detail).toBe('Varie o rumo');
  crossing.engaged = false;
  expect(task(SEGUNDA_CONFIG.exit.minAgl)?.detail).toBe('Contorne pelo sul');
  state.player.pos.x = SEGUNDA_CONFIG.exit.x - SEGUNDA_CONFIG.exit.recoveryDistance;
  expect(task(SEGUNDA_CONFIG.exit.minAgl)?.detail).toBe('2 trens parados');
});

it('holds west recovery through recorded shallow reversals and releases on alignment', () => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  const player = state.player;
  const idle = createFlightInput();
  const camera = new PerspectiveCamera(60, 2, 0.1, 12000);
  const render = () => buildSegundaHudOverlay(state, session, camera, 640, 320, true, 'touch', 'generic');
  const tick = (relativeBearingDeg: number) => {
    const target = session.getGuidance(player)!.pos;
    player.rotationDeg.y = Math.atan2(player.pos.x - target.x, player.pos.z - target.z) * RAD_TO_DEG
      + relativeBearingDeg;
    session.step(state, idle, FIXED_DT);
    return render();
  };
  const recovery = 'Volte pela curva';
  const intercept = 'Pare a locomotiva a oeste';

  session.start(state);
  session.train.engineHealth = 0;
  session.train.speed = 0;
  session.train.restTimeSec = SEGUNDA_TRAIN.restBeforeClearanceSec;
  const retry = session.captureRetry();
  const train = session.getGuidance(player)!.pos;
  camera.position.set(train.x, train.y, train.z + 300);
  camera.lookAt(train.x, train.y, train.z);

  expect(tick(0).task?.label).toBe(intercept);
  const overshoot = tick(90.5);
  expect(overshoot.task?.label).toBe(recovery);
  expect(overshoot.waypoint?.onScreen).toBe(false);
  const turning = tick(88.10);
  expect(turning.task?.label).toBe(recovery);
  expect(turning.waypoint?.onScreen).toBe(true);
  expect(turning.waypoint?.angleRad).not.toBe(overshoot.waypoint?.angleRad);
  expect(turning.waypoint?.distanceM).not.toBe(overshoot.waypoint?.distanceM);
  expect(turning.task?.detail).toBe('Trem parado');
  for (let frame = 1; frame < 19; frame += 1) {
    expect(tick(88.10).task?.label).toBe(recovery);
  }
  expect(tick(90.5).task?.label).toBe(recovery);
  for (let frame = 0; frame < 17; frame += 1) {
    expect(tick(-88.37).task?.label).toBe(recovery);
  }
  expect(tick(-90.5).task?.label).toBe(recovery);
  for (let frame = 0; frame < 19; frame += 1) {
    expect(tick(88.13).task?.label).toBe(recovery);
  }
  expect(tick(90.5).task?.label).toBe(recovery);
  expect(tick(87.4).task?.label).toBe(intercept);
  expect(tick(88.10).task?.label).toBe(intercept);

  expect(tick(90.5).task?.label).toBe(recovery);
  expect(tick(88.10).task?.label).toBe(recovery);
  const speed = player.speed;
  player.speed = FLIGHT_CONFIG.liftFullSpeed - 7;
  expect(render().task?.label).toBe('Puxe para cima');
  player.speed = speed;
  expect(render().task?.label).toBe(recovery);
  session.westTrain.engineHealth = 0;
  expect(tick(88.10).task?.label).toBe('Saia a leste a 75 m ou mais');

  session.start(state, false, retry);
  expect(tick(90.5).task?.label).toBe(recovery);
  expect(tick(88.10).task?.label).toBe(recovery);
  session.start(state, false, retry);
  expect(tick(88.10).task?.label).toBe(intercept);
});

it.each(['train', 'westTrain', 'both'] as const)('counts true rest once with %s first on legacy rail', first => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state);
  const input = createFlightInput();
  const camera = new PerspectiveCamera();
  const calls = new Set<typeof session.radio>();
  const tick = () => {
    session.step(state, input, FIXED_DT);
    expect(session.radio?.key).not.toBe('break');
    if (session.radio?.key.startsWith('stop')) calls.add(session.radio);
  };
  const settle = (train: typeof session.train) => {
    Object.assign(train, { engineHealth: 0, speed: 0, restTimeSec: SEGUNDA_TRAIN.restBeforeClearanceSec - 1.5 * FIXED_DT });
  };
  const view = (muted: boolean) => buildSegundaHudOverlay(state, session, camera, 640, 320, muted, 'touch', 'generic');
  const finishCall = () => {
    for (let t = 0; t < SEGUNDA_RADIO.stop.durationSec; t += FIXED_DT) tick();
  };
  if (first !== 'westTrain') settle(session.train);
  if (first !== 'train') settle(session.westTrain);
  tick();
  expect(session.requiredStops).toBe(0);
  expect(calls.size).toBe(0);
  tick();
  expect(calls.size).toBe(1);
  if (first !== 'both') {
    expect(session.requiredStops).toBe(1);
    const target = session.getGuidance(state.player)!.pos;
    state.player.rotationDeg.y = Math.atan2(state.player.pos.x - target.x, state.player.pos.z - target.z) * RAD_TO_DEG;
    expect(view(true).task).toEqual({
      label: first === 'train' ? 'Pare a locomotiva a oeste' : 'Pare a outra locomotiva', detail: 'Trem parado',
    });
    tickStopDetail(session, { ...view(true), flakWarning: true }, 1);
    expect(session.stopDetailSec).toBe(2);
    tickStopDetail(session, view(true), 1);
    finishCall();
    expect(view(true).task?.detail).toBe('Trem parado');
    tickStopDetail(session, view(true), 1);
    expect(view(true).task?.detail).toBe('1 de 2 parados');
    settle(first === 'train' ? session.westTrain : session.train);
    tick();
    expect(session.requiredStops).toBe(1);
    tick();
  }
  expect(session.requiredStops).toBe(2);
  expect(view(true).task?.detail).toBe('2 trens parados');
  expect(view(true).radio?.text).toBe(SEGUNDA_RADIO.stop_east.text);
  expect(view(false).radio).toEqual(view(true).radio);
  finishCall();
  expect(calls.size).toBe(first === 'both' ? 1 : 2);
  session.start(state, false, session.captureRetry());
  tick();
  expect(session.stopDetailSec).toBe(0);
  expect(session.radio?.key).not.toBe('stop');
});

it.each(['keyboard', 'gamepad', 'touch'] as const)('shows fixed sight without a lock only in gun flight on %s', mode => {
  const state = createInitialGameState();
  const session = new SegundaSession();
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const camera = new PerspectiveCamera();
  const visible = () => {
    const overlay = buildSegundaHudOverlay(state, session, camera, 844, 390, false, mode, 'generic');
    hud.update(buildWorldRenderState(state, 1), overlay, mode);
    return root.classList.contains('has-gun-sight');
  };
  session.start(state, true, null, 'takeoff');
  expect(session.fireAvailable).toBe(false);
  session.phase = 'climb';
  const ahead = session.getGuidance(state.player)!.pos;
  camera.position.set(ahead.x, ahead.y, ahead.z + 300);
  camera.lookAt(ahead.x, ahead.y, ahead.z);
  const marker = buildSegundaHudOverlay(state, session, camera, 844, 390, false, mode, 'generic').waypoint!;
  expect(marker.onScreen).toBe(true);
  expect(marker.y).toBeLessThan(390 / 2 - 40);
  state.player.altitudeAgl = 79;
  expect(session.getPisaTask(state.player)).toContain('80 m');
  state.player.altitudeAgl = 80;
  expect(session.getPisaTask(state.player)).toContain('formação');
  expect(session.getGuidance(state.player)).toBeNull();
  session.start(state, true, null, 'search');
  expect(session.fireAvailable).toBe(false);
  expect(visible()).toBe(false);
  session.start(state);
  expect(visible()).toBe(true);
  state.mission.paused = true;
  expect(visible()).toBe(false);
  state.mission.paused = false;
  session.start(state, true, null, 'final');
  expect(visible()).toBe(false);
});

it('holds the wagon badge side until blocked and masks only the nearby pitch area', () => {
  const { innerWidth: width, innerHeight: height } = window;
  const x = width / 2;
  const y = height / 2;
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state);
  const camera = new PerspectiveCamera(60, width / height, 0.1, 12000);
  const overlay = buildSegundaHudOverlay(state, session, camera, width, height, true, 'keyboard', 'generic');
  overlay.gunMode = true;
  overlay.gunSight = {
    id: 'wagon_1', label: 'VAGÃO', pos: { x: 0, y: 0, z: 0 }, timeSec: 1,
    errorDeg: 0, aligned: true, x, y, angleRad: 0, onScreen: true,
  };
  const root = document.createElement('div');
  root.classList.add('hud-segunda');
  const hud = new HudShell(root);
  const pitch = root.querySelector<HTMLElement>('.hud-pitch-container')!;
  const sight = root.querySelector<HTMLElement>('.hud-gun-sight')!;
  const badge = root.querySelector<HTMLElement>('.hud-gun-sight-label')!;
  pitch.getBoundingClientRect = () => new DOMRect(x - 160, y - 90, 320, 180);
  let aboveY = y - 36;
  badge.getBoundingClientRect = () => new DOMRect(
    x - 20, sight.classList.contains('is-label-above') ? aboveY : y + 24, 40, 14,
  );

  const render = () => hud.update(buildWorldRenderState(state, 1), overlay, 'keyboard');
  render();
  expect(sight.classList.contains('is-label-above')).toBe(true);
  expect(pitch.style.mask).toContain('137px 51px / 46px 20px');
  overlay.gunSight.x += 100;
  render();
  expect(sight.classList.contains('is-label-above')).toBe(true);
  aboveY = -20;
  render();
  expect(sight.classList.contains('is-label-above')).toBe(false);

  overlay.gunSight = null;
  overlay.segundaLowEngines = [{ left: x + 80, right: x + 104, top: y - 22, bottom: y - 9 }];
  render();
  expect(pitch.style.mask).toContain('237px 65px / 30px 19px');
  overlay.segundaLowEngines = [{ left: 0, right: 10, top: 0, bottom: 10 }];
  render();
  expect(pitch.style.mask).toBe('');
});

it('keeps the compact keyboard arrow, locomotive badge and caption clear of the flight panel', () => {
  const width = 844;
  const height = 390;
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('innerHeight', height);
  try {
    const state = createInitialGameState();
    const session = new SegundaSession();
    session.start(state);
    const root = document.createElement('div');
    root.classList.add('hud-segunda');
    const hud = new HudShell(root);
    const camera = new PerspectiveCamera(60, width / height, 0.1, 12000);
    const overlay = buildSegundaHudOverlay(state, session, camera, width, height, true, 'keyboard', 'generic');
    overlay.waypoint = { ...overlay.waypoint!, x: 176, y: 306, onScreen: false };
    overlay.gunMode = true;
    overlay.gunSight = {
      id: 'west_loco', label: 'LOCOMOTIVA', pos: { x: 0, y: 0, z: 0 }, timeSec: 1,
      errorDeg: 0, aligned: true, x: 308, y: 244, angleRad: 0, onScreen: true,
    };
    overlay.radio = { speaker: 'Controle', text: 'Reduza a potência.', remainingSec: 2, durationSec: 2 };
    const flight = root.querySelector<HTMLElement>('.hud-flight')!;
    const waypoint = root.querySelector<HTMLElement>('.hud-waypoint')!;
    const sight = root.querySelector<HTMLElement>('.hud-gun-sight')!;
    const badge = root.querySelector<HTMLElement>('.hud-gun-sight-label')!;
    const caption = root.querySelector<HTMLElement>('.hud-radio')!;
    flight.getBoundingClientRect = () => new DOMRect(98, 266, 211, 100);
    badge.getBoundingClientRect = () => new DOMRect(
      271, sight.classList.contains('is-label-above') ? 217 : 258, 74, 15,
    );

    hud.update(buildWorldRenderState(state, 1), overlay, 'keyboard');
    expect(waypoint.matches('.is-visible.is-offscreen')).toBe(true);
    const [, arrowY] = waypoint.style.transform.match(/, ([\d.]+)px,/) ?? [];
    expect(Number(arrowY) + 12).toBeLessThan(266);
    expect(sight.matches('.is-visible.is-label-above')).toBe(true);
    expect(badge.style.visibility).toBe('');
    expect(caption.style.getPropertyValue('--segunda-radio-left')).toBe('317px');

    overlay.radio = null;
    hud.update(buildWorldRenderState(state, 1), overlay, 'keyboard');
    expect(caption.style.getPropertyValue('--segunda-radio-left')).toBe('');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('lifts the compact touch bearing clear of the locomotive only when crowded', () => {
  const width = 844;
  const height = 390;
  const state = createInitialGameState();
  const session = new SegundaSession();
  session.start(state);
  state.player.pos = { x: -165.94, y: 66.40, z: 108.85 };
  state.player.rotationDeg.y = 31;
  state.player.altitudeAgl = 64;
  session.train.headS = 494.47;
  const camera = new PerspectiveCamera(49.6, width / height, 0.1, 12000);
  camera.position.set(-155.47, 71.34, 126.27);
  camera.quaternion.set(-0.031258, 0.267098, 0.008669, 0.963123).normalize();

  const bearing = (mode: 'keyboard' | 'touch') =>
    buildSegundaHudOverlay(state, session, camera, width, height, false, mode, 'generic').waypoint!;
  const original = bearing('keyboard');
  const cleared = bearing('touch');
  expect(original.onScreen).toBe(false);
  expect(cleared).toEqual({ ...original, y: expect.any(Number) });
  expect(cleared.y).toBeLessThan(original.y - 5);

  camera.position.set(-179.53, 70.27, 86.22);
  camera.quaternion.set(-0.002674, 0.267237, 0.000742, 0.963626).normalize();
  session.train.headS = 505.20;
  expect(bearing('touch')).toEqual(bearing('keyboard'));
});
