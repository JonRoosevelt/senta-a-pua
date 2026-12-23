// @vitest-environment happy-dom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bombReleaseState, predictBallisticImpact } from '../src/combat/weapons.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createRng } from '../src/core/rng.ts';
import { buildWorldRenderState, createInitialGameState, type GameState } from '../src/core/state.ts';
import {
  createSuffolkCombatState,
  damageSuffolkPanel,
  stepSuffolkCombat,
  suffolkGroundHeight,
} from '../src/mission/suffolkCombat.ts';
import { SUFFOLK_CONFIG, SUFFOLK_RADIO_LINES } from '../src/mission/suffolkConfig.ts';
import { createSuffolkFlowState, playSuffolkRadio, showSuffolkBanner } from '../src/mission/suffolkFlow.ts';
import { getSuffolkHint, buildSuffolkHudOverlay } from '../src/ui/suffolkHud.ts';
import { bombReleaseReady, bombSightLabelText } from '../src/ui/hudData.ts';
import { HudShell } from '../src/ui/hud.ts';

function placePlayer(state: GameState, x: number, y: number, z: number, yaw = 180): void {
  const p = state.player;
  p.pos.x = x;
  p.pos.y = y;
  p.pos.z = z;
  p.prevPos.x = x;
  p.prevPos.y = y;
  p.prevPos.z = z;
  p.altitudeY = y;
  p.altitudeAgl = Math.max(0, y - 1.5 - suffolkGroundHeight(x, z));
  p.rotationDeg.x = 0;
  p.rotationDeg.y = yaw;
  p.rotationDeg.z = 0;
  p.isOnGround = false;
  p.takeoffMode = false;
  p.crashGraceTimer = 5;
  p.speed = 62;
  p.throttle = 0.82;
  const yawRad = (yaw * Math.PI) / 180;
  p.velocity.x = -Math.sin(yawRad) * 62;
  p.velocity.y = 0;
  p.velocity.z = -Math.cos(yawRad) * 62;
}

