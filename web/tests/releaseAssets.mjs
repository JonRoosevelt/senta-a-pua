import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';

const retired = new Set(readFileSync('retired-assets.txt', 'utf8').trim().split(/\r?\n/));
assert.equal(retired.size, 63);
for (const path of retired) {
  assert(existsSync('public/' + path), path);
  assert(!existsSync('dist/' + path), path);
}
assert(retired.has('briefing/suzzara/07-pisa.webp'));
for (const file of ['formation.mp4', 'diary.mp4', 'formation.webp', 'diary.webp', '04-ruth.webp', '05-horizon.webp', 'suzzara-map.svg']) {
  assert(existsSync('dist/briefing/suzzara/' + file), 'dist/briefing/suzzara/' + file);
}
for (const root of ['public', 'dist', 'dist-preview', 'dist-qa']) {
  const folder = root + '/briefing/suzzara/';
  assert(!existsSync(folder + 'ramos-v6/film.mp4'));
  assert(!existsSync(folder + 'ramos-v7.mp4'));
  const film = readFileSync(folder + 'ramos-v7-mobile.mp4');
  const avc = film.indexOf('avcC');
  assert(avc > 0 && film[avc + 4] === 1 && film[avc + 5] === 100 && film[avc + 7] === 32,
    root + ' requires H.264 High Level 3.2');
  assert.equal(createHash('sha256').update(film).digest('hex'),
    '3738f3a1d679d5017a2dfc2471f929d8b0a08874ab83d99af4b0ae479bc2b597', root);
}
for (const clip of ['formation.mp4', 'diary.mp4', 'ramos-v7-mobile.mp4']) {
  const bytes = readFileSync('dist/briefing/suzzara/' + clip);
  const atoms = [];
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    let size = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (size === 1) size = Number(bytes.readBigUInt64BE(offset + 8));
    assert(size >= 8, clip + ' invalid MP4 box');
    atoms.push(type);
    offset += size;
  }
  assert.equal(atoms[0], 'ftyp', clip + ' missing ftyp');
  const moov = atoms.indexOf('moov');
  const mdat = atoms.indexOf('mdat');
  assert(moov > 0 && mdat > moov, clip + ' is not faststart');
  assert.equal(bytes.includes(Buffer.from('soun', 'ascii')), clip === 'ramos-v7-mobile.mp4', clip + ' unexpected audio tracks');
}
assert(retired.has('audio/briefing/intro_01.mp3'));
assert(existsSync('dist/audio/suzzara/intro_01.mp3'));
assert(retired.has('audio/piave/ramos-retrato.mp3'));
for (const track of ['ramos-inah', 'ramos-inah-diario-01', 'ramos-inah-diario-02']) {
  assert(existsSync('dist/audio/piave/' + track + '.mp3'));
}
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

const farmImages = new Set();
let farmBytes = 0;
for (const id of ['winter-farmhouse-lod', 'winter-outbuilding', 'winter-smoking-farmhouse']) {
  const file = readFileSync('dist/' + expected.assets[id].url);
  farmBytes += file.length;
  assert.equal(file.toString('ascii', 0, 4), 'glTF');
  const doc = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
  assert.equal(doc.meshes.length, 1);
  assert.equal(doc.meshes[0].primitives.length, 1);
  assert.equal(doc.materials.length, 1);
  const { normalTexture, pbrMetallicRoughness: pbr } = doc.materials[0];
  const maps = [pbr.baseColorTexture, normalTexture, pbr.metallicRoughnessTexture];
  assert.deepEqual(maps.map(({ index }) => {
    const texture = doc.textures[index];
    const image = doc.images[texture.source];
    assert.equal(image.bufferView, undefined);
    assert.deepEqual(doc.samplers[texture.sampler], { magFilter: 9729, minFilter: 9987 });
    farmImages.add(image.uri);
    return image.uri;
  }), ['winter-farm-clay.png', 'winter-farm-relief.png', 'winter-farm-matte.png']);
}
for (const uri of farmImages) {
  const file = readFileSync('dist/assets/' + uri);
  farmBytes += file.length;
  assert.equal(file.readUInt32BE(), 0x89504e47);
  const size = uri === 'winter-farm-clay.png' ? 1024 : 512;
  assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20)], [size, size]);
}
assert(farmBytes < 850_000, `Farm models and shared maps total ${farmBytes} bytes`);
