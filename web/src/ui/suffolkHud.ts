import type * as THREE from 'three';
import { BOMB_CONFIG } from '../combat/config.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { getControlHints, type ControllerBrand, type InputMode } from '../core/input.ts';
import type { ActiveMicroTip } from '../core/spotterGuidance.ts';
import type { GameState, MissionState, Vec3 } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import { bombReleaseState, predictBallisticImpact } from '../combat/weapons.ts';
import {
  countSuffolkPanelsDestroyed,
  suffolkGroundHeight,
  type SuffolkCombatState,
} from '../mission/suffolkCombat.ts';
import { SUFFOLK_CONFIG, SUFFOLK_STATE_BY_PHASE, type SuffolkPhase } from '../mission/suffolkConfig.ts';
import type { SuffolkFlowState } from '../mission/suffolkFlow.ts';
import { HUD_EDGE_PADDING_PX, projectHudPoint } from './hudProjection.ts';
import type { HudObjectiveRow, HudOverlayData, HudWaypoint } from './hudData.ts';
import { waypointLabelOverlapsTouchChrome } from './hudData.ts';

function hintKey(
  rows: ReadonlyArray<{ action: string; keys: string }>,
  ...actions: string[]
): string {
  for (const action of actions) {
    const row = rows.find((r) => r.action === action);
    if (row) return row.keys;
  }
  return '';
}

/** Phase-specific tutorial control hint text adapted to keyboard / gamepad / touch. */
export function getSuffolkHint(
  phase: SuffolkPhase,
  mode: InputMode = 'keyboard',
  brand: ControllerBrand = 'generic',
): string {
  const rows = getControlHints(mode, brand).rows;
  const pitch = hintKey(rows, 'Arfagem', 'Voar');
  const roll = hintKey(rows, 'Rolagem', 'Voar');
  const throttle = hintKey(rows, 'Manete');
  const fire = hintKey(rows, 'Metralhar');
  const bomb = hintKey(rows, 'Bomba');
  const look = hintKey(rows, 'Olhar');
  const pause = hintKey(rows, 'Pausa');
  switch (phase) {
    case 'TAKEOFF':
      return `${throttle} acelera · ${pitch} sobe · ${pause} pausa`;
    case 'WAYPOINTS':
      return `${roll} inclina · ${pitch} arfagem${look ? ` · ${look} olhar` : ''} · ${pause} pausa`;
    case 'GUNNERY':
      return `${fire} rajadas curtas · ${roll} corrige · ${pause} pausa`;
    case 'DIVE_BOMB':
      return `${bomb} solta a bomba · ${pitch} puxa para cima · ${pause} pausa`;
    case 'CLEARANCE':
      return `${roll} alinha no portão · ${throttle} velocidade · ${pause} pausa`;
    default:
      return '';
  }
}

export interface SuffolkHudExtras {
  mode?: InputMode;
  brand?: ControllerBrand;
}