describe('Suffolk combat systems (guns, bullseye bomb)', () => {
  it('.50 cal aim-locked volley destroys a gunnery panel and emits panel_destroyed', () => {
    const state = createInitialGameState();
    const combat = createSuffolkCombatState();
    const rng = createRng(12);
    expect(combat.panels).toHaveLength(6);
    const panel = combat.panels[0]!;
    expect(panel.health).toBe(SUFFOLK_CONFIG.gunneryPanelHealth);
    for (let i = 0; i < 120 && !panel.destroyed; i += 1) {
      placePlayer(state, panel.pos.x, 20, panel.pos.z - 250);
      state.player.rotationDeg.x = THREE.MathUtils.radToDeg(Math.atan2(panel.pos.y - state.player.pos.y, 250));
      state.player.ammo = state.player.maxAmmo;
      stepSuffolkCombat(state, combat, { fire: true, bomb: false }, FIXED_DT, rng);
    }
    expect(panel.destroyed).toBe(true);
    expect(combat.stats.roundsHit).toBeGreaterThanOrEqual(3);
    expect(combat.events.some((e) => e.type === 'panel_destroyed' && e.id === panel.id)).toBe(true);
    expect(combat.events.some((e) => e.type === 'explosion' && e.kind === 'truck')).toBe(true);
  });

  it('recommends only a current Suffolk circle solution and clears guidance on release', () => {
    const state = createInitialGameState();
    const combat = createSuffolkCombatState();
    const rng = createRng(3);
    const bx = SUFFOLK_CONFIG.bullseye.x;
    const bz = SUFFOLK_CONFIG.bullseye.z;
    let releaseZ = bz - 300;
    for (let iter = 0; iter < 8; iter += 1) {
      placePlayer(state, bx, 140, releaseZ);
      const rel = bombReleaseState(state.player);
      const impact = predictBallisticImpact(rel.pos, rel.vel, SUFFOLK_CONFIG.groundY, 20);
      releaseZ += bz - impact.pos.z;
    }
    placePlayer(state, bx, 140, releaseZ);
    const flow = createSuffolkFlowState();
    const camera = new THREE.PerspectiveCamera();
    const build = () => buildSuffolkHudOverlay(state, combat, flow, camera, 844, 390, 0, false, {
      mode: 'gamepad', brand: 'playstation',
    });
    flow.phase = 'GUNNERY';
    expect(build().bombSight).toBeNull();
    flow.phase = 'DIVE_BOMB';
    expect(build().task).toEqual({ label: 'Acertar o círculo', detail: '0/1' });
    expect(bombSightLabelText(build().bombSight!)).toBe('CÍRCULO · PRESSIONE ○');
    placePlayer(state, bx + SUFFOLK_CONFIG.bullseyeQualifyRadius * 2, 140, releaseZ);
    expect(bombReleaseReady(build().bombSight)).toBe(false);
    placePlayer(state, bx, 140, releaseZ);
    expect(bombReleaseReady(build().bombSight)).toBe(true);

    stepSuffolkCombat(state, combat, { fire: false, bomb: true }, FIXED_DT, rng);
    expect(combat.bombsRemaining).toBe(1);
    expect(combat.stats.bombsDropped).toBe(1);
    expect(bombReleaseReady(build().bombSight)).toBe(false);
    expect(build().tip?.text).toBe('Puxe para cima');
    for (let i = 0; i < Math.round(10 / FIXED_DT); i += 1) {
      placePlayer(state, bx, 140, releaseZ);
      stepSuffolkCombat(state, combat, { fire: false, bomb: false }, FIXED_DT, rng);
      if (combat.lastBullseyeImpact) break;
    }
    const impact = combat.lastBullseyeImpact!;
    expect(impact.withinOuter).toBe(true);
    expect(impact.withinInner).toBe(true);
    expect(impact.direct).toBe(true);
    expect(impact.distance).toBeLessThanOrEqual(SUFFOLK_CONFIG.bullseyeDirectRadius);
    expect(combat.events.some((e) => e.type === 'bullseye_impact' && e.impact === impact)).toBe(true);
    expect(combat.stats.bullseyeHits).toBe(1);
    flow.bombDrop = { impact, qualified: true, recovered: false };
    expect(build().bombSight).toBeNull();
    expect(build().tip?.text).toBe('Puxe para cima');
    expect(build().task).toEqual({ label: 'Recuperar altitude', detail: '' });
    flow.bombDrop.recovered = true;
    flow.phase = 'CLEARANCE';
    expect(build().task).toEqual({ label: 'Passar pelo portão de liberação', detail: '' });
  });

  it('bomb blast damage also destroys gunnery panels near the impact', () => {
    const combat = createSuffolkCombatState();
    const panel = combat.panels[2]!;
    damageSuffolkPanel(combat, panel, SUFFOLK_CONFIG.gunneryPanelHealth);
    expect(panel.destroyed).toBe(true);
    expect(combat.panels.filter((p) => !p.destroyed)).toHaveLength(5);
  });
});

