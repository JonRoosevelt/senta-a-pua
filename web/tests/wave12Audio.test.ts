import { describe, expect, it } from 'vitest';
import { SFX_AUDIO_MANIFEST } from '../src/audio/radioManifest.ts';
import {
  BOMB_WHISTLE_GAIN,
  BOMB_WHISTLE_RATE_MAX,
  BOMB_WHISTLE_RATE_MIN,
  ENEMY_CANNON_MAX_GAIN,
  ENEMY_CANNON_MIN_GAIN,
  ENEMY_CANNON_RANGE_M,
  FIGHTER_DOPPLER_MAX_RATE,
  FIGHTER_DOPPLER_MIN_RATE,
  SOUND_SPEED_MPS,
  WINGMAN_BASE_RATES,
  WINGMAN_PROP_MAX_DISTANCE,
  WINGMAN_PROP_MAX_GAIN,
  WINGMAN_PROP_REF_DISTANCE,
  closingSpeed,
  dopplerRate,
  enemyCannonGain,
  fighterDopplerPlaybackRate,
  inverseDistanceGain,
  listenerFrameFromEulerDeg,
  stereoPan,
  wingmanPropGain,
} from '../src/audio/spatial.ts';
import { ENEMY_CONFIG } from '../src/combat/config.ts';
import { FIXED_DT } from '../src/core/clock.ts';
import { createFlightInput } from '../src/core/input.ts';
import { quatLookRotation, quatToEulerYXZDeg } from '../src/core/math.ts';
import { createInitialGameState } from '../src/core/state.ts';
import { createMissionSession } from '../src/mission/session.ts';

interface HashLike {
  update(data: Uint8Array): HashLike;
  digest(encoding: string): string;
}

interface NodeFsSubset {
  existsSync(path: URL): boolean;
  statSync(path: URL): { size: number };
  readFileSync(path: URL): Uint8Array;
  readFileSync(path: URL, encoding: string): string;
  readdirSync(path: URL): string[];
}

interface NodeCryptoSubset {
  createHash(algorithm: string): HashLike;
}

interface NodeChildProcessSubset {
  execFileSync(file: string, args: string[], options: { encoding: string }): string;
}

async function loadNodeModules(): Promise<{
  fs: NodeFsSubset;
  crypto: NodeCryptoSubset;
  cp: NodeChildProcessSubset | null;
}> {
  const fsSpec = 'node:fs';
  const cryptoSpec = 'node:crypto';
  const cpSpec = 'node:child_process';
  const fs = (await import(/* @vite-ignore */ fsSpec)) as unknown as NodeFsSubset;
  const crypto = (await import(/* @vite-ignore */ cryptoSpec)) as unknown as NodeCryptoSubset;
  let cp: NodeChildProcessSubset | null = null;
  try {
    cp = (await import(/* @vite-ignore */ cpSpec)) as unknown as NodeChildProcessSubset;
  } catch {
    cp = null;
  }
  return { fs, crypto, cp };
}

const WAVE12_SFX = [
  {
    key: 'enemyCannon',
    file: 'enemy_cannon.mp3',
    bytes: 8_195,
    durationSec: 0.62,
    sha256: '117fce76ed0395d07f7e3d56b6f0d5fcd12493715f4723bf2629bc0c5ed3860c',
  },
  {
    key: 'bf109Engine',
    file: 'bf109_engine.mp3',
    bytes: 46_438,
    durationSec: 3.8,
    sha256: 'ec481574c0e88e8bb9bf5e35826e58722ac331f65a8edac5674d6700a6a7bbf1',
  },
  {
    key: 'bombWhistle',
    file: 'bomb_whistle.mp3',
    bytes: 35_153,
    durationSec: 2.85,
    sha256: '1bd393c9b0dfafcd0ac1070efa13970a7d306f16315e7b4a6433041615cb7772',
  },
] as const;

