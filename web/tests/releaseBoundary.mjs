import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const sha = process.env.GITHUB_SHA;
assert.match(sha, /^[a-f0-9]{40}$/);
for (const [dir, environment, branch] of [['dist', 'production', 'main'], ['dist-preview', 'preview', 'staging']]) {
  const preview = environment === 'preview';
  assert.deepEqual(JSON.parse(read(dir + '/release.json')), { sha, environment, branch });
  const { id, start_url, scope, display } = JSON.parse(read(dir + '/manifest.webmanifest'));
  assert.deepEqual([id, start_url, scope, display], ['/', '/', '/', 'standalone']);
  assert.match(read(dir + '/index.html'), /href="\.?\/manifest\.webmanifest" crossorigin="use-credentials"/);
  const files = readdirSync(dir, { recursive: true });
  const bundle = files.filter(path => /\.(js|css|html)$/.test(path)).map(path => read(dir + '/' + path)).join('\n');
  assert.ok(bundle.includes('/api/tuning'));
  assert.ok(!files.some(path => path.endsWith('.map')));
  for (const marker of ['__qa', '__stats', 'F9 CHECKPOINTS', 'ADMIN_PASSWORD', 'SESSION_SECRET', 'BLOB_READ_WRITE_TOKEN']) {
    assert.ok(!bundle.includes(marker), dir + ' leaked ' + marker);
  }
  for (const marker of ['/admin', 'adminTuning', 'chapterGym-', 'sap-admin-', '/api/tuning-auth', 'gym=lab', 'preview-gym', 'GYM LAB',
    'senta-a-ci1234567-', 'senta-a-pua-git-staging-', 'senta-a-pua-preview-']) {
    assert.equal(bundle.includes(marker), preview, dir + ' ' + marker);
  }
  for (const path of files.filter(path => path.endsWith('.png'))) {
    assert.equal(readFileSync(dir + '/' + path).readUInt32BE(), 0x89504e47, path + ' is not a PNG');
  }
}
