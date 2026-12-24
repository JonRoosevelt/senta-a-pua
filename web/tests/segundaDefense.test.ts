import { describe, expect, it } from 'vitest';
import { flyPisaDeparture } from './segundaFlightFixture.ts';
import { WEAPONS_CONFIG as GUNS } from '../src/combat/config.ts';
import { SEGUNDA_DEFENSE as CFG, SegundaDefenses, type SegundaDefenseId } from '../src/combat/segundaDefense.ts';
import { SEGUNDA_TRAIN as TRAIN } from '../src/combat/segundaTrain.ts';
import { spawnBullet } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { SEGUNDA_CONFIG, SegundaSession } from '../src/mission/segundaSession.ts';
import { createMissionSession } from '../src/mission/session.ts';

function defensePass(id: SegundaDefenseId, dodge = false, crossingActive = true) {
  const { player } = createInitialGameState();
  const defenses = new SegundaDefenses();
  const base = defenses.baseAt(id, 0, 0).pos;
  defenses.damage(id === 'wagon' ? 'crossing' : 'wagon', CFG.health);
  player.pos = { x: base.x - 350, y: 100, z: base.z };
  player.health = player.maxHealth;
  player.isOnGround = false;
  let warned = false;
  let firstShot = Infinity;
  for (let frame = 0; frame < Math.ceil(3 / FIXED_DT); frame++) {
    const time = (frame + 1) * FIXED_DT;
    player.prevPos = { ...player.pos };
    const climb = dodge && time > CFG.commitSec + 2 * FIXED_DT ? 30 : 0;
    player.velocity = { x: 60, y: climb, z: 0 };
    player.pos.x += player.velocity.x * FIXED_DT;
    player.pos.y += player.velocity.y * FIXED_DT;
    defenses.step(player, FIXED_DT, 0, 0, crossingActive, () => Infinity, false);
    if (defenses.warning && firstShot === Infinity) warned = true;
    if (defenses[id].shotAge === 0) firstShot = Math.min(firstShot, time);
    if (time < CFG.warningSec) expect(player.health).toBe(player.maxHealth);
    if (player.health === player.maxHealth) expect(defenses.playerHit).toBeNull();
    else {
      expect(defenses.playerHit?.direction.x).toBeGreaterThan(0);
      expect(defenses.playerHit?.direction.y).toBeLessThan(0);
      expect(defenses.playerHit?.direction.z).toBeCloseTo(0);
      break;
    }
  }
  return { warned, firstShot, damage: player.maxHealth - player.health };
}

