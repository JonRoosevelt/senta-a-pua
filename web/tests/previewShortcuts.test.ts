// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';
import { MemoryStorage } from '../src/save/storage.ts';
import { AppScreens, type ScreenCallbacks } from '../src/ui/screens.ts';

vi.mock('../src/debug/gate.ts', () => ({ LAB_PREVIEW: true, LAB_URL: '/?gym=lab', DEBUG_GATE: false }));

it('adds only Gym to the private menu and leaves the campaign untouched', () => {
  const storage = new MemoryStorage();
  const session = createMissionSession(createInitialGameState(), { storage, previewMissions: true });
  session.bootToMenu();
  session.newCampaign();
  session.launchMission();
  session.returnToMenu();
  const before = storage.dump();
  expect(Object.keys(before)).not.toHaveLength(0);
  const root = document.createElement('div');
  document.body.append(root);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const screens = new AppScreens(root, {} as ScreenCallbacks);
  screens.sync(session.state, null, false);
  const actions = Array.from(root.querySelectorAll<HTMLElement>('.menu-actions button, .menu-card a'));
  expect(actions.map(el => el.dataset.action)).toEqual([
    'continue', 'new-game', 'open-missions', 'open-settings', 'quit', 'preview-gym',
  ]);
  actions.at(-1)!.click();
  expect(open).toHaveBeenCalledWith('/?gym=lab', '_blank', 'noopener');
  expect(session.state.mission.screen).toBe('menu');
  expect(storage.dump()).toEqual(before);
  open.mockRestore();
});
