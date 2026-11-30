import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dest = path.resolve(root, '../dist/mcp-service');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const name of ['package.json', 'README.md', '.mcp.json', 'src', 'docs', 'scripts', 'tests']) {
  const from = path.join(root, name);
  if (!fs.existsSync(from)) continue;
  const to = path.join(dest, name);
  if (fs.statSync(from).isDirectory()) fs.cpSync(from, to, { recursive: true, filter: (p) => !p.includes('node_modules') });
  else fs.copyFileSync(from, to);
}
console.log('mcp-service →', dest);