export function buildSuffolkHudOverlay(
  state: GameState,
  combat: SuffolkCombatState,
  flow: SuffolkFlowState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  respawnSec: number,
  muted = false,
  extras: SuffolkHudExtras = {},
): HudOverlayData {
  const player = state.player;
  const mode = extras.mode ?? 'keyboard';
  const brand = extras.brand ?? 'generic';
  const phase = flow.phase;
  const cfg = SUFFOLK_CONFIG;
  const panelsDestroyed = countSuffolkPanelsDestroyed(combat);
  let hint = getSuffolkHint(phase, mode, brand);

  // Labels stay copy-only; control hints live in the tip line and banner (never inline in rows).
  const objectives: HudObjectiveRow[] = [
    {
      id: 'suffolk_takeoff',
      label: 'Decolar da pista',
      done: phase !== 'TAKEOFF',
      detail: '',
    },
    {
      id: 'suffolk_rings',
      label: 'Passar pelos portões costeiros',
      done: flow.nextRingIndex >= cfg.ringsRequired && phase !== 'WAYPOINTS',
      detail: `${Math.min(flow.nextRingIndex, cfg.ringsRequired)}/${cfg.ringsRequired}`,
    },
    {
      id: 'suffolk_gunnery',
      label: 'Destruir alvos na faixa de tiro',
      done: panelsDestroyed >= cfg.gunneryRequired,
      detail: `${panelsDestroyed}/${cfg.gunneryTargets.length} (mín. ${cfg.gunneryRequired})`,
    },
    {
      id: 'suffolk_bomb',
      label: 'Bomba no círculo quadriculado',
      done: Boolean(flow.bombDrop),
      detail: flow.bombDrop ? `${Math.round(flow.bombDrop.impact.distance)} m` : '0/1',
    },
    {
      id: 'suffolk_clearance',
      label: 'Portão de liberação',
      done: flow.clearancePassed,
      detail: '',
    },
  ];

  let waypoint: HudWaypoint | null = null;
  const setWaypoint = (pos: Vec3, label: string): void => {
    const p = projectHudPoint(pos, camera, width, height);
    const dx = pos.x - player.pos.x;
    const dy = pos.y - player.pos.y;
    const dz = pos.z - player.pos.z;
    waypoint = {
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      angleRad: p.angleRad,
      distanceM: Math.hypot(dx, dy, dz),
      label,
      bearingDeg: ((Math.atan2(dx, dz) * 180) / Math.PI + 360) % 360,
    };
  };
  if (phase === 'WAYPOINTS') {
    const ring = cfg.navRings[flow.nextRingIndex];
    if (ring) setWaypoint({ x: ring.x, y: ring.y, z: ring.z }, `PORTÃO ${flow.nextRingIndex + 1}`);
  } else if (phase === 'GUNNERY') {
    let best: Vec3 | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const panel of combat.panels) {
      if (panel.destroyed) continue;
      const d = Math.hypot(panel.pos.x - player.pos.x, panel.pos.y - player.pos.y, panel.pos.z - player.pos.z);
      if (d < bestDist) {
        bestDist = d;
        best = panel.pos;
      }
    }
    if (best) setWaypoint(best, 'FAIXA DE TIRO');
  } else if (phase === 'DIVE_BOMB') {
    setWaypoint({ x: cfg.bullseye.x, y: 0, z: cfg.bullseye.z }, 'CÍRCULO DE BOMBARDEIO');
  } else if (phase === 'CLEARANCE') {
    const ring = cfg.clearanceRing;
    setWaypoint({ x: ring.x, y: ring.y, z: ring.z }, 'PORTÃO DE LIBERAÇÃO');
  }

  let aimLock: HudOverlayData['aimLock'] = null;
  if (combat.lockedTargetId && combat.lockedTargetPos) {
    const p = projectHudPoint(combat.lockedTargetPos, camera, width, height);
    aimLock = {
      id: combat.lockedTargetId,
      label: 'ALVO',
      x: p.x,
      y: p.y,
      onScreen: p.onScreen,
      firing: combat.fireCooldownSec > 0,
    };
  }

  let bombSight: HudOverlayData['bombSight'] = null;
  // Only the bombing pass shows the predictive sight (no ghost IMPACTO label during rings/clearance).
  if (phase === 'DIVE_BOMB' && !player.isDead && !player.isOnGround && !flow.bombDrop) {
    const activeBomb = combat.bombs.items.find((b) => b.active);
    let from: { pos: Vec3; vel: Vec3 } | null = null;
    if (activeBomb) {
      from = { pos: { ...activeBomb.pos }, vel: { ...activeBomb.vel } };
    } else if (combat.bombsRemaining > 0) {
      from = bombReleaseState(player);
    }
    if (from) {
      const impact = predictBallisticImpact(from.pos, from.vel, cfg.groundY, 20, suffolkGroundHeight);
      const margin = state.mission.touchAssist ? HUD_EDGE_PADDING_PX : undefined;
      const p = projectHudPoint(impact.pos, camera, width, height, margin, margin);
      const dist = Math.hypot(impact.pos.x - cfg.bullseye.x, impact.pos.z - cfg.bullseye.z);
      bombSight = {
        x: p.x,
        y: p.y,
        onScreen: p.onScreen,
        angleRad: p.angleRad,
        onTarget: dist <= cfg.bullseyeQualifyRadius,
        released: Boolean(activeBomb),
        timeSec: impact.timeSec,
        showImpactDiamond: true,
      };
    }
  }

  if (phase === 'DIVE_BOMB') {
    if (flow.bombDrop || bombSight?.released) hint = 'Puxe para cima';
    else if (bombSight?.onTarget) {
      const bombKey = hintKey(getControlHints(mode, brand).rows, 'Bomba');
      hint = `Soltar bomba! · ${bombKey}`;
    } else if (bombSight) {
      hint = 'Ponha o losango amarelo no círculo quadriculado';
    }
  }

  const radio = flow.radio
    ? {
        text: flow.radio.text,
        remainingSec: Math.max(0, flow.radio.remainingSec),
        durationSec: flow.radio.durationSec,
      }
    : null;
  const banner =
    flow.banner && flow.banner.remainingSec > 0
      ? { title: flow.banner.title, text: flow.banner.text, seq: flow.banner.seq }
      : null;
  const tip: ActiveMicroTip | null = hint.length > 0 ? { id: 'takeoff', text: hint } : null;
  const activeWaypoint = waypoint as HudWaypoint | null;
  if (activeWaypoint !== null && state.mission.touchAssist) {
    activeWaypoint.labelHidden = waypointLabelOverlapsTouchChrome(
      activeWaypoint,
      width,
      height,
      false,
    );
  }
  const stateEnum: MissionState = SUFFOLK_STATE_BY_PHASE[phase];
  return {
    state: stateEnum,
    stateLabel: state.mission.stateLabel,
    speedMph: Math.round(hudSpeedMph(player.speed)),
    altitudeM: Math.round(Math.max(0, player.altitudeAgl)),
    throttle: player.throttle,
    ammo: player.ammo,
    maxAmmo: player.maxAmmo,
    bombs: combat.bombsRemaining,
    maxBombs: BOMB_CONFIG.count,
    health: player.health,
    maxHealth: player.maxHealth,
    radio,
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
    target: null,
    flakMarkers: [],
    aimLock,
    spotter: null,
    waypoint: activeWaypoint,
    secondary: [],
    tip,
    bombSight,
    flakWarning: false,
    hitMarker: combat.hitMarkerSec > 0 && !player.isDead,
    stall: !player.isOnGround && !player.isDead && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6,
    dead: player.isDead,
    respawnSec: Math.max(0, respawnSec),
    banner,
    muted,
    controlsHint: getControlHints(mode, brand).footer,
  };
}
