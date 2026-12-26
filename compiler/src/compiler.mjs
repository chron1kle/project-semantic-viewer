import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { read, sha, canonicalHash, diag, glob, walk, slash, stableIds } from './util.mjs';
import { extractTypeScriptFacts, resolveTsRuntime } from './ts-provider.mjs';
import { lexicalFacts } from './lexical.mjs';
import { parseAnnotations, parseModuleAnnotations } from './annotations.mjs';
import { buildSkeletonFacts, skeletonAnnotationIndex, skeletonEvidence, skeletonEntrypoints, skeletonSlices, normalizeInterfaceStages, SKELETON_EXTRACTOR } from './skeleton.mjs';
import { buildSkeletonBehavior, applySymbolPatches, narrativeStats, narrativeDiagnostics, DECLARED } from './behavior.mjs';
import { verifySource } from './verify-source.mjs';
import { buildTerritory, withHierarchyTerritory, territoryDiagnostics } from './territory.mjs';
import { declaredOrder, comparePath, pathEvidence } from './paths.mjs';
import { validateModel, validateSecurityRisks, uniqueDiagnostics } from './validator.mjs';
import { evaluateReleaseGate } from './release-gate.mjs';
import { checkTwin } from './schema.mjs';
import { isCoordinatorProtocol, validateBundleHierarchy } from './hierarchy.mjs';

const COMPILER_VERSION = '0.5.0';
const labelOf = (id) => String(id || '').split(':').pop();

function revisionOf(base) {
  try { return `git:${execSync('git rev-parse HEAD', { cwd: base, encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim()}`; }
  catch { return 'working-tree'; }
}

function safeTerritory({ protocol, protocolPath, bindings, hierarchy = null }) {
  try {
    const base = path.resolve(path.dirname(protocolPath), protocol.project?.root || '.');
    const childDirs = (hierarchy?.subBundles || []).map((child) => child.resolvedPath
      ? slash(path.relative(base, path.dirname(child.resolvedPath)))
      : null).filter((dir) => dir && dir !== '.' && !dir.startsWith('..'));
    const territory = buildTerritory({ protocol, base, bindings, excludeDirs: childDirs });
    return withHierarchyTerritory({ territory, hierarchy, base });
  } catch { return null; }
}

function ownedFiles(protocol) {
  const out = new Set();
  const visit = (n) => {
    for (const f of n.files || []) out.add(f.path);
    for (const c of n.children || []) visit(c);
  };
  for (const h of protocol.hierarchy || []) visit(h);
  return [...out];
}

function discover(base, tracked, excluded) {
  const inc = tracked.map(glob);
  const exc = excluded.map(glob);
  return walk(base).map((p) => slash(path.relative(base, p))).filter((p) => inc.some((r) => r.test(p)) && !exc.some((r) => r.test(p))).sort();
}

function stageIndex(protocol) {
  const index = {};
  for (const s of protocol.scenarios || []) {
    for (const st of s.stages || []) index[st.id] = { ...st, scenario: s.id, feature: s.feature, outcome: s.outcome, order: declaredOrder(s) };
  }
  return index;
}

function buildSymbolIndex(symbols) {
  const byId = new Map();
  const byName = new Map();
  const byFile = new Map();
  for (const s of symbols) {
    byId.set(s.id, s);
    if (!byName.has(s.name)) byName.set(s.name, []);
    byName.get(s.name).push(s);
    if (!s.file) continue;
    if (!byFile.has(s.file)) byFile.set(s.file, []);
    byFile.get(s.file).push(s);
  }
  return { byId, byName, byFile };
}