describe('Suffolk tutorial HUD helpers', () => {
  it('adapts control hints per phase and input mode (keyboard, gamepad, touch)', () => {
    expect(getSuffolkHint('TAKEOFF', 'keyboard')).toContain('Shift/F');
    expect(getSuffolkHint('TAKEOFF', 'keyboard')).toContain('S/W');
    expect(getSuffolkHint('TAKEOFF', 'touch')).toContain('MANETE');
    expect(getSuffolkHint('TAKEOFF', 'touch')).toContain('VOAR');
    expect(getSuffolkHint('TAKEOFF', 'gamepad', 'playstation')).toContain('R2/L2');
    expect(getSuffolkHint('TAKEOFF', 'gamepad', 'xbox')).toContain('RT/LT');
    expect(getSuffolkHint('GUNNERY', 'keyboard')).toContain('Espaço');
    expect(getSuffolkHint('GUNNERY', 'touch')).toContain('FOGO');
    expect(getSuffolkHint('DIVE_BOMB', 'keyboard')).toBe('Ponha o losango no círculo');
    expect(getSuffolkHint('WAYPOINTS', 'keyboard')).toBe('Alinhe com o portão');
    expect(getSuffolkHint('CLEARANCE', 'keyboard')).toBe('Alinhe com o portão de liberação');
    expect(getSuffolkHint('DEBRIEF', 'keyboard')).toBe('');
    for (const phase of ['TAKEOFF', 'WAYPOINTS', 'GUNNERY', 'CLEARANCE'] as const) {
      expect(getSuffolkHint(phase, 'keyboard')).not.toContain('Esc');
    }
  });

  it('builds a tutorial HUD overlay with objectives, radio, tip, waypoint and bomb sight', () => {
    const state = createInitialGameState();
    const combat = createSuffolkCombatState();
    const flow = createSuffolkFlowState();
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 6000);
    state.mission.state = 'SUFFOLK_WAYPOINTS';
    state.mission.stateLabel = 'Portões Costeiros';
    flow.phase = 'WAYPOINTS';
    flow.nextRingIndex = 1;
    playSuffolkRadio(flow, SUFFOLK_RADIO_LINES.suf_rings);
    showSuffolkBanner(flow, 'OBJETIVO', 'Atravesse os 4 portões costeiros');
    placePlayer(state, 0, 120, 700);
    camera.position.set(0, 122, 690);
    camera.lookAt(SUFFOLK_LAYOUT_RING1());
    camera.updateMatrixWorld();

    const overlay = buildSuffolkHudOverlay(
      state,
      combat,
      flow,
      camera,
      1280,
      720,
      0,
      false,
      { mode: 'keyboard' },
    );
    expect(overlay.state).toBe('SUFFOLK_WAYPOINTS');
    expect(overlay.primaryObjectives.map((o) => o.id)).toEqual([
      'suffolk_takeoff',
      'suffolk_rings',
      'suffolk_gunnery',
      'suffolk_bomb',
      'suffolk_clearance',
      'suffolk_landing',
    ]);
    expect(overlay.primaryObjectives[0]!.done).toBe(true);
    expect(overlay.primaryObjectives[1]!.detail).toBe('1/4');
    expect(overlay.primaryObjectives[2]!.label).toBe('Destruir alvos na faixa de tiro');
    expect(overlay.primaryObjectives[2]!.detail).toBe('0/6 (mín. 3)');
    expect(overlay.primaryObjectives[3]!.done).toBe(false);
    expect(overlay.radio?.text).toBe(SUFFOLK_RADIO_LINES.suf_rings.text);
    expect(overlay.banner).toBeNull();
    expect(overlay.lesson?.text).toBe(getSuffolkHint('WAYPOINTS', 'keyboard'));
    expect(overlay.waypoint?.label).toBe('PORTÃO 2');
    // Bomb sight only appears during the bombing pass (no ghost IMPACTO label during WAYPOINTS).
    expect(overlay.bombSight).toBeNull();
    expect(overlay.primaryObjectives[3]!.detail).toBe('0/1');
    expect(overlay.task).toEqual({ label: 'Passar pelos portões', detail: '1/4' });
    expect(overlay.maxBombs).toBe(2);

    // DIVE_BOMB with a bomb over the bullseye marks the bomb sight on target.
    flow.phase = 'DIVE_BOMB';
    state.mission.stateLabel = 'Bombardeio';
    flow.nextRingIndex = 4;
    const bx = SUFFOLK_CONFIG.bullseye.x;
    const bz = SUFFOLK_CONFIG.bullseye.z;
    placePlayer(state, bx, 140, bz - 300);
    // Aim release point so the predicted impact is the bullseye center.
    let releaseZ = bz - 300;
    for (let iter = 0; iter < 8; iter += 1) {
      placePlayer(state, bx, 140, releaseZ);
      const rel = bombReleaseState(state.player);
      const impact = predictBallisticImpact(rel.pos, rel.vel, SUFFOLK_CONFIG.groundY, 20, suffolkGroundHeight);
      releaseZ += bz - impact.pos.z;
    }
    placePlayer(state, bx, 140, releaseZ);
    camera.position.set(bx, 142, releaseZ - 10);
    camera.lookAt(bx, 0, bz);
    camera.updateMatrixWorld();
    const diveOverlay = buildSuffolkHudOverlay(state, combat, flow, camera, 1280, 720, 0, false, {
      mode: 'touch',
    });
    expect(diveOverlay.bombSight?.onTarget).toBe(true);
    expect(diveOverlay.waypoint?.label).toBe('CÍRCULO DE BOMBARDEIO');
    expect(diveOverlay.tip).toBeNull();
    expect(diveOverlay.lesson).toBeNull();
    const root = document.createElement('div');
    const hud = new HudShell(root);
    hud.update(buildWorldRenderState(state, 1), diveOverlay);
    expect(root.querySelector('.hud-bombsight.is-visible.is-on-target .hud-bombsight-label')?.textContent)
      .toBe('CÍRCULO · TOQUE BOMBA');
    expect(diveOverlay.objectives[1]!.done).toBe(true);
  });
});

function SUFFOLK_LAYOUT_RING1(): THREE.Vector3 {
  const ring = SUFFOLK_CONFIG.navRings[1]!;
  return new THREE.Vector3(ring.x, ring.y, ring.z);
}
