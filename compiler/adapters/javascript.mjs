// Probe adapter: TypeScript / JavaScript
// Protocol: one JSON request line in, one JSON response line out.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

async function main() {
  const line = await new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { data += c; });
    process.stdin.on('end', () => resolve(data.trim()));
  });
  const req = JSON.parse(line || '{}');
  const root = process.env.PSIL_PROJECT_ROOT || process.cwd();
  const file = path.resolve(root, req.link?.file || '');
  if (!fs.existsSync(file)) return { ok: false, error: 'file not found: ' + file };
  const mod = await import(pathToFileURL(file).href + '?t=' + Date.now());
  const parts = String(req.link?.symbol || '').split('.');
  let target = mod[parts[0]];
  for (const p of parts.slice(1)) target = target?.[p];
  if (typeof target !== 'function') return { ok: false, error: 'function not found: ' + req.link?.symbol };
  try {
    const output = await target(req.input, req.context || {});
    return { ok: true, output: output === undefined ? null : output };
  } catch (e) {
    return { ok: false, error: String(e?.stack || e) };
  }
}

main().then((r) => process.stdout.write(JSON.stringify(r) + String.fromCharCode(10)))
  .catch((e) => process.stdout.write(JSON.stringify({ ok: false, error: String(e) }) + String.fromCharCode(10)));
