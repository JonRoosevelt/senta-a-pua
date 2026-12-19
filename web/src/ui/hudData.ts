import * as THREE from 'three';
import {
  BOMB_CONFIG,
  FLAK_CONFIG,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
  WEAPONS_CONFIG,
} from '../combat/config.ts';
import {
  countDestroyedBoxcars,
  countDestroyedFlaks,
  countDestroyedPillars,
  countDestroyedTrucks,
  getAimCandidates,
  isBridgeDestroyed,
  isLocomotiveDestroyed,
  nearestBombAssistTarget,
  type CombatState,
} from '../combat/targets.ts';
import {
  bombReleaseState,
  findAimAssistTarget,
  predictBallisticImpact,
  type AimCandidate,
} from '../combat/weapons.ts';
import { getControlHints } from '../core/input.ts';
import {
  RECON_SUBTITLE,
  type ActiveMicroTip,
} from '../core/spotterGuidance.ts';
import type { GameState, MissionState } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import {
  MISSION_FLOW_CONFIG,
  phaseOrdinal,
  type MissionFlowState,
} from '../mission/missionFlow.ts';

export interface HudObjectiveRow {
  id: string;
  label: string;
  done: boolean;
  detail: string;
}

export interface HudTargetMarker {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
  distanceM: number;
  locked: boolean;
}

export interface HudWorldBracket {
  id: string;
  label: string;
  kind: 'flak' | 'bridge';
  x: number;
  y: number;
  onScreen: boolean;
  distanceM: number;
  locked: boolean;
}

export interface HudAimLock {
  id: string;
  label: string;
  x: number;
  y: number;
  onScreen: boolean;
  firing: boolean;
}

export interface HudSpotterOverlay {
  active: boolean;
  progress: number;
  subtitle: string;
  brackets: HudWorldBracket[];
}

export interface HudBombSight {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
  onTarget: boolean;
  released: boolean;
  timeSec: number;
}

export interface HudOverlayData {
  state: MissionState;
  stateLabel: string;
  speedMph: number;
  altitudeM: number;
  throttle: number;
  ammo: number;
  maxAmmo: number;
  bombs: number;
  maxBombs: number;
  health: number;
  maxHealth: number;
  radio: { text: string; remainingSec: number; durationSec: number } | null;
  objectives: HudObjectiveRow[];
  target: HudTargetMarker | null;
  flakMarkers: HudWorldBracket[];
  aimLock: HudAimLock | null;
  spotter: HudSpotterOverlay | null;
  tip: ActiveMicroTip | null;
  bombSight: HudBombSight | null;
  flakWarning: boolean;
  hitMarker: boolean;
  stall: boolean;
  dead: boolean;
  respawnSec: number;
  banner: { title: string; text: string; seq: number } | null;
  muted: boolean;
  controlsHint: string;
}

export interface HudBuildExtras {
  reconActive?: boolean;
  reconProgress?: number;
  tip?: ActiveMicroTip | null;
  controlsHint?: string;
}

interface ProjectedPoint {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
}

const MARKER_MARGIN_X_PX = 128;
const MARKER_MARGIN_Y_PX = 84;
const FLAK_WARN_LEAD_SEC = 1.2;
const FLAK_BRACKET_ELEVATION_M = 9.5;

const camSpace = new THREE.Vector3();
const projected = new THREE.Vector3();
const camForward = new THREE.Vector3();
const aimCandidatePool: AimCandidate[] = [];