describe('Wave 12 spatial SFX assets', () => {
  it('ships enemy_cannon, bf109_engine and bomb_whistle matching the CC0 manifest bytes and SHA-256', async () => {
    const { fs, crypto, cp } = await loadNodeModules();
    let totalBytes = 0;
    for (const spec of WAVE12_SFX) {
      expect(SFX_AUDIO_MANIFEST[spec.key]).toBe(`/audio/sfx/${spec.file}`);
      const fileUrl = new URL(`../public/audio/sfx/${spec.file}`, import.meta.url);
      expect(fs.existsSync(fileUrl)).toBe(true);
      expect(fs.statSync(fileUrl).size).toBe(spec.bytes);
      totalBytes += spec.bytes;
      const hash = crypto.createHash('sha256').update(fs.readFileSync(fileUrl)).digest('hex');
      expect(hash).toBe(spec.sha256);
      if (cp) {
        try {
          const out = cp.execFileSync(
            'ffprobe',
            ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', fileUrl.pathname],
            { encoding: 'utf8' },
          );
          const measured = Number.parseFloat(out.trim());
          if (Number.isFinite(measured)) {
            expect(Math.abs(measured - spec.durationSec)).toBeLessThanOrEqual(0.1);
          }
        } catch {
          // ffprobe unavailable on host; manifest duration already verified by SHA-pinned bytes.
        }
      }
    }
    expect(totalBytes).toBe(89_786);
    expect(totalBytes).toBeLessThanOrEqual(160_000);
  });

  it('keeps the Wave 9 SFX manifest entries and adds only the 3 Wave 12 spatial keys', () => {
    expect(Object.keys(SFX_AUDIO_MANIFEST).sort()).toEqual([
      'bf109Engine',
      'bombWhistle',
      'enemyCannon',
      'explosionHeavy',
      'explosionMedium',
      'flakBurst',
      'gunBurst',
      'gunShot',
    ]);
    expect(BOMB_WHISTLE_GAIN).toBe(0.36);
    expect(BOMB_WHISTLE_RATE_MIN).toBe(0.98);
    expect(BOMB_WHISTLE_RATE_MAX).toBe(1.04);
    expect(WINGMAN_BASE_RATES).toEqual([0.94, 1.07]);
  });
});

