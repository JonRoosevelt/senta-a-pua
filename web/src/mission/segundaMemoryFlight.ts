import {
  getControlBindings,
  type ControllerBrand,
  type FlightControlScheme,
  type FlightInput,
  type InputMode,
} from '../core/input.ts';
import { clamp, damp, DEG_TO_RAD, RAD_TO_DEG, wrapDegrees } from '../core/math.ts';
import { createInitialGameState } from '../core/state.ts';
import { FLIGHT_CONFIG } from '../flight/config.ts';
import { computePropSpinRate, stepPlayerFlight } from '../flight/flightModel.ts';

export const CADET_FLIGHT = {
  cruise: 0.55,
  revealSec: 1,
  settleSec: 2,
  levelDeg: 10,
  leadHoldSec: 0.5,
  followHoldSec: 5,
  closingSec: 4,
  quietSec: 2,
  hintSec: 6,
  assistSec: 12,
  timeoutSec: 18,
  minAltitude: 40,
} as const;

export type MemoryDirection = -1 | 1;
export type CadetPhase = 'join' | 'alongside' | 'pass' | 'choose' | 'follow' | 'closing';
export type MemoryPhase = 'approach' | 'deck' | CadetPhase | 'italy' | 'finished' | 'cancelled';
export type MemoryAssist = 'join' | 'pass' | 'choose';
export type MemoryOutcome = 'complete' | 'skip';

const cruiseSpeed = FLIGHT_CONFIG.maxSpeed * Math.sqrt(CADET_FLIGHT.cruise);

function trainer(x: number, y: number, z: number) {
  const player = createInitialGameState().player;
  const speed = cruiseSpeed;
  Object.assign(player, {
    pos: { x, y, z }, rotationDeg: { x: 0, y: 0, z: 0 }, velocity: { x: 0, y: 0, z: -speed },
    speed, throttle: CADET_FLIGHT.cruise, altitudeY: y, altitudeAgl: y - FLIGHT_CONFIG.wheelHeight,
    isOnGround: false, takeoffMode: false,
  });
  return player;
}

export class SegundaMemoryFlight {
  readonly planes = { ramos: trainer(0, 84, 0), peixoto: trainer(-16, 89, -19) };
  private currentPhase: MemoryPhase = 'approach';
  private suspended = false;
  private elapsed = 0;
  private hold = 0;
  private joining = false;
  private passRequested = false;
  private passing = false;
  private turnReady = false;
  private turnPulse = 0;
  private turnSide: MemoryDirection = 1;

  constructor(private readonly onEnd: (outcome: MemoryOutcome) => void) {}

  get phase(): MemoryPhase { return this.currentPhase; }
  get active(): boolean { return this.phase !== 'finished' && this.phase !== 'cancelled'; }
  get paused(): boolean { return this.suspended; }
  get throttle(): number { return this.planes.ramos.throttle; }
  get joiningPeixoto() { return this.joining; }
  get settled(): boolean { return !this.passRequested && this.phase === 'alongside' && this.elapsed >= CADET_FLIGHT.settleSec; }
  get canSteer(): boolean {
    return (this.phase === 'join' && this.elapsed >= 0) || this.phase === 'alongside' || this.phase === 'pass' ||
      this.phase === 'choose' || this.phase === 'follow';
  }

  private get level() {
    return Object.values(this.planes).every(plane => Math.abs(plane.rotationDeg.z) <= CADET_FLIGHT.levelDeg);
  }

  get assist(): MemoryAssist | null {
    if (this.suspended || this.elapsed < CADET_FLIGHT.assistSec) return null;
    if (this.phase === 'join' && !this.joining) return 'join';
    if (this.phase === 'pass' && !this.passing) return 'pass';
    return this.phase === 'choose' ? 'choose' : null;
  }

  hint(mode: InputMode, brand: ControllerBrand = 'generic', scheme: FlightControlScheme = 'classic'): string {
    if (!this.canSteer) return '';
    if ((this.phase === 'alongside' && this.passRequested) || (this.phase === 'pass' && !this.level)) return 'Nivele as asas.';
    if (this.planes.ramos.speed < FLIGHT_CONFIG.liftFullSpeed) return 'Acelere para ganhar sustentação.';
    const specific = this.elapsed >= CADET_FLIGHT.hintSec;
    if (this.phase === 'join') {
      if (this.joining) return 'Mantenha a formação.';
      if (!specific) return 'Voe ao lado do Peixoto.';
      if (mode === 'touch') return 'Incline o manche para a esquerda.';
      return mode === 'keyboard' ? 'Vire à esquerda (A ou ←).' : 'Vire à esquerda (analógico esquerdo).';
    }
    if (this.phase === 'pass') {
      if (!specific) return 'Acelere para passar.';
      if (mode === 'touch') return 'Toque acima da manete.';
      const throttleUp = getControlBindings({ mode, brand, scheme }).tokens.throttleUp;
      return `Acelere (${throttleUp}).`;
    }
    if (this.phase === 'choose') {
      if (!this.turnReady) return 'Centralize o manche.';
      if (!specific) return 'Você lidera. Escolha o lado da curva.';
      if (mode === 'keyboard') return 'Vire para qualquer lado (A/D ou ←/→).';
      return mode === 'gamepad' ? 'Vire para qualquer lado (analógico esquerdo).' : 'Vire para qualquer lado.';
    }
    return '';
  }