function projectPoint(
  pos: { x: number; y: number; z: number },
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  marginX = MARKER_MARGIN_X_PX,
  marginY = MARKER_MARGIN_Y_PX,
): ProjectedPoint {
  camera.updateMatrixWorld();
  camera.getWorldDirection(camForward);
  const dot =
    (pos.x - camera.position.x) * camForward.x +
    (pos.y - camera.position.y) * camForward.y +
    (pos.z - camera.position.z) * camForward.z;
  const inFront = dot > 0;

  camSpace.set(pos.x, pos.y, pos.z).applyMatrix4(camera.matrixWorldInverse);
  projected.set(pos.x, pos.y, pos.z).project(camera);

  const cx = width * 0.5;
  const cy = height * 0.5;
  const halfW = Math.max(1, cx - marginX);
  const halfH = Math.max(1, cy - marginY);

  let sx = (projected.x * 0.5 + 0.5) * width;
  let sy = (-projected.y * 0.5 + 0.5) * height;
  let dirX = sx - cx;
  let dirY = sy - cy;
  let onScreen = inFront && Math.abs(dirX) <= halfW && Math.abs(dirY) <= halfH;

  if (!inFront) {
    dirX = camSpace.x >= 0 ? 1 : -1;
    dirY = 0.45;
    onScreen = false;
  }
  if (!onScreen) {
    if (Math.abs(dirX) < 1e-3 && Math.abs(dirY) < 1e-3) dirY = 1;
    const t = Math.min(
      Math.abs(dirX) > 1e-6 ? halfW / Math.abs(dirX) : Number.POSITIVE_INFINITY,
      Math.abs(dirY) > 1e-6 ? halfH / Math.abs(dirY) : Number.POSITIVE_INFINITY,
    );
    sx = cx + dirX * t;
    sy = cy + dirY * t;
    dirX = sx - cx;
    dirY = sy - cy;
  }

  return {
    x: sx,
    y: sy,
    onScreen,
    angleRad: Math.atan2(dirY, dirX),
  };
}

function labelForLockedId(id: string): string {
  if (id.startsWith('flak:')) return 'FLAK';
  if (id.startsWith('pillar:')) return 'PONTE';
  if (id.startsWith('train:')) return 'TREM';
  if (id.startsWith('truck:')) return 'COMBOIO';
  if (id === 'fighter') return 'BF-109';
  return 'ALVO';
}

