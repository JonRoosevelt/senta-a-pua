import { FixedTimestepClock } from '../core/clock.ts';
import { createFlightInput, type FlightInput } from '../core/input.ts';
import { distVec3, lenVec3 } from '../core/math.ts';
import { createRng } from '../core/rng.ts';
import type { PlayerState } from '../core/state.ts';
import { computePropSpinRate, stepPlayerFlight } from '../flight/flightModel.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { TRAIN_CONFIG, TRUCKS_CONFIG, WEAPONS_CONFIG } from '../combat/config.ts';
import { stepEnemyFighterAI } from '../combat/enemyFighter.ts';
import { wingmanSlotTarget } from '../combat/wingmen.ts';
import {
  createCombatState,
  damageTrainCar,
  damageTruck,
  pushExplosion,
  stepBombsAndBlasts,
  stepExplosions,
  stepFlak,
  stepPlayerBullets,
} from '../combat/targets.ts';
import { defaultConvergencePoint, spawnBomb, spawnPlayerVolley } from '../combat/weapons.ts';

export const types = { p47: 'P-47', bf109: 'Bf 109', cadet_trainer: 'Cadet' };
type Model = keyof typeof types;
const cells = [
  ['Flight line', 0, 0, 48, 0, 'Propellers · gear demo · engine damage'],
  ['Convoy', 0, -50, 100, 12, 'Demo acceleration & braking · live damage'],
  ['Structures', -350, 0, 51, 0, 'Cerea full and LOD · winter farm · Piave farm'],
  ['Effects', 67, -16, 44, 5, 'Fire · smoke · debris · blast samples'],
  ['Gunnery', 120, -100, 122, 8, 'Live volleys · moving truck · bomb · flak'],
  ['Formation', -120, -230, 82, 0, 'Demo orbit · runtime wing slots'],
  ['Pursuit', 90, -340, 110, 8, 'Fighter AI · chase, extend, return'],
  ['Intercept', -120, -520, 134, 7, 'Fighter AI · demo lead'],
  ['Evasion', 100, -610, 120, 7, 'Fighter AI · scripted break'],
  ['Takeoff', 270, 0, 60, 13, 'Flight model · rotate and climb'],
  ['Landing', 330, 0, 64, 12, 'Flight model · touchdown and brake'],
  ['Stall', 420, 0, 55, 5, 'Flight model · power off'],
  ['Turn', 550, 0, 68, 9, 'Flight model · bank coupling'],
  ['Collision', 670, 0, 56, 4, 'Flight model · ground impact'],
  ['Airfield', -460, 0, 53, 0, 'Hangars · control tower'],
  ['Field props', -1800, 0, 42, 0, 'Apron · flags · Suffolk range'],
  ['Pisa tower', -1250, -350, 130, 0, 'Red approach landmark · full height'],
  ['Suzzara yard', -6000, 1692, 45, 0, 'Gate · truck pair · crossing'],
  ['Suzzara depot', -1250, 0, 55, 0, 'Intact bay · ruined hangar · effects'],
  ['Village', -570, 0, 52, 0, 'Churches · village building'],
  ['Farm', -680, 0, 53, 0, 'Winter farm · sheds · poplars'],
  ['Defenses', -790, 0, 47, 0, 'Depot · bunker · anti-aircraft guns'],
  ['Rail yard', -900, 0, 62, 0, 'Bridge · locomotive · freight cars'],
  ['Crossings', 0, 2450, 240, 0, 'Piave piers · train · east gun · Roggia · Brazil'],
  ['Winter rail', 0, -680, 32, 0, 'Transport · live mounts · canal · flock'],
  ['Supplies', -1010, 0, 19, 0, 'Barrel · stack · barricade · single crate'],
  ['Houses', -1120, 0, 23, 0, 'Cerea · Suffolk'],
] as const;
export type TestName = (typeof cells)[number][0];
const v = (x = 0, y = 0, z = 0) => ({ x, y, z });

