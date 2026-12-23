// @vitest-environment happy-dom
import { MathUtils, PerspectiveCamera } from 'three';
import { expect, it } from 'vitest';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { createRng } from '../src/core/rng.ts';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { createSuffolkCombatState, stepSuffolkCombat } from '../src/mission/suffolkCombat.ts';
import { createSuffolkFlowState } from '../src/mission/suffolkFlow.ts';
import { TouchControls } from '../src/platform/touchControls.ts';
import { HudShell } from '../src/ui/hud.ts';
import { buildSuffolkHudOverlay } from '../src/ui/suffolkHud.ts';

it('highlights Suffolk FOGO only while a live panel closes the lead circle', () => {
  const width = 844;
  const height = 390;
  const state = createInitialGameState();
  state.mission.screen = 'mission';
  state.mission.touchAssist = true;
  const player = state.player;
  player.isOnGround = false;
  const combat = createSuffolkCombatState();
  const panel = combat.panels[2]!;
  player.pos = { x: panel.pos.x, y: 100, z: panel.pos.z - 420 };
  player.rotationDeg.x = MathUtils.radToDeg(Math.atan2(panel.pos.y - player.pos.y, 420));
  const flow = createSuffolkFlowState();
  flow.phase = 'GUNNERY';
  const rng = createRng(12);
  const camera = new PerspectiveCamera(50, width / height, 0.1, 12000);
  camera.position.set(player.pos.x, player.pos.y, player.pos.z);
  camera.lookAt(panel.pos.x, panel.pos.y, panel.pos.z);
  camera.updateMatrixWorld();
  const hudRoot = document.createElement('div');
  const touchRoot = document.createElement('div');
  document.body.append(hudRoot, touchRoot);
  const hud = new HudShell(hudRoot);
  const touch = new TouchControls(touchRoot, {
    base: { sample: createFlightInput },
    getThrottle: () => player.throttle,
  });
  touch.setVisible(true);

  try {
    const fire = touchRoot.querySelector('.touch-btn--fire')!;
    const aimCue = hudRoot.querySelector('.hud-gun-sight')!;
    for (const [heading, locked] of [[90, false], [180, true], [270, false]] as const) {
      player.rotationDeg.y = heading;
      stepSuffolkCombat(state, combat, createFlightInput(), FIXED_DT, rng);
      const overlay = buildSuffolkHudOverlay(state, combat, flow, camera, width, height, 0, false, {
        mode: 'touch',
      });
      expect(overlay.aimLock?.id ?? null).toBe(locked ? `panel:${panel.id}` : null);
      hud.update(buildWorldRenderState(state, 1), overlay);
      touch.setHudLockHighlights(overlay);
      expect(aimCue.classList.contains('is-visible')).toBe(locked);
      expect(fire.classList.contains('is-locked')).toBe(locked);
      expect(aimCue.classList.contains('is-aligned')).toBe(locked);
      if (locked) expect(aimCue.textContent).toBe('ALVO');
    }
    expect(player.ammo).toBe(player.maxAmmo);
  } finally {
    touch.setVisible(false);
    touch.dispose();
    hudRoot.remove();
    touchRoot.remove();
  }
});