export function buildHudOverlay(
  state: GameState,
  combat: CombatState,
  flow: MissionFlowState,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  respawnSec: number,
  muted = false,
  extras?: HudBuildExtras,
): HudOverlayData {
  const player = state.player;
  const cfg = MISSION_FLOW_CONFIG;
  const ord = phaseOrdinal(flow.state);

  const pillars = countDestroyedPillars(combat);
  const flaks = countDestroyedFlaks(combat);
  const bridgeDown = isBridgeDestroyed(combat);
  const locoDown = isLocomotiveDestroyed(combat);
  const boxcars = countDestroyedBoxcars(combat);
  const trucks = countDestroyedTrucks(combat);

  const objectives: HudObjectiveRow[] = [
    {
      id: 'takeoff',
      label: 'Decolar',
      done: ord >= 1,
      detail: flow.state === 'TAKEOFF' ? 'Shift acelera · S rotaciona' : '',
    },
    {
      id: 'form_up',
      label: 'Formação',
      done: ord >= 2,
      detail: '',
    },
    {
      id: 'navigate',
      label: 'Navegar ao IP',
      done: ord >= 3,
      detail: '',
    },
    {
      id: 'bridge',
      label: 'Destruir a ponte',
      done: bridgeDown,
      detail: `${pillars}/${cfg.pillarTotal} pilares (mín. ${cfg.pillarNeeded})`,
    },
    {
      id: 'flak',
      label: 'Suprimir Flak',
      done: flaks >= cfg.flakTotal,
      detail: `${flaks}/${cfg.flakTotal}`,
    },
    {
      id: 'train',
      label: 'Trem / vagões',
      done: false,
      detail: `Loco ${locoDown ? '✓' : '–'} · ${boxcars}/${TRAIN_CONFIG.boxcarCount}`,
    },
    {
      id: 'trucks',
      label: 'Comboio',
      done: false,
      detail: `${trucks}/${TRUCKS_CONFIG.count}`,
    },
    {
      id: 'egress',
      label: 'Romper contato / retornar',
      done: ord >= 9,
      detail: '',
    },
  ];

  // Live aim-cone lock via Caio's findAimAssistTarget (14 deg touch / 5.5 deg desktop, <= 950 m).
  const reconActive = Boolean(extras?.reconActive);
  let aimLock: HudAimLock | null = null;
  if (!player.isDead && !player.isOnGround && !reconActive) {
    getAimCandidates(combat, player.pos, aimCandidatePool);
    const coneDeg = state.mission.touchAssist
      ? WEAPONS_CONFIG.touchAimAssistDeg
      : WEAPONS_CONFIG.aimAssistDeg;
    const maxDist = state.mission.touchAssist
      ? WEAPONS_CONFIG.touchAimAssistMaxDist
      : WEAPONS_CONFIG.aimAssistMaxDist;
    const lock = findAimAssistTarget(player, aimCandidatePool, maxDist, coneDeg);
    if (lock) {
      const proj = projectPoint(lock.pos, camera, width, height, 108, 64);
      aimLock = {
        id: lock.id,
        label: labelForLockedId(lock.id),
        x: proj.x,
        y: proj.y,
        onScreen: proj.onScreen,
        firing: combat.prevFire,
      };
    }
  }
  const activeLockId = aimLock?.id ?? combat.lockedTargetId;

  let target: HudTargetMarker | null = null;
  if (ord >= 3 && ord <= 6 && !player.isDead && !reconActive) {
    const proj = projectPoint(cfg.bridgeMarkerPos, camera, width, height);
    const dx = cfg.bridgeMarkerPos.x - player.pos.x;
    const dy = cfg.bridgeMarkerPos.y - player.pos.y;
    const dz = cfg.bridgeMarkerPos.z - player.pos.z;
    target = {
      ...proj,
      distanceM: Math.hypot(dx, dy, dz),
      locked: activeLockId.startsWith('pillar:') || activeLockId.startsWith('train:'),
    };
  }

  // Project up to 3 active non-hidden Flak towers in combat phases (safe-clamped for 844x390).
  const flakMarkers: HudWorldBracket[] = [];
  if (ord >= 3 && ord <= 6 && !player.isDead && !reconActive) {
    const marginX = width < 960 ? 108 : 112;
    const marginY = height < 500 ? 64 : 74;
    for (let i = 0; i < combat.flaks.length && flakMarkers.length < 3; i += 1) {
      const flak = combat.flaks[i]!;
      if (flak.destroyed || flak.hidden) continue;
      const worldPos = {
        x: flak.pos.x,
        y: flak.pos.y + FLAK_BRACKET_ELEVATION_M,
        z: flak.pos.z,
      };
      const proj = projectPoint(worldPos, camera, width, height, marginX, marginY);
      if (!proj.onScreen) continue;
      const dist = Math.hypot(
        worldPos.x - player.pos.x,
        worldPos.y - player.pos.y,
        worldPos.z - player.pos.z,
      );
      flakMarkers.push({
        id: `flak:${flak.id}`,
        label: `FLAK ${i + 1}`,
        kind: 'flak',
        x: proj.x,
        y: proj.y,
        onScreen: proj.onScreen,
        distanceM: dist,
        locked: activeLockId === `flak:${flak.id}`,
      });
    }
  }

  // Spotter Recon ("Olho do Ala") projected callout brackets for all 3 Flak towers + Piave bridge.
  let spotter: HudSpotterOverlay | null = null;
  if (reconActive) {
    const marginX = width < 960 ? 84 : 108;
    const marginY = height < 500 ? 58 : 74;
    const brackets: HudWorldBracket[] = [];
    for (let i = 0; i < combat.flaks.length && i < 3; i += 1) {
      const flak = combat.flaks[i]!;
      if (flak.destroyed) continue;
      const worldPos = {
        x: flak.pos.x,
        y: flak.pos.y + FLAK_BRACKET_ELEVATION_M,
        z: flak.pos.z,
      };
      const proj = projectPoint(worldPos, camera, width, height, marginX, marginY);
      brackets.push({
        id: `spotter:flak_${i + 1}`,
        label: `FLAK ${i + 1}`,
        kind: 'flak',
        x: proj.x,
        y: proj.y,
        onScreen: proj.onScreen,
        distanceM: Math.hypot(
          worldPos.x - player.pos.x,
          worldPos.y - player.pos.y,
          worldPos.z - player.pos.z,
        ),
        locked: false,
      });
    }
    const bridgeProj = projectPoint(cfg.bridgeMarkerPos, camera, width, height, marginX, marginY);
    brackets.push({
      id: 'spotter:bridge',
      label: 'PONTE',
      kind: 'bridge',
      x: bridgeProj.x,
      y: bridgeProj.y,
      onScreen: bridgeProj.onScreen,
      distanceM: Math.hypot(
        cfg.bridgeMarkerPos.x - player.pos.x,
        cfg.bridgeMarkerPos.y - player.pos.y,
        cfg.bridgeMarkerPos.z - player.pos.z,
      ),
      locked: false,
    });
    spotter = {
      active: true,
      progress: extras?.reconProgress ?? 0,
      subtitle: RECON_SUBTITLE,
      brackets,
    };
  }

  let bombSight: HudBombSight | null = null;
  const activeBomb = combat.bombs.items.find((b) => b.active);
  if (!player.isDead && !player.isOnGround && !reconActive && (combat.bombsRemaining > 0 || activeBomb)) {
    const src = activeBomb ? { pos: activeBomb.pos, vel: activeBomb.vel } : bombReleaseState(player);
    const impact = predictBallisticImpact(
      src.pos,
      src.vel,
      TARGETS_CONFIG.pillarCenterY,
      BOMB_CONFIG.ttlSec,
    );
    const proj = projectPoint(impact.pos, camera, width, height);
    const assist = state.mission.touchAssist;
    let nearest = Number.POSITIVE_INFINITY;
    if (assist) {
      const targetHit = nearestBombAssistTarget(combat, impact.pos);
      nearest = targetHit ? targetHit.dist : Number.POSITIVE_INFINITY;
    } else {
      for (const pillar of combat.pillars) {
        if (pillar.destroyed) continue;
        nearest = Math.min(nearest, Math.hypot(impact.pos.x - pillar.pos.x, impact.pos.z - pillar.pos.z));
      }
    }
    bombSight = {
      ...proj,
      onTarget: nearest <= (assist ? BOMB_CONFIG.touchAssistRadius : BOMB_CONFIG.blastRadius),
      released: Boolean(activeBomb),
      timeSec: impact.timeSec,
    };
  }

  let flakWarning = false;
  if (!player.isDead && !reconActive) {
    for (const shell of combat.flakShells) {
      if (!shell.active || shell.fuseRemaining > FLAK_WARN_LEAD_SEC) continue;
      const dx = shell.burstPos.x - player.pos.x;
      const dy = shell.burstPos.y - player.pos.y;
      const dz = shell.burstPos.z - player.pos.z;
      if (dx * dx + dy * dy + dz * dz <= FLAK_CONFIG.hudWarningRange * FLAK_CONFIG.hudWarningRange) {
        flakWarning = true;
        break;
      }
    }
  }

  const radio = flow.radio
    ? {
        text: flow.radio.text,
        remainingSec: Math.max(0, flow.radio.remainingSec),
        durationSec: flow.radio.durationSec,
      }
    : null;

  return {
    state: flow.state,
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
    target,
    flakMarkers,
    aimLock,
    spotter,
    tip: extras?.tip ?? null,
    bombSight,
    flakWarning,
    hitMarker: combat.hitMarkerSec > 0 && !player.isDead && !reconActive,
    stall: !player.isOnGround && !player.isDead && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6,
    dead: player.isDead,
    respawnSec: Math.max(0, respawnSec),
    banner:
      flow.banner && flow.banner.remainingSec > 0 && !reconActive
        ? { title: flow.banner.title, text: flow.banner.text, seq: flow.banner.seq }
        : null,
    muted,
    controlsHint: extras?.controlsHint ?? getControlHints('keyboard').footer,
  };
}
