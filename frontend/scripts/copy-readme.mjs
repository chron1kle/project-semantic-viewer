import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
fs.mkdirSync(path.resolve(root, '../dist/frontend'), { recursive: true });
fs.copyFileSync(path.join(root, 'README.md'), path.resolve(root, '../dist/frontend/README.md'));