function callTarget(call, index) {
  if (call.targetSymbol?.startsWith('ts:')) return call.targetSymbol;
  const object = String(call.object || '').replace(/\?\./g, '.');
  const tail = object.split('.').pop().replace(/\(.*$/, '');
  const named = call.targetSymbol?.startsWith('name:')
    ? index.byName.get(call.targetSymbol.slice(5)) || []
    : index.byName.get(tail) || [];
  if (!named.length) return null;
  return (named.find((s) => s.file === call.file) || named[0]).id;
}

function sliceFrom(root, calls, index, maxDepth = 10, maxNodes = 500) {
  if (!root) return { root: null, nodes: [], edges: [], truncated: false };
  const adjacency = new Map();
  for (const c of calls) {
    const to = callTarget(c, index);
    if (!c.subject || !to) continue;
    if (!adjacency.has(c.subject)) adjacency.set(c.subject, []);
    adjacency.get(c.subject).push({ from: c.subject, to, callee: c.object, file: c.file, line: c.location?.line || null, guarantee: c.targetSymbol?.startsWith('ts:') ? 'symbol-resolved' : c.targetSymbol ? 'name-resolved' : 'static-call-present', factId: c.id });
  }
  for (const list of index.byFile.values()) {
    list.sort((a, b) => a.line - b.line);
    for (let i = 0; i < list.length; i++) {
      const parent = list[i];
      if (!parent.endLine || parent.endLine <= parent.line) continue;
      for (let j = i + 1; j < list.length; j++) {
        const child = list[j];
        if (child.line >= parent.endLine) break;
        if (child.endLine > parent.endLine) continue;
        if (!adjacency.has(parent.id)) adjacency.set(parent.id, []);
        adjacency.get(parent.id).push({ from: parent.id, to: child.id, callee: '<nested>', file: parent.file, line: child.line, guarantee: 'lexical-containment', factId: null });
      }
    }
  }
  const nodes = [root];
  const seen = new Set([root]);
  const edges = [];
  const queue = [[root, 0]];
  let truncated = false;
  while (queue.length) {
    const [id, depth] = queue.shift();
    if (depth >= maxDepth) { truncated = true; continue; }
    for (const e of adjacency.get(id) || []) {
      edges.push(e);
      if (seen.has(e.to)) continue;
      if (nodes.length >= maxNodes) { truncated = true; break; }
      seen.add(e.to);
      nodes.push(e.to);
      queue.push([e.to, depth + 1]);
    }
  }
  return { root, nodes, edges, truncated };
}

function findSymbolForAnnotation(annotation, symbols, source) {
  const candidates = symbols.filter((s) => s.file === annotation.file);
  const explicit = annotation.symbol;
  if (explicit) {
    const byName = candidates.filter((s) => s.name === explicit || s.id.endsWith(`#${explicit}`) || s.name.endsWith(`.${explicit}`));
    const near = byName.find((s) => s.line >= annotation.line && s.line <= annotation.endLine + 4);
    return near || byName[0] || null;
  }
  const nearDoc = candidates.find((s) => s.jsDocStart !== null && Math.abs(s.jsDocStart - annotation.line) <= 1);
  if (nearDoc) return nearDoc;
  const lines = source.split('\n');
  const following = lines.slice(annotation.line, annotation.endLine + 6).join('\n');
  const m = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/.exec(following);
  const name = m?.[1] || m?.[2];
  return name ? candidates.find((s) => s.name === name || s.id.endsWith(`#${name}`)) || null : null;
}

function resolveBindings(protocol, annotations, symbols, sources, stages) {
  const bindings = [];
  const bound = new Set();
  for (const a of annotations) {
    if (a.syntax !== 'stage') continue;
    const stage = stages[a.stage] || null;
    if (!stage) {
      bindings.push({ stage: a.stage, scenario: a.scenario, status: 'broken', file: a.file, line: a.line, symbol: a.symbol, guarantee: null, reason: 'unknown-stage' });
      continue;
    }
    const symbol = findSymbolForAnnotation(a, symbols, sources.get(a.file) || '');
    bindings.push({
      stage: stage.id, scenario: a.scenario || stage.scenario, feature: stage.feature, file: a.file, line: a.line,
      symbol: symbol?.id || a.symbol || null, symbolName: symbol?.name || a.symbol || null,
      status: symbol ? 'resolved' : 'broken', role: 'implementedBy',
      guarantee: symbol ? (symbol.lexical ? 'lexical-presence' : 'symbol-resolved') : null,
      implements: a.implements, inputs: a.inputs, outputs: a.outputs, reads: a.reads, writes: a.writes,
      effects: a.effects, preconditions: a.preconditions, postconditions: a.postconditions, failures: a.failures,
      branches: a.branches || [],
      explain: a.explain, evidenceIds: a.failures.map((f) => f.mapsTo), source: 'stage-annotation',
    });
    bound.add(stage.id);
  }
  for (const indexed of protocol.annotationIndex || []) {
    if (!indexed.stage || bound.has(indexed.stage)) continue;
    const stage = stages[indexed.stage];
    const symbol = symbols.find((s) => s.file === indexed.file && (s.name === indexed.symbol || s.id.endsWith(`#${indexed.symbol}`)));
    bindings.push({
      stage: indexed.stage, scenario: stage?.scenario || null, feature: stage?.feature || null, file: indexed.file,
      symbol: symbol?.id || null, symbolName: indexed.symbol, status: symbol ? 'resolved' : 'broken',
      role: 'implementedBy', guarantee: symbol ? 'symbol-resolved' : null, source: 'annotationIndex',
    });
    bound.add(indexed.stage);
  }
  for (const stage of Object.values(stages)) {
    if (bound.has(stage.id)) continue;
    bindings.push({ stage: stage.id, scenario: stage.scenario, feature: stage.feature, status: 'missing', symbol: null, guarantee: null, role: 'implementedBy', source: 'declaration' });
  }
  return bindings;
}

function discoverEntrypoints(protocol, sources, symbols, bindings, stages) {
  const found = [];
  for (const s of protocol.scenarios || []) {
    const trigger = s.trigger || {};
    const operation = trigger.operation || trigger.command || trigger.topic || trigger.event || trigger.schedule || '';
    const raw = String(operation);
    const pathToken = raw.split(/\s+/).find((x) => x.startsWith('/')) || null;
    const literals = [raw, raw.split('#')[0], pathToken].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i);
    let entry = null;
    let file = null;
    let matchedLiteral = null;
    let declaredEntry = false;
    if (trigger.entry?.file && trigger.entry?.symbol) {
      entry = symbols.find((s) => s.file === trigger.entry.file
        && (s.name === trigger.entry.symbol || s.id.endsWith(`#${trigger.entry.symbol}`))) || null;
      if (entry) {
        file = trigger.entry.file;
        declaredEntry = true;
        matchedLiteral = raw || null;
      }
    }
    if (!declaredEntry && trigger.type !== 'failure') {
      for (const literal of literals) {
        for (const [name, source] of sources) {
          if (source.includes(literal)) { file = name; matchedLiteral = literal; break; }
        }
        if (file) break;
      }
    }
    let failureSourceSymbol = null;
    if (trigger.type === 'failure' && trigger.source) {
      const sourceBinding = bindings.find((b) => b.stage === trigger.source && b.status === 'resolved');
      failureSourceSymbol = symbols.find((x) => x.id === sourceBinding?.symbol)?.id || null;
    }
    if (file && !declaredEntry) {
      const foundSource = sources.get(file);
      const line = foundSource.slice(0, foundSource.indexOf(matchedLiteral)).split('\n').length;
      const inFile = symbols.filter((x) => x.file === file);
      entry = inFile.find((x) => x.line <= line + 3 && x.endLine >= line) || inFile.find((x) => x.line >= line && x.line <= line + 12) || null;
    }
    if (!entry) {
      const first = (s.stages || [])[0];
      entry = symbols.find((x) => x.id === bindings.find((b) => b.stage === first?.id)?.symbol) || null;
    }
    found.push({
      id: `entrypoint:${s.id}`, scenario: s.id, feature: s.feature, type: trigger.type || 'unknown',
      operation, file: file || entry?.file || null, symbolId: entry?.id || null,
      failureSourceSymbol, matchedLiteral: matchedLiteral || null,
      entrySource: declaredEntry ? 'protocol-entry' : 'boundary-provider',
      confidence: declaredEntry ? 'declared-entrypoint' : file && entry ? 'declared-trigger' : entry ? 'inferred-from-first-stage' : 'missing',
    });
  }
  for (const entry of found) {
    if (entry.type !== 'failure' || entry.confidence === 'declared-entrypoint') continue;
    const sibling = found.find((x) => x.feature === entry.feature && ['declared-trigger', 'declared-entrypoint'].includes(x.confidence) && x.symbolId);
    if (sibling) {
      entry.symbolId = sibling.symbolId;
      entry.file = sibling.file;
      entry.confidence = 'inherited-feature-boundary';
      entry.inheritedFrom = sibling.scenario;
    }
  }
  const candidates = [];
  const patterns = [
    [/\.(?:get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g, 'http'],
    [/@Command\(\s*['"]([^'"]+)['"]/g, 'cli'],
    [/(?:subscribe|consume)\(\s*['"]([^'"]+)['"]/g, 'message'],
    [/(?:cron|schedule)\(\s*['"]([^'"]+)['"]/g, 'cron'],
  ];
  for (const [name, source] of sources) {
    for (const [re, type] of patterns) {
      for (const m of source.matchAll(re)) candidates.push({ type, operation: m[1], file: name, line: source.slice(0, m.index).split('\n').length, source: 'boundary-provider' });
    }
  }
  return { scenarios: found, candidates };
}

function foldingSource(stage, binding, sliceHit) {
  if (binding?.status === 'resolved' && binding.file && binding.line) return { source: 'explicit-stage-annotation', confidence: 'high' };
  if (stage.stateTransition || (stage.failures || []).length) return { source: 'feature-scenario-declaration', confidence: 'high' };
  const name = binding?.symbolName || '';
  if (/Port|Client|Adapter|Gateway|Repository|publish|emit|send/i.test(name)) return { source: 'port-boundary', confidence: 'high' };
  if (/transaction|commit|rollback|confirm/i.test(name)) return { source: 'transaction-boundary', confidence: 'high' };
  if ((stage.reads || []).length || (stage.writes || []).length) return { source: 'external-resource', confidence: 'high' };
  if (stage.stateTransition) return { source: 'state-transition', confidence: 'high' };
  if (sliceHit) return { source: 'name-inference', confidence: 'inferred' };
  return { source: 'declared-only', confidence: 'none' };
}

function normalizeBranchCondition(text) {
  return String(text || '').toLowerCase().replace(/[`'"\s]/g, '').replace(/[()]/g, '');
}

function alignDeclaredBranches(declared = [], decisions = []) {
  return declared.map((branch) => {
    const needle = normalizeBranchCondition(branch.condition);
    const hits = needle
      ? decisions.filter((decision) => {
          const observed = normalizeBranchCondition(decision.condition);
          if (observed && (observed.includes(needle) || needle.includes(observed))) return true;
          return (decision.arms || []).some((arm) => normalizeBranchCondition(arm.arm).includes(needle));
        })
      : [];
    return {
      ...branch,
      observed: hits.length > 0,
      decisionIds: hits.map((decision) => decision.id),
      guarantee: hits.length ? 'static-observed' : 'declared-only',
    };
  });
}

function implementationSummary(symbol, decisions = [], calls = []) {
  if (!symbol) return null;
  const arms = decisions.reduce((total, decision) => total + (decision.arms || []).length, 0);
  return {
    symbol: symbol.id,
    symbolName: symbol.name,
    kind: symbol.kind,
    file: symbol.file,
    line: symbol.line,
    endLine: symbol.endLine,
    signature: symbol.signature || null,
    doc: symbol.doc || null,
    params: symbol.params || [],
    returnType: symbol.returnType || null,
    async: Boolean(symbol.async),
    exits: symbol.exits || [],
    decisionIds: decisions.map((decision) => decision.id),
    decisionCount: decisions.length,
    branchCount: arms,
    typeRefs: symbol.typeRefs || [],
    typeCount: new Set((symbol.typeRefs || []).map((ref) => ref.resolvedId).filter(Boolean)).size,
    callCount: calls.length,
    guarantee: decisions.length ? 'static-observed' : 'declared-only',
  };
}

function indexBySymbol(items, key = 'symbol') {
  const map = new Map();
  for (const item of items || []) {
    const id = item[key];
    if (!id) continue;
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(item);
  }
  return map;
}

function buildRuntimeModules({ protocol, annotations, calls, index, bindings, stages, evidence, inputs, decisions = [] }) {
  const declared = new Map((protocol.runtimeModules || []).map((m) => [m.id, { ...m }]));
  for (const a of annotations.filter((x) => x.syntax === 'module')) {
    const m = declared.get(a.module) || { id: a.module, name: a.module, kind: 'runtime', symbols: [] };
    m.symbols = [...(m.symbols || []), ...(a.symbols || []).map((symbol) => ({ file: a.file, symbol }))];
    m.conditions = [...(m.conditions || []), ...(a.conditions || [])];
    m.inputs = [...(m.inputs || []), ...(a.inputs || [])];
    m.outputs = [...(m.outputs || []), ...(a.outputs || [])];
    m.consumers = [...(m.consumers || []), ...(a.consumers || [])];
    m.contracts = [...(m.contracts || []), ...(a.contracts || [])];
    m.state = [...(m.state || []), ...(a.state || [])];
    if (a.implements?.length) m.features = [...(m.features || []), ...a.implements];
    if (a.explain) m.explain = a.explain;
    declared.set(a.module, m);
  }

  const stageBySymbol = new Map();
  for (const b of bindings) if (b.status === 'resolved' && b.symbol) stageBySymbol.set(b.symbol, b.stage);
  const contractIds = new Set((protocol.contracts || []).map((c) => c.id));
  const result = {};
  for (const m of declared.values()) {
    const symbolIds = [...new Set((m.symbols || []).flatMap((s) => {
      const hit = (index.byName.get(s.symbol) || []).find((x) => x.file === s.file);
      return hit ? [hit.id] : [];
    }))];
    const own = new Set(symbolIds);
    const callers = [];
    const callees = [];
    for (const c of calls) {
      const to = callTarget(c, index);
      const conditioned = c.conditionPath || null;
      if (own.has(c.subject)) callees.push({ callee: c.object, targetSymbol: to, location: c.location, condition: conditioned, decisionId: c.branchId || null, guarantee: to?.startsWith('ts:') ? 'symbol-resolved' : 'static-call-present', factId: c.id });
      if (to && own.has(to)) callers.push({ caller: c.subject, file: c.file, line: c.location?.line || null, condition: conditioned, decisionId: c.branchId || null, guarantee: to?.startsWith('ts:') ? 'symbol-resolved' : 'static-call-present', factId: c.id });
    }
    const moduleDecisions = decisions.filter((decision) => own.has(decision.symbol));
    const typeIds = [...new Set(symbolIds.flatMap((id) => (index.byId.get(id)?.typeRefs || []).map((ref) => ref.resolvedId).filter(Boolean)))];
    const callerStages = [...new Set(callers.map((c) => stageBySymbol.get(c.caller)).filter(Boolean))];
    const boundStages = [...new Set(symbolIds.map((id) => stageBySymbol.get(id)).filter(Boolean))];
    const stageDetails = [...new Set([...boundStages, ...callerStages])].map((id) => stages[id]).filter(Boolean);
    const features = [...new Set([...(m.features || []), ...stageDetails.map((s) => s.feature).filter(Boolean)])];
    const inputSources = [
      ...(m.inputs || []),
      ...callerStages.map((id) => ({ source: `stage:${id}`, feature: stages[id]?.feature || null, kind: 'stage-caller' })),
      ...[...new Set(callers.map((c) => c.file))].map((file) => ({ source: `file:${file}`, kind: 'call-site' })),
    ];
    const outputConsumers = [
      ...(m.outputs || []),
      ...(m.consumers || []).map((consumer) => ({ consumer })),
      ...callerStages.map((id) => ({ consumer: id, feature: stages[id]?.feature || null, kind: 'stage-caller' })),
    ];
    const stateLinks = [
      ...(m.state || []),
      ...stageDetails.flatMap((s) => [
        ...(s.reads || []).map((resource) => ({ resource, mode: 'read', stage: s.id })),
        ...(s.writes || []).map((resource) => ({ resource, mode: 'write', stage: s.id })),
        ...(s.effects || []).map((effect) => ({ resource: effect, mode: 'effect', stage: s.id })),
      ]),
    ];
    const moduleEvidence = evidence.filter((e) => symbolIds.includes(e.implementationUnit));
    result[m.id] = {
      ...m,
      symbolIds,
      callers: callers.slice(0, 80),
      callees: callees.slice(0, 80),
      inputSources,
      outputConsumers,
      stateLinks,
      features,
      stages: stageDetails.map((s) => s.id),
      decisionIds: moduleDecisions.map((decision) => decision.id),
      decisionCount: moduleDecisions.length,
      branches: moduleDecisions.map((decision) => ({
        condition: decision.condition, arms: (decision.arms || []).map((arm) => arm.arm), line: decision.line,
      })),
      typeIds,
      evidenceIds: moduleEvidence.map((e) => e.id),
      guarantee: moduleEvidence.map((e) => e.guarantee).filter(Boolean).sort().pop() || 'declared-only',
      unresolvedSymbols: (m.symbols || []).filter((s) => !(index.byName.get(s.symbol) || []).some((x) => x.file === s.file)).map((s) => `${s.file}#${s.symbol}`),
      diagnostics: [],
    };
  }
  for (const m of Object.values(result)) {
    if (m.unresolvedSymbols.length) m.diagnostics.push({ code: 'RUNTIME_MODULE_UNRESOLVED', severity: 'error', message: `${m.id} has unresolved symbols: ${m.unresolvedSymbols.join(', ')}`, scope: m.id });
    for (const c of m.contracts || []) if (!contractIds.has(c)) m.diagnostics.push({ code: 'RUNTIME_INPUT_UNRESOLVED', severity: 'warning', message: `${m.id} references unknown contract ${c}`, scope: m.id });
    if ((m.outputs || []).length && !outputHasConsumer(m)) m.diagnostics.push({ code: 'RUNTIME_OUTPUT_UNCONSUMED', severity: 'warning', message: `${m.id} declares outputs without a resolved consumer`, scope: m.id });
    if ((m.state || []).length && !m.evidenceIds.length && !m.callers.length && !m.callees.length) m.diagnostics.push({ code: 'RUNTIME_STATE_UNEVIDENCED', severity: 'warning', message: `${m.id} declares state linkage without static evidence`, scope: m.id });
  }
  return result;
}

function outputHasConsumer(m) {
  return (m.outputConsumers || []).some((o) => o.consumer || o.feature || o.kind === 'stage-caller');
}

function merkle(node, semanticHashes) {
  const children = (node.children || []).map((c) => merkle(c, semanticHashes));
  const files = (node.files || []).map((f) => semanticHashes[f.path] || '');
  return sha(canonicalHash({ id: node.id, constraints: node.constraints || null, children: children.sort(), files: files.sort() }));
}

function makePaths(protocol, stages, bindings, slices, entrypoints) {
  const paths = {};
  for (const s of protocol.scenarios || []) {
    const declared = declaredOrder(s);
    const resolved = new Map(bindings.filter((b) => b.scenario === s.id && b.status === 'resolved').map((b) => [b.stage, b]));
    const staticAnnotated = declared.filter((id) => resolved.has(id));
    const slice = slices[s.id] || { nodes: [] };
    const rank = new Map(slice.nodes.map((id, i) => [id, i]));
    const hit = [...resolved.entries()]
      .filter(([, b]) => rank.has(b.symbol))
      .map(([id, b]) => ({ id, index: rank.get(b.symbol), symbol: b.symbol }))
      .sort((a, b) => a.index - b.index);
    const tested = pathEvidence(s, s.id, 'testEvidence', 'testCase');
    const runtime = pathEvidence(s, s.id, 'runtimeEvidence', 'traceId');
    paths[s.id] = {
      declared,
      staticAnnotated,
      staticSliced: hit.map((x) => x.id),
      slice: { root: slice.root, nodes: slice.nodes, edges: slice.edges.length, truncated: slice.truncated },
      tested: tested.stages,
      testedEvidenceIds: tested.evidenceIds,
      runtime: runtime.stages,
      runtimeEvidenceIds: runtime.evidenceIds,
      comparison: comparePath(declared, { staticAnnotated, staticSliced: hit.map((x) => x.id), tested: tested.stages, runtime: runtime.stages }),
      guarantees: {
        staticAnnotated: 'symbol-resolved',
        staticSliced: 'static-call-present',
        tested: 'test-case-bound',
        runtime: 'trace-observed',
      },
    };
  }
  return paths;
}

function makeCoverage(protocol, stages, bindings, paths, slices, decisions = [], types = []) {
  const features = protocol.features || [];
  const scenarios = protocol.scenarios || [];
  const outcomes = protocol.outcomes || [];
  const stageList = Object.values(stages);
  const completeFeatures = features.filter((f) => (f.actors || []).length && (f.channels || []).length && (f.input || (f.input && f.input.contract)) && (f.outcomes || []).length).length;
  const completeScenarios = scenarios.filter((s) => s.trigger && s.outcome && (s.stages || []).length && Object.keys(paths[s.id]?.comparison?.layers || {}).length === 4).length;
  const boundStages = stageList.filter((s) => bindings.some((b) => b.stage === s.id && b.status === 'resolved')).length;
  const verifiedOutcomes = outcomes.filter((o) => scenarios.some((s) => s.outcome === o.id && ((paths[s.id]?.tested || []).length || (paths[s.id]?.runtime || []).length))).length;
  const implementationNodes = new Set(Object.values(slices).flatMap((s) => s.nodes)).size;
  const ratio = (a, b) => (b ? Number((a / b).toFixed(4)) : 0);
  const boundStageList = stageList.filter((s) => bindings.some((b) => b.stage === s.id && b.status === 'resolved'));
  const conditioned = boundStageList.filter((s) => (s.implementation?.decisionCount || 0) > 0).length;
  const typeLinked = boundStageList.filter((s) => (s.implementation?.typeCount || 0) > 0).length;
  return {
    featureCoverage: ratio(completeFeatures, features.length),
    scenarioCoverage: ratio(completeScenarios, scenarios.length),
    stageBindingCoverage: ratio(boundStages, stageList.length),
    outcomeEvidenceCoverage: ratio(verifiedOutcomes, outcomes.length),
    branchCoverage: ratio(conditioned, boundStageList.length),
    typeLinkCoverage: ratio(typeLinked, boundStageList.length),
    semanticCompressionRate: stageList.length ? Number((implementationNodes / stageList.length).toFixed(2)) : 0,
    implementationNodes,
    stageCount: stageList.length,
    evidenceScale: {
      features: features.length, scenarios: scenarios.length, stages: stageList.length, outcomes: outcomes.length,
      decisions: decisions.length, types: types.length,
      trackedFiles: 0, symbols: 0, calls: 0, facts: 0,
    },
  };
}

function compileFromSkeleton({ protocolPath, protocol, options, startedAt, mark, testReport = null, hierarchyResult = null }) {
  const effectiveBundlePath = options.bundlePath || protocolPath;
  const skeletonProtocol = {
    ...protocol,
    annotationIndex: [...(protocol.annotationIndex || []), ...skeletonAnnotationIndex(protocol)],
  };
  const facts = buildSkeletonFacts(skeletonProtocol);
  const symbols = facts.symbols;
  const calls = facts.calls;
  const behavior = buildSkeletonBehavior(skeletonProtocol, symbols);
  applySymbolPatches(symbols, behavior.symbolPatches);
  const symbolIndex = buildSymbolIndex(symbols);
  const callsBySubject = indexBySymbol(calls, 'subject');
  const stages = stageIndex(skeletonProtocol);
  const bindings = resolveBindings(skeletonProtocol, [], symbols, new Map(), stages);
  const testByInterface = new Map();
  for (const r of testReport?.results || []) {
    if (!testByInterface.has(r.interface)) testByInterface.set(r.interface, []);
    testByInterface.get(r.interface).push(r);
  }
  const allPassed = (id) => {
    const rows = testByInterface.get(id);
    return rows && rows.length > 0 && rows.every((r) => r.status === 'passed');
  };
  for (const b of bindings) {
    const inf = (skeletonProtocol.interfaces || []).find((x) => normalizeInterfaceStages(x).includes(b.stage));
    if (inf && b.status === 'resolved') {
      b.interface = inf.id;
      b.language = (inf.links || [])[0]?.language || inf.language || 'unknown';
      b.guarantee = allPassed(inf.id) ? 'verified-by-test' : 'declared-interface';
      b.source = allPassed(inf.id) ? 'test-case' : 'interface-skeleton';
    }
  }
  const entrypoints = skeletonEntrypoints(skeletonProtocol, bindings, stages);
  const slices = skeletonSlices(skeletonProtocol, bindings);
  mark('skeleton-facts');

  const evidence = skeletonEvidence(skeletonProtocol, bindings);
  if (testReport) {
    for (const ev of evidence) {
      const rows = testByInterface.get(ev.interface) || [];
      ev.testCase = rows.map((r) => ({ status: r.status, testRef: r.testRef || null, error: r.error || null }));
      if (rows.length && rows.every((r) => r.status === 'passed')) {
        ev.guarantee = 'verified-by-test';
        ev.source = 'test-case';
        ev.level = 'E2';
      }
    }
  }
  const byStage = new Map();
  for (const ev of evidence) byStage.set(ev.stage, [...(byStage.get(ev.stage) || []), ev]);

  const stageObjects = {};
  for (const [id, st] of Object.entries(stages)) {
    const binding = bindings.find((b) => b.stage === id && b.status === 'resolved') || bindings.find((b) => b.stage === id) || null;
    const symbol = binding?.symbol ? symbolIndex.byId.get(binding.symbol) || null : null;
    const declaredBranches = [...(st.branches || []), ...(binding?.branches || [])].filter((branch, index, list) =>
      list.findIndex((item) => item.condition === branch.condition) === index);
    const stageDecisions = binding?.symbol ? behavior.decisionsForStage(id, binding.symbol) : [];
    const implementation = implementationSummary(symbol, stageDecisions, binding?.symbol ? callsBySubject.get(binding.symbol) || [] : []);
    if (implementation && stageDecisions.length) implementation.guarantee = DECLARED;
    const owner = (skeletonProtocol.interfaces || []).find((x) => normalizeInterfaceStages(x).includes(id));
    stageObjects[id] = {
      ...st, binding, bindings: bindings.filter((b) => b.stage === id), evidence: byStage.get(id) || [],
      folding: { source: 'interface-skeleton', confidence: 'high', sliceHit: true },
      explain: st.explain || (owner?.explain && owner.explain !== st.name ? owner.explain : null),
      preconditions: binding?.preconditions || [], postconditions: binding?.postconditions || [],
      branches: declaredBranches,
      branchAlignment: alignDeclaredBranches(declaredBranches, stageDecisions)
        .map((row) => (row.guarantee === 'static-observed' ? { ...row, guarantee: DECLARED } : row)),
      implementation,
    };
  }

  const runtimeModules = buildRuntimeModules({
    protocol: skeletonProtocol, annotations: [], calls, index: symbolIndex,
    bindings, stages, evidence, inputs: facts.imports || [], decisions: behavior.decisions,
  });
  const paths = makePaths(skeletonProtocol, stages, bindings, slices, entrypoints);
  mark('skeleton-model');

  const outcomes = {};
  for (const o of skeletonProtocol.outcomes || []) {
    const reaching = (skeletonProtocol.scenarios || []).filter((s) => s.outcome === o.id).map((s) => s.id);
    outcomes[o.id] = { ...o, reachingScenarios: reaching, exits: reaching.map((sid) => ({
      scenario: sid, kind: o.kind, externalOutput: o.externalOutput,
      implementationUnit: bindings.find((b) => b.scenario === sid && b.status === 'resolved')?.symbol || null,
      evidenceIds: evidence.filter((e) => e.scenario === sid).map((e) => e.id),
      guarantee: 'declared-interface',
    })) };
  }

  const resolvedHierarchy = hierarchyResult || validateBundleHierarchy({ protocol: skeletonProtocol, bundlePath: effectiveBundlePath });
  const diagnostics = uniqueDiagnostics(validateModel({
    protocol: skeletonProtocol, bindings, stages: stageObjects, paths, entrypoints: entrypoints.scenarios,
    bundlePath: effectiveBundlePath, hierarchyResult: resolvedHierarchy, mode: 'skeleton', options,
  }));
  for (const m of Object.values(runtimeModules)) {
    for (const issue of m.diagnostics) diagnostics.push(diag(issue.code, issue.severity, issue.message, { condition: 'RUNTIME_MODULE', scope: m.id }));
  }
  diagnostics.push(...behavior.diagnostics);
  diagnostics.push(...narrativeDiagnostics(skeletonProtocol, options));

  const featureModel = {
    actors: skeletonProtocol.actors || [], channels: skeletonProtocol.channels || [], contracts: skeletonProtocol.contracts || [],
    features: skeletonProtocol.features || [], scenarios: skeletonProtocol.scenarios || [], outcomes: skeletonProtocol.outcomes || [],
    resources: skeletonProtocol.resources || [], effects: skeletonProtocol.effects || [],
    runtimeModules: skeletonProtocol.runtimeModules || [], interfaces: skeletonProtocol.interfaces || [],
  };
  const semanticHashes = {};
  for (const inf of skeletonProtocol.interfaces || []) {
    semanticHashes[inf.id] = canonicalHash(inf);
  }
  const coverage = makeCoverage(skeletonProtocol, stageObjects, bindings, paths, slices, behavior.decisions, behavior.types);
  coverage.typeStateCoverage = behavior.typeStateCoverage.ratio;
  coverage.typeStates = behavior.typeStateCoverage;
  coverage.narrativeCoverage = narrativeStats(skeletonProtocol);
  coverage.territory = safeTerritory({ protocol: skeletonProtocol, protocolPath, bindings, hierarchy: resolvedHierarchy?.hierarchy || null });
  diagnostics.push(...territoryDiagnostics({ territory: coverage.territory, protocol: skeletonProtocol, options }));
  coverage.evidenceScale = {
    features: (skeletonProtocol.features || []).length,
    scenarios: (skeletonProtocol.scenarios || []).length,
    stages: Object.keys(stages).length,
    outcomes: (skeletonProtocol.outcomes || []).length,
    interfaces: (skeletonProtocol.interfaces || []).length,
    decisions: behavior.decisions.length,
    types: behavior.types.length,
    symbols: symbols.length,
    calls: calls.length,
    facts: facts.facts.length,
    resolvedCalls: calls.filter((c) => c.targetSymbol).length,
    trackedFiles: 0,
  };
  const claims = Object.values(stages).map((st) => {
    const b = bindings.find((x) => x.stage === st.id && x.status === 'resolved');
    return {
      id: 'claim:' + st.id + ':implementedBy', subject: st.id, predicate: 'implementedBy', object: b?.symbol || null,
      modality: 'MUST', severity: 'error', verifier: 'declared-interface',
      status: b ? 'verified' : 'unknown', guarantee: b?.guarantee || null,
      evidenceIds: (byStage.get(st.id) || []).map((e) => e.id), certainty: b ? 'declared' : 'unknown',
    };
  });
  const twin = {
    format: 'psil-feature-twin', formatVersion: COMPILER_VERSION,
    build: {
      projectId: skeletonProtocol.project?.id || 'project:unknown',
      sourceRevision: skeletonProtocol.project?.sourceRevision || 'working-tree',
      compilerVersion: COMPILER_VERSION, generatedAt: new Date().toISOString(),
      protocol: path.basename(protocolPath), tsconfig: null,
      mode: 'skeleton', extractor: SKELETON_EXTRACTOR,
      runtime: { node: process.version, platform: process.platform, arch: process.arch },
    },
    project: skeletonProtocol.project || {},
    features: Object.fromEntries((skeletonProtocol.features || []).map((x) => [x.id, x])),
    scenarios: Object.fromEntries((skeletonProtocol.scenarios || []).map((x) => [x.id, x])),
    stages: stageObjects, outcomes,
    actors: Object.fromEntries((skeletonProtocol.actors || []).map((x) => [x.id, x])),
    channels: Object.fromEntries((skeletonProtocol.channels || []).map((x) => [x.id, x])),
    contracts: Object.fromEntries((skeletonProtocol.contracts || []).map((x) => [x.id, x])),
    resources: Object.fromEntries((skeletonProtocol.resources || []).map((x) => [x.id, x])),
    effects: Object.fromEntries((skeletonProtocol.effects || []).map((x) => [x.id, x])),
    entrypoints, paths, diagnostics, coverage,
    integrity: {
      protocolHash: canonicalHash(skeletonProtocol),
      featureModelHash: canonicalHash(featureModel),
      semanticHashes,
      interfaceHash: canonicalHash(skeletonProtocol.interfaces || []),
      artifactHash: null,
    },
    implementationGraph: { symbols, calls, references: [], facts: facts.facts, decisions: behavior.decisions, types: behavior.types },
    typeStateIndex: behavior.typeStateIndex,
    interfaces: Object.fromEntries((skeletonProtocol.interfaces || []).map((x) => [x.id, x])),
    runtimeModules, bindings, evidence, claims,
    hierarchy: skeletonProtocol.hierarchy || [], bundleHierarchy: resolvedHierarchy.hierarchy, files: {}, views: skeletonProtocol.views || [],
  };
  twin.testReport = testReport ? { summary: testReport.summary, generatedAt: testReport.generatedAt } : null;
  twin.knownSecurityRisks = validateSecurityRisks(skeletonProtocol, options).risks;
  twin.releaseGate = evaluateReleaseGate({ protocol: skeletonProtocol, twin, options });
  for (const error of checkTwin(twin)) {
    twin.diagnostics.push(diag('SCHEMA_INVALID', 'error', `twin ${error}`, { condition: 'TWIN_SCHEMA', responsibility: 'compiler' }));
  }
  twin.integrity.artifactHash = sha(JSON.stringify({ ...twin, integrity: { ...twin.integrity, artifactHash: null } }));
  mark('artifact-hash');
  return twin;
}

export function compile(manifest, options = {}) {
  const startedAt = Date.now();
  const profile = process.env.PSIL_PROFILE === '1';
  const mark = (name) => { if (profile) console.error('[psil-profile] ' + name + ' +' + (Date.now() - startedAt) + 'ms'); };
  const protocolPath = path.resolve(manifest);
  const effectiveBundlePath = options.bundlePath || protocolPath;
  const protocol = read(protocolPath);
  if (protocol.kind === 'ProjectBundle') return compileBundle(protocolPath, options);
  const skeletonMode = (protocol.interfaces || []).length > 0 || isCoordinatorProtocol(protocol);
  const testReport = options.testReport || (protocol.kind === 'ProjectBundle' ? protocol.testReport : null) || null;
  if (skeletonMode) {
    const skeletonTwin = compileFromSkeleton({ protocolPath, protocol, options, startedAt, mark, testReport, hierarchyResult: validateBundleHierarchy({ protocol, bundlePath: effectiveBundlePath }) });
    if (options.verifySource && (protocol.interfaces || []).length > 0) {
      const verifyBase = path.resolve(path.dirname(protocolPath), protocol.project?.root || '.');
      const checked = verifySource({ protocol, twin: skeletonTwin, base: verifyBase });
      if (checked.upgrades?.length) {
        const upInf = new Set(checked.upgrades.map((u) => u.interface));
        const upStage = new Set(checked.upgrades.flatMap((u) => u.stages));
        for (const b of skeletonTwin.bindings || []) {
          if (b.status === 'resolved' && b.guarantee === 'declared-interface' && (upInf.has(b.interface) || upStage.has(b.stage))) b.guarantee = 'verified-source';
        }
        for (const ev of skeletonTwin.evidence || []) {
          if (ev.guarantee === 'declared-interface' && (upInf.has(ev.interface) || upStage.has(ev.stage))) ev.guarantee = 'verified-source';
        }
      }
      skeletonTwin.diagnostics.push(...checked.diagnostics);
      skeletonTwin.sourceCheck = checked.summary;
      skeletonTwin.releaseGate = evaluateReleaseGate({ protocol, twin: skeletonTwin, options });
      skeletonTwin.integrity.artifactHash = sha(JSON.stringify({ ...skeletonTwin, integrity: { ...skeletonTwin.integrity, artifactHash: null } }));
    }
    return skeletonTwin;
  }
  const base = path.resolve(path.dirname(protocolPath), protocol.project?.root || '.');
  const tracked = protocol.project?.trackedGlobs || [];
  const files = tracked.length ? discover(base, tracked, protocol.project?.excludedGlobs || []) : ownedFiles(protocol).filter((f) => fs.existsSync(path.join(base, f)));
  const sources = new Map(files.map((f) => [f, fs.readFileSync(path.join(base, f), 'utf8')]));
  mark('discover+read');
  const stages = stageIndex(protocol);

  const annotations = [...sources].flatMap(([file, src]) => parseAnnotations(src, file));
  const stageAnnotations = annotations.filter((a) => a.syntax === 'stage');
  const moduleAnnotations = annotations.filter((a) => a.syntax === 'module');
  const legacyAnnotations = annotations.filter((a) => a.syntax === 'legacy');

  const activeTs = resolveTsRuntime(base);
  const useAst = Boolean(protocol.project?.tsconfig && fs.existsSync(path.join(base, protocol.project.tsconfig)) && activeTs);
  const provider = useAst
    ? extractTypeScriptFacts({ base, files, protocol })
    : lexicalFacts(base, files);
  mark('ast-provider');
  const facts = provider || lexicalFacts(base, files);
  const symbols = facts.symbols || [];
  const calls = facts.calls || [];
  const decisions = facts.decisions || [];
  const codeTypes = facts.types || [];
  const decisionsBySymbol = indexBySymbol(decisions);
  const callsBySubject = indexBySymbol(calls, 'subject');
  const symbolIndex = buildSymbolIndex(symbols);

  const bindings = resolveBindings(protocol, stageAnnotations, symbols, sources, stages);
  const entrypoints = discoverEntrypoints(protocol, sources, symbols, bindings, stages);
  const slices = {};
  for (const s of protocol.scenarios || []) {
    const entry = entrypoints.scenarios.find((e) => e.scenario === s.id);
    slices[s.id] = sliceFrom(entry?.symbolId, calls, symbolIndex);
  }
  mark('bindings+slices');

  const evidence = [];
  const byStage = new Map();
  for (const b of bindings) {
    if (b.status !== 'resolved') continue;
    const callIds = stableIds(calls.filter((c) => c.subject === b.symbol).map((c) => c.id)).slice(0, 20);
    const ev = {
      id: `evidence:stage:${b.stage}`, kind: 'static-symbol', level: 'E2', stage: b.stage, scenario: b.scenario,
      implementationUnit: b.symbol, location: { file: b.file, line: b.line },
      factIds: callIds, guarantee: b.guarantee, certainty: 'observed', source: 'static',
    };
    evidence.push(ev);
    byStage.set(b.stage, [ev]);
  }
  for (const s of protocol.scenarios || []) {
    const slice = slices[s.id];
    const rank = new Map(slice.nodes.map((id, i) => [id, i]));
    for (const b of bindings.filter((x) => x.scenario === s.id && x.status === 'resolved')) {
      if (!rank.has(b.symbol)) continue;
      const ev = {
        id: `evidence:slice:${s.id}:${b.stage}`, kind: 'static-slice', level: 'E3', stage: b.stage, scenario: s.id,
        implementationUnit: b.symbol, factIds: slice.edges.filter((e) => e.from === b.symbol).map((e) => e.factId).filter(Boolean),
        guarantee: 'static-call-present', certainty: 'observed', source: 'static',
      };
      evidence.push(ev);
      byStage.set(b.stage, [...(byStage.get(b.stage) || []), ev]);
    }
    for (const e of s.testEvidence || []) {
      evidence.push({ id: `evidence:test:${s.id}:${e.testCase}`, kind: 'test-case', level: 'E3', scenario: s.id, testCase: e.testCase, stageIds: e.stageIds, certainty: 'observed', source: 'test' });
    }
    for (const e of s.runtimeEvidence || []) {
      evidence.push({ id: `evidence:trace:${s.id}:${e.traceId}`, kind: 'trace', level: 'E4', scenario: s.id, traceId: e.traceId, sampled: e.sampled, stageIds: e.stageIds, certainty: 'observed', source: 'runtime' });
    }
  }

  const stageObjects = {};
  for (const [id, st] of Object.entries(stages)) {
    const binding = bindings.find((b) => b.stage === id && b.status === 'resolved') || bindings.find((b) => b.stage === id) || null;
    const hit = Object.values(slices).some((s) => s.nodes.includes(binding?.symbol));
    const stageEvidence = byStage.get(id) || [];
    const symbol = binding?.symbol ? symbolIndex.byId.get(binding.symbol) || null : null;
    const stageDecisions = binding?.symbol ? decisionsBySymbol.get(binding.symbol) || [] : [];
    const declaredBranches = [...(st.branches || []), ...(binding?.branches || [])].filter((branch, index, list) =>
      list.findIndex((item) => item.condition === branch.condition) === index);
    stageObjects[id] = {
      ...st,
      binding,
      bindings: bindings.filter((b) => b.stage === id),
      evidence: stageEvidence,
      folding: { ...foldingSource(st, binding, hit), sliceHit: hit },
      preconditions: binding?.preconditions || st.preconditions || [],
      postconditions: binding?.postconditions || st.postconditions || [],
      branches: declaredBranches,
      branchAlignment: alignDeclaredBranches(declaredBranches, stageDecisions),
      implementation: implementationSummary(symbol, stageDecisions, binding?.symbol ? callsBySubject.get(binding.symbol) || [] : []),
    };
  }

  const runtimeModules = buildRuntimeModules({ protocol, annotations: moduleAnnotations, calls, index: symbolIndex, bindings, stages, evidence, inputs: facts.imports || [], decisions });
  mark('runtime+evidence');
  const paths = makePaths(protocol, stages, bindings, slices, entrypoints);
  const outcomes = {};
  for (const o of protocol.outcomes || []) {
    const reaching = (protocol.scenarios || []).filter((s) => s.outcome === o.id).map((s) => s.id);
    outcomes[o.id] = {
      ...o,
      reachingScenarios: reaching,
      exits: reaching.map((sid) => {
        const scenario = (protocol.scenarios || []).find((s) => s.id === sid);
        const st = stages[(scenario?.stages || []).at(-1)?.id];
        const symbol = bindings.find((b) => b.stage === st?.id && b.status === 'resolved')?.symbol || null;
        const observedCalls = symbol
          ? calls.filter((c) => c.subject === symbol).slice(0, 12).map((c) => ({ callee: c.object, targetSymbol: c.targetSymbol, location: c.location, factId: c.id }))
          : [];
        const exitKinds = [
          o.externalOutput?.httpStatus !== undefined ? 'http-response' : null,
          o.externalOutput?.errorCode !== undefined ? 'error-mapping' : null,
          o.externalOutput?.event ? 'event' : null,
          o.externalOutput?.file ? 'file' : null,
          o.externalOutput?.ui ? 'ui' : null,
          ...(st?.effects || []).map((e) => `effect:${labelOf(e)}`),
        ].filter(Boolean);
        return {
          scenario: sid, kind: o.kind, externalOutput: o.externalOutput, exitKinds,
          implementationUnit: symbol, observedCalls,
          evidenceIds: [...(byStage.get(st?.id) || []).map((e) => e.id), ...observedCalls.map((c) => c.factId)].filter(Boolean),
          guarantee: symbol ? 'static-call-present' : 'declared-only',
        };
      }),
      evidence: evidence.filter((e) => (protocol.scenarios || []).some((s) => s.outcome === o.id && (e.scenario === s.id))),
    };
  }

  const resolvedHierarchy = validateBundleHierarchy({ protocol, bundlePath: effectiveBundlePath });
  const diagnostics = uniqueDiagnostics(validateModel({ protocol, bindings, stages: stageObjects, paths, entrypoints: entrypoints.scenarios, bundlePath: effectiveBundlePath, hierarchyResult: resolvedHierarchy, mode: useAst ? 'ast' : 'regex', options }));
  for (const m of Object.values(runtimeModules)) {
    for (const issue of m.diagnostics) diagnostics.push(diag(issue.code, issue.severity, issue.message, { condition: 'RUNTIME_MODULE', scope: m.id }));
  }
  for (const stage of Object.values(stageObjects)) {
    for (const branch of stage.branchAlignment || []) {
      if (branch.observed || !branch.condition) continue;
      diagnostics.push(diag('BRANCH_DECLARED_ONLY', 'warning', `${stage.id} declares branch "${branch.condition}" but the bound symbol has no matching static branch`, {
        stage: stage.id, scenario: stage.scenario, condition: 'BRANCH_ALIGNMENT', guarantee: 'declared-only',
      }));
    }
  }
  for (const a of legacyAnnotations) {
    diagnostics.push(diag('MIGRATION_REVIEW_REQUIRED', 'info', `legacy annotation ${a.id} needs Feature/Scenario/Stage migration`, { condition: 'ANNOTATION_MIGRATION', certainty: 'declared', file: a.file, line: a.line }));
  }

  const semanticHashes = {};
  const fileObjects = {};
  for (const f of files) {
    const hash = sha(fs.readFileSync(path.join(base, f)));
    semanticHashes[f] = canonicalHash({
      stageAnnotations: stageAnnotations.filter((a) => a.file === f).map((a) => ({ stage: a.stage, scenario: a.scenario, symbol: a.symbol, explain: a.explain })),
      legacyAnnotations: legacyAnnotations.filter((a) => a.file === f).map((a) => a.id),
      moduleAnnotations: moduleAnnotations.filter((a) => a.file === f).map((a) => ({ id: a.module, symbols: a.symbols, conditions: a.conditions })),
      symbols: symbols.filter((s) => s.file === f).map((s) => [s.id, s.signatureHash]),
      calls: calls.filter((c) => c.file === f).map((c) => [c.object, c.location?.line || null]),
    });
    fileObjects[f] = { path: f, hash, semanticHash: semanticHashes[f] };
  }

  const coverage = makeCoverage(protocol, stageObjects, bindings, paths, slices, decisions, codeTypes);
  coverage.territory = safeTerritory({ protocol, protocolPath, bindings, hierarchy: resolvedHierarchy?.hierarchy || null });
  diagnostics.push(...territoryDiagnostics({ territory: coverage.territory, protocol, options }));
  coverage.evidenceScale = {
    ...coverage.evidenceScale,
    trackedFiles: files.length,
    symbols: symbols.length,
    calls: calls.length,
    facts: facts.facts?.length || 0,
    decisions: decisions.length,
    types: codeTypes.length,
    resolvedCalls: calls.filter((c) => c.targetSymbol?.startsWith('ts:')).length,
  };

  const claims = Object.values(stages).map((st) => {
    const b = bindings.find((x) => x.stage === st.id && x.status === 'resolved');
    return {
      id: `claim:${st.id}:implementedBy`, subject: st.id, predicate: 'implementedBy', object: b?.symbol || null,
      modality: 'MUST', severity: 'error', verifier: b?.guarantee || 'symbol-resolution',
      status: b ? 'verified' : 'unknown', guarantee: b?.guarantee || null,
      evidenceIds: (byStage.get(st.id) || []).map((e) => e.id), certainty: b ? 'proven' : 'unknown',
    };
  });

  const featureModel = {
    actors: protocol.actors || [], channels: protocol.channels || [], contracts: protocol.contracts || [],
    features: protocol.features || [], scenarios: protocol.scenarios || [], outcomes: protocol.outcomes || [],
    resources: protocol.resources || [], effects: protocol.effects || [],
    runtimeModules: protocol.runtimeModules || [],
  };

  const twin = {
    format: 'psil-feature-twin',
    formatVersion: COMPILER_VERSION,
    build: {
      projectId: protocol.project?.id || 'project:unknown',
      sourceRevision: protocol.project?.sourceRevision || revisionOf(base),
      compilerVersion: COMPILER_VERSION,
      generatedAt: new Date().toISOString(),
      protocol: path.basename(protocolPath),
      tsconfig: protocol.project?.tsconfig || null,
      runtime: { node: process.version, platform: process.platform, arch: process.arch },
      provider: useAst ? `ts-ast@${activeTs.version}` : 'regex@0.5',
      extractor: facts.extractor || 'unknown',
    },
    project: protocol.project || {},
    features: Object.fromEntries((protocol.features || []).map((f) => [f.id, f])),
    scenarios: Object.fromEntries((protocol.scenarios || []).map((s) => [s.id, s])),
    stages: stageObjects,
    outcomes,
    actors: Object.fromEntries((protocol.actors || []).map((x) => [x.id, x])),
    channels: Object.fromEntries((protocol.channels || []).map((x) => [x.id, x])),
    contracts: Object.fromEntries((protocol.contracts || []).map((x) => [x.id, x])),
    resources: Object.fromEntries((protocol.resources || []).map((x) => [x.id, x])),
    effects: Object.fromEntries((protocol.effects || []).map((x) => [x.id, x])),
    entrypoints,
    paths,
    diagnostics,
    coverage,
    integrity: {
      protocolHash: sha(fs.readFileSync(protocolPath)),
      featureModelHash: canonicalHash(featureModel),
      hierarchyRootHash: (protocol.hierarchy || []).map((h) => merkle(h, semanticHashes)).sort().join(''),
      semanticHashes,
      artifactHash: null,
    },
    implementationGraph: {
      symbols, calls, references: facts.imports || [], facts: facts.facts || [],
      decisions, types: codeTypes,
    },
    runtimeModules,
    bindings, evidence, claims,
    files: fileObjects,
    hierarchy: protocol.hierarchy || [],
    bundleHierarchy: resolvedHierarchy.hierarchy,
    views: protocol.views || [
      { id: 'view:features', kind: 'features' },
      { id: 'view:feature-chain', kind: 'feature-chain' },
      { id: 'view:stage', kind: 'stage' },
      { id: 'view:flow', kind: 'flow' },
      { id: 'view:types', kind: 'types' },
      { id: 'view:evidence', kind: 'evidence' },
      { id: 'view:runtime', kind: 'runtime' },
      { id: 'view:hierarchy', kind: 'hierarchy' },
    ],
  };
  twin.knownSecurityRisks = validateSecurityRisks(protocol, options).risks;
  twin.releaseGate = evaluateReleaseGate({ protocol, twin, options });
  for (const error of checkTwin(twin)) {
    twin.diagnostics.push(diag('SCHEMA_INVALID', 'error', `twin ${error}`, { condition: 'TWIN_SCHEMA', responsibility: 'compiler' }));
  }
  mark('twin-build');
  twin.integrity.artifactHash = sha(JSON.stringify({ ...twin, integrity: { ...twin.integrity, artifactHash: null } }));
  mark('artifact-hash');
  return twin;
}

export function compileBundle(bundlePath, options = {}) {
  const bundlePathResolved = path.resolve(bundlePath);
  const bundle = read(bundlePathResolved);
  const protocol = bundle.protocol || bundle;
  const base = path.resolve(path.dirname(bundlePathResolved), protocol.project?.root || '.');
  const stamp = process.pid + '-' + Date.now();
  const tsconfigPath = path.join(base, '.psil-bundle-' + stamp + '.tsconfig.json');
  const protocolPath = path.join(base, '.psil-bundle-' + stamp + '.protocol.json');
  try {
    const sourceTsconfig = bundle.compilerConfig?.tsconfig || {};
    fs.writeFileSync(tsconfigPath, JSON.stringify(sourceTsconfig, null, 2));
    const tempProtocol = { ...protocol, project: { ...(protocol.project || {}), root: '.', tsconfig: path.basename(tsconfigPath) } };
    fs.writeFileSync(protocolPath, JSON.stringify(tempProtocol));
    const twin = compile(protocolPath, { ...options, bundlePath: bundlePathResolved, testReport: options.testReport ?? bundle.testReport ?? null });
    twin.build.protocol = path.basename(bundlePathResolved);
    twin.build.compilerConfigHash = canonicalHash(bundle.compilerConfig || {});
    twin.integrity.protocolHash = canonicalHash(protocol);
    return twin;
  } finally {
    fs.rmSync(tsconfigPath, { force: true });
    fs.rmSync(protocolPath, { force: true });
  }
}

