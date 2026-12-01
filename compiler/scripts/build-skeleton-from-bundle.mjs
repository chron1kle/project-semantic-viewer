import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const input = path.resolve(root, process.argv[2] || '../claude-code-cli/project.bundle.json');
const out = path.resolve(root, process.argv[3] || '../claude-code-cli/project.skeleton.bundle.json');
const bundle = JSON.parse(fs.readFileSync(input, 'utf8'));
const protocol = bundle.protocol;
const twin = bundle.twin;

const byStage = new Map();
for (const b of twin.bindings || []) if (!byStage.has(b.stage)) byStage.set(b.stage, b);
const symbolById = new Map((twin.implementationGraph?.symbols || []).map((s) => [s.id, s]));
const symbolByFileName = new Map((twin.implementationGraph?.symbols || []).map((s) => [s.file + '#' + s.name, s]));
const linkOf = (file, symbol, resolved) => {
  const s = symbolById.get(resolved) || symbolByFileName.get(file + '#' + symbol) || null;
  const link = { file, symbol, kind: 'function', language: 'typescript', selector: 'module.symbol' };
  if (s?.line) link.line = s.line;
  if (s?.endLine) link.endLine = s.endLine;
  if (s?.signatureHash) link.signatureHash = s.signatureHash;
  if (typeof s?.exported === 'boolean') link.exported = s.exported;
  return link;
};

const interfaces = [];
for (const scenario of protocol.scenarios || []) {
  for (const st of scenario.stages || []) {
    const b = byStage.get(st.id);
    const symbol = b?.symbolName || null;
    const file = b?.file || null;
    if (!symbol || !file) continue;
    interfaces.push({
      id: 'if:' + st.id.replace(/^stage:/, ''),
      name: st.name || b.symbolName,
      language: 'typescript',
      kind: b.role === 'implementedBy' ? 'function' : 'method',
      links: [linkOf(file, symbol, b.symbol)],
      input: scenario.input || null,
      output: scenario.outcome || null,
      reads: st.reads || [], writes: st.writes || [], effects: st.effects || [],
      failures: (st.failures || []).map((f) => ({ condition: f.condition, mapsTo: f.mapsTo })),
      stages: [st.id],
      modules: (protocol.runtimeModules || []).filter((m) => (m.features || []).includes(scenario.feature)).map((m) => m.id),
      explain: b.explain || st.name || '',
    });
  }
}

const stageIds = new Set(interfaces.flatMap((i) => i.stages || []));
for (const m of protocol.runtimeModules || []) {
  for (const s of m.symbols || []) {
    const id = 'if:runtime:' + m.id.replace(/^runtime:/, '') + ':' + path.basename(s.file, path.extname(s.file)) + ':' + s.symbol;
    interfaces.push({
      id,
      name: m.name + ' · ' + s.symbol,
      language: 'typescript',
      kind: 'runtime-module',
      links: [linkOf(s.file, s.symbol, null)],
      modules: [m.id],
      stages: [],
      explain: m.explain || '',
    });
  }
}

const skeletonProtocol = {
  ...protocol,
  interfaces,
  annotationIndex: [],
};

const outBundle = {
  kind: 'ProjectBundle',
  apiVersion: 'psil.dev/v0.5',
  bundleVersion: '0.5.0',
  project: { ...(bundle.project || {}), root: '.' },
  compilerConfig: bundle.compilerConfig || {},
  protocol: skeletonProtocol,
  twin: null,
  integrity: null,
};
fs.writeFileSync(out, JSON.stringify(outBundle));
console.log(JSON.stringify({ out, interfaces: interfaces.length, sourceBundleBytes: fs.statSync(input).size }));
