import { describe, expect, it } from 'vitest';
import { SEGUNDA_RADIO } from '../src/audio/segundaAudio.ts';
import { WEAPONS_CONFIG as GUNS } from '../src/combat/config.ts';
import { SEGUNDA_RAIL, SEGUNDA_WEST_RAIL, segundaRailPoseAt, segundaWestRailPoseAt } from '../src/combat/segundaRail.ts';
import { SEGUNDA_TRAIN as TRAIN, SEGUNDA_WEST_TRAIN, segundaCarHitCenter, segundaCarPoseAt, type SegundaTrainId } from '../src/combat/segundaTrain.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { RAD_TO_DEG } from '../src/core/math.ts';
import { createInitialGameState, type GameState, type Vec3 } from '../src/core/state.ts';
import { FLIGHT_CONFIG } from '../src/flight/config.ts';
import { stepPlayerFlight } from '../src/flight/flightModel.ts';
import { PISA_BASE, PISA_RUNWAY } from '../src/mission/segundaRunway.ts';
import { SEGUNDA_CONFIG, SegundaSession } from '../src/mission/segundaSession.ts';

function start() {
  const state = createInitialGameState();
  const session = new SegundaSession();
  const input = createFlightInput();
  session.start(state);
  return { state, session, input };
}

function aimFrom(state: GameState, pos: Vec3, aim: Vec3): void {
  const dx = aim.x - pos.x;
  const dz = aim.z - pos.z;
  const dy = aim.y - pos.y;
  state.player.pos = { ...pos };
  state.player.rotationDeg = {
    x: Math.atan2(dy, Math.hypot(dx, dz)) * RAD_TO_DEG,
    y: Math.atan2(-dx, -dz) * RAD_TO_DEG,
    z: 0,
  };
  state.player.pitchRate = 0;
  state.player.rollRate = 0;
}

function fireAcrossRail(run: ReturnType<typeof start>, carIndex?: number) {
  const { state, session, input } = run;
  const car = TRAIN.cars[carIndex ?? 0]!;
  const aim = segundaCarHitCenter(car, session.train.headS + TRAIN.cruiseSpeed * 0.35, 0);
  const pos = { x: aim.x + 145, y: aim.y + 35, z: aim.z };
  if (carIndex === undefined) aim.y = pos.y;
  aimFrom(state, pos, aim);
  const ammoBefore = state.player.ammo;
  session.step(state, input, FIXED_DT);
  session.step(state, { ...input, fire: true }, FIXED_DT);
  expect(state.player.ammo).toBe(ammoBefore - GUNS.roundsPerVolley);
  const events = [...session.events];
  for (let n = 0; n < Math.ceil(0.65 / FIXED_DT); n += 1) {
    session.step(state, input, FIXED_DT);
    events.push(...session.events);
  }
  return events;
}

function strike(run: ReturnType<typeof start>, trainId: SegundaTrainId, carIndex = 0, damage: number = GUNS.bulletDamage) {
  const { session, state, input } = run;
  const train = trainId === 'west' ? session.westTrain : session.train;
  const car = TRAIN.cars[carIndex]!;
  const center = segundaCarHitCenter(car, train.headS, 0, trainId);
  Object.assign(session.bullets.items[0]!, {
    active: true,
    pos: { ...center, x: center.x + 3 },
    vel: { x: -GUNS.bulletSpeed, y: 0, z: 0 },
    ttl: GUNS.bulletTtlSec,
    damage,
  });
  session.step(state, input, FIXED_DT);
  expect(session.events).toContainEqual(expect.objectContaining({ trainId, carId: car.id }));
}

function stepThroughBraking(run: ReturnType<typeof start>) {
  for (let frame = 0; frame < Math.ceil((TRAIN.brakeTimeSec + TRAIN.restBeforeClearanceSec) / FIXED_DT) + 2; frame++) {
    run.session.step(run.state, run.input, FIXED_DT);
  }
}

