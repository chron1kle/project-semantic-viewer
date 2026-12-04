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

const argv = process.argv.slice(2);
const cmd = argv[0];
const positional = argv.slice(1).filter((x) => !x.startsWith('--'));
const file = positional[0];
const id = positional[1];
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? (argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1] : true) : fallback;
};

if (!cmd || cmd === 'help' || cmd === '--help') {
  console.log(`PSIL v${'0.5.0'} 功能地图 CLI
  psil compile <project.psil.json|project.bundle.json> [--out twin.json] [--verify-source]
  psil draft <project.bundle.json|project.psil.json> [--root dir] [--out draft.json] [--apply] [--no-candidates]
  psil verify <project.bundle.json> [--root <projectDir>]   # 执行 psil-tests 中的测试案例
  psil validate <project.psil.json|project.bundle.json>
  psil migrate <0.4-project.psil.json> [--out migration-draft.json]
  psil features|explain|scenarios|scenario|stage|paths|impact|edit-contract|slice|runtime-modules|runtime-module|runtime-contract|diagnostics <twin.json> [id]
  psil symbol|flow|branches|types|type <twin.json> [id|query]
  psil map <twin.json> [view:features|view:feature-chain|view:stage|view:flow|view:types|view:evidence|view:runtime] [feature-or-stage-id] [--format mermaid]
  psil render <twin.json> [--out feature-map.html]
  psil mcp <twin.json>
  工具列表: ${TOOLS.join(', ')}`);
  process.exit(0);
}

if (cmd === 'verify') {
  const { report } = runTests({ bundlePath: file, projectRoot: option('root', undefined) });
  console.log(JSON.stringify({ out: file, protocol: report.protocol, summary: report.summary }, null, 2));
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
  const twin = isBundle ? compileBundle(file, { verifySource }) : compile(file, { verifySource });
  const out = option('out', isBundle ? file : 'project-twin.json');
  if (isBundle) { input.twin = twin; fs.writeFileSync(out, JSON.stringify(input)); } else write(out, twin);
  const errors = twin.diagnostics.filter((d) => d.severity === 'error').length;
  const hierarchyDiagnostics = twin.diagnostics.filter((d) => ['MULTIPLE_TOP_LEVEL_BUNDLES', 'SUB_BUNDLE_MISSING', 'SUB_BUNDLE_CYCLE', 'SUB_BUNDLE_INVALID', 'SIBLING_BOUNDARY_UNDECLARED', 'SIBLING_BOUNDARY_VIOLATION', 'SIBLING_OWNERSHIP_OVERLAP', 'SIBLING_CONTRACT_AMBIGUITY', 'PARENT_BUNDLE_MISSING', 'PARENT_BUNDLE_MISMATCH', 'SUB_BUNDLE_ID_MISMATCH'].includes(d.code));
  console.log(JSON.stringify({ out, formatVersion: twin.formatVersion, mode: twin.build?.mode || 'ast', coverage: twin.coverage, diagnostics: twin.diagnostics.length, errors, ...(twin.bundleHierarchy ? { bundleHierarchy: { role: twin.bundleHierarchy.role, subBundleCount: twin.bundleHierarchy.subBundleCount, totalDescendants: twin.bundleHierarchy.totalDescendants, boundaryStatus: twin.bundleHierarchy.boundaryVerification?.status, discoveryStatus: twin.bundleHierarchy.discovery?.status || null } } : {}), ...(hierarchyDiagnostics.length ? { hierarchyDiagnostics } : {}), integrity: { protocolHash: twin.integrity.protocolHash, featureModelHash: twin.integrity.featureModelHash } }, null, 2));
  if (errors) process.exitCode = 1;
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
