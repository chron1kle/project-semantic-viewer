import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dest = path.resolve(root, '../dist/compiler');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const name of ['package.json', 'README.md', 'bin', 'src', 'scripts', 'tests', 'example', 'docs']) {
  const from = path.join(root, name);
  if (!fs.existsSync(from)) continue;
  const to = path.join(dest, name);
  if (fs.statSync(from).isDirectory()) fs.cpSync(from, to, { recursive: true, filter: (p) => !p.includes('node_modules') && !p.includes('.tmp') });
  else fs.copyFileSync(from, to);
}
const requiredFixtures = [
  'example/project.psil.json',
  'example/behavior-verify.psil.json',
  'example/skeleton-project.psil.json',
  'example/testing-case.bundle.json',
];
const missing = requiredFixtures.filter((rel) => !fs.existsSync(path.join(dest, rel)));
if (missing.length) {
  throw new Error(`compiler build-dist missing required example fixtures: ${missing.join(', ')}`);
}
console.log('compiler →', dest);