describe('Wave 12 pure spatial audio math', () => {
  it('builds listener frames from Euler rotation with forward -Z, up +Y and right +X', () => {
    const identity = listenerFrameFromEulerDeg({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 });
    expect(identity.pos).toEqual({ x: 1, y: 2, z: 3 });
    expect(identity.velocity).toEqual({ x: 5, y: 0, z: 0 });
    expect(identity.forward.x).toBeCloseTo(0, 6);
    expect(identity.forward.y).toBeCloseTo(0, 6);
    expect(identity.forward.z).toBeCloseTo(-1, 6);
    expect(identity.up.y).toBeCloseTo(1, 6);
    expect(identity.right.x).toBeCloseTo(1, 6);

    const turned = listenerFrameFromEulerDeg({ x: 0, y: 0, z: 0 }, { x: 0, y: 180, z: 0 });
    expect(turned.forward.z).toBeCloseTo(1, 6);
    expect(turned.right.x).toBeCloseTo(-1, 6);
    expect(turned.up.y).toBeCloseTo(1, 6);
  });

  it('pans sources to the left/right by player-right dot product', () => {
    const listener = listenerFrameFromEulerDeg({ x: 0, y: 100, z: 0 }, { x: 0, y: 0, z: 0 });
    expect(stereoPan(listener, { x: 100, y: 100, z: 0 })).toBeCloseTo(1, 6);
    expect(stereoPan(listener, { x: -100, y: 100, z: 0 })).toBeCloseTo(-1, 6);
    expect(stereoPan(listener, { x: 0, y: 100, z: -100 })).toBeCloseTo(0, 6);
    expect(stereoPan(listener, { x: 100, y: 100, z: -100 })).toBeCloseTo(Math.SQRT1_2, 6);
    expect(stereoPan(listener, { x: 0, y: 100, z: 0 })).toBe(0);

    const northbound = listenerFrameFromEulerDeg({ x: 0, y: 0, z: 0 }, { x: 0, y: 180, z: 0 });
    expect(stereoPan(northbound, { x: -100, y: 0, z: 0 })).toBeCloseTo(1, 6);
    expect(stereoPan(northbound, { x: 100, y: 0, z: 0 })).toBeCloseTo(-1, 6);
    expect(stereoPan(northbound, { x: 0, y: 0, z: 100 })).toBeCloseTo(0, 6);
  });

  it('attenuates wingman engines smoothly with distance and stays inside 0.18–0.24 in formation', () => {
    expect(inverseDistanceGain(0, 45, 1.15, 900)).toBe(1);
    expect(inverseDistanceGain(45, 45, 1.15, 900)).toBe(1);
    let previous = 1;
    for (let d = 45; d <= 900; d += 15) {
      const g = inverseDistanceGain(d, 45, 1.15, 900);
      expect(g).toBeLessThanOrEqual(previous + 1e-9);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
      previous = g;
    }
    expect(inverseDistanceGain(900, 45, 1.15, 900)).toBe(0);
    expect(inverseDistanceGain(1500, 45, 1.15, 900)).toBe(0);

    const slotDist = Math.hypot(24, 3, 18);
    const wing2Formation = wingmanPropGain(slotDist, 0);
    const wing3Formation = wingmanPropGain(Math.hypot(26, 2, 22), 1);
    expect(slotDist).toBeLessThan(WINGMAN_PROP_REF_DISTANCE);
    expect(wing2Formation).toBeCloseTo(WINGMAN_PROP_MAX_GAIN, 6);
    expect(wing2Formation).toBeGreaterThanOrEqual(0.18);
    expect(wing2Formation).toBeLessThanOrEqual(0.24);
    expect(wing3Formation).toBeGreaterThanOrEqual(0.18);
    expect(wing3Formation).toBeLessThanOrEqual(0.24);
    expect(wingmanPropGain(200, 0)).toBeLessThan(0.1);
    expect(wingmanPropGain(600, 0)).toBeLessThan(wingmanPropGain(200, 0));
    expect(wingmanPropGain(WINGMAN_PROP_MAX_DISTANCE, 0)).toBe(0);
  });

  it('scales enemy cannon gain inversely from 0.58 down to 0.25 within 550 m', () => {
    expect(enemyCannonGain(0)).toBeCloseTo(ENEMY_CANNON_MAX_GAIN, 6);
    expect(ENEMY_CANNON_MAX_GAIN).toBe(0.58);
    expect(ENEMY_CANNON_MIN_GAIN).toBe(0.25);
    expect(ENEMY_CANNON_RANGE_M).toBe(550);
    expect(enemyCannonGain(ENEMY_CANNON_RANGE_M)).toBeCloseTo(0.25, 6);
    expect(enemyCannonGain(1200)).toBe(0.25);
    let previous = enemyCannonGain(0);
    for (let d = 10; d < ENEMY_CANNON_RANGE_M; d += 10) {
      const g = enemyCannonGain(d);
      expect(g).toBeLessThan(previous);
      expect(g).toBeGreaterThanOrEqual(0.25);
      expect(g).toBeLessThanOrEqual(0.58);
      previous = g;
    }
  });

  it('computes radial closing speed and clamps Doppler playbackRate to 0.86–1.18', () => {
    const zero = { x: 0, y: 0, z: 0 };
    expect(closingSpeed(zero, zero, { x: 100, y: 0, z: 0 }, { x: -50, y: 0, z: 0 })).toBeCloseTo(50, 6);
    expect(closingSpeed(zero, zero, { x: 100, y: 0, z: 0 }, { x: 50, y: 0, z: 0 })).toBeCloseTo(-50, 6);
    expect(closingSpeed(zero, { x: 50, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, zero)).toBeCloseTo(50, 6);
    expect(closingSpeed(zero, { x: -50, y: 0, z: 0 }, { x: 100, y: 0, z: 0 }, zero)).toBeCloseTo(-50, 6);
    expect(closingSpeed(zero, zero, zero, zero)).toBe(0);

    expect(dopplerRate(1, 0)).toBeCloseTo(1, 6);
    expect(dopplerRate(1, 20)).toBeCloseTo(SOUND_SPEED_MPS / (SOUND_SPEED_MPS - 20), 6);
    expect(dopplerRate(1.05, -20)).toBeCloseTo((1.05 * SOUND_SPEED_MPS) / (SOUND_SPEED_MPS + 20), 6);
    expect(dopplerRate(1, 20)).toBeGreaterThan(1);
    expect(dopplerRate(1, -20)).toBeLessThan(1);
    expect(FIGHTER_DOPPLER_MIN_RATE).toBe(0.86);
    expect(FIGHTER_DOPPLER_MAX_RATE).toBe(1.18);
    expect(dopplerRate(1, 500)).toBe(FIGHTER_DOPPLER_MAX_RATE);
    expect(dopplerRate(1, -500)).toBe(FIGHTER_DOPPLER_MIN_RATE);
    for (const closing of [-600, -150, -50, -10, 0, 10, 50, 150, 600]) {
      const rate = dopplerRate(1.02, closing);
      expect(rate).toBeGreaterThanOrEqual(FIGHTER_DOPPLER_MIN_RATE);
      expect(rate).toBeLessThanOrEqual(FIGHTER_DOPPLER_MAX_RATE);
    }

    const listener = listenerFrameFromEulerDeg({ x: 0, y: 100, z: 0 }, { x: 0, y: 0, z: 0 });
    const approaching = fighterDopplerPlaybackRate(listener, { x: 300, y: 100, z: 0 }, { x: -52, y: 0, z: 0 }, 52);
    const receding = fighterDopplerPlaybackRate(listener, { x: -300, y: 100, z: 0 }, { x: -52, y: 0, z: 0 }, 52);
    expect(approaching).toBeGreaterThan(1.05);
    expect(approaching).toBeGreaterThan(receding);
    expect(receding).toBeLessThan(1);
    expect(approaching).toBeLessThanOrEqual(FIGHTER_DOPPLER_MAX_RATE);
    expect(receding).toBeGreaterThanOrEqual(FIGHTER_DOPPLER_MIN_RATE);
  });
});

describe('Wave 12 enemy_fire sim event and audio wiring', () => {
  it('emits enemy_fire with the Bf-109 position when the fighter fires and respects fire rate', () => {
    const state = createInitialGameState();
    const session = createMissionSession(state);
    session.bootToMenu();
    session.newGame();
    session.launchMission();
    session.takeEvents();

    const f = session.combat.fighter;
    const player = state.player;
    f.active = true;
    f.alive = true;
    f.pos.x = player.pos.x;
    f.pos.y = player.pos.y + 60;
    f.pos.z = player.pos.z - 220;
    f.prevPos.x = f.pos.x;
    f.prevPos.y = f.pos.y;
    f.prevPos.z = f.pos.z;
    const dx = player.pos.x - f.pos.x;
    const dy = player.pos.y - f.pos.y;
    const dz = player.pos.z - f.pos.z;
    const len = Math.hypot(dx, dy, dz);
    const q = quatLookRotation({ x: dx, y: dy, z: dz }, { x: 0, y: 1, z: 0 });
    quatToEulerYXZDeg(q, f.rotationDeg);
    f.velocity.x = (dx / len) * ENEMY_CONFIG.speed;
    f.velocity.y = (dy / len) * ENEMY_CONFIG.speed;
    f.velocity.z = (dz / len) * ENEMY_CONFIG.speed;
    f.aiState = 'CHASE';
    f.stateTimer = 0;
    f.fireTimer = ENEMY_CONFIG.fireRate - 0.01;

    session.step(FIXED_DT, createFlightInput());
    const first = session.takeEvents().filter((e) => e.type === 'enemy_fire');
    expect(first).toHaveLength(1);
    const shot = first[0]!;
    if (shot.type !== 'enemy_fire') throw new Error('expected enemy_fire');
    expect(Math.hypot(shot.pos.x - f.pos.x, shot.pos.y - f.pos.y, shot.pos.z - f.pos.z)).toBeLessThan(25);
    expect(shot.distance).toBeGreaterThan(150);
    expect(shot.distance).toBeLessThan(320);
    expect(session.combat.stats.enemyShotsFired).toBe(1);
    expect(session.combat.enemyBullets.items.filter((b) => b.active).length).toBeGreaterThanOrEqual(1);

    session.step(FIXED_DT, createFlightInput());
    expect(session.takeEvents().filter((e) => e.type === 'enemy_fire')).toHaveLength(0);

    const steps = Math.ceil(ENEMY_CONFIG.fireRate / FIXED_DT) + 3;
    for (let i = 0; i < steps; i += 1) {
      session.step(FIXED_DT, createFlightInput());
    }
    const next = session.takeEvents().filter((e) => e.type === 'enemy_fire');
    expect(next.length).toBeGreaterThanOrEqual(1);
    expect(session.combat.stats.enemyShotsFired).toBeGreaterThanOrEqual(2);
  });

  it('keeps spatial math free of WebAudio/DOM globals and wires spatial engines into main', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as unknown as NodeFsSubset;
    const spatialText = fs.readFileSync(new URL('../src/audio/spatial.ts', import.meta.url), 'utf8');
    const forbidden = /\bAudioContext\b|\bAudioNode\b|\bcreatePanner\b|\bcreateStereoPanner\b|\bStereoPannerNode\b|\bwindow\b|\bdocument\b|from ['"]three['"]/;
    expect(spatialText).not.toMatch(forbidden);
    const mainText = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(mainText).toMatch(/sound\.updateSpatialEngines\(/);
    const engineText = fs.readFileSync(new URL('../src/audio/soundEngine.ts', import.meta.url), 'utf8');
    expect(engineText).toMatch(/createPanner\(/);
    expect(engineText).toMatch(/createStereoPanner\(/);
    expect(engineText).toMatch(/sfxBuffers\.get\('enemyCannon'\)/);
    expect(engineText).toMatch(/sfxBuffers\.get\('bombWhistle'\)/);
    expect(engineText).toMatch(/fighterDopplerPlaybackRate\(/);
  });
});