function aircraft(model: Model, x: number, y: number, z: number, speed = 0, pitch = 0, yaw = 0) {
  const ground = !speed;
  const p: PlayerState = {
    pos: v(x, y, z),
    prevPos: v(x, y, z),
    rotationDeg: v(pitch, yaw),
    prevRotationDeg: v(pitch, yaw),
    velocity: v(0, 0, -speed),
    speed,
    throttle: ground ? 0.32 : 0.52,
    altitudeY: y,
    altitudeAgl: y,
    health: 100,
    maxHealth: 100,
    ammo: 800,
    maxAmmo: 800,
    isOnGround: ground,
    takeoffMode: ground,
    isDead: false,
    propAngle: 0,
    prevPropAngle: 0,
    lookYawDeg: 0,
    prevLookYawDeg: 0,
    crashGraceTimer: 0,
    pitchRate: 0,
    rollRate: 0,
  };
  return { model, p, gear: model === 'cadet_trainer' || ground, status: '', owned: false };
}
export type Aircraft = ReturnType<typeof aircraft>;

function initial([name, x, z]: (typeof cells)[number]) {
  const wheel = FLIGHT_CONFIG.wheelHeight;
  const planes: Aircraft[] = [];
  const combat = createCombatState();
  combat.pillars.length = 0;
  combat.flaks.length = name === 'Gunnery' ? 1 : 0;
  combat.train.escaped = name !== 'Convoy';
  combat.train.boxcars.length = 2;
  combat.trucks.length = name === 'Convoy' ? 2 : name === 'Gunnery' ? 3 : 0;
  combat.trucksStarted = true;
  for (const truck of combat.trucks) truck.active = true;
  if (name === 'Flight line') {
    planes.push(
      aircraft('p47', -16, 2, 0, 0, 0, 155),
      aircraft('bf109', 0, 2, 0, 0, 0, 155),
      aircraft('cadet_trainer', 15, 2, 0, 0, 0, 155),
      aircraft('p47', 23, 2, -16, 0, 0, 155),
    );
    planes[3]!.p.health = 25;
  } else if (name === 'Gunnery') {
    planes.push(aircraft('p47', x, 18, z + 50, 20, -11));
    Object.assign(combat.flaks[0]!, { hidden: false, pos: v(x + 32, 0, z - 26) });
  } else if (name === 'Formation') {
    for (let i = 0; i < 3; i++) planes.push(aircraft('p47', x, 32, z, 28));
  } else if (name === 'Pursuit' || name === 'Intercept' || name === 'Evasion') {
    planes.push(aircraft('p47', x, 34, z + 70, 25), aircraft('bf109', x, 38, z + 130, 45));
    combat.fighter.pos = v(x + (name === 'Intercept' ? -100 : 0), 38, z + 130);
    combat.fighter.rotationDeg = v();
    combat.fighter.aiState = 'CHASE';
  } else if (name === 'Takeoff') planes.push(aircraft('p47', x, wheel, z));
  else if (name === 'Landing') planes.push(aircraft('p47', x, 7, z, 40, -3));
  else if (name === 'Stall') planes.push(aircraft('bf109', x, 48, z, 16, 12));
  else if (name === 'Turn') planes.push(aircraft('p47', x, 38, z, 43));
  else if (name === 'Collision') planes.push(aircraft('cadet_trainer', x, 22, z, 38, -18));
  return { planes, combat, rng: createRng(47), time: 0, speed: 0, hit: false };
}

