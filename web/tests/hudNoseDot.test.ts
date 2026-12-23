// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { buildWorldRenderState, createInitialGameState } from '../src/core/state.ts';
import { HudShell } from '../src/ui/hud.ts';

it('anchors the nose dot to the reticle while pitch moves the ladder', () => {
  const root = document.createElement('div');
  const hud = new HudShell(root);
  const state = createInitialGameState();
  state.player.rotationDeg.x = -7;
  state.player.rotationDeg.z = 24;
  hud.update(buildWorldRenderState(state, 1));

  expect(root.querySelector<HTMLElement>('.hud-pitch-container')?.style.transform)
    .toBe('translate3d(0, -16.8px, 0)');
  expect(root.querySelector('.hud-reticle > .hud-horizon-pip')).not.toBeNull();
});
