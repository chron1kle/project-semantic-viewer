// Territory map: which part of the project's source tree is reflected in the Bundle.
// File-list only (no AST, no source parsing beyond counting newlines). Answers "what is NOT modeled?"
import fs from 'node:fs';
import path from 'node:path';
import { glob, slash } from './util.mjs';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.tmp', '.next', '.cache', '__pycache__', 'target', 'vendor', '.venv']);
const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|rb|php|swift|c|cc|cpp|h|hpp|m|scala|vue|svelte)$/i;
const MAX_FILES = 60000;
const MAX_BYTES = 2 * 1024 * 1024;

function listFiles(base) {
  const out = [];
  const stack = [''];
  while (stack.length && out.length < MAX_FILES) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(base, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const next = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.psil-')) stack.push(next); } else out.push(next);
    }
  }
  return out.sort();
}

function countLines(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) return Math.round(stat.size / 40);
    const text = fs.readFileSync(file, 'utf8');
    let n = text.length ? 1 : 0;
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
    return n;
  } catch { return 0; }
}

const featureOfStage = (protocol) => {
  const map = new Map();
  for (const s of protocol.scenarios || []) for (const st of s.stages || []) map.set(st.id, s.feature);
  return map;
};

export function buildTerritory({ protocol, base, bindings = [] }) {
  if (!base || !fs.existsSync(base) || !fs.statSync(base).isDirectory()) return null;
  const project = protocol.project || {};
  const tracked = (project.trackedGlobs || []).map(glob);
  const excluded = (project.excludedGlobs || []).map(glob);
  const all = listFiles(base);
  const files = tracked.length
    ? all.filter((f) => tracked.some((r) => r.test(f)) && !excluded.some((r) => r.test(f)))
    : all.filter((f) => SOURCE_EXT.test(f) && !excluded.some((r) => r.test(f)));
  if (!files.length) return null;

  const stageFeature = featureOfStage(protocol);
  const mapped = new Map(); // file -> { features:Set, modules:Set, interfaces:Set }
  const touch = (file) => {
    const f = slash(String(file || '')).replace(/^\.\//, '');
    if (!f) return null;
    if (!mapped.has(f)) mapped.set(f, { features: new Set(), modules: new Set(), interfaces: new Set() });
    return mapped.get(f);
  };
  for (const inf of protocol.interfaces || []) {
    const feats = (inf.stages || []).map((s) => stageFeature.get(s)).filter(Boolean);
    for (const link of inf.links || []) {
      const m = touch(link.file);
      if (!m) continue;
      m.interfaces.add(inf.id);
      feats.forEach((x) => m.features.add(x));
      (inf.modules || []).forEach((x) => m.modules.add(x));
    }
  }
  for (const mod of protocol.runtimeModules || []) {
    for (const s of mod.symbols || []) {
      const m = touch(s.file);
      if (!m) continue;
      m.modules.add(mod.id);
      (mod.features || []).forEach((x) => m.features.add(x));
    }
  }
  for (const a of protocol.annotationIndex || []) {
    const m = touch(a.file);
    if (m && a.stage) { m.interfaces.add(a.interface || a.stage); if (stageFeature.get(a.stage)) m.features.add(stageFeature.get(a.stage)); }
  }
  for (const b of bindings) {
    if (b.status !== 'resolved' || !b.file) continue;
    const m = touch(b.file);
    if (m && b.feature) m.features.add(b.feature);
  }
  for (const s of protocol.scenarios || []) if (s.trigger?.entry?.file) touch(s.trigger.entry.file);

  const fileSet = new Set(files);
  const rows = files.map((f) => ({ file: f, loc: countLines(path.join(base, f)), map: mapped.get(f) || null }));

  // adaptive grouping depth: descend while one directory holds >= 80% of files
  let prefix = '';
  for (let depth = 0; depth < 3; depth++) {
    const counts = new Map();
    for (const r of rows) {
      if (!r.file.startsWith(prefix)) continue;
      const rest = r.file.slice(prefix.length);
      const seg = rest.includes('/') ? rest.split('/')[0] : null;
      if (seg) counts.set(seg, (counts.get(seg) || 0) + 1);
    }
    const total = rows.filter((r) => r.file.startsWith(prefix)).length;
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] / total >= 0.8) prefix += top[0] + '/'; else break;
  }
  const declared = (project.territory || []).map((t) => ({ ...t, dir: slash(t.dir).replace(/\/?$/, '/') }));
  const declaredFor = (file) => declared.find((t) => file.startsWith(t.dir) || file === t.dir.slice(0, -1)) || null;

  const groups = new Map();
  for (const r of rows) {
    const inPrefix = r.file.startsWith(prefix);
    const rest = inPrefix ? r.file.slice(prefix.length) : r.file;
    const key = rest.includes('/') ? prefix + rest.split('/')[0] : (inPrefix && prefix ? prefix + '(root files)' : '(root files)');
    if (!groups.has(key)) groups.set(key, { dir: key, files: 0, loc: 0, mappedFiles: 0, mappedLoc: 0, features: new Set(), declared: null });
    const g = groups.get(key);
    g.files++; g.loc += r.loc;
    if (r.map) { g.mappedFiles++; g.mappedLoc += r.loc; r.map.features.forEach((x) => g.features.add(x)); }
    const d = declaredFor(r.file);
    if (d && !g.declared) g.declared = { status: d.status || 'modeled', role: d.role || null, note: d.note || null };
  }
  const byDir = [...groups.values()].map((g) => ({
    dir: g.dir, files: g.files, loc: g.loc, mappedFiles: g.mappedFiles, mappedLoc: g.mappedLoc,
    fileCoverage: g.files ? Number((g.mappedFiles / g.files).toFixed(4)) : 0,
    features: [...g.features], ...(g.declared ? { declared: g.declared } : {}),
  })).sort((a, b) => b.loc - a.loc);

  const totalFiles = rows.length;
  const totalLoc = rows.reduce((s, r) => s + r.loc, 0);
  const mappedFiles = rows.filter((r) => r.map).length;
  const mappedLoc = rows.filter((r) => r.map).reduce((s, r) => s + r.loc, 0);
  const outOfScope = rows.filter((r) => declaredFor(r.file)?.status === 'out-of-scope');
  const effectiveFiles = totalFiles - outOfScope.length;
  const ratio = (a, b) => (b ? Number((a / b).toFixed(4)) : null);
  const missingLinks = [...mapped.keys()].filter((f) => !fileSet.has(f) && !fs.existsSync(path.join(base, f)));
  return {
    groupingPrefix: prefix || null,
    files: totalFiles, loc: totalLoc, mappedFiles, mappedLoc,
    fileCoverage: ratio(mappedFiles, totalFiles), locCoverage: ratio(mappedLoc, totalLoc),
    declaredOutOfScopeFiles: outOfScope.length,
    effectiveFileCoverage: ratio(mappedFiles, effectiveFiles),
    byDir: byDir.slice(0, 60), dirCount: byDir.length,
    unmappedTop: rows.filter((r) => !r.map && declaredFor(r.file)?.status !== 'out-of-scope')
      .sort((a, b) => b.loc - a.loc).slice(0, 20).map((r) => ({ file: r.file, loc: r.loc })),
    declared: declared.map((t) => ({ dir: t.dir, role: t.role || null, status: t.status || 'modeled', note: t.note || null })),
    linkedFilesMissingOnDisk: missingLinks.slice(0, 20),
    note: tracked.length ? 'universe = project.trackedGlobs minus excludedGlobs' : 'universe = source files by extension (no trackedGlobs declared)',
  };
}