function flyGate(run: ReturnType<typeof start>, agl: number, z: number = SEGUNDA_CONFIG.exit.z): void {
  const { state, session, input } = run;
  const x = SEGUNDA_CONFIG.exit.x;
  const y = SEGUNDA_RAIL.groundY + FLIGHT_CONFIG.wheelHeight + agl;
  aimFrom(state, { x: x - 0.5, y, z }, { x, y, z });
  const held = { ...input, pitch: 0, roll: -0.15, throttleDelta: -0.2, lookYaw: 0.3 };
  const expected = structuredClone(state.player);
  stepPlayerFlight(expected, held, FIXED_DT, { groundY: SEGUNDA_RAIL.groundY, assist: false, invincible: false });
  session.step(state, held, FIXED_DT);
  expect(state.player.pos.x).toBeGreaterThan(x);
  expect(state.player.pos.y).toBe(y);
  expect(state.player).toMatchObject({
    pos: expected.pos, rotationDeg: expected.rotationDeg, velocity: expected.velocity,
    throttle: expected.throttle, speed: expected.speed, lookYawDeg: expected.lookYawDeg,
    pitchRate: expected.pitchRate, rollRate: expected.rollRate,
  });
}

describe('Segunda first pass', () => {
  it('starts airborne and lets the locomotive pass two poles before any car can lock', () => {
    const { state, session, input } = start();
    expect(state.player.isOnGround).toBe(false);
    expect(session.getGuidance(state.player)?.kind).toBe('intercept');
    const secondPole = SEGUNDA_RAIL.poleStations[1];
    const frames = Math.ceil((secondPole - TRAIN.startS) / (TRAIN.cruiseSpeed * FIXED_DT)) + 1;
    for (let n = 0; n < frames; n += 1) {
      session.step(state, input, FIXED_DT);
      expect(session.gunAim?.aligned ?? false).toBe(false);
    }
    expect(session.train.headS).toBeGreaterThan(secondPole);
    expect(segundaRailPoseAt(session.train.headS).headingRad).not.toBe(segundaRailPoseAt(TRAIN.startS).headingRad);
  });

  it('distinguishes a clean miss from a localized wagon hit without changing train speed or clearance', () => {
    const miss = start();
    const wagon = start();
    expect(fireAcrossRail(miss)).toEqual([{ type: 'volley' }, { type: 'formation', cue: 'joined' }]);
    expect(miss.session.radio?.key).toBe('joined');
    const events = fireAcrossRail(wagon, 1);
    expect(events.some((event) => event.type === 'wagon_spark')).toBe(true);
    for (const event of events) {
      if (!('carId' in event)) continue;
      expect(event.type).toBe('wagon_spark');
      expect(event.carId).toBe(TRAIN.cars[1].id);
      expect(event.pos.y).toBeGreaterThan(SEGUNDA_RAIL.groundY);
    }
    expect(wagon.session.train).toEqual(miss.session.train);
    expect(wagon.session.requiredStops).toBe(0);
    expect(wagon.session.radio?.key ?? 'quiet').toMatch(/^(joined|quiet)$/);
    flyGate(wagon, SEGUNDA_CONFIG.exit.minAgl + 10);
    expect(wagon.session.phase).toBe('intercept');
  });

  it.each([false, true])('requires lead for a crossing engine with touch assist %s', (touchAssist) => {
    const fire = (lead: boolean) => {
      const { state, session, input } = start();
      state.mission.touchAssist = touchAssist;
      const car = TRAIN.cars[0];
      const headS = session.train.headS;
      const center = segundaCarHitCenter(car, headS, 0);
      const heading = segundaCarPoseAt(car, headS).headingRad;
      const range = 500;
      const pos = {
        x: center.x + range * Math.cos(heading),
        y: center.y + 55,
        z: center.z - range * Math.sin(heading),
      };
      const timeSec = Math.hypot(range, pos.y - center.y) / GUNS.bulletSpeed;
      aimFrom(state, pos, segundaCarHitCenter(car, headS + (lead ? TRAIN.cruiseSpeed * timeSec : 0), 0));
      session.step(state, input, FIXED_DT);
      session.step(state, { ...input, fire: true }, FIXED_DT);
      expect(state.player.ammo).toBe(state.player.maxAmmo - GUNS.roundsPerVolley);
      expect(session.train.engineHealth).toBe(TRAIN.engineHealth);
      expect(session.hitMarkerSec).toBe(0);
      const aim = session.gunAim;
      let showedHit = false;
      let hitWagon = false;
      for (let frame = 0; frame < Math.ceil(GUNS.bulletTtlSec / FIXED_DT); frame += 1) {
        session.step(state, input, FIXED_DT);
        showedHit ||= session.hitMarkerSec > 0;
        hitWagon ||= session.events.some((event) => event.type === 'wagon_spark');
      }
      return { aim, showedHit, hitWagon, health: session.train.engineHealth };
    };

    const miss = fire(false);
    expect(miss.aim).toMatchObject({ id: TRAIN.cars[1].id, aligned: true });
    expect(miss.health).toBe(TRAIN.engineHealth);
    expect(miss.showedHit).toBe(false);
    expect(miss.hitWagon).toBe(true);
    const hit = fire(true);
    expect(hit.aim).toMatchObject({ id: 'loco', aligned: true });
    expect(hit.health).toBeLessThan(TRAIN.engineHealth);
    expect(hit.showedHit).toBe(true);
  });

  it('brakes every car after engine contact and credits a safe crossing only after rest', () => {
    const run = start();
    const { session, state, input } = run;
    expect(fireAcrossRail(run, 0).some((event) => event.type === 'engine_strike')).toBe(true);
    expect(session.train.engineHealth).toBeGreaterThan(0);
    expect(session.train.engineHealth).toBeLessThan(TRAIN.engineHealth);
    expect(session.phase).toBe('intercept');
    for (let shot = 0; shot < 4 && session.phase === 'intercept'; shot += 1) fireAcrossRail(run, 0);
    expect(session.phase).toBe('braking');
    expect(session.train.speed).toBeGreaterThan(0);
    expect(session.radio?.key).toBe('hit');
    expect(session.requiredStops).toBe(0);
    flyGate(run, SEGUNDA_CONFIG.exit.minAgl + 10);
    expect(session.phase).toBe('braking');

    const before = session.getTrainRenderSample(1);
    let sawRestBeforeBreak = false;
    let breaks = 0;
    for (let frame = 0; frame < Math.ceil((TRAIN.brakeTimeSec + TRAIN.restBeforeClearanceSec) / FIXED_DT) + 2; frame += 1) {
      const wasMoving = session.train.speed > 0;
      session.step(state, input, FIXED_DT);
      if (wasMoving) {
        expect(session.requiredStops).toBe(0);
        expect(session.radio?.key).not.toBe('stop');
      }
      if (session.train.speed === 0 && session.phase === 'braking') sawRestBeforeBreak = true;
      breaks += session.events.filter(event => event.type === 'formation' && event.cue === 'break').length;
    }
    expect(sawRestBeforeBreak).toBe(true);
    expect(breaks).toBe(1);
    expect(session.phase).toBe('intercept');
    expect(session.requiredStops).toBe(1);
    expect(session.radio?.id).toBe(SEGUNDA_RADIO.stop.id);
    flyGate(run, SEGUNDA_CONFIG.exit.minAgl + 10);
    expect(session.phase).toBe('intercept');
    expect(session.getGuidance(state.player)).toMatchObject({ trainId: 'west' });

    state.player.pos.x = SEGUNDA_CONFIG.searchPos.x;
    const west = session.getTrainRenderSample(1, 'west');
    expect(west.speed).toBe(TRAIN.cruiseSpeed);
    expect(west.headS).toBeGreaterThan(SEGUNDA_WEST_TRAIN.startS);
    strike(run, 'west', 1);
    expect(session.westTrain.engineHealth).toBe(TRAIN.engineHealth);
    strike(run, 'west');
    expect(session.westTrain.engineHealth).toBe(TRAIN.engineHealth - GUNS.bulletDamage);
    strike(run, 'west', 0, TRAIN.engineHealth);
    expect(session.hitMarkerSec).toBe(GUNS.hitMarkerSec);
    expect(session.radio).toMatchObject({ ...SEGUNDA_RADIO.east, key: 'east' });
    expect(session.phase).toBe('braking');
    expect(session.requiredStops).toBe(1);
    expect(session.getGuidance(state.player)?.kind).toBe('departure');
    stepThroughBraking(run);
    expect(session.phase).toBe('departure');
    expect(session.requiredStops).toBe(2);
    expect(session.radio?.key).toBe('stop_east');
    const stopped = session.getTrainRenderSample(1);
    expect(stopped.speed).toBe(0);
    for (const car of TRAIN.cars) {
      expect(segundaCarPoseAt(car, stopped.headS, stopped.compression).s)
        .toBeGreaterThan(segundaCarPoseAt(car, before.headS, before.compression).s);
    }
    flyGate(run, SEGUNDA_CONFIG.exit.minAgl - 0.01);
    expect(session.getGuidance(state.player)?.kind).toBe('regain_exit');
    flyGate(run, SEGUNDA_CONFIG.exit.minAgl + 10, SEGUNDA_CONFIG.exit.z + SEGUNDA_CONFIG.exit.halfWidth + 1);
    expect(session.phase).toBe('departure');
    expect(session.getTrainRenderSample(1)).toEqual(stopped);
    flyGate(run, SEGUNDA_CONFIG.exit.minAgl);
    expect(session.phase).toBe('inbound');
    expect(session.getGuidance(state.player)?.pos).toEqual(PISA_BASE);
    expect(session.getPisaTask(state.player)).toContain('Torre vermelha à esquerda');
    state.player.pos.x = PISA_BASE.x - 400;
    state.player.altitudeAgl = PISA_BASE.y;
    state.player.speed = 300 / FLIGHT_CONFIG.hudMphScale;
    expect(session.getPisaTask(state.player)).toBe('Mantenha cerca de 300 MPH');
    expect(session.atPisa).toBe(true);
    expect(session.radio?.key).toBe('clearance');
  });

  it.each([
    [-700, 'à direita'], [-685, 'à direita'], [-390, 'à frente'], [-250, 'à esquerda'], [200, 'à esquerda'],
  ] as const)('places the red tower on the eastbound approach at Z %i', (z, direction) => {
    const { state, session } = start();
    session.phase = 'inbound';
    const { player } = state;
    aimFrom(state, { x: 2200, y: 100, z }, { x: 2650, y: 100, z });
    expect(session.getPisaTask(player)).toBe(`Siga a leste. Torre vermelha ${direction}`);
    player.pos.x = 2650;
    expect(session.getPisaTask(player)).toBe('Pista à esquerda. Desça até 65 m');
  });

  it('prioritizes recovery over the Pisa landmark', () => {
    const { state: { player }, session } = start();
    session.phase = 'inbound';
    player.pos = { x: 2200, y: 100, z: -1400 };
    expect(session.getPisaTask(player)).toBe('Volte ao sul da pista');
    player.pos.z = -685;
    player.speed = FLIGHT_CONFIG.liftFullSpeed - 7;
    expect(session.getPisaTask(player)).toBe('Puxe para cima');
  });

  it('finishes the active regroup call before clearance across the exit gate', () => {
    const run = start();
    const { state, session, input } = run;
    for (const train of [session.train, session.westTrain]) {
      Object.assign(train, { engineHealth: 0, speed: 0, restTimeSec: TRAIN.restBeforeClearanceSec });
    }
    session.step(state, input, FIXED_DT);
    expect(session.phase).toBe('departure');
    const regroup = {
      ...SEGUNDA_RADIO.rejoined, key: 'rejoined' as const, remainingSec: 2 * FIXED_DT, captionOnly: false,
    };
    session.radio = regroup;
    flyGate(run, SEGUNDA_CONFIG.exit.minAgl + 10);
    expect(session.phase).toBe('inbound');
    expect(session.radio).toBe(regroup);
    session.step(state, input, FIXED_DT);
    expect(session.radio).toBe(regroup);
    session.step(state, input, FIXED_DT);
    expect(session.radio).toMatchObject({ ...SEGUNDA_RADIO.clearance, key: 'clearance' });
  });

  it.each([280, 290, 295, 300, 330])('gates the Pisa final call at %i MPH', mph => {
    const { state, session, input } = start();
    session.start(state, false, null, 'final');
    state.player.speed = mph / FLIGHT_CONFIG.hudMphScale;
    session.step(state, input, FIXED_DT);
    expect(session.radio?.key).toBe(mph > 300 ? 'final' : mph >= 290 ? 'aligned' : undefined);
  });

  it.each(['lateral', 'bank', 'heading', 'speed'])('drops pending alignment on %s deviation', deviation => {
    const { state, session, input } = start();
    session.start(state, false, null, 'final');
    const { player } = state;
    session.step(state, input, FIXED_DT);
    expect(session.radio?.key).toBe('aligned');
    session.radio!.waitSec = 4;
    if (deviation === 'lateral') player.pos.x += 12;
    if (deviation === 'bank') player.rotationDeg.z = 24;
    if (deviation === 'heading') player.rotationDeg.y = 25;
    if (deviation === 'speed') player.speed = 330 / FLIGHT_CONFIG.hudMphScale;
    session.step(state, input, FIXED_DT);
    expect(session.radio?.key).toBe(deviation === 'speed' ? 'final' : undefined);
  });

  it('calls for a go-around before the far threshold on a long level Pisa final', () => {
    const { state, session, input } = start();
    session.start(state, false, null, 'final');
    const { player } = state;
    player.speed = 40;
    player.throttle = 0.35;
    player.rotationDeg = { x: 0, y: PISA_RUNWAY.headingDeg, z: 0 };
    player.pos = {
      x: PISA_RUNWAY.center.x,
      y: PISA_RUNWAY.center.y + FLIGHT_CONFIG.wheelHeight + 15,
      z: PISA_RUNWAY.center.z,
    };
    player.altitudeAgl = 15;
    session.step(state, input, FIXED_DT);
    expect(session.phase).toBe('final');
    expect(session.radio).toMatchObject({ ...SEGUNDA_RADIO.aligned, captionOnly: false });
    expect(session.getPisaTask(player)).toContain('Desça');

    player.pos.z = PISA_RUNWAY.center.z - PISA_RUNWAY.length / 2 + 100;
    expect(session.getPisaTask(player)).toContain('Potência máxima');
    session.step(state, input, FIXED_DT);
    expect(session.phase).toBe('go_around');
    expect(session.radio).toMatchObject({ ...SEGUNDA_RADIO.go_around, captionOnly: false });
    expect(player.isOnGround).toBe(false);

    player.speed = FLIGHT_CONFIG.liftFullSpeed;
    player.throttle = 1;
    player.rotationDeg.x = 12;
    session.step(state, input, FIXED_DT);
    expect(player.velocity.y).toBeGreaterThan(2);
    expect(session.radio?.remainingSec).toBeCloseTo(SEGUNDA_RADIO.go_around.durationSec - FIXED_DT);
  });

  it('reacquires the same train through a climbing turn after an overshoot', () => {
    const { state, session, input } = start();
    const headS = session.train.headS;
    const trainPos = segundaRailPoseAt(headS);
    const pos = { x: trainPos.x, y: state.player.pos.y, z: trainPos.z - 120 };
    aimFrom(state, pos, { ...pos, z: pos.z - 1 });
    expect(session.getGuidance(state.player)?.kind).toBe('recover');

    for (let n = 0; n < Math.ceil(7 / FIXED_DT); n += 1) {
      session.step(state, { ...input, yaw: 1, pitch: n < 20 ? 0.6 : 0 }, FIXED_DT);
      if (session.getGuidance(state.player)?.kind === 'intercept') break;
    }
    expect(state.player.isDead).toBe(false);
    expect(state.player.pos.y).toBeGreaterThan(pos.y);
    expect(session.train.headS).toBeGreaterThan(headS);
    expect(session.train.engineHealth).toBe(TRAIN.engineHealth);
    expect(session.getGuidance(state.player)?.kind).toBe('intercept');
  });

  it('makes escape terminal and resets train, pilot and held fire on retry', () => {
    const { state, session, input } = start();
    const frames = Math.ceil((TRAIN.escapeS - TRAIN.startS) / (TRAIN.cruiseSpeed * FIXED_DT)) + 2;
    for (let n = 0; n < frames; n += 1) session.step(state, input, FIXED_DT);
    expect(session.phase).toBe('escaped');
    expect(session.requiredStops).toBe(0);
    expect(session.getGuidance(state.player)).toBeNull();
    const escapedHead = session.train.headS;
    session.step(state, input, FIXED_DT);
    expect(session.train.headS).toBe(escapedHead);

    state.player.ammo = 0;
    session.start(state);
    expect(state.player.pos).toEqual(SEGUNDA_CONFIG.approach.pos);
    expect(session.train.headS).toBe(TRAIN.startS);
    expect(session.getGuidance(state.player)?.kind).toBe('intercept');
    expect(session.events).toEqual([]);
    session.step(state, { ...input, fire: true, bomb: true }, FIXED_DT);
    expect(state.player.ammo).toBe(state.player.maxAmmo);
    session.step(state, input, FIXED_DT);
    session.step(state, { ...input, fire: true }, FIXED_DT);
    expect(state.player.ammo).toBe(state.player.maxAmmo - GUNS.roundsPerVolley);
  });
});

