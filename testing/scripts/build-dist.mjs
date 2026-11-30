import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const dest = path.resolve(root, '../dist/testing');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const name of ['README.md', 'GUIDE.md', 'HEALTH-CHECK.md', 'scripts', 'templates']) {
  const from = path.join(root, name);
  if (!fs.existsSync(from)) continue;
  const to = path.join(dest, name);
  if (fs.statSync(from).isDirectory()) fs.cpSync(from, to, { recursive: true });
  else fs.copyFileSync(from, to);
}
console.log('testing →', dest);
