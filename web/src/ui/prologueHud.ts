import type * as THREE from 'three';
import { BOMB_CONFIG } from '../combat/config.ts';
import { bombReleaseState, predictBallisticImpact } from '../combat/weapons.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { type ControllerBrand, type FlightControlScheme, type InputMode } from '../core/input.ts';
import type { ActiveMicroTip } from '../core/spotterGuidance.ts';
import type { GameState, Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import { getChapter } from '../mission/chapter.ts';
import {
  countPrologueFlaksDestroyed,
  countPrologueTrucksDestroyed,
  flakCenter,
  hangarCenter,
  prologueGroundHeight,
  prologueHangarImpactQualifies,
  truckCenter,
  type PrologueCombatState,
} from '../mission/prologueCombat.ts';
import { PROLOGUE_CONFIG, PROLOGUE_STATE_BY_PHASE } from '../mission/prologueConfig.ts';
import type { PrologueFlowState } from '../mission/prologueFlow.ts';
import {
  bombReleaseCommand,
  bombReleaseReady,
  formatDistance,
  shouldSuppressTargetLabel,
  targetLabelOverlapsTouchControls,
  waypointLabelOverlapsTouchChrome,
  type HudObjectiveRow,
  type HudOverlayData,
  type HudTargetMarker,
  type HudWaypoint,
} from './hudData.ts';
import { HUD_EDGE_PADDING_PX, projectGunSight, projectHudPoint } from './hudProjection.ts';

export interface PrologueHudExtras {
  mode?: InputMode;
  brand?: ControllerBrand;
  scheme?: FlightControlScheme;
}

function lockLabel(lockedTargetId: string): string {
  if (lockedTargetId.startsWith('flak:')) return 'CANHÃO';
  if (lockedTargetId.startsWith('truck:')) return 'CAMINHÃO';
  return 'ALVO';
}

function nearestOf<T>(items: T[], center: (item: T) => Vec3, from: Vec3): T | null {
  let best: T | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const item of items) {
    const c = center(item);
    const d = Math.hypot(c.x - from.x, c.y - from.y, c.z - from.z);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best;
}

export function buildPrologueHudOverlay(
  state: GameState,
  combat: PrologueCombatState,
  flow: PrologueFlowState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  respawnSec: number,
  muted = false,
  extras: PrologueHudExtras = {},
): HudOverlayData {
  const player = state.player;
  const flak = countPrologueFlaksDestroyed(combat);
  const trucks = countPrologueTrucksDestroyed(combat);
  const hangar = combat.hangar.destroyed;
  const approachDone = flow.phase !== 'APPROACH';
  const objectives: HudObjectiveRow[] = [
    {
      id: 'prologue_approach',
      label: 'Siga a estrada até o pátio',
      done: approachDone,
      detail: '',
    },
    {
      id: 'prologue_flak',
      label: 'Canhões',
      done: flak >= PROLOGUE_CONFIG.flakRequired,
      detail: `${flak}/${PROLOGUE_CONFIG.flakRequired}`,
    },
    {
      id: 'prologue_trucks',
      label: 'Caminhões',
      done: trucks >= PROLOGUE_CONFIG.trucksRequired,
      detail: `${trucks}/${PROLOGUE_CONFIG.trucksRequired}`,
    },
    {
      id: 'prologue_hangar',
      label: 'Depósito do meio',
      done: hangar,
      detail: hangar ? '1/1' : '0/1',
    },
  ];

  let compactReturn = false;
  let task = {
    APPROACH: { label: 'Siga a estrada até o pátio', detail: '' },
    SUPPRESS_FLAK: {
      label: 'Canhões',
      detail: trucks ? `${objectives[1]!.detail} · Caminhões ${objectives[2]!.detail}` : objectives[1]!.detail,
    },
    DISABLE_SUPPORT: { label: 'Caminhões', detail: objectives[2]!.detail },
    HANGAR_ATTACK: { label: 'Bombardeie o depósito do meio', detail: objectives[3]!.detail },
    BLAST: null,
    FLASHBACK_LIFE: null,
    DONE: null,
  }[flow.phase];

  const flightPhase =
    flow.phase === 'APPROACH' ||
    flow.phase === 'SUPPRESS_FLAK' ||
    flow.phase === 'DISABLE_SUPPORT' ||
    flow.phase === 'HANGAR_ATTACK';

  // Waypoint during the approach corridor.
  let waypoint: HudWaypoint | null = null;
  if (flow.phase === 'APPROACH') {
    const gate: Vec3 = { x: PROLOGUE_CONFIG.approachGate.x, y: 150, z: PROLOGUE_CONFIG.approachGate.z };
    const p = projectHudPoint(gate, camera, width, height);
    const dx = gate.x - player.pos.x;
    const dy = gate.y - player.pos.y;
    const dz = gate.z - player.pos.z;
    waypoint = {
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      angleRad: p.angleRad,
      distanceM: Math.hypot(dx, dy, dz),
      label: 'SUZZARA',
      bearingDeg: ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360,
    };
  }

  const flakMarkers: HudOverlayData['flakMarkers'] = [];
  let targetCenter: Vec3 | null = null;
  let targetLabel = '';
  let targetLocked = false;
  if (flightPhase && !player.isDead) {
    const aliveFlaks = combat.flaks.filter((f) => !f.destroyed);
    const aliveTrucks = combat.trucks.filter((t) => !t.destroyed);
    if (flow.phase === 'SUPPRESS_FLAK') {
      const f = aliveFlaks.find(gun => `flak:${gun.id}` === (combat.gunAim?.id ?? combat.lockedTargetId))
        ?? nearestOf(aliveFlaks, flakCenter, player.pos);
      for (const gun of aliveFlaks) {
        if (gun === f) continue;
        const center = flakCenter(gun);
        const point = projectHudPoint(center, camera, width, height);
        if (point.onScreen) flakMarkers.push({
          ...point, id: `flak:${gun.id}`, label: 'CANHÃO', kind: 'flak', locked: false,
          distanceM: Math.hypot(center.x - player.pos.x, center.y - player.pos.y, center.z - player.pos.z),
        });
      }
      if (f) {
        targetCenter = flakCenter(f);
        targetLabel = 'CANHÃO';
        targetLocked = combat.lockedTargetId === `flak:${f.id}`;
      }
    } else if (flow.phase === 'DISABLE_SUPPORT') {
      const t = nearestOf(aliveTrucks, truckCenter, player.pos);
      if (t) {
        targetCenter = truckCenter(t);
        targetLabel = 'CAMINHÃO';
        targetLocked = combat.lockedTargetId === `truck:${t.id}`;
      }
    } else if (flow.phase === 'HANGAR_ATTACK' && !hangar) {
      targetCenter = hangarCenter(combat.hangar);
      targetLabel = 'DEPÓSITO DO MEIO';
    }
  }

  let target: HudTargetMarker | null = null;
  if (targetCenter) {
    const p = projectHudPoint(targetCenter, camera, width, height);
    target = {
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      angleRad: p.angleRad,
      distanceM: Math.hypot(
        targetCenter.x - player.pos.x,
        targetCenter.y - player.pos.y,
        targetCenter.z - player.pos.z,
      ),
      locked: targetLocked,
      labelHidden: false,
      label: targetLabel,
    };
  }

  const gunMode = flightPhase && flow.phase !== 'HANGAR_ATTACK' && !player.isOnGround;
  const gunSight = gunMode && !player.isDead && !state.mission.paused
    ? projectGunSight(combat.gunAim, lockLabel, player, camera, width, height)
    : null;
  let aimLock: HudOverlayData['aimLock'] = null;
  if (gunMode && combat.lockedTargetId && combat.lockedTargetPos) {
    const p = projectHudPoint(combat.lockedTargetPos, camera, width, height);
    aimLock = {
      id: combat.lockedTargetId,
      label: lockLabel(combat.lockedTargetId),
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      firing: combat.fireCooldownSec > 0,
    };
  }

  let bombSight: HudOverlayData['bombSight'] = null;
  const flakWarning = flightPhase && !player.isDead && combat.flaks.some((f) => f.pendingBurst !== null);
  let tip: ActiveMicroTip | null = null;
  let lesson: ActiveMicroTip | null = null;
  let criticalTip = false;
  if (flow.phase === 'HANGAR_ATTACK' && !hangar && !player.isDead && !player.isOnGround) {
    const activeBomb = combat.bombs.items.find((b) => b.active);
    const tooLow = player.altitudeAgl < PROLOGUE_CONFIG.minBombReleaseAgl;
    const returning = !target?.onScreen;
    if (activeBomb && target) {
      if (target.y > height * 0.48) target = null;
      else target.labelHidden = true;
    }
    if (returning && target) {
      if (tooLow || activeBomb || !combat.bombsRemaining) target = null;
      else if (state.mission.touchAssist) {
        compactReturn = true;
        task = {
          label: target.x < width / 2 ? '◀ VOLTE AO PÁTIO' : 'VOLTE AO PÁTIO ▶',
          detail: formatDistance(target.distanceM),
        };
        target = null;
      } else {
        const side = target.x < width / 2 ? -1 : 1;
        target.x = width / 2 + side * (width / 2 - 112);
        target.y = height * 0.35;
        target.angleRad = side < 0 ? Math.PI : 0;
        target.label = 'VOLTE AO PÁTIO';
      }
    }
    const from = activeBomb ?? (!returning && combat.bombsRemaining > 0 ? bombReleaseState(player) : null);
    if (from) {
      const ttl = activeBomb?.ttl ?? BOMB_CONFIG.ttlSec;
      const impact = predictBallisticImpact(from.pos, from.vel, 0, ttl, prologueGroundHeight);
      const margin = state.mission.touchAssist ? HUD_EDGE_PADDING_PX : undefined;
      const p = projectHudPoint(impact.pos, camera, width, height, margin, margin);
      const onTarget = impact.timeSec < ttl && prologueHangarImpactQualifies(
        impact.pos, combat.hangar, activeBomb ? combat.bombTouchAssist : state.mission.touchAssist,
      );
      bombSight = {
        x: p.x,
        y: p.y,
        onScreen: p.onScreen,
        angleRad: p.angleRad,
        onTarget,
        releaseCommand: !activeBomb && !combat.prevBomb && !tooLow && !state.mission.paused
          ? bombReleaseCommand('DEPÓSITO', extras.mode, extras.brand, extras.scheme) : null,
        released: Boolean(activeBomb),
        timeSec: impact.timeSec,
        showImpactDiamond: true,
        showInFlightLabel: Boolean(activeBomb),
      };
    }
    if (tooLow) {
      tip = { id: 'takeoff', text: `Suba! Mínimo de ${PROLOGUE_CONFIG.minBombReleaseAgl} m` };
      criticalTip = true;
    } else if (!returning && !activeBomb && !bombReleaseReady(bombSight)) {
      lesson = { id: 'prologueDepot', text: 'Mire no centro do telhado' };
    }
  }
  if (!criticalTip && flightPhase && !player.isDead && combat.notice && combat.timeSec < combat.notice.untilSec) {
    tip = { id: 'takeoff', text: combat.notice.text };
  }
  if (flakWarning) {
    tip = { id: 'takeoff', text: 'FLAK · MUDE O RUMO' };
    criticalTip = true;
  }

  if (target && bombSight && shouldSuppressTargetLabel(target, bombSight)) {
    target.labelHidden = true;
  }
  if (target && state.mission.touchAssist && targetLabelOverlapsTouchControls(target, width, height)) {
    target.labelHidden = true;
  }
  if (waypoint && state.mission.touchAssist) {
    waypoint.labelHidden = waypointLabelOverlapsTouchChrome(waypoint, width, height, false);
  }

  const radio = flow.radio && !flow.radio.waitSec
    ? {
        speaker: flow.radio.speaker,
        text: flow.radio.text,
        remainingSec: Math.max(0, flow.radio.remainingSec),
        durationSec: flow.radio.durationSec,
      }
    : null;
  const stateEnum = PROLOGUE_STATE_BY_PHASE[flow.phase];
  return {
    state: stateEnum,
    stateLabel: state.mission.stateLabel,
    speedMph: Math.round(hudSpeedMph(player.speed)),
    altitudeM: Math.floor(Math.max(0, player.altitudeAgl)),
    throttle: player.throttle,
    ammo: player.ammo,
    maxAmmo: player.maxAmmo,
    bombs: combat.bombsRemaining,
    maxBombs: BOMB_CONFIG.count,
    health: player.health,
    maxHealth: player.maxHealth,
    radio,
    task,
    compactReturn,
    objectives,
    primaryObjectives: objectives,
    secondaryGroups: [],
    secondaryReveals: [],
    pilotsRemaining: state.mission.pilotsRemaining,
    pilotsTotal: WORLD_CONFIG.mission.totalPilots,
    deathsAtCheckpoint: state.mission.deathsAtCheckpoint,
    maxDeathsAtCheckpoint: state.mission.maxDeathsAtCheckpoint,
    outOfBounds: false,
    outOfBoundsCountdownSec: 0,
    returnHeadingDeg: 0,
    pilotLost: null,
    target,
    flakMarkers,
    aimLock,
    gunMode,
    pauseInstruction: combat.missReason,
    gunSight,
    spotter: null,
    waypoint,
    secondary: [],
    tip,
    lesson,
    criticalTip,
    bombSight,
    flakWarning,
    hitMarker: combat.hitMarkerSec > 0 && !player.isDead,
    stall: !player.isOnGround && !player.isDead && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6,
    dead: player.isDead,
    respawnSec: Math.max(0, respawnSec),
    banner: flow.banner?.title === 'IMPACTO' && flow.banner.remainingSec > 0
      ? { title: flow.banner.title, text: flow.banner.text, seq: flow.banner.seq }
      : null,
    muted,
  };
}

export function isPrologueHudContext(state: GameState): boolean {
  return getChapter(state) === 'prologue';
}
