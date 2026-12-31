import * as THREE from 'three';
import {
  BOMB_CONFIG,
  ENEMY_CONFIG,
  TARGETS_CONFIG,
  TRAIN_CONFIG,
  TRUCKS_CONFIG,
} from '../combat/config.ts';
import { inspectOrdnance } from '../combat/ordnance.ts';
import {
  countDestroyedBoxcars,
  countDestroyedFlaks,
  countDestroyedPillars,
  countDestroyedTrucks,
  countKilledFighters,
  isBridgeDestroyed,
  isFlakWarningActive,
  isLocomotiveDestroyed,
  isNonLethalBombImpact,
  isTrainCarTargetable,
  predictPiaveBombImpact,
  trainCarCenter,
  trainCars,
  type PiavePillarImpact,
  type CombatState,
} from '../combat/targets.ts';
import { bombReleaseState } from '../combat/weapons.ts';
import { WORLD_CONFIG } from '../core/config.ts';
import { wrapDegrees } from '../core/math.ts';
import {
  getControlBindings,
  type ControllerBrand,
  type FlightControlScheme,
  type InputMode,
} from '../core/input.ts';
import type { ActiveMicroTip } from '../core/spotterGuidance.ts';
import type { GameState, MissionState } from '../core/state.ts';
import { FLIGHT_CONFIG, hudSpeedMph } from '../flight/config.ts';
import {
  DISCOVERY_GROUP_IDS,
  DISCOVERY_NEW_BADGE_SEC,
  MISSION_FLOW_CONFIG,
  phaseOrdinal,
  type DiscoveryGroupId,
  type MissionFlowState,
} from '../mission/missionFlow.ts';
import { bearingDegTo } from '../mission/bounds.ts';
import { PIAVE_FINAL_ENTRY_Z, PIAVE_RETURN } from '../mission/campaignRunways.ts';
import { runwayReturnTask } from '../mission/runwayReturn.ts';
import { SECONDARY_GROUPS, type SecondaryGroupId } from '../mission/rules.ts';
import { projectGunSight, type HudGunSight } from './hudProjection.ts';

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
  labelHidden: boolean;
  label?: string;
  labelTopOffset?: number;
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
  labelHidden?: boolean;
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
  releaseCommand: string | null;
  released: boolean;
  timeSec: number;
  showImpactDiamond?: boolean;
  pillarImpact?: PiavePillarImpact;
  showInFlightLabel?: boolean;
}

export interface HudLabelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const LABEL_OVERLAP_MARGIN_PX = 8;
export const BOMB_IMPACT_NOTICE_SEC = 1.5;
export const GUN_RECOVERY_NOTICE_SEC = 3.0;
import { samplePoValleyHeight } from '../world/poValleyHeight.ts';

export function isPiaveApproachPhase(state: MissionState): boolean {
  return state === 'TARGET_RUN' || state === 'SUPPRESS_DEFENSES';
}

const TARGET_LABEL_PROXIMITY_X_PX = 160;
const TARGET_LABEL_PROXIMITY_Y_PX = 90;
const PIAVE_APPROACH_LABEL_TOP_PX = -40;

