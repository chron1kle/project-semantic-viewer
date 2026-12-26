#!/usr/bin/env node
import fs from 'node:fs';
import { compile, compileBundle } from '../src/compiler.mjs';
import { draftBundleFile } from '../src/draft.mjs';
import { runTests } from '../../testing/scripts/run.mjs';
import { migrateProtocol } from '../src/migrator.mjs';
import { read, write, writeRaw } from '../src/util.mjs';
import { checkProtocol } from '../src/schema.mjs';
import { validateBundleHierarchy } from '../src/hierarchy.mjs';
import { query, TOOLS } from '../src/queries.mjs';
import { buildView, mermaid, renderFeature, renderHtml } from '../src/maps.mjs';
import { exportMermaid } from '../src/export-mermaid.mjs';
import { exportDrawio } from '../src/export-drawio.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const VALUE_FLAGS = new Set([
  '--out', '--now', '--root', '--mode', '--depth', '--detail',
  '--layout', '--edge-filter', '--feature', '--format', '--direction',
]);
const HELP_TEXT = `PSIL v${'0.5.0'} 功能地图 CLI
  psil compile <project.psil.json|project.bundle.json> [--out twin.json] [--verify-source] [--strict] [--dry-run] [--now YYYY-MM-DD]
  psil draft <project.bundle.json|project.psil.json> [--root dir] [--out draft.json] [--apply] [--no-candidates]
  psil verify <project.bundle.json> [--root <projectDir>] [--strict] [--verify-source] [--dry-run] [--now YYYY-MM-DD]
  psil validate <project.psil.json|project.bundle.json>
  psil migrate <0.4-project.psil.json> [--out migration-draft.json]
  psil features|explain|scenarios|scenario|stage|paths|impact|edit-contract|slice|runtime-modules|runtime-module|runtime-contract|diagnostics <twin.json> [id]
  psil symbol|flow|branches|types|type <twin.json> [id|query]
  psil map <twin.json> [view:features|view:feature-chain|view:stage|view:flow|view:types|view:evidence|view:runtime|view:hierarchy] [feature-or-stage-id] [--format mermaid]
  psil export-mermaid <project.bundle.json> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--feature <id>] [--format markdown|mermaid] [--direction TB|LR] [--no-contracts] [--out <path.md>] [--json]
  psil export-drawio <project.bundle.json> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--feature <id>] [--no-contracts] [--out <path.drawio>] [--json]
  psil render <twin.json> [--out feature-map.html]
  psil mcp <twin.json>
  工具列表: ${TOOLS.join(', ')}`;

const QUERY_COMMANDS = new Set([
  'features', 'explain', 'scenarios', 'scenario', 'stage', 'paths', 'impact', 'edit-contract', 'slice',
  'runtime-modules', 'runtime-module', 'runtime-contract', 'diagnostics',
  'symbol', 'flow', 'branches', 'types', 'type', 'map',
]);
const KNOWN_COMMANDS = new Set([
  'compile', 'draft', 'verify', 'validate', 'migrate', 'export-mermaid', 'export-drawio', 'render', 'mcp',
  ...QUERY_COMMANDS,
]);

const positional = [];
for (let i = 1; i < argv.length; i++) {
  const token = argv[i];
  if (VALUE_FLAGS.has(token)) {
    if (argv[i + 1] && !argv[i + 1].startsWith('--')) i++;
    continue;
  }
  if (token.startsWith('--') || token === '-h') continue;
  positional.push(token);
}
const file = positional[0];
const id = positional[1];
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? (argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : true) : fallback;
};

if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help' || argv.includes('-h') || argv.includes('--help')) {
  console.log(HELP_TEXT);
  process.exit(0);
}
if (!KNOWN_COMMANDS.has(cmd)) {
  console.error(`未知子命令: ${cmd}\n\n${HELP_TEXT}`);
  process.exit(1);
}
if (!file) {
  console.error(`子命令 "${cmd}" 缺少必填的文件参数。\n\n${HELP_TEXT}`);
  process.exit(1);
}

