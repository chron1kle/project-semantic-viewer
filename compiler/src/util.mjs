import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
export const write = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n');
export const writeRaw = (p, text) => fs.writeFileSync(p, text);
export const sha = (x) => crypto.createHash('sha256').update(typeof x === 'string' ? x : JSON.stringify(x)).digest('hex');
export const slash = (p) => p.split(path.sep).join('/');
export const glob = (g) => {
  const s = String(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§').replace(/\*/g, '[^/]*').replace(/§/g, '.*');
  return new RegExp(`^${s}$`);
};
export function walk(d) {
  const out = [];
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}
export function diag(code, severity, message, extra = {}) {
  return {
    code,
    severity,
    message,
    phase: extra.phase || 'MODEL',
    condition: extra.condition || code,
    certainty: extra.certainty || 'proven',
    guarantee: extra.guarantee || null,
    evidenceIds: extra.evidenceIds || [],
    responsibility: extra.responsibility || 'protocol-author',
    ...extra,
  };
}
export function canonicalHash(o) {
  const stable = (v) => {
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
    return JSON.stringify(v ?? null);
  };
  return sha(stable(o));
}
export function stableIds(xs) {
  return [...new Set(xs.filter(Boolean))].sort();
}
export function normalizeFailureEntry(f) {
  if (!f || typeof f !== 'object') return null;
  const code = f.code ? String(f.code) : null;
  const condition = f.condition ? String(f.condition) : (f.when ? String(f.when) : code);
  const mapsTo = f.mapsTo ? String(f.mapsTo) : (f.outcome ? String(f.outcome) : null);
  const label = code || condition || mapsTo || null;
  return {
    code,
    condition,
    mapsTo,
    label,
    when: f.when ? String(f.when) : null,
    compensation: f.compensation || null,
    retryPolicy: f.retryPolicy || null,
  };
}