describe('Segunda western train', () => {
  it('joins the straight and curve at one station and uses the western sampler for every car', () => {
    const { startS, bendS, endS, x, z } = SEGUNDA_WEST_RAIL;
    expect(segundaWestRailPoseAt(bendS)).toMatchObject({ x, z: z - bendS, headingRad: Math.PI });
    expect(segundaWestRailPoseAt(bendS + 0.01).z).toBeCloseTo(z - bendS - 0.01, 5);
    expect(segundaWestRailPoseAt(startS - 1)).toEqual(segundaWestRailPoseAt(startS));
    expect(segundaWestRailPoseAt(endS + 1)).toEqual(segundaWestRailPoseAt(endS));
    const car = TRAIN.cars[3];
    const pose = segundaCarPoseAt(car, endS, 1, 'west');
    expect(pose).toMatchObject(segundaWestRailPoseAt(pose.s));
    expect(pose.headingRad).not.toBe(segundaWestRailPoseAt(endS).headingRad);
  });

  it('preserves a western stop made before the first stop and clears only after both', () => {
    const run = start();
    const { state, session } = run;
    strike(run, 'west', 0, TRAIN.engineHealth);
    stepThroughBraking(run);
    expect(session.requiredStops).toBe(1);
    expect(session.train.engineHealth).toBe(TRAIN.engineHealth);
    expect(session.getGuidance(state.player)).toMatchObject({ trainId: 'opening' });
    expect(session.radio?.key).not.toBe('break');
    strike(run, 'opening', 0, TRAIN.engineHealth);
    stepThroughBraking(run);
    expect(session.requiredStops).toBe(2);
    expect(session.phase).toBe('departure');
    expect(session.getTrainRenderSample(1, 'west')).toEqual({
      headS: SEGUNDA_WEST_TRAIN.startS, speed: 0, compression: 0,
    });
  });

  it('gives a late first stop a fresh western run with curved lead, then fails on escape', () => {
    const run = start();
    const { state, session, input } = run;
    session.train.headS = TRAIN.escapeS - TRAIN.cruiseSpeed * FIXED_DT * 2;
    strike(run, 'opening', 0, TRAIN.engineHealth);
    stepThroughBraking(run);
    expect(session.requiredStops).toBe(1);
    expect(session.westTrain.headS - SEGUNDA_WEST_TRAIN.startS).toBeLessThan(TRAIN.cruiseSpeed);
    expect((session.westTrain.escapeS - session.westTrain.headS) / TRAIN.cruiseSpeed).toBeGreaterThan(109);

    const car = TRAIN.cars[0];
    session.westTrain.headS = SEGUNDA_WEST_RAIL.bendS + 100;
    const now = segundaCarHitCenter(car, session.westTrain.headS, 0, 'west');
    const lead = segundaCarHitCenter(car, session.westTrain.headS + TRAIN.cruiseSpeed, 0, 'west');
    aimFrom(state, { x: now.x + 420, y: now.y + 55, z: now.z }, lead);
    session.step(state, input, FIXED_DT);
    const aim = session.gunAim!;
    expect(aim).toMatchObject({ id: 'west_loco', aligned: true });
    const future = segundaCarHitCenter(car, session.westTrain.headS + session.westTrain.speed * aim.timeSec, 0, 'west');
    expect(aim.pos.x).toBeCloseTo(future.x, 3);
    expect(aim.pos.z).toBeCloseTo(future.z, 3);
    session.westTrain.headS = SEGUNDA_WEST_TRAIN.escapeS;
    session.step(state, input, FIXED_DT);
    expect(session.phase).toBe('escaped');
    expect(session.requiredStops).toBe(1);
    expect(session.radio).toBeNull();
    session.start(state);
    expect(session.westTrain).toMatchObject({ headS: SEGUNDA_WEST_TRAIN.startS, speed: 0, engineHealth: TRAIN.engineHealth });
    expect(session.requiredStops).toBe(0);
  });
});

it('includes the future engine and counts partial engine damage before failing', () => {
  const { state, session, input } = start();
  state.player.ammo = GUNS.roundsPerVolley * 2;
  session.train.engineHealth = GUNS.bulletDamage * 6;
  session.step(state, input, FIXED_DT);
  expect(session.phase).toBe('intercept');
  state.player.ammo--;
  session.step(state, input, FIXED_DT);
  expect(session.phase).toBe('empty');
});