  startDeck(): void {
    if (this.phase === 'approach' && !this.suspended) this.enter('deck');
  }

  startCadets(fadeSec: number): void {
    if (this.phase !== 'deck' || this.suspended) return;
    this.enter('join');
    this.elapsed = -fadeSec - CADET_FLIGHT.revealSec;
  }

  allowPass(): void {
    if (!this.settled || this.suspended) return;
    this.passRequested = true;
    if (this.level) this.enter('pass');
  }

  startItalyReturn(): void {
    if (this.phase === 'closing' && !this.suspended) this.enter('italy');
  }

  complete(): void {
    if (this.phase === 'italy' && !this.suspended) this.finish('complete');
  }

  skip(): void {
    if (this.active) this.finish('skip');
  }

  cancel(): void {
    if (this.active) this.enter('cancelled');
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (this.phase === 'choose') this.turnReady = false;
    this.turnPulse = 0;
  }

  assistJoinOrPass(): void {
    if (this.assist === 'join') this.joining = true;
    if (this.assist === 'pass') this.passing = true;
  }

  assistTurn(side: MemoryDirection): void {
    if (this.assist !== 'choose') return;
    this.turnSide = side;
    this.turnPulse = 0.18;
  }

  step(dt: number, input: Readonly<FlightInput>, touchAssist = false, invertPitch = false, inviting = false): void {
    if (this.suspended || dt <= 0) return;
    if (this.phase === 'join' && !this.canSteer) {
      this.flyAway(dt);
      this.elapsed += dt;
      return;
    }
    if (this.phase === 'closing') {
      this.flyAway(dt);
      return;
    }
    if (!this.canSteer) return;
    const { ramos, peixoto } = this.planes;
    this.elapsed += dt;
    const choosing = this.phase === 'choose';
    const neutral = Math.abs(input.roll) <= 0.05 && Math.abs(input.yaw) <= 0.05;
    if (choosing && !inviting && neutral) this.turnReady = true;
    const waiting = choosing && !this.turnReady;
    const roll = this.turnPulse > 0 ? this.turnSide : waiting ? 0 : input.roll;
    const rudder = waiting || this.turnPulse > 0 ? 0 : input.yaw;
    this.turnPulse = Math.max(0, this.turnPulse - dt);
    stepPlayerFlight(ramos, { ...input, roll, yaw: rudder, pitch: invertPitch ? -input.pitch : input.pitch }, dt,
      { groundY: 0, invincible: true, assist: touchAssist });
    // Rio palms reach 32 m. Keep both trainers clear without steering the player.
    if (ramos.pos.y < CADET_FLIGHT.minAltitude) {
      ramos.pos.y = ramos.altitudeY = CADET_FLIGHT.minAltitude;
      ramos.altitudeAgl = ramos.pos.y - FLIGHT_CONFIG.wheelHeight;
      ramos.velocity.y = Math.max(0, ramos.velocity.y);
    }

    const timeout = this.elapsed >= CADET_FLIGHT.timeoutSec;
    const catchUp = this.elapsed >= CADET_FLIGHT.assistSec + 3;
    if (this.phase === 'join' && (roll || input.yaw || input.pitch || input.throttleDelta || catchUp)) {
      this.joining = true;
    }
    if (this.phase === 'pass' && (this.throttle >= CADET_FLIGHT.cruise + 0.04 || catchUp)) {
      this.passing = true;
    }
    const yaw = ramos.rotationDeg.y * DEG_TO_RAD;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    this.flyPeixoto(dt, sin, cos);
    const dx = peixoto.pos.x - ramos.pos.x;
    const dz = peixoto.pos.z - ramos.pos.z;
    const dy = peixoto.pos.y - ramos.pos.y;
    const forward = -dx * sin - dz * cos;
    const lateral = dx * cos - dz * sin;

    if (this.phase === 'join') {
      const alongside = Math.abs(lateral + 9) < 6 && Math.abs(forward) < 9 && Math.abs(dy) < 10;
      this.hold = alongside ? this.hold + dt : 0;
      if (this.hold >= 0.65 || timeout) this.enter('alongside');
    } else if (this.phase === 'alongside' && this.passRequested && this.level) {
      this.enter('pass');
    } else if (this.phase === 'pass') {
      const leading = this.passing && forward < -2 && Math.hypot(dx, dy, dz) < 24 && this.level;
      this.hold = leading ? this.hold + dt : 0;
      if (this.hold >= CADET_FLIGHT.leadHoldSec) this.enter('choose');
    } else if (choosing) {
      if (Math.abs(roll) > 0.1 || Math.abs(rudder) > 0.1) this.enter('follow');
    } else if (this.phase === 'follow' && this.elapsed >= CADET_FLIGHT.followHoldSec) this.enter('closing');
  }

