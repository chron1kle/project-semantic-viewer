import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.copyFileSync(path.join(root, 'RELEASE.md'), path.join(root, 'dist', 'README.md'));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(root, 'dist', 'LICENSE'));
console.log('release README → dist/README.md');
console.log('LICENSE → dist/LICENSE');