export function usesCompactPiaveApproachLabel(target: HudTargetMarker, width: number): boolean {
  return width < 700 && target.onScreen && target.labelTopOffset !== undefined;
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.max(0, Math.round(meters / 10) * 10)} m`;
}

export const DEFAULT_TARGET_LABEL = 'PONTE PIAVE';

export function targetLabelText(distanceM: number, label: string = DEFAULT_TARGET_LABEL): string {
  return `${label} · ${formatDistance(distanceM)}`;
}

export function bombReleaseCommand(
  objective: string,
  mode: InputMode = 'keyboard',
  brand: ControllerBrand = 'generic',
  scheme: FlightControlScheme = 'classic',
): string {
  const binding = getControlBindings({ mode, brand, scheme }).tokens.bombShort;
  if (mode === 'touch') return `${objective} · TOQUE ${binding}`;
  if (mode === 'gamepad' && scheme === 'arcade') return `${objective} · APERTE ${binding.toUpperCase()}`;
  return `${objective} · PRESSIONE ${binding.toUpperCase()}`;
}

export function bombReleaseReady(
  sight: Pick<HudBombSight, 'onTarget' | 'released' | 'pillarImpact' | 'releaseCommand'> | null,
): boolean {
  return Boolean(sight?.releaseCommand && !sight.released && sight.onTarget &&
    (sight.pillarImpact === undefined || sight.pillarImpact === 'lethal'));
}

export function bombReleaseActionable(overlay: HudOverlayData): boolean {
  return !overlay.criticalTip && !overlay.stall && !overlay.flakWarning &&
    !overlay.outOfBounds && !overlay.dead && !overlay.guidancePaused &&
    bombReleaseReady(overlay.bombSight);
}

export function bombSightLabelText(
  sight: Pick<HudBombSight, 'onTarget' | 'released' | 'timeSec' | 'pillarImpact' | 'showInFlightLabel' | 'releaseCommand'>,
  actionable = bombReleaseReady(sight),
): string {
  if (sight.showInFlightLabel) return 'EM VOO';
  if (sight.onTarget) {
    if (sight.released) return 'NO ALVO';
    if (actionable && sight.releaseCommand) return sight.releaseCommand;
    if (sight.releaseCommand && !bombReleaseReady(sight)) {
      return sight.pillarImpact === 'partial' ? 'MIRE NO PILAR' : 'DANO PREVISTO';
    }
  }
  return `IMPACTO ${sight.timeSec.toFixed(1)}s`;
}

export function targetLabelRect(
  target: Pick<HudTargetMarker, 'x' | 'y' | 'onScreen' | 'distanceM' | 'label' | 'labelTopOffset'>,
): HudLabelRect {
  const fontPx = target.onScreen ? 11 : 10;
  const height = target.onScreen ? 13 : 12;
  const topOffset = target.labelTopOffset ?? (target.onScreen ? 14 : 12);
  const width = targetLabelText(target.distanceM, target.label).length * fontPx * 0.66;
  return {
    left: target.x - width / 2,
    right: target.x + width / 2,
    top: target.y + topOffset,
    bottom: target.y + topOffset + height,
  };
}

// Touch control hit areas (mirrors hud.css body.is-touch rules at 844x390 and larger).
export const TOUCH_CONTROL_LAYOUT = {
  stick: { edge: 22, size: 124, bottom: 18, labelPad: 28 },
  cluster: { rightEdge: 18, throttleWidth: 64, gap: 20, fireWidth: 78, buttonsHeight: 152, bottom: 18, labelPad: 28 },
  zonePadPx: 10,
} as const;

export function touchControlRects(width: number, height: number): HudLabelRect[] {
  const l = TOUCH_CONTROL_LAYOUT;
  const stick: HudLabelRect = {
    left: 0,
    top: height - (l.stick.bottom + l.stick.size + l.stick.labelPad),
    right: l.stick.edge + l.stick.size + l.stick.labelPad,
    bottom: height,
  };
  const clusterLeft =
    width - (l.cluster.rightEdge + l.cluster.throttleWidth + l.cluster.gap + l.cluster.fireWidth + 14);
  const cluster: HudLabelRect = {
    left: clusterLeft,
    top: height - (l.cluster.bottom + l.cluster.buttonsHeight + l.cluster.labelPad),
    right: width,
    bottom: height,
  };
  return [stick, cluster];
}

// Fixed on-screen box of the touch tutorial/micro tip pill (hud.css body.is-touch .hud-tip).
export const TOUCH_TIP_ZONE = { halfWidth: 148, height: 28, bottom: 52 } as const;

export function touchTipRect(width: number, height: number): HudLabelRect {
  return {
    left: width * 0.5 - TOUCH_TIP_ZONE.halfWidth,
    right: width * 0.5 + TOUCH_TIP_ZONE.halfWidth,
    top: height - TOUCH_TIP_ZONE.bottom - TOUCH_TIP_ZONE.height,
    bottom: height - TOUCH_TIP_ZONE.bottom,
  };
}

/** Hide waypoint labels that would sit under the touch tip pill or the touch control clusters. */
export function waypointLabelOverlapsTouchChrome(
  waypoint: Pick<HudWaypoint, 'x' | 'y' | 'label' | 'distanceM'>,
  width: number,
  height: number,
  includeTip: boolean,
): boolean {
  const text = `${waypoint.label} · ${formatDistance(waypoint.distanceM)}`;
  const w = text.length * 10.5 * 0.68;
  const rect: HudLabelRect = {
    left: waypoint.x - w / 2,
    right: waypoint.x + w / 2,
    top: waypoint.y + 13,
    bottom: waypoint.y + 27,
  };
  const zones = touchControlRects(width, height);
  if (includeTip) zones.push(touchTipRect(width, height));
  return zones.some((zone) => labelRectsOverlap(rect, zone, TOUCH_CONTROL_LAYOUT.zonePadPx));
}

/** Mobile P2 fix: hide the target label when its rect overlaps touch stick/throttle/buttons. */
export function targetLabelOverlapsTouchControls(
  target: Parameters<typeof targetLabelRect>[0],
  width: number,
  height: number,
): boolean {
  const rect = targetLabelRect(target);
  return touchControlRects(width, height).some((zone) =>
    labelRectsOverlap(rect, zone, TOUCH_CONTROL_LAYOUT.zonePadPx),
  );
}

export function bombSightLabelRect(
  sight: Parameters<typeof bombSightLabelText>[0] & Pick<HudBombSight, 'x' | 'y' | 'showImpactDiamond'>,
): HudLabelRect {
  const width = bombSightLabelText(sight).length * 7.4;
  const top = sight.y + (sight.showImpactDiamond ? -28 : 16);
  return {
    left: sight.x - width / 2,
    right: sight.x + width / 2,
    top,
    bottom: top + 12,
  };
}

export function labelRectsOverlap(
  a: HudLabelRect,
  b: HudLabelRect,
  margin = LABEL_OVERLAP_MARGIN_PX,
): boolean {
  return (
    a.left - margin <= b.right &&
    a.right + margin >= b.left &&
    a.top - margin <= b.bottom &&
    a.bottom + margin >= b.top
  );
}

export function clearPiaveBearing<T extends ProjectedPoint>(
  marker: T,
  width: number,
  height: number,
  radius: number,
  obstacles: readonly HudLabelRect[],
  controls: readonly HudLabelRect[] = [],
): T | null {
  const dx = width / 2 - marker.x;
  const dy = height / 2 - marker.y;
  const chromePad = radius + 4 + 0.25;
  const controlPad = Math.max(radius + 4, 20) + 0.25;
  const step = 0.5 / Math.max(Math.abs(dx), Math.abs(dy));
  let t = 0;
  let x = marker.x;
  let y = marker.y;
  while (t <= 1) {
    const contains = ({ left, right, top, bottom }: HudLabelRect, pad: number) =>
      x >= left - pad && x <= right + pad && y >= top - pad && y <= bottom + pad;
    const chrome = obstacles.find((rect) => contains(rect, chromePad));
    const obstacle = chrome ?? controls.find((rect) => contains(rect, controlPad));
    const pad = chrome ? chromePad : controlPad;
    if (!obstacle) return t === 0 ? marker : { ...marker, x, y, onScreen: false };

    // Exit the padded rectangle along the same bearing, allowing for half-pixel render rounding.
    const exitX = dx === 0 ? Infinity : ((dx > 0 ? obstacle.right + pad : obstacle.left - pad) - marker.x) / dx;
    const exitY = dy === 0 ? Infinity : ((dy > 0 ? obstacle.bottom + pad : obstacle.top - pad) - marker.y) / dy;
    t = Math.min(exitX, exitY) + step;
    x = marker.x + dx * t;
    y = marker.y + dy * t;
  }
  return null;
}

export function shouldSuppressTargetLabel(
  target: Parameters<typeof targetLabelRect>[0],
  bombSight: Parameters<typeof bombSightLabelRect>[0],
): boolean {
  if (labelRectsOverlap(targetLabelRect(target), bombSightLabelRect(bombSight))) return true;
  return (
    Math.abs(target.x - bombSight.x) <= TARGET_LABEL_PROXIMITY_X_PX &&
    Math.abs(target.y - bombSight.y) <= TARGET_LABEL_PROXIMITY_Y_PX
  );
}

export interface HudWaypoint {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
  distanceM: number;
  label: string;
  bearingDeg: number;
  labelHidden?: boolean;
  variant?: 'segunda';
  aimId?: string;
}

export interface HudSecondaryMarker {
  id: string;
  kind: 'train' | 'convoy';
  label: string;
  x: number;
  y: number;
  onScreen: boolean;
  distanceM: number;
  locked: boolean;
}

export interface HudSecondaryGroup {
  id: SecondaryGroupId;
  label: string;
  count: number;
  total: number;
  threshold: number;
  done: boolean;
  escaped: boolean;
}

export interface HudSecondaryReveal {
  id: DiscoveryGroupId;
  label: string;
  countLabel: string;
  done: boolean;
  missed: boolean;
  isNew: boolean;
  discoverySeq: number;
}

export interface HudPilotLost {
  name: string;
  text: string;
  seq: number;
}

export interface HudOverlayData {
  segundaLowEngines?: readonly HudLabelRect[];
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
  radio: {
    speaker: string;
    text: string;
    remainingSec: number;
    durationSec: number;
    captionPages?: readonly [string, string];
  } | null;
  replaceTaskWithRadio?: boolean;
  compactReturn?: boolean;
  task: (Pick<HudObjectiveRow, 'label' | 'detail'> & { labelSuffix?: string }) | null;
  objectives: HudObjectiveRow[];
  primaryObjectives: HudObjectiveRow[];
  secondaryGroups: HudSecondaryGroup[];
  secondaryReveals: HudSecondaryReveal[];
  pilotsRemaining: number;
  pilotsTotal: number;
  deathsAtCheckpoint: number;
  maxDeathsAtCheckpoint: number;
  outOfBounds: boolean;
  outOfBoundsCountdownSec: number;
  returnHeadingDeg: number;
  pilotLost: HudPilotLost | null;
  target: HudTargetMarker | null;
  flakMarkers: HudWorldBracket[];
  aimLock: HudAimLock | null;
  gunMode?: boolean;
  gunSight?: HudGunSight | null;
  spotter: HudSpotterOverlay | null;
  waypoint: HudWaypoint | null;
  secondary: HudSecondaryMarker[];
  tip: { id: string; text: string } | null;
  lesson?: ActiveMicroTip | null;
  pauseInstruction?: string;
  criticalTip?: boolean;
  guidancePaused?: boolean;
  checkpointNotice?: number;
  bombSight: HudBombSight | null;
  flakWarning: boolean;
  playerHitAngleRad?: number;
  hitMarker: boolean;
  stall: boolean;
  dead: boolean;
  respawnSec: number;
  banner: { title: string; text: string; seq: number } | null;
  muted: boolean;
}

export interface HudBuildExtras {
  mode?: InputMode;
  brand?: ControllerBrand;
  scheme?: FlightControlScheme;
  reconActive?: boolean;
  reconProgress?: number;
  realDtSec?: number;
  tip?: ActiveMicroTip | null;
}

interface ProjectedPoint {
  x: number;
  y: number;
  onScreen: boolean;
  angleRad: number;
}

const MARKER_MARGIN_X_PX = 128;
const MARKER_MARGIN_Y_PX = 84;
const FLAK_BRACKET_ELEVATION_M = 9.5;
const SECONDARY_MARKER_RANGE_M = 1500;

const camSpace = new THREE.Vector3();
const projected = new THREE.Vector3();
const camForward = new THREE.Vector3();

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
  if (id.startsWith('train:')) return id === 'train:loco' ? 'LOCOMOTIVA' : 'VAGÃO';
  if (id.startsWith('truck:')) return 'COMBOIO';
  if (id === 'fighter') return 'BF-109';
  return 'ALVO';
}

export function separateSecondaryLabels(
  secondary: HudSecondaryMarker[],
  flakMarkers: readonly HudWorldBracket[],
  height: number,
): void {
  for (const marker of secondary) {
    if (!marker.onScreen) continue;
    for (const flak of flakMarkers) {
      if (!flak.onScreen) continue;
      if (Math.abs(marker.x - flak.x) <= 85 && Math.abs(marker.y - flak.y) <= 26) {
        const dir = marker.y >= flak.y ? 1 : -1;
        const targetY = flak.y + dir * 28;
        marker.y = Math.max(32, Math.min(Math.max(32, height - 32), targetY));
      }
    }
  }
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
  const returning = flow.state === 'RETURN_TO_BASE';
  const runwayReturn = flow.runwayReturn;
  const homeLeg = returning && runwayReturn.phase === 'final' && player.pos.z > PIAVE_FINAL_ENTRY_Z;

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
      detail: '',
    },
    {
      id: 'form_up',
      label: 'Formação',
      done: ord >= 2,
      detail: '',
    },
    {
      id: 'navigate',
      label: 'Rumo ao Piave',
      done: ord >= 3,
      detail: '',
    },
    {
      id: 'bridge',
      label: 'Destruir pilares',
      done: bridgeDown,
      detail: `${pillars}/${cfg.pillarTotal} · mín. ${cfg.pillarNeeded}`,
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
      done: locoDown,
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

  const primaryIds = new Set(['takeoff', 'form_up', 'navigate', 'bridge', 'egress']);
  const primaryObjectives = objectives.filter((row) => primaryIds.has(row.id));

  const taskLabels: Partial<Record<MissionState, string>> = {
    TAKEOFF: !player.isOnGround ? 'Decolar' : player.speed < FLIGHT_CONFIG.takeoffRotateSpeed
      ? 'Acelere e mantenha o rumo' : 'Puxe para decolar',
    FORM_UP: 'Entrar em formação',
    NAVIGATE: 'Siga a curva dos trilhos até a ponte.',
    TARGET_RUN: 'Localizar a ponte',
    SUPPRESS_DEFENSES: 'Aproximar-se da ponte',
    ATTACK_TARGET: 'Destruir pilares',
    GERMAN_RESPONSE: 'Sobreviver ao contra-ataque',
    EGRESS: 'Romper contato',
  };
  let taskLabel = taskLabels[flow.state];
  if (returning) {
    if (homeLeg) {
      const aligned = Math.abs(player.pos.x - PIAVE_RETURN.runway.center.x) <= PIAVE_RETURN.runway.width / 2 &&
        Math.abs(wrapDegrees(player.rotationDeg.y - PIAVE_RETURN.runway.headingDeg)) <= FLIGHT_CONFIG.runway.maxHeadingErrorDeg;
      taskLabel = !aligned ? 'Siga o marcador e alinhe com a pista'
        : player.altitudeAgl > 45 ? 'Desça de leve para a aproximação' : 'Mantenha o rumo para a pista';
    } else {
      taskLabel = runwayReturn.phase === 'go_around' && runwayReturn.circuitLeg === 0
        ? 'Arremeta. Potência máxima e suba em frente'
        : runwayReturnTask(PIAVE_RETURN.runway, runwayReturn, player);
    }
  }
  let task: HudOverlayData['task'] = taskLabel ? {
    label: taskLabel,
    detail: flow.state === 'ATTACK_TARGET' ? `${Math.min(pillars, cfg.pillarNeeded)}/${cfg.pillarNeeded}` : '',
  } : null;
  if (bridgeDown && ord >= 3 && ord <= 6 && !player.isDead && !combat.fighter.active) {
    const destroyedAt = combat.pillars.filter((pillar) => pillar.destroyed)
      .map((pillar) => pillar.destroyedAtSec).sort((a, b) => a - b)[cfg.pillarNeeded - 1] ?? 0;
    const age = combat.timeSec - destroyedAt;
    if (destroyedAt > 0 && age >= 0 && age < ENEMY_CONFIG.spawnDelaySec) {
      const survivor = combat.pillars.length - pillars === 1
        ? combat.pillars.find((pillar) => !pillar.destroyed) : undefined;
      task = {
        label: 'Ponte destruída',
        detail: `${cfg.pillarNeeded}/${cfg.pillarNeeded}`,
        labelSuffix: survivor ? ` · ${survivor.label} de pé` : undefined,
      };
    }
  }

  const fighters = countKilledFighters(combat);
  const trainEscaped = combat.train.escaped;
  const secondaryCounts: Record<SecondaryGroupId, number> = {
    flak: flaks,
    loco: locoDown ? 1 : 0,
    boxcars,
    trucks,
    fighters,
  };
  const secondaryGroups: HudSecondaryGroup[] = SECONDARY_GROUPS.map((rule) => ({
    id: rule.id,
    label: rule.label,
    count: secondaryCounts[rule.id],
    total: rule.total,
    threshold: rule.threshold,
    done: secondaryCounts[rule.id] >= rule.threshold,
    escaped: rule.id === 'loco' && trainEscaped && !locoDown,
  }));
  const liveTrucks = combat.trucks.filter((t) => t.active && !t.destroyed && !t.escaped).length;
  const thresholdOf = (id: SecondaryGroupId): number =>
    SECONDARY_GROUPS.find((g) => g.id === id)!.threshold;
  const revealDefs: Record<
    DiscoveryGroupId,
    { label: string; countLabel: string; done: boolean; missed: boolean }
  > = {
    flak: {
      label: 'Baterias Flak',
      countLabel: `${flaks}/${TARGETS_CONFIG.flakPositions.length}`,
      done: flaks >= thresholdOf('flak'),
      missed: false,
    },
    train: {
      label: 'Trem de suprimentos',
      countLabel: trainEscaped
        ? 'Escapou'
        : `Loco ${locoDown ? '✓' : '–'} · ${boxcars}/${TRAIN_CONFIG.boxcarCount}`,
      done: locoDown,
      missed: trainEscaped && !locoDown,
    },
    trucks: {
      label: 'Comboio de caminhões',
      countLabel: `${trucks}/${TRUCKS_CONFIG.count}${liveTrucks > 0 ? ` · ${liveTrucks} fuga` : ''}`,
      done: trucks >= thresholdOf('trucks'),
      missed: combat.trucksStarted && liveTrucks === 0 && trucks < thresholdOf('trucks'),
    },
    fighters: {
      label: 'Caça inimigo',
      countLabel: `${fighters}/${ENEMY_CONFIG.fighterCount}`,
      done: fighters >= thresholdOf('fighters'),
      missed: false,
    },
  };
  const secondaryReveals: HudSecondaryReveal[] = [];
  for (const id of DISCOVERY_GROUP_IDS) {
    if (!flow.discovered[id]) continue;
    const atSec = flow.discoveryAtSec[id];
    const isNew =
      atSec !== null && flow.missionElapsedSec >= atSec && flow.missionElapsedSec - atSec <= DISCOVERY_NEW_BADGE_SEC;
    const def = revealDefs[id];
    secondaryReveals.push({
      id,
      label: def.label,
      countLabel: def.countLabel,
      done: def.done,
      missed: def.missed,
      isNew,
      discoverySeq: flow.discoverySeq[id],
    });
  }

  const reconActive = Boolean(extras?.reconActive);
  const activeBomb = combat.bombs.items.find((b) => b.active);
  const gunMode = !returning && !player.isOnGround && !reconActive && !activeBomb &&
    !(flow.state === 'ATTACK_TARGET' && combat.bombsRemaining > 0);
  const rawGunSight = gunMode && !player.isDead && !state.mission.paused
    ? projectGunSight(combat.gunAim, labelForLockedId, player, camera, width, height)
    : null;
  const suppressRailLock =
    (flow.state === 'NAVIGATE' || flow.state === 'TARGET_RUN') &&
    Boolean(rawGunSight?.id.startsWith('train:'));
  const suppressPillarLock = bridgeDown && rawGunSight?.id.startsWith('pillar:');
  const gunSight = suppressRailLock || suppressPillarLock ? null : rawGunSight;
  const aimLock = gunSight?.aligned ? { ...gunSight, firing: combat.prevFire } : null;
  const activeLockId = aimLock?.id ?? '';

  const approachingBridge = isPiaveApproachPhase(flow.state);
  let target: HudTargetMarker | null = null;
  if (ord >= 3 && ord <= 5 && !bridgeDown && !player.isDead && !reconActive) {
    let markerPos = cfg.bridgeMarkerPos;
    let markerLabel: string | undefined;
    if (flow.state === 'ATTACK_TARGET' && pillars >= 1) {
      const intact = combat.pillars.filter((p) => !p.destroyed);
      if (intact.length > 0) {
        const damaged = combat.bombsRemaining === 0
          ? intact.filter((p) => p.health < p.maxHealth)
          : [];
        const pool = damaged.length > 0 ? damaged : intact;
        let best = pool[0]!;
        let bestDist = Infinity;
        for (const pillar of pool) {
          const d = Math.hypot(
            pillar.pos.x - player.pos.x,
            pillar.pos.y - player.pos.y,
            pillar.pos.z - player.pos.z,
          );
          if (d < bestDist) {
            bestDist = d;
            best = pillar;
          }
        }
        markerPos = { x: best.pos.x, y: TARGETS_CONFIG.pillarCenterY + 14, z: best.pos.z };
        markerLabel = best.label.toUpperCase();
      }
    }
    const proj = projectPoint(markerPos, camera, width, height);
    const dx = markerPos.x - player.pos.x;
    const dy = markerPos.y - player.pos.y;
    const dz = markerPos.z - player.pos.z;
    target = {
      ...proj,
      distanceM: Math.hypot(dx, dy, dz),
      locked: activeLockId.startsWith('pillar:') || activeLockId.startsWith('train:'),
      labelHidden: false,
      label: markerLabel,
      labelTopOffset: proj.onScreen && approachingBridge ? PIAVE_APPROACH_LABEL_TOP_PX : undefined,
    };
  }

  // Project up to 3 active non-hidden Flak towers once the flak group is discovered.
  const flakMarkers: HudWorldBracket[] = [];
  if (ord >= 3 && ord <= 6 && !player.isDead && !reconActive && flow.discovered.flak) {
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
    brackets.unshift({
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
      subtitle: flow.radio && !flow.radio.waitSec ? `[${flow.radio.speaker}] ${flow.radio.text}` : '',
      brackets,
    };
  }

  let waypoint: HudWaypoint | null = null;
  if ((flow.state === 'FORM_UP' || flow.state === 'NAVIGATE') && !player.isDead && !reconActive) {
    const wp = flow.state === 'FORM_UP' ? cfg.formationPoint : cfg.ipPoint;
    const proj = projectPoint(wp, camera, width, height);
    waypoint = {
      ...proj,
      distanceM: Math.hypot(wp.x - player.pos.x, wp.y - player.pos.y, wp.z - player.pos.z),
      label: flow.state === 'FORM_UP' ? 'PIAVE · FORMAÇÃO' : 'PIAVE · APROXIMAÇÃO',
      bearingDeg: bearingDegTo(player.pos, wp),
    };
  } else if (flow.state === 'EGRESS' && !player.isDead && !reconActive) {
    const wp = cfg.egressSouthPoint;
    const proj = projectPoint(wp, camera, width, height);
    waypoint = {
      ...proj,
      distanceM: Math.hypot(wp.x - player.pos.x, wp.y - player.pos.y, wp.z - player.pos.z),
      label: 'SUL',
      bearingDeg: bearingDegTo(player.pos, wp),
    };
  }

  if (returning && !player.isDead && !reconActive && (homeLeg || runwayReturn.phase === 'go_around')) {
    const wp = homeLeg ? PIAVE_RETURN.final.pos : PIAVE_RETURN.circuit[runwayReturn.circuitLeg]!;
    waypoint = {
      ...projectPoint(wp, camera, width, height),
      distanceM: Math.hypot(wp.x - player.pos.x, wp.y - player.pos.y, wp.z - player.pos.z),
      label: homeLeg ? 'APROXIMAÇÃO' : 'ARREMETIDA',
      bearingDeg: bearingDegTo(player.pos, wp),
    };
  }

  const secondary: HudSecondaryMarker[] = [];
  if (!returning && !player.isDead && !reconActive) {
    const secMarginX = width < 960 ? 96 : 108;
    const secMarginY = height < 500 ? 54 : 66;
    const train = combat.train;
    if (flow.discovered.train && !train.escaped) {
      const car = trainCars(train).find((c) => isTrainCarTargetable(train, c)) ?? null;
      if (car) {
        const worldPos = trainCarCenter(combat, car, 7);
        const dist = Math.hypot(
          worldPos.x - player.pos.x,
          worldPos.y - player.pos.y,
          worldPos.z - player.pos.z,
        );
        if (dist <= SECONDARY_MARKER_RANGE_M) {
          const proj = projectPoint(worldPos, camera, width, height, secMarginX, secMarginY);
          if (proj.onScreen) {
            secondary.push({
              id: 'secondary:train',
              kind: 'train',
              label: 'TREM',
              x: proj.x,
              y: proj.y,
              onScreen: proj.onScreen,
              distanceM: dist,
              locked: activeLockId.startsWith('train:'),
            });
          }
        }
      }
    }
    if (flow.discovered.trucks && combat.trucksStarted) {
      let bestPos: { x: number; y: number; z: number } | null = null;
      let bestDist = SECONDARY_MARKER_RANGE_M;
      for (const truck of combat.trucks) {
        if (!truck.active || truck.destroyed || truck.escaped) continue;
        const worldPos = {
          x: truck.pos.x,
          y: truck.pos.y + TRUCKS_CONFIG.hitOffsetY + 2,
          z: truck.pos.z,
        };
        const dist = Math.hypot(
          worldPos.x - player.pos.x,
          worldPos.y - player.pos.y,
          worldPos.z - player.pos.z,
        );
        if (dist < bestDist) {
          bestDist = dist;
          bestPos = worldPos;
        }
      }
      if (bestPos) {
        const proj = projectPoint(bestPos, camera, width, height, secMarginX, secMarginY);
        if (proj.onScreen) {
          secondary.push({
            id: 'secondary:convoy',
            kind: 'convoy',
            label: 'COMBOIO',
            x: proj.x,
            y: proj.y,
            onScreen: proj.onScreen,
            distanceM: bestDist,
            locked: activeLockId.startsWith('truck:'),
          });
        }
      }
    }
  }

  if (!approachingBridge) separateSecondaryLabels(secondary, flakMarkers, height);

  let bombSight: HudBombSight | null = null;
  if (
    !returning &&
    !bridgeDown &&
    ord <= 5 &&
    !player.isDead &&
    !player.isOnGround &&
    !reconActive &&
    (combat.bombsRemaining > 0 || activeBomb)
  ) {
    const impact = predictPiaveBombImpact(
      combat,
      activeBomb ?? bombReleaseState(player),
      activeBomb?.touchAssist ?? state.mission.touchAssist,
      WORLD_CONFIG.runway.y,
      samplePoValleyHeight,
      activeBomb?.ttl,
    );
    if (impact) {
      bombSight = {
        ...projectPoint(impact.pos, camera, width, height),
        onTarget: impact.onTarget,
        releaseCommand: flow.state === 'ATTACK_TARGET' && !bridgeDown && !state.mission.paused
          ? bombReleaseCommand('PILAR', extras?.mode, extras?.brand, extras?.scheme) : null,
        released: Boolean(activeBomb),
        timeSec: impact.timeSec,
        showImpactDiamond: !activeBomb,
        pillarImpact: flow.state === 'ATTACK_TARGET' ? impact.pillarImpact : undefined,
        showInFlightLabel: Boolean(activeBomb && (flow.state === 'ATTACK_TARGET' || impact.onTarget)),
      };
    }
  }

  if (approachingBridge && secondary.length > 0) {
    const trainIdx = secondary.findIndex((m) => m.kind === 'train');
    if (trainIdx >= 0) {
      const m = secondary[trainIdx]!;
      const nearTarget = Boolean(target?.onScreen && Math.hypot(m.x - target.x, m.y - target.y) <= 90);
      const nearBomb = Boolean(bombSight?.onScreen && Math.hypot(m.x - bombSight.x, m.y - bombSight.y) <= 90);
      if (nearTarget || nearBomb) secondary.splice(trainIdx, 1);
    }
  }

  if (target && !(state.mission.touchAssist && usesCompactPiaveApproachLabel(target, width))) {
    const touch = state.mission.touchAssist;
    const hiddenTouchSight = touch && bombSight?.showImpactDiamond && !bombSight.onScreen;
    const liveTouchPiavePlacement = touch && target.onScreen;
    target.labelHidden = Boolean(
      (bombSight && !bombSight.released && !hiddenTouchSight && shouldSuppressTargetLabel(target, bombSight)) ||
      (touch && !liveTouchPiavePlacement && targetLabelOverlapsTouchControls(target, width, height)),
    );
  }

  const flakWarning = !reconActive && isFlakWarningActive(combat, player);

  const stall = !player.isOnGround && !player.isDead && player.speed < FLIGHT_CONFIG.liftFullSpeed - 6;
  const danger = flakWarning || stall || state.mission.outOfBounds || player.isDead;
  const pullUpActive = !returning && !player.isDead && !reconActive && combat.pullUpWarningActive;
  const releaseReady = bombReleaseReady(bombSight);
  let bombImpactOutcome: 'miss' | 'partial' | 'secondary' | null = null;
  if (combat.lastBombImpact) {
    combat.lastBombImpact.hudPhase ??= flow.state;
    const ageSec = combat.timeSec - combat.lastBombImpact.timeSec;
    const interrupted =
      returning ||
      player.isDead ||
      reconActive ||
      bridgeDown ||
      Boolean(activeBomb) ||
      ord < 3 ||
      ord > 5 ||
      danger ||
      pullUpActive ||
      releaseReady ||
      aimLock !== null ||
      combat.lastBombImpact.hudPhase !== flow.state ||
      ageSec < 0 ||
      ageSec > BOMB_IMPACT_NOTICE_SEC;
    if (interrupted) {
      combat.lastBombImpact = null;
    } else if (isNonLethalBombImpact(combat.lastBombImpact.outcome)) {
      bombImpactOutcome = combat.lastBombImpact.outcome as 'miss' | 'partial' | 'secondary';
    }
  }
  const gunRecoveryActive =
    !returning &&
    !player.isDead &&
    !reconActive &&
    !bridgeDown &&
    !activeBomb &&
    !danger &&
    !pullUpActive &&
    ord >= 3 &&
    ord <= 5 &&
    combat.bombsRemaining === 0 &&
    !combat.gunRecoveryDismissed &&
    !bombImpactOutcome &&
    !state.mission.paused &&
    !player.isOnGround &&
    inspectOrdnance(combat, player, state.mission.touchAssist, false).winnable;

  let tip: { id: string; text: string } | null = null;
  let criticalTip = false;
  if (pullUpActive) {
    tip = { id: 'piavePullUp', text: 'Puxe para cima' };
    criticalTip = true;
  } else if (!danger && !releaseReady) {
    if (bombImpactOutcome === 'miss') {
      tip = { id: 'piaveBombResult', text: 'Bomba fora do alvo' };
    } else if (bombImpactOutcome === 'partial') {
      tip = { id: 'piaveBombResult', text: 'Pilar danificado' };
    } else if (bombImpactOutcome === 'secondary') {
      tip = { id: 'piaveBombResult', text: 'Nenhum pilar atingido' };
    } else if (gunRecoveryActive) {
      tip = { id: 'piaveGunRecovery', text: 'Use as metralhadoras' };
      combat.gunRecoveryVisibleSec += extras?.realDtSec ?? 0;
      if (combat.gunRecoveryVisibleSec >= GUN_RECOVERY_NOTICE_SEC) combat.gunRecoveryDismissed = true;
    } else {
      tip = extras?.tip ?? null;
    }
  }

  const urgentLanding = returning && runwayReturn.phase === 'go_around';
  const radio = !reconActive && flow.radio && !flow.radio.waitSec && (!urgentLanding || flow.radio.id !== 'return_to_base')
    ? {
        speaker: flow.radio.speaker,
        text: flow.radio.text,
        remainingSec: Math.max(0, flow.radio.remainingSec),
        durationSec: flow.radio.durationSec,
      }
    : null;

  const pilotLostData: HudPilotLost | null =
    flow.pilotLost && flow.pilotLost.remainingSec > 0 && !reconActive
      ? {
          name: flow.pilotLost.name,
          text: `PILOTO PERDIDO — ${flow.pilotLost.name}`,
          seq: flow.pilotLost.seq,
        }
      : null;
  const banner = pilotLostData
    ? { title: 'PILOTO PERDIDO', text: pilotLostData.name, seq: 100000 + pilotLostData.seq }
    : flow.banner && flow.banner.remainingSec > 0 && !reconActive &&
      (flow.banner.title === 'MISSÃO CUMPRIDA' || flow.banner.title === 'FORA DA ÁREA')
      ? { title: flow.banner.title, text: flow.banner.text, seq: flow.banner.seq }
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
    task,
    pauseInstruction: returning
      ? 'Alinhe com a pista e nivele as asas. Ao tocar, leve a manete ao mínimo. Se precisar, arremeta com potência máxima.'
      : undefined,
    objectives,
    primaryObjectives,
    secondaryGroups,
    secondaryReveals,
    pilotsRemaining: state.mission.pilotsRemaining,
    pilotsTotal: WORLD_CONFIG.mission.totalPilots,
    deathsAtCheckpoint: state.mission.deathsAtCheckpoint,
    maxDeathsAtCheckpoint: state.mission.maxDeathsAtCheckpoint,
    outOfBounds: state.mission.outOfBounds,
    outOfBoundsCountdownSec: state.mission.outOfBoundsCountdownSec,
    returnHeadingDeg: state.mission.returnHeadingDeg,
    pilotLost: pilotLostData,
    target,
    flakMarkers,
    aimLock,
    gunMode,
    gunSight,
    spotter,
    waypoint,
    secondary,
    tip,
    criticalTip,
    bombSight,
    flakWarning,
    hitMarker: combat.hitMarkerSec > 0 && !player.isDead && !reconActive,
    stall,
    dead: player.isDead,
    respawnSec: Math.max(0, respawnSec),
    banner,
    checkpointNotice: flow.banner?.title === 'Checkpoint' ? flow.banner.seq : undefined,
    muted,
  };
}
