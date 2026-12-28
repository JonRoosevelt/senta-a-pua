// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

const startLab = vi.hoisted(() => vi.fn());
vi.mock('../src/debug/lab.ts', () => ({ startLab }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  startLab.mockClear();
  history.replaceState(null, '', '/');
});

it.each(['?gym=lab', '?debug=1&gym=lab'])('opens the local lab before campaign startup for %s', async (query) => {
  history.replaceState(null, '', '/' + query);
  await import('../src/main.ts');
  await vi.dynamicImportSettled();
  expect(startLab).toHaveBeenCalledOnce();
});

it.each([
  ['qa', '?gym=lab', false],
  ['qa', '?debug=1&gym=lab', true],
  ['production', '?debug=1&gym=lab', false],
])('keeps the debug gate isolated in %s for %s', async (mode, query, enabled) => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('MODE', mode);
  vi.stubEnv('VITE_QA', '1');
  history.replaceState(null, '', '/' + query);
  expect((await import('../src/debug/gate.ts')).DEBUG_GATE).toBe(enabled);
});

it.each([
  ['qa', '1', '/?debug=1&gym=lab'],
  ['qa', '0', null],
  ['production', '1', null],
])('gates the Admin shortcut independently of game debug in %s with QA=%s', async (mode, qa, url) => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('MODE', mode);
  vi.stubEnv('VITE_QA', qa);
  history.replaceState(null, '', '/admin?admin=1&preview=1');
  const gate = await import('../src/debug/gate.ts');
  expect(gate.DEBUG_GATE).toBe(false);
  expect(gate.LAB_URL).toBe(url);
});

it('opens the lab from the QA Admin link without booting the game', async () => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('MODE', 'qa');
  vi.stubEnv('VITE_QA', '1');
  history.replaceState(null, '', '/admin');
  const { LAB_URL } = await import('../src/debug/gate.ts');
  history.replaceState(null, '', LAB_URL);
  vi.resetModules();
  await import('../src/main.ts');
  await vi.dynamicImportSettled();
  expect(startLab).toHaveBeenCalledOnce();
});

it('offers the Gym when local Vite cannot answer tuning auth', async () => {
  const fetchAuth = vi.spyOn(window, 'fetch').mockRejectedValue(new Error('offline'));
  try {
    history.replaceState(null, '', '/admin');
    const { createLiveTuningController, registerLiveTuningController } =
      await import('../src/tuning/liveTuningController.ts');
    registerLiveTuningController(createLiveTuningController(() => {}));
    const { mountAdminTuning } = await import('../src/ui/adminTuning.ts');
    mountAdminTuning();
    await vi.waitFor(() => expect(document.querySelector('.sap-admin-card a')?.getAttribute('href')).toBe('/?gym=lab'));
    expect(document.querySelector('.sap-admin-drawer')).toBeNull();
    expect(fetchAuth).toHaveBeenCalledOnce();
  } finally {
    fetchAuth.mockRestore();
    document.body.replaceChildren();
  }
});

it.each([
  ['development', '?gym=lab&exercise=suzzara', true],
  ['development', '?gym=1&exercise=suzzara', false],
  ['development', '?gym=lab', false],
  ['qa', '?gym=lab&exercise=suzzara', false],
  ['qa', '?debug=1&gym=lab&exercise=suzzara', true],
  ['production', '?debug=1&gym=lab&exercise=suzzara&preview=1', false],
])('gates the chapter exercises independently in %s for %s', async (mode, query, enabled) => {
  vi.stubEnv('DEV', mode === 'development');
  vi.stubEnv('MODE', mode);
  vi.stubEnv('VITE_QA', '1');
  history.replaceState(null, '', '/' + query);
  const gate = await import('../src/debug/gate.ts');
  expect(gate.SUZZARA_GYM).toBe(enabled);
  expect(gate.SUFFOLK_GYM).toBe(false);
  expect(gate.PIAVE_GYM).toBe(false);
  history.replaceState(null, '', '/' + query.replace('suzzara', 'suffolk'));
  vi.resetModules();
  const suffolk = await import('../src/debug/gate.ts');
  expect(suffolk.SUFFOLK_GYM).toBe(enabled);
  expect(suffolk.SUZZARA_GYM).toBe(false);
  expect(suffolk.PIAVE_GYM).toBe(false);
  history.replaceState(null, '', '/' + query.replace('suzzara', 'piave'));
  vi.resetModules();
  const piave = await import('../src/debug/gate.ts');
  expect(piave.PIAVE_GYM).toBe(enabled);
  expect(piave.SUZZARA_GYM).toBe(false);
  expect(piave.SUFFOLK_GYM).toBe(false);
  if (enabled) expect(gate.LAB_ACTIVE).toBe(true);
});
