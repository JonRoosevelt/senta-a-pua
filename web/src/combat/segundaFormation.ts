import { clamp, damp, DEG_TO_RAD, distVec3, wrapDegrees } from '../core/math.ts';
import type { GameState, PlayerState } from '../core/state.ts';
import { WINGMEN_CONFIG, type WingmanDef } from './config.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { PISA_RUNWAY, PISA_TAKEOFF } from '../mission/segundaRunway.ts';
import { SEGUNDA_RAIL } from './segundaRail.ts';
import { createWingmen, stepWingmen, syncWingmenToCheckpoint, wingmanSlotTarget } from './wingmen.ts';

const [left, right] = WINGMEN_CONFIG.defs;
const flight: WingmanDef[] = [
  { ...left!, callsign: 'Joel', slot: { x: -34, y: 15, z: -48 } },
  { ...right!, callsign: 'Ismar', slot: { x: 48, y: 19, z: -76 } },
  { ...right!, id: 'wing4', callsign: 'Lara', slot: { x: 80, y: 30, z: -94 } },
];

const ground = () => SEGUNDA_RAIL.groundY;

export class SegundaFormation {
  readonly wingmen = createWingmen(flight);
  private stops = 0;
  private breakSec = 0;
  private awaitingJoin = false;

  joelOnLeft(player: PlayerState): boolean {
    const joel = this.wingmen[0]!;
    const yaw = player.rotationDeg.y * DEG_TO_RAD;
    return joel.active && (joel.pos.x - player.pos.x) * Math.cos(yaw) -
      (joel.pos.z - player.pos.z) * Math.sin(yaw) < 0;
  }

  reset(state: GameState, stops: number, joinedCalled = false) {
    this.stops = stops;
    this.breakSec = stops === 1 ? 2 : 0;
    this.awaitingJoin = stops === 0 && !joinedCalled;
    for (const w of this.wingmen) {
      Object.assign(w.slot, flight[w.index]!.slot);
      w.bankOffsetDeg = 0;
    }
    if (stops === 0) this.wingmen[2]!.slot.x += 38;
    if (stops === 1) this.wingmen[0]!.slot.x -= 49;
    syncWingmenToCheckpoint(this.wingmen, state, 'NAVIGATE');
    if (stops === 0) this.wingmen[2]!.joined = false;
    if (stops === 1) this.wingmen[0]!.joined = false;
  }

  stagePisa(arrival: boolean): void {
    for (const w of this.wingmen) {
      const i = w.index;
      w.pos = arrival
        ? { x: PISA_RUNWAY.center.x + 115 + i * 55, y: 95 + i * 14, z: PISA_RUNWAY.center.z + 545 - i * 40 }
        : { x: PISA_TAKEOFF.pos.x + [-9, 9, -9][i]!, y: PISA_TAKEOFF.pos.y, z: PISA_TAKEOFF.pos.z - 65 - i * 75 };
      w.rotationDeg = { x: arrival ? 7 : 0, y: arrival ? -24 : PISA_RUNWAY.headingDeg, z: 0 };
      w.prevPos = { ...w.pos };
      w.prevRotationDeg = { ...w.rotationDeg };
      w.speed = arrival ? 60 : 0;
      w.phase = arrival ? 'FORMATION' : 'GROUND';
      w.active = true;
      w.joined = false;
    }
  }

  stepPisa(elapsed: number, dt: number, arrival: boolean): void {
    for (const w of this.wingmen) {
      w.prevPos = { ...w.pos };
      w.prevRotationDeg = { ...w.rotationDeg };
      if (arrival) {
        const turn = wrapDegrees(-125 - w.index * 12 - w.rotationDeg.y);
        w.rotationDeg.z = damp(w.rotationDeg.z, clamp(turn, -32, 32), 0.65, dt);
        const rate = 14 - 2 * w.index;
        w.rotationDeg.y = wrapDegrees(w.rotationDeg.y + clamp(turn, -rate, rate) * dt);
        w.rotationDeg.x = damp(w.rotationDeg.x, 8, 1, dt);
        w.speed = damp(w.speed, 60, 2, dt);
        const yaw = w.rotationDeg.y * DEG_TO_RAD;
        const pitch = w.rotationDeg.x * DEG_TO_RAD;
        const travel = w.speed * dt;
        w.pos.x -= Math.sin(yaw) * Math.cos(pitch) * travel;
        w.pos.y += Math.sin(pitch) * travel;
        w.pos.z -= Math.cos(yaw) * Math.cos(pitch) * travel;
      } else if (elapsed >= w.index * 1.1) {
        const { takeoffClimbSpeed } = FLIGHT_CONFIG;
        w.speed = clamp(w.speed + 5.2 * dt, 0, 60);
        w.pos.z -= w.speed * dt;
        if (w.speed >= takeoffClimbSpeed) {
          w.phase = 'FORMATION';
          w.rotationDeg.x = 9;
          w.pos.y += 8 * dt;
          w.pos.x += (w.index === 1 ? 1 : -1) * 3 * dt;
        }
      }
    }
  }

  step(state: GameState, stops: number, dt: number) {
    const { player } = state;
    const breaking = stops === 1 && this.stops === 0;
    if (breaking) this.breakSec = 0;
    if (stops === 2 && this.stops !== 2) this.awaitingJoin = true;
    this.stops = stops;

    const leader = this.wingmen[0]!;
    if (stops === 1) this.breakSec += dt;
    const spread = stops === 1 ? Math.min(1, this.breakSec / 2) : 0;
    this.wingmen[2]!.slot.x = flight[2]!.slot.x;
    leader.slot.x = flight[0]!.slot.x - 49 * spread;
    leader.bankOffsetDeg = 44 * Math.sin(Math.PI * spread);

    // Compensate for the shared follower's steady lag at cruise speed.
    for (const w of this.wingmen) {
      w.slot.z = flight[w.index]!.slot.z - player.speed / WINGMEN_CONFIG.formationGain;
    }
    stepWingmen(this.wingmen, state, 'NAVIGATE', dt, ground);

    const yaw = player.rotationDeg.y * DEG_TO_RAD;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    for (const w of this.wingmen) {
      // Keep the wings outside the firing lane even when a tight turn overtakes the slot.
      const side = Math.sign(w.slot.x);
      const lateral = (w.pos.x - player.pos.x) * rx + (w.pos.z - player.pos.z) * rz;
      const correction = side * Math.max(0, 24 - side * lateral);
      w.pos.x += rx * correction;
      w.pos.z += rz * correction;
      w.pos.y = Math.max(w.pos.y, ground() + 32);
      w.joined = distVec3(w.pos, wingmanSlotTarget(player, flight[w.index]!.slot)) < 14;
    }
    if (breaking) return 'break' as const;
    if (stops !== 1 && this.awaitingJoin && this.wingmen.every(w => w.joined)) {
      this.awaitingJoin = false;
      return stops === 2 ? 'rejoined' as const : 'joined' as const;
    }
  }
}