describe('Segunda defenses', () => {
  it('guides the break south of a live crossing gun, then back to the east gate', () => {
    const state = createInitialGameState();
    const session = new SegundaSession();
    session.start(state, true);
    const { player } = state;
    Object.assign(session.train, { engineHealth: 0, speed: 0, restTimeSec: TRAIN.restBeforeClearanceSec });
    session.westTrain.engineHealth = 0;
    player.pos = { ...session.defenses!.baseAt('wagon', session.westTrain.headS, 0).pos, y: 100 };
    const { base, range } = CFG.crossing;
    const { exit, crossingBypass } = SEGUNDA_CONFIG;
    const turnX = base.x - crossingBypass.turnBefore;
    const bypass = session.getGuidance(player)!.pos;
    expect(session.requiredStops).toBe(1);
    expect(bypass.x).toBeGreaterThan(turnX);
    expect(bypass.z).toBeGreaterThan(base.z + range);
    Object.assign(session.westTrain, { speed: 0, restTimeSec: TRAIN.restBeforeClearanceSec });
    session.step(state, createFlightInput(), FIXED_DT);
    expect(session.getGuidance(player)?.pos).toEqual(bypass);
    const turnZ = player.pos.z + (bypass.z - player.pos.z) * (turnX - player.pos.x) / (bypass.x - player.pos.x);
    player.pos.x = turnX;
    player.pos.z = turnZ;
    const gate = session.getGuidance(player)!.pos;
    expect(gate).toMatchObject({ x: exit.x, z: exit.z });
    const dx = gate.x - turnX;
    const dz = gate.z - turnZ;
    const clearance = Math.abs(dx * (base.z - turnZ) - dz * (base.x - turnX)) / Math.hypot(dx, dz);
    expect(clearance).toBeGreaterThan(range);
    player.pos.x = turnX - 1;
    session.defenses!.damage('crossing', CFG.health);
    expect(session.getGuidance(player)?.pos).toEqual(gate);
  });

  it('keeps a sortie undefended when assets become ready after launch', () => {
    let ready = false;
    const state = createInitialGameState();
    const session = createMissionSession(state, {
      previewMissions: true, getSegundaLaunchStatus: () => ready ? 'ready' : 'unconfigured',
    });
    session.bootToMenu();
    expect(session.startChapterReplay('segunda')).toBe(true);
    session.launchMission();
    flyPisaDeparture(session);
    ready = true;

    for (const train of [session.segunda.train, session.segunda.westTrain]) {
      train.engineHealth = 0;
      train.speed = 0;
      train.restTimeSec = TRAIN.restBeforeClearanceSec;
    }
    state.player.pos = { ...CFG.crossing.base, x: CFG.crossing.base.x - 250, y: 100 };
    for (let n = 0; n < Math.ceil(3 / FIXED_DT); n++) session.step(FIXED_DT, createFlightInput());
    expect(session.segunda.requiredStops).toBe(2);
    expect(session.segunda.defenses).toBeUndefined();
    expect(state.player.health).toBe(state.player.maxHealth);
  });

  it('holds crossing fire before clearance, then warns before a burst a course change can dodge', () => {
    expect(defensePass('crossing', false, false)).toEqual({ warned: false, firstShot: Infinity, damage: 0 });
    const straight = defensePass('crossing');
    expect(straight.warned).toBe(true);
    expect(straight.firstShot).toBeGreaterThanOrEqual(CFG.warningSec - 1e-8);
    expect(straight.firstShot).toBeLessThan(CFG.warningSec + 2 * FIXED_DT);
    expect(straight.damage).toBeGreaterThan(0);
    const evasive = defensePass('crossing', true);
    expect(evasive.firstShot).toBe(straight.firstShot);
    expect(evasive.damage).toBe(0);
  });

  it('records the direction of a damaging round fired by the wagon', () => {
    expect(defensePass('wagon').damage).toBe(GUNS.enemyBulletDamage);
  });

  it.each(['wagon', 'crossing'] as const)('routes each actual %s round to audio even without a hit', (id) => {
    const state = createInitialGameState();
    const session = createMissionSession(state, { previewMissions: true, getSegundaLaunchStatus: () => 'ready' });
    session.bootToMenu();
    expect(session.startChapterReplay('segunda')).toBe(true);
    session.launchMission();
    session.segunda.start(state, true);
    session.takeEvents();

    const { train, westTrain, defenses } = session.segunda;
    for (const target of [train, westTrain]) {
      target.engineHealth = 0;
      target.speed = 0;
      target.restTimeSec = TRAIN.restBeforeClearanceSec;
    }
    defenses!.damage(id === 'wagon' ? 'crossing' : 'wagon', CFG.health);
    const base = defenses!.baseAt(id, westTrain.headS, 1).pos;
    state.player.pos = { x: base.x + (id === 'wagon' ? 450 : -250), y: 100, z: base.z };
    state.player.rotationDeg.y = 0;
    state.mission.invincible = true;
    const input = createFlightInput();
    let shots = 0;
    for (let frame = 0; frame < Math.ceil(2 / FIXED_DT); frame++) {
      session.step(FIXED_DT, input);
      const events = session.takeEvents();
      const fire = events.filter((event) => event.type === 'segunda_flak_fire');
      expect(fire).toHaveLength(defenses![id].shotAge === 0 ? 1 : 0);
      for (const event of fire) {
        expect(event.source).toBe(id);
        expect(event.pos.y).toBeGreaterThan(base.y);
        expect(event.distance).toBeGreaterThan(0);
      }
      shots += fire.length;
      expect(events.some((event) => event.type === 'explosion' && event.kind === 'flak_hit')).toBe(false);
    }
    expect(shots).toBe(CFG.rounds);
  });

  it('fires with a stopped engine and silences a hit mount while its rounds keep flying', () => {
    const state = createInitialGameState();
    const session = new SegundaSession();
    session.start(state, true);
    const defenses = session.defenses!;
    const west = session.westTrain;
    west.engineHealth = 0;
    west.restTimeSec = TRAIN.restBeforeClearanceSec;
    const base = defenses.baseAt('wagon', west.headS, 0).pos;
    state.player.pos = { x: base.x + 450, y: 100, z: base.z };
    const input = createFlightInput();
    for (let n = 0; n < Math.ceil(CFG.warningSec / FIXED_DT) + 2; n++) session.step(state, input, FIXED_DT);
    expect(defenses.bullets.items.filter(round => round.active)).toHaveLength(1);
    expect(defenses.crossing.shotAge).toBe(Infinity);

    spawnBullet(session.bullets, { ...base, y: base.y + 5 }, { x: 0, y: -GUNS.bulletSpeed, z: 0 },
      GUNS.bulletTtlSec, CFG.health);
    session.step(state, input, FIXED_DT);
    expect(west.engineHealth).toBe(0);
    expect(defenses.wagon.disabled).toBe(true);
    expect(defenses.warning).toBe(false);
    expect(defenses.bullets.items.some(round => round.active)).toBe(true);
    for (let n = 0; n < Math.ceil((GUNS.enemyBulletTtlSec + CFG.restSec) / FIXED_DT); n++) {
      session.step(state, input, FIXED_DT);
      expect(defenses.wagon.shotAge).toBeGreaterThan(0);
    }
    expect(defenses.bullets.items.every(round => !round.active)).toBe(true);
  });

  it('keeps both disabled sources silent when the crossing is in range after clearance', () => {
    const defenses = new SegundaDefenses();
    const { player } = createInitialGameState();
    player.pos = { ...CFG.crossing.base, x: CFG.crossing.base.x - 300, y: 100 };
    player.prevPos = { ...player.pos };
    player.isOnGround = false;
    for (const id of ['wagon', 'crossing'] as const) defenses.damage(id, CFG.health);
    for (let n = 0; n < Math.ceil(3 / FIXED_DT); n++) {
      defenses.step(player, FIXED_DT, 0, 0, true, () => Infinity, false);
    }
    expect(defenses.warning).toBe(false);
    expect(defenses.crossing.shotAge).toBe(Infinity);
    expect(defenses.bullets.items.every(round => !round.active)).toBe(true);
    expect(defenses.playerHit).toBeNull();
  });
});
