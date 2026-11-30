import fs from 'node:fs';
import path from 'node:path';

const src = path.resolve(import.meta.dirname, '..');
const dest = path.resolve(src, '../dist/protocol');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const name of fs.readdirSync(src)) {
  const from = path.join(src, name);
  if (name === 'node_modules' || name === 'scripts' || !fs.statSync(from).isFile()) continue;
  fs.copyFileSync(from, path.join(dest, name));
}
console.log('protocol →', dest);
