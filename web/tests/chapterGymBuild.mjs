import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

function bundle(root) {
  const files = readdirSync(root, { recursive: true }).filter(file => /\.(js|css|html)$/.test(file));
  assert(files.includes('index.html') && files.some(file => file.endsWith('.js')), root);
  return files.map(file => file + '\n' + readFileSync(root + '/' + file, 'utf8')).join('\n');
}

const release = bundle('dist');
const qa = bundle('dist-qa');
for (const marker of ['exercise=piave', 'exercise=suffolk', 'exercise=suzzara',
  '#piave-tools', '#suffolk-tools', '#suzzara-tools',
  'Piave intact', 'Brazil creek', 'Winter rail', 'Wagon disabled', 'Crossing fire', 'Depot blast', 'Retry assets',
  'Munição reduzida simulada', 'Impacto simulado em voo baixo', 'GAMEPLAY GYM', '__qa', '__stats']) {
  assert(!release.includes(marker), 'Production contains ' + marker);
  assert(qa.includes(marker), 'QA missing ' + marker);
}
assert.doesNotMatch(release, /(?:piaveGym|suffolkGym|suzzaraGym|chapterGym|labControls)-[\w-]+\.(js|css)/);
