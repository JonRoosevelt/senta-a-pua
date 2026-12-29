import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';

const retired = new Set(readFileSync('retired-assets.txt', 'utf8').trim().split(/\r?\n/));
assert.equal(retired.size, 62);
for (const path of retired) {
  assert(existsSync('public/' + path), path);
  assert(!existsSync('dist/' + path), path);
}
assert(retired.has('audio/briefing/intro_01.mp3'));
assert(existsSync('dist/audio/suzzara/intro_01.mp3'));
assert(retired.has('audio/piave/ramos-inah.mp3'));
assert(existsSync('dist/audio/piave/ramos-retrato.mp3'));
assert(existsSync('dist/audio/suzzara/flashback_02.mp3'));
const manifest = 'assets/manifest.json';
const expected = JSON.parse(readFileSync('public/' + manifest, 'utf8'));
for (const id of ['house01', 'farmhouse', 'winter-house-lod', 'winter-church-lod', 'church', 'church01', 'village_building', 'steam_train', 'boxcar',
  'open_wagon', 'light_gun', 'railway_bridge']) {
  assert(!expected.assets[id], id);
  for (const root of ['public', 'dist', 'dist-qa']) assert(!existsSync(root + '/assets/' + id + '.glb'), id);
}
assert.deepEqual(JSON.parse(readFileSync('dist/' + manifest, 'utf8')), expected);
for (const { url } of Object.values(expected.assets)) {
  assert(statSync('dist/' + url).isFile(), url);
}
for (const path of readdirSync('public', { recursive: true })) {
  if (!statSync('public/' + path).isFile()) continue;
  const source = readFileSync('public/' + path);
  assert(source.equals(readFileSync('dist-qa/' + path)), path);
  if (!retired.has(path) && path !== manifest) {
    assert(source.equals(readFileSync('dist/' + path)), path);
  }
}