export class Experiment {
  readonly name: TestName;
  readonly x: number;
  readonly z: number;
  readonly distance: number;
  readonly detail: string;
  readonly duration: number;
  readonly runway;
  state: ReturnType<typeof initial>;
  rate = 1;
  clock = new FixedTimestepClock(undefined, undefined, 12);
  constructor(private spec: (typeof cells)[number]) {
    [this.name, this.x, this.z, this.distance, this.duration, this.detail] = spec;
    this.runway = { center: v(this.x, 0, -180), headingDeg: 0, length: 500, width: 32 };
    this.state = initial(spec);
    this.animate(0);
  }
  reset() {
    this.state = initial(this.spec);
    this.clock.reset();
    this.animate(0);
  }
  destroy() {
    const c = this.state.combat;
    damageTrainCar(c, c.train.loco, c.train.loco.health, 'gun');
    for (const truck of c.trucks) damageTruck(c, truck, truck.health);
  }
  advance(seconds: number, input: FlightInput, world: Experiment[]) {
    if (!this.rate) return;
    this.clock.step(
      seconds,
      (dt) => {
        const s = this.state;
        const pilot = s.planes.find((a) => a.owned);
        if (this.duration && s.time >= this.duration && !pilot) {
          this.state = initial(this.spec);
          this.animate(0);
          return;
        }
        s.time += dt;
        s.combat.timeSec = s.time;
        stepExplosions(s.combat, dt);
        this.animate(dt);
        if (pilot && !pilot.p.isDead) {
          const runway = world.find((e) => e.hasRunway() && Math.abs(e.x - pilot.p.pos.x) < 16);
          this.fly(pilot, input, dt, runway);
          this.shoot(pilot.p, input.fire, input.bomb, dt);
        }
        const convoy = pilot && world.find((e) => e.name === 'Convoy')!.state.combat;
        const range = pilot && world.find((e) => e.name === 'Gunnery')!.state.combat;
        const targets =
          convoy && range
            ? {
                ...s.combat,
                train: convoy.train,
                flaks: range.flaks,
                trucks: [...convoy.trucks, ...range.trucks],
              }
            : s.combat;
        stepPlayerBullets(targets, dt, 0);
        stepBombsAndBlasts(targets, dt, 0);
        s.combat.nextEventId = targets.nextEventId;
      },
      this.rate,
    );
  }
  private shoot(p: PlayerState, fire: boolean, bomb: boolean, dt: number) {
    const s = this.state,
      c = s.combat;
    c.fireCooldownSec -= dt;
    if (fire && c.fireCooldownSec <= 0) {
      spawnPlayerVolley(c.playerBullets, p, c.lockedTargetPos ?? defaultConvergencePoint(p), s.rng);
      c.fireCooldownSec = WEAPONS_CONFIG.volleyIntervalSec;
    }
    if (bomb && !c.prevBomb) spawnBomb(c.bombs, p);
    c.prevBomb = bomb;
  }
  private fly(a: Aircraft, input: FlightInput, dt: number, strip?: Experiment) {
    const p = a.p;
    const r = stepPlayerFlight(p, input, dt, {
      groundY: 0,
      runway: strip?.runway ?? (this.hasRunway() ? this.runway : undefined),
    });
    a.gear = a.model === 'bf109' ? p.isOnGround : a.model === 'cadet_trainer' || p.pos.y < 8;
    a.status = r.crashed
      ? 'Impact'
      : (r.runwayStatus ?? (r.stallAmount > 0 ? 'Stall' : p.isOnGround ? 'Roll' : 'Airborne'));
    if (r.crashed) {
      p.isDead = true;
      pushExplosion(this.state.combat, 'player', p.pos);
    }
  }
  private animate(dt: number) {
    const { name, x, z, state: s } = this,
      { time: t, combat: c, planes } = s;
    const lead = planes[0],
      follower = planes[1];
    if (name === 'Convoy') {
      const f = Math.max(0, Math.min(1, t / 2, (8 - t) / 2));
      s.speed = c.train.loco.destroyed ? 0 : TRAIN_CONFIG.speed * f;
      const head = !t ? -20 : c.train.loco.pos.x + s.speed * dt;
      for (const car of [c.train.loco, ...c.train.boxcars]) {
        if (car.destroyed) continue;
        const offset = car.kind === 'loco' ? 0 :
          TRAIN_CONFIG.firstBoxcarOffset - TRAIN_CONFIG.locoCenterOffset + car.index * TRAIN_CONFIG.boxcarSpacing;
        const pos = v(head - offset, 0.16, z - 6);
        car.prevPos = t ? car.pos : { ...pos };
        car.pos = pos;
        car.s = car.prevS = 0;
        car.headingRad = Math.PI / 2;
      }
      c.trucks.forEach((truck, i) => {
        if (!truck.destroyed)
          truck.pos = v(!t ? 40 + i * 12 : truck.pos.x - TRUCKS_CONFIG.speed * f * dt, 0, z + 8);
      });
      if (t > 8.5 && !s.hit) {
        this.destroy();
        s.hit = true;
      }
    }
    if (name === 'Effects' && t > 1 && !s.hit) {
      pushExplosion(c, 'bomb', v(x + 8, 1, z));
      s.hit = true;
    }
    if (!lead) return;
    const p = lead.p;
    if (name === 'Flight line') {
      if (!planes[1]!.owned) planes[1]!.gear = Math.sin(t * 1.5) >= 0;
    } else if (name === 'Gunnery') {
      const [parked, moving, bombTarget] = c.trucks;
      bombTarget!.pos = v(x, 0, z - 26);
      parked!.pos = v(x - 12, 0, z - 34);
      if (!moving!.destroyed) moving!.pos = v(x + 14 * Math.sin(t * 1.3), 0, z - 12);
      if (!lead.owned) {
        p.pos.z = z + 50 - 20 * t;
        c.lockedTargetPos = t < 1 ? parked!.pos : moving!.pos;
        this.shoot(p, (t > 0.3 && t < 0.7) || (t > 1.3 && t < 1.7), t > 2 && t < 2.2, dt);
      } else c.lockedTargetPos = null;
      stepFlak(c, p, dt, s.rng, 0, (d) => (p.health = Math.max(0, p.health - d)));
    } else if (name === 'Formation') {
      const radius = 54, turnRate = 0.52;
      const angle = t * turnRate;
      if (!lead.owned) {
        p.pos = v(x + radius * Math.cos(angle), 32, z - radius * Math.sin(angle));
        p.speed = radius * turnRate;
        p.rotationDeg = v(0, (angle * 180) / Math.PI, 19);
      }
      planes.slice(1).forEach((a, i) => {
        if (a.owned) return;
        const next = wingmanSlotTarget(p, v(i ? 15 : -15, 2, 14));
        if (dt) a.p.speed = Math.min(FLIGHT_CONFIG.hardMaxSpeed, distVec3(next, a.p.pos) / dt);
        a.p.pos = next;
        a.p.rotationDeg = { ...p.rotationDeg };
      });
    } else if (follower) {
      if (!lead.owned) {
        const dodge = name === 'Evasion' ? 32 : 5;
        p.pos = v(x + dodge * Math.sin(t), 34, z + 70 - 25 * t);
        p.velocity = v(dodge * Math.cos(t), 0, -25);
        p.speed = lenVec3(p.velocity);
        p.rotationDeg = v(0, (-Math.atan2(p.velocity.x, 25) * 180) / Math.PI, -dodge * Math.sin(t));
      }
      if (!follower.owned) {
        const target =
          name === 'Intercept' ? v(p.pos.x + p.velocity.x, p.pos.y, p.pos.z + p.velocity.z) : p.pos;
        stepEnemyFighterAI(c.fighter, target, dt);
        follower.p.pos = { ...c.fighter.pos };
        follower.p.speed = lenVec3(c.fighter.velocity);
        follower.p.rotationDeg = { ...c.fighter.rotationDeg };
        follower.status = c.fighter.aiState;
      }
    } else if (!lead.owned && !p.isDead && dt) {
      const input = createFlightInput();
      if (name === 'Takeoff') {
        p.throttle = 1;
        input.pitch = p.isOnGround ? 1 : 0;
      }
      if (name === 'Landing') p.throttle = p.isOnGround ? 0 : 0.35;
      if (name === 'Stall') p.throttle = 0;
      if (name === 'Turn') input.roll = t < 0.45 ? 0.75 : 0;
      this.fly(lead, input, dt);
    }
    for (const a of planes)
      if (!a.owned && !a.p.isDead && !this.isFlight())
        a.p.propAngle += computePropSpinRate(a.p.throttle, a.p.speed) * dt;
  }
  isDogfight() {
    return this.name === 'Pursuit' || this.name === 'Evasion' || this.name === 'Intercept';
  }
  hasRunway() {
    return this.name === 'Takeoff' || this.name === 'Landing';
  }
  isFlight() {
    return this.hasRunway() || this.name === 'Stall' || this.name === 'Turn' || this.name === 'Collision';
  }
}

export function createLab() {
  return cells.map((spec) => new Experiment(spec));
}
