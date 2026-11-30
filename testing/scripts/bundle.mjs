import fs from 'node:fs';
import path from 'node:path';

export function resolveBundle(p) {
  const file = path.resolve(String(p || ''));
  if (!fs.existsSync(file)) throw new Error('Bundle 不存在: ' + file);
  return file;
}

export function readBundle(p) {
  const file = resolveBundle(p);
  const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
  const root = bundle.kind === 'ProjectBundle' ? bundle : { protocol: bundle, twin: null };
  if (!root.protocol) throw new Error('Bundle 缺少 protocol');
  return { file, bundle, protocol: root.protocol };
}

export function saveBundle(file, bundle) {
  fs.writeFileSync(file, JSON.stringify(bundle));
}

export function listInterfaces(protocol) {
  return protocol.interfaces || [];
}

export function findInterface(protocol, id) {
  return listInterfaces(protocol).find((i) => i.id === id || i.id.endsWith(':' + id) || i.id.endsWith('/' + id));
}