if (cmd === 'verify') {
  const dryRun = argv.includes('--dry-run');
  const strict = argv.includes('--strict');
  const verifySource = argv.includes('--verify-source') || strict;
  const nowRaw = option('now', undefined);
  const now = typeof nowRaw === 'string' ? nowRaw : undefined;
  const { report, written } = runTests({ bundlePath: file, projectRoot: option('root', undefined), dryRun });
  let releaseGate = null;
  if (strict) {
    const twin = compileBundle(file, { verifySource, strict: true, now, testReport: report });
    releaseGate = twin.releaseGate || null;
  }
  console.log(JSON.stringify({
    out: file,
    dryRun,
    written,
    protocol: report.protocol,
    summary: report.summary,
    ...(releaseGate ? { releaseGate } : {}),
  }, null, 2));
  if ((report.summary?.failed || 0) > 0 || (strict && releaseGate && !releaseGate.passed)) {
    process.exitCode = 1;
  }
} else if (cmd === 'draft') {
  const apply = argv.includes('--apply');
  const candidates = !argv.includes('--no-candidates');
  const outPath = option('out', null);
  const projectRoot = option('root', undefined);
  const draft = draftBundleFile({ bundlePath: file, projectRoot, apply, outPath, options: { candidates } });
  console.log(JSON.stringify({
    version: draft.version, base: draft.base, astAvailable: draft.astAvailable,
    stats: draft.stats, ...(draft.applied ? { applied: draft.applied } : {}),
    ...(outPath ? { out: outPath } : {}),
  }, null, 2));
  if (!outPath && !apply) console.log(JSON.stringify(draft, null, 2));
} else if (cmd === 'compile') {
  const input = read(file);
  const isBundle = input.kind === 'ProjectBundle';
  const verifySource = argv.includes('--verify-source');
  const strict = argv.includes('--strict');
  const dryRun = argv.includes('--dry-run');
  const nowRaw = option('now', undefined);
  const now = typeof nowRaw === 'string' ? nowRaw : undefined;
  const compileOpts = { verifySource, ...(strict ? { strict: true } : {}), ...(now ? { now } : {}) };
  const twin = isBundle ? compileBundle(file, compileOpts) : compile(file, compileOpts);
  const out = option('out', isBundle ? file : 'project-twin.json');
  if (!dryRun) {
    if (isBundle) { input.twin = twin; fs.writeFileSync(out, JSON.stringify(input)); } else write(out, twin);
  }
  const errors = twin.diagnostics.filter((d) => d.severity === 'error').length;
  const hierarchyDiagnostics = twin.diagnostics.filter((d) => ['MULTIPLE_TOP_LEVEL_BUNDLES', 'SUB_BUNDLE_MISSING', 'SUB_BUNDLE_CYCLE', 'SUB_BUNDLE_INVALID', 'SIBLING_BOUNDARY_UNDECLARED', 'SIBLING_BOUNDARY_VIOLATION', 'SIBLING_OWNERSHIP_OVERLAP', 'SIBLING_CONTRACT_AMBIGUITY', 'PARENT_BUNDLE_MISSING', 'PARENT_BUNDLE_MISMATCH', 'SUB_BUNDLE_ID_MISMATCH'].includes(d.code));
  console.log(JSON.stringify({
    out,
    dryRun,
    written: !dryRun,
    formatVersion: twin.formatVersion,
    mode: twin.build?.mode || 'ast',
    coverage: twin.coverage,
    diagnostics: twin.diagnostics.length,
    errors,
    releaseGate: twin.releaseGate || null,
    ...(twin.knownSecurityRisks?.length ? { knownSecurityRisks: twin.knownSecurityRisks } : {}),
    ...(twin.bundleHierarchy ? { bundleHierarchy: { role: twin.bundleHierarchy.role, subBundleCount: twin.bundleHierarchy.subBundleCount, totalDescendants: twin.bundleHierarchy.totalDescendants, boundaryStatus: twin.bundleHierarchy.boundaryVerification?.status, discoveryStatus: twin.bundleHierarchy.discovery?.status || null } } : {}),
    ...(hierarchyDiagnostics.length ? { hierarchyDiagnostics } : {}),
    integrity: { protocolHash: twin.integrity.protocolHash, featureModelHash: twin.integrity.featureModelHash },
  }, null, 2));
  if (errors || (twin.releaseGate?.strict && !twin.releaseGate.passed)) process.exitCode = 1;
} else if (cmd === 'validate') {
  const loaded = read(file);
  const protocol = loaded.kind === 'ProjectBundle' ? loaded.protocol : loaded;
  const schemaErrors = checkProtocol(protocol);
  const { hierarchy, diagnostics: hierarchyDiagnostics } = validateBundleHierarchy({ protocol, bundlePath: file });
  const hierarchyErrors = hierarchyDiagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);
  const errors = [...schemaErrors, ...hierarchyErrors];
  console.log(JSON.stringify({ valid: errors.length === 0, errors, hierarchy, hierarchyDiagnostics }, null, 2));
  if (errors.length) process.exitCode = 1;
} else if (cmd === 'migrate') {
  const draft = migrateProtocol(file);
  const out = option('out', 'migration-draft.json');
  write(out, draft);
  console.log(JSON.stringify({ out, status: draft.migration.status, features: draft.features.length, stages: draft.stages.length, requiresHumanReview: draft.migration.requiresHumanReview, unresolved: draft.migration.unresolved }, null, 2));
} else if (cmd === 'export-mermaid') {
  const depthRaw = option('depth', '-1');
  const depth = Number.isFinite(Number(depthRaw)) ? parseInt(String(depthRaw), 10) : -1;
  const outPath = option('out', null);
  const res = exportMermaid({
    bundlePath: file,
    mode: option('mode', 'auto'),
    depth,
    detail: option('detail', 'detailed'),
    layout: option('layout', 'deps-top'),
    edgeFilter: option('edge-filter', 'all'),
    feature: option('feature', null),
    format: option('format', 'markdown'),
    direction: option('direction', 'TB'),
    includeContracts: !argv.includes('--no-contracts'),
    outPath: typeof outPath === 'string' ? outPath : null,
  });
  if (res.outPath || argv.includes('--json')) {
    const { content, ...summary } = res;
    console.log(JSON.stringify(summary, null, 2));
  } else {
    process.stdout.write(res.content);
  }
  if (!res.syntaxCheck.valid) process.exitCode = 1;
} else if (cmd === 'export-drawio') {
  const depthRaw = option('depth', '-1');
  const depth = Number.isFinite(Number(depthRaw)) ? parseInt(String(depthRaw), 10) : -1;
  const outPath = option('out', null);
  const res = exportDrawio({
    bundlePath: file,
    mode: option('mode', 'auto'),
    depth,
    detail: option('detail', 'detailed'),
    layout: option('layout', 'deps-top'),
    edgeFilter: option('edge-filter', 'all'),
    feature: option('feature', null),
    includeContracts: !argv.includes('--no-contracts'),
    outPath: typeof outPath === 'string' ? outPath : null,
  });
  if (res.outPath || argv.includes('--json')) {
    const { content, ...summary } = res;
    console.log(JSON.stringify(summary, null, 2));
  } else {
    process.stdout.write(res.content);
  }
  if (!res.xmlCheck.valid) process.exitCode = 1;
} else if (cmd === 'mcp') {
  process.argv[2] = file;
  await import('../src/mcp-server.mjs');
} else {
  const loaded = read(file);
  const twin = loaded.kind === 'ProjectBundle' && loaded.twin ? loaded.twin : loaded;
  const args = { id, stageId: id, scenarioId: id, featureId: id, symbol: id, feature: positional[2] };
  let output;
  if (cmd === 'features') output = query(twin, 'list_features', args).data;
  else if (cmd === 'explain') output = query(twin, 'explain_feature', args).data;
  else if (cmd === 'scenarios') output = query(twin, 'list_scenarios', args).data;
  else if (cmd === 'scenario') output = query(twin, 'trace_scenario', args).data;
  else if (cmd === 'stage') output = query(twin, 'explain_stage', args).data;
  else if (cmd === 'paths') output = query(twin, 'compare_declared_and_observed_path', args).data;
  else if (cmd === 'impact') output = query(twin, 'analyze_feature_impact', args).data;
  else if (cmd === 'edit-contract') output = query(twin, 'get_edit_contract', args).data;
  else if (cmd === 'slice') output = query(twin, 'get_internal_call_slice', args).data;
  else if (cmd === 'runtime-modules') output = query(twin, 'list_runtime_modules', args).data;
  else if (cmd === 'runtime-module') output = query(twin, 'explain_runtime_module', args).data;
  else if (cmd === 'runtime-contract') output = query(twin, 'get_runtime_module_contract', args).data;
  else if (cmd === 'diagnostics') output = query(twin, 'get_diagnostics', args).data;
  else if (cmd === 'symbol') output = query(twin, 'explain_symbol', { ...args, symbol: id }).data;
  else if (cmd === 'flow') output = query(twin, 'get_stage_flow', twin.stages?.[id] ? { ...args, stageId: id } : { ...args, symbol: id }).data;
  else if (cmd === 'branches') output = query(twin, 'list_branches', { ...args, symbol: id }).data;
  else if (cmd === 'types') output = query(twin, 'list_types', { ...args, q: id }).data;
  else if (cmd === 'type') output = query(twin, 'explain_type', { ...args, type: id }).data;
  else if (cmd === 'map') {
    const viewId = id || 'view:features';
    const target = positional[2];
    const view = buildView(twin, viewId, { feature: target, stage: target, type: target, symbol: target, id: viewId });
    if (option('format', 'json') === 'mermaid') output = viewId === 'view:feature-chain' && target ? renderFeature(twin, target) : mermaid(view);
    else output = view;
  } else if (cmd === 'render') {
    const out = option('out', 'feature-map.html');
    writeRaw(out, renderHtml(twin));
    console.log(JSON.stringify({ out, bytes: fs.statSync(out).size }));
    process.exit(0);
  } else throw new Error(`unknown command: ${cmd}`);
  console.log(typeof output === 'string' ? output : JSON.stringify(output, null, 2));
}
