import { describe, expect, it } from 'vitest';
import {
  MicroTipsController,
  RECON_DURATION_SEC,
  RECON_TIME_SCALE,
  SpotterReconController,
  TIPS_STORAGE_KEY,
  TIP_MAX_DURATION_SEC,
  type MicroTipContext,
  type TipStorageLike,
} from '../src/core/spotterGuidance.ts';

function memoryStorage(initial: Record<string, string> = {}): TipStorageLike & {
  map: Map<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function baseTipCtx(overrides: Partial<MicroTipContext> = {}): MicroTipContext {
  return {
    missionState: 'TAKEOFF',
    isOnGround: true,
    altitudeAgl: 0,
    speed: 0,
    aimLocked: false,
    bombOnTarget: false,
    roundsFired: 0,
    bombsDropped: 0,
    isTouch: false,
    suppressed: false,
    ...overrides,
  };
}

describe('SpotterReconController (Olho do Ala)', () => {
  it('blends in over 0.35 s, holds full overview, slows sim to 0.15x, and blends out at 2.5 s', () => {
    const recon = new SpotterReconController();
    expect(recon.isActive()).toBe(false);
    expect(recon.getBlendAlpha()).toBe(0);
    expect(recon.getEffectiveTimeScale(1)).toBe(1);

    expect(recon.trigger()).toBe(true);
    expect(recon.isActive()).toBe(true);
    expect(recon.getEffectiveTimeScale(1)).toBe(RECON_TIME_SCALE);

    // Mid blend-in (~0.175 s)
    recon.step(0.0875);
    recon.step(0.0875);
    expect(recon.getBlendAlpha()).toBeCloseTo(0.5, 2);

    // Hold plateau (~1.0 s)
    for (let i = 0; i < 10; i += 1) recon.step(0.1);
    expect(recon.getBlendAlpha()).toBe(1);
    expect(recon.getProgress()).toBeGreaterThan(0.4);

    // Mid blend-out (~2.325 s)
    for (let i = 0; i < 11; i += 1) recon.step(0.1);
    recon.step(0.05);
    expect(recon.getBlendAlpha()).toBeGreaterThan(0);
    expect(recon.getBlendAlpha()).toBeLessThan(1);

    // Completes cleanly at 2.5 s
    for (let i = 0; i < 5; i += 1) recon.step(0.1);
    expect(recon.isActive()).toBe(false);
    expect(recon.getBlendAlpha()).toBe(0);
    expect(recon.getEffectiveTimeScale(1)).toBe(1);
    expect(recon.getProgress()).toBe(1);
  });

  it('triggers only once per run unless forced or reset, and supports instant skip', () => {
    const recon = new SpotterReconController();
    expect(recon.trigger()).toBe(true);
    recon.skip();
    expect(recon.isActive()).toBe(false);
    expect(recon.getBlendAlpha()).toBe(0);
    expect(recon.hasSeenThisRun()).toBe(true);

    // Natural re-trigger ignored on retries within same run
    expect(recon.trigger(false)).toBe(false);
    // Forced QA trigger still works
    expect(recon.trigger(true)).toBe(true);
    recon.skip();

    // New run resets seen flag
    recon.resetForNewRun();
    expect(recon.hasSeenThisRun()).toBe(false);
    expect(recon.trigger(false)).toBe(true);
    expect(recon.durationSec).toBe(RECON_DURATION_SEC);
  });
});

describe('MicroTipsController', () => {
  it('shows mobile/desktop takeoff tip, dismisses on lift-off, and persists seen tips', () => {
    const store = memoryStorage();
    const tips = new MicroTipsController(store);

    const mobileTip = tips.update(baseTipCtx({ isTouch: true }), 0.016);
    expect(mobileTip).toEqual({ id: 'takeoff', text: 'DESLIZE MANETE E PUXE VOAR' });

    const desktopTip = tips.update(baseTipCtx({ isTouch: false }), 0.016);
    expect(desktopTip).toEqual({ id: 'takeoff', text: 'SHIFT ACELERA · S SOBE' });

    // Lift-off immediately dismisses takeoff tip and saves to storage
    const afterLift = tips.update(baseTipCtx({ isOnGround: false, altitudeAgl: 8 }), 0.016);
    expect(afterLift).toBeNull();
    expect(tips.hasSeen('takeoff')).toBe(true);
    expect(JSON.parse(store.map.get(TIPS_STORAGE_KEY) ?? '[]')).toContain('takeoff');

    // Fresh controller reading storage never repeats takeoff tip
    const tips2 = new MicroTipsController(store);
    expect(tips2.update(baseTipCtx(), 0.016)).toBeNull();
  });

  it('triggers flakLock and bombLock tips and dismisses on action or 5.5 s timeout', () => {
    const store = memoryStorage({ [TIPS_STORAGE_KEY]: JSON.stringify(['takeoff']) });
    const tips = new MicroTipsController(store);

    const flakTip = tips.update(
      baseTipCtx({
        missionState: 'SUPPRESS_DEFENSES',
        isOnGround: false,
        altitudeAgl: 80,
        aimLocked: true,
        isTouch: true,
        roundsFired: 0,
      }),
      0.016,
    );
    expect(flakTip).toEqual({ id: 'flakLock', text: 'ALVO NO CONE · SEGURE FOGO' });

    // Firing dismisses flakLock immediately
    expect(
      tips.update(
        baseTipCtx({
          missionState: 'SUPPRESS_DEFENSES',
          isOnGround: false,
          altitudeAgl: 80,
          aimLocked: true,
          roundsFired: 8,
        }),
        0.016,
      ),
    ).toBeNull();
    expect(tips.hasSeen('flakLock')).toBe(true);

    // Bomb lock tip shows and auto-expires after 5.5 s
    const bombTip = tips.update(
      baseTipCtx({
        missionState: 'ATTACK_TARGET',
        isOnGround: false,
        altitudeAgl: 90,
        bombOnTarget: true,
        isTouch: true,
      }),
      0.016,
    );
    expect(bombTip).toEqual({ id: 'bombLock', text: 'PILAR · TOQUE BOMBA' });

    let latest = bombTip;
    for (let i = 0; i < Math.ceil(TIP_MAX_DURATION_SEC / 0.1) + 1; i += 1) {
      latest = tips.update(
        baseTipCtx({
          missionState: 'ATTACK_TARGET',
          isOnGround: false,
          altitudeAgl: 90,
          bombOnTarget: true,
          isTouch: true,
        }),
        0.1,
      );
    }
    expect(latest).toBeNull();
    expect(tips.hasSeen('bombLock')).toBe(true);
  });

  it('clears the pillar release tip on lost aim and restores it when aim returns', () => {
    const tips = new MicroTipsController(memoryStorage());
    const ctx = baseTipCtx({ missionState: 'ATTACK_TARGET', isOnGround: false, bombOnTarget: true, isTouch: true });
    const tip = { id: 'bombLock', text: 'PILAR · TOQUE BOMBA' };
    expect(tips.update(ctx, 0.016)).toEqual(tip);
    expect(tips.update({ ...ctx, bombOnTarget: false }, 0.016)).toBeNull();
    expect(tips.hasSeen('bombLock')).toBe(false);
    expect(tips.update(ctx, 0.016)).toEqual(tip);
    expect(tips.update({ ...ctx, bombOnTarget: false, bombsDropped: 1 }, 0.016)).toBeNull();
    expect(tips.hasSeen('bombLock')).toBe(true);
  });

  it('pauses lessons, drops displaced advice, and carries seen tips across chapters', () => {
    const store = memoryStorage();
    const tips = new MicroTipsController(store);
    const gun = baseTipCtx({
      missionState: 'PROLOGUE_SUPPRESS_FLAK', isOnGround: false, aimLocked: true,
    });
    expect(tips.update(gun, 0.1)?.id).toBe('flakLock');
    for (let i = 0; i < Math.ceil(TIP_MAX_DURATION_SEC / 0.1) + 1; i += 1) {
      expect(tips.update({ ...gun, paused: true }, 0.1)).toBeNull();
    }
    expect(tips.update({ ...gun, inputMode: 'gamepad', controllerBrand: 'playstation' }, 0.1)?.text)
      .toContain('✕');
    expect(tips.update({ ...gun, suppressed: true }, 0.1)).toBeNull();
    const veteran = new MicroTipsController(store);
    expect(veteran.update({ ...gun, missionState: 'TARGET_RUN' }, 0.1)).toBeNull();

    const lesson = { id: 'suffolkWaypoints', text: 'Alinhe com o portão' } as const;
    const exercise = baseTipCtx({ missionState: 'SUFFOLK_WAYPOINTS', lesson, isOnGround: false });
    expect(veteran.update(exercise, 0.1)).toEqual(lesson);
    expect(veteran.update({ ...exercise, missionState: 'SUFFOLK_GUNNERY', lesson: null }, 0.1)).toBeNull();
    expect(veteran.update(exercise, 0.1)).toBeNull();
  });

  it('handles corrupt storage gracefully and suppresses during recon/pause', () => {
    const badStore = memoryStorage({ [TIPS_STORAGE_KEY]: '{not-json' });
    const tips = new MicroTipsController(badStore);
    expect(tips.update(baseTipCtx({ suppressed: true }), 0.016)).toBeNull();
    expect(tips.update(baseTipCtx({ suppressed: false }), 0.016)?.id).toBe('takeoff');
  });
});