  private flyAway(dt: number): void {
    const { ramos } = this.planes;
    const rotation = ramos.rotationDeg;
    const yaw = rotation.y * DEG_TO_RAD;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    ramos.lookYawDeg = damp(ramos.lookYawDeg, 0, 0.32, dt);
    rotation.x = damp(rotation.x, 0, 0.36, dt);
    rotation.z = damp(rotation.z, 0, 0.38, dt);
    ramos.throttle = damp(ramos.throttle, CADET_FLIGHT.cruise, 0.6, dt);
    ramos.speed = damp(ramos.speed, cruiseSpeed, 0.85, dt);
    const pitch = rotation.x * DEG_TO_RAD;
    const horizontal = ramos.speed * Math.cos(pitch);
    ramos.velocity.x = -sin * horizontal;
    ramos.velocity.z = -cos * horizontal;
    ramos.velocity.y = Math.max((CADET_FLIGHT.minAltitude - ramos.pos.y) / dt, Math.sin(pitch) * ramos.speed);
    ramos.pos.x += ramos.velocity.x * dt;
    ramos.pos.y += ramos.velocity.y * dt;
    ramos.pos.z += ramos.velocity.z * dt;
    ramos.altitudeY = ramos.pos.y;
    ramos.altitudeAgl = ramos.pos.y - FLIGHT_CONFIG.wheelHeight;
    ramos.propAngle += computePropSpinRate(ramos.throttle, ramos.speed) * dt;
    this.flyPeixoto(dt, sin, cos);
  }

  private flyPeixoto(dt: number, sin: number, cos: number): void {
    const { ramos, peixoto } = this.planes;
    const ahead = !this.joining ? 19 : !this.passing ? 4 : -4;
    const left = this.joining && this.phase !== 'closing' ? 9 : 16;
    const dx = peixoto.pos.x - ramos.pos.x;
    const dz = peixoto.pos.z - ramos.pos.z;
    const dy = peixoto.pos.y - ramos.pos.y;
    const v = peixoto.velocity;
    // Match velocity, then close the remaining position error without snapping across the player.
    const steer = (current: number, target: number, error: number) =>
      damp(current, target + clamp(error * 1.65, -38, 38), 0.24, dt);
    v.x = steer(v.x, ramos.velocity.x, -left * cos - ahead * sin - dx);
    v.z = steer(v.z, ramos.velocity.z, left * sin - ahead * cos - dz);
    const clearance = (this.passing ? 2 : 5) + Math.max(0, 9 - Math.hypot(dx, dz));
    v.y = steer(v.y, ramos.velocity.y, clearance - dy);
    peixoto.pos.x += v.x * dt;
    peixoto.pos.z += v.z * dt;
    peixoto.pos.y = Math.max(CADET_FLIGHT.minAltitude, peixoto.pos.y + v.y * dt);
    peixoto.altitudeY = peixoto.pos.y;
    peixoto.altitudeAgl = peixoto.pos.y - FLIGHT_CONFIG.wheelHeight;
    const horizontal = Math.hypot(v.x, v.z);
    const rotation = peixoto.rotationDeg;
    const heading = horizontal > 1 ? Math.atan2(-v.x, -v.z) * RAD_TO_DEG : rotation.y;
    const turn = wrapDegrees(heading - rotation.y);
    rotation.y = wrapDegrees(rotation.y + damp(0, turn, 0.14, dt));
    rotation.x = damp(rotation.x, Math.atan2(v.y, horizontal) * RAD_TO_DEG, 0.14, dt);
    rotation.z = damp(rotation.z, clamp(turn * 5, -55, 55), 0.22, dt);
    peixoto.speed = Math.hypot(horizontal, v.y);
    peixoto.propAngle += computePropSpinRate(peixoto.throttle, peixoto.speed) * dt;
  }

  private enter(phase: MemoryPhase): void {
    this.currentPhase = phase;
    this.elapsed = this.hold = 0;
  }

  private finish(outcome: MemoryOutcome): void {
    this.enter('finished');
    this.onEnd(outcome);
  }
}
