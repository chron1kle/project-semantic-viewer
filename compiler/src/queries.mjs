export const TOOLS = [
  'list_features', 'explain_feature', 'list_scenarios', 'trace_scenario', 'explain_stage',
  'compare_declared_and_observed_path', 'get_feature_input_contract', 'get_feature_outcomes',
  'get_stage_implementation', 'analyze_feature_impact', 'get_edit_contract',
  'get_internal_call_slice', 'list_runtime_modules', 'explain_runtime_module',
  'trace_runtime_module', 'get_runtime_module_contract', 'get_diagnostics', 'render_view',
  'get_stage_flow', 'explain_symbol', 'list_branches', 'list_types', 'explain_type',
];

function implementationSymbols(t) {
  return t.implementationGraph?.symbols || [];
}

function implementationDecisions(t) {
  return t.implementationGraph?.decisions || [];
}

function implementationCalls(t) {
  return t.implementationGraph?.calls || [];
}

function implementationTypes(t) {
  return t.implementationGraph?.types || [];
}

export function findSymbol(t, id) {
  if (!id) return null;
  const symbols = implementationSymbols(t);
  return symbols.find((s) => s.id === id)
    || symbols.find((s) => s.name === id)
    || symbols.find((s) => s.id.endsWith('#' + id))
    || null;
}

export function decisionsForSymbol(t, symbolId) {
  return implementationDecisions(t).filter((decision) => decision.symbol === symbolId);
}

export function callsForSymbol(t, symbolId, direction = 'both') {
  const calls = implementationCalls(t);
  const symbolName = findSymbol(t, symbolId)?.name;
  const incoming = (call) => call.targetSymbol === symbolId || (symbolName && call.targetSymbol === `name:${symbolName}`);
  if (direction === 'out') return calls.filter((call) => call.subject === symbolId);
  if (direction === 'in') return calls.filter(incoming);
  return calls.filter((call) => call.subject === symbolId || incoming(call));
}

function typesForSymbol(t, symbol) {
  if (!symbol) return [];
  const byId = new Map(implementationTypes(t).map((type) => [type.id, type]));
  return (symbol.typeRefs || []).map((ref) => byId.get(ref.resolvedId) || null).filter(Boolean);
}

function decisionTree(decisions) {
  const byId = new Map(decisions.map((decision) => [decision.id, { ...decision, children: [] }]));
  const roots = [];
  for (const node of byId.values()) {
    if (node.parent && byId.has(node.parent)) byId.get(node.parent).children.push(node);
    else roots.push(node);
  }
  return roots;
}

function stageIdsBySymbol(t) {
  const map = new Map();
  for (const binding of t.bindings || []) {
    if (!binding.symbol) continue;
    if (!map.has(binding.symbol)) map.set(binding.symbol, []);
    map.get(binding.symbol).push(binding.stage);
  }
  return map;
}

export function getStageFlow(t, args = {}) {
  const stageId = args.stageId || args.id || null;
  const symbolArg = args.symbol || null;
  const stage = stageId ? t.stages?.[stageId] || null : null;
  const symbol = findSymbol(t, symbolArg || stage?.binding?.symbol);
  const symbolId = symbol?.id || symbolArg || stage?.binding?.symbol || null;
  if (!stage && !symbol) return null;
  let decisions = symbolId ? decisionsForSymbol(t, symbolId) : [];
  if (stage && decisions.some((decision) => (decision.stages || []).includes(stage.id))) {
    decisions = decisions.filter((decision) => (decision.stages || []).includes(stage.id));
  }
  const outgoing = symbolId ? callsForSymbol(t, symbolId, 'out') : [];
  const unresolved = outgoing.filter((call) => !call.targetSymbol);
  return {
    stageId: stage?.id || null,
    stage: stage ? { id: stage.id, name: stage.name, feature: stage.feature, scenario: stage.scenario, binding: stage.binding || null } : null,
    symbol, symbolId,
    implementation: stage?.implementation || (symbol ? {
      symbol: symbol.id, signature: symbol.signature || null, doc: symbol.doc || null,
      decisionCount: decisions.length, branchCount: decisions.reduce((sum, decision) => sum + (decision.arms || []).length, 0),
      typeCount: typesForSymbol(t, symbol).length, callCount: outgoing.length,
    } : null),
    decisions,
    tree: decisionTree(decisions),
    calls: outgoing,
    unresolvedCalls: unresolved,
    types: typesForSymbol(t, symbol),
    exits: symbol?.exits || [],
    guarantee: decisions.length ? (decisions.every((decision) => decision.guarantee === 'declared-interface') ? 'declared-interface' : 'static-observed') : 'declared-only',
  };
}

export function explainSymbol(t, idOrName) {
  const symbol = findSymbol(t, idOrName);
  if (!symbol) return null;
  const stages = stageIdsBySymbol(t);
  const stageIds = stages.get(symbol.id) || [];
  const stageDetails = stageIds.map((stageId) => t.stages?.[stageId]).filter(Boolean);
  const scenarios = [...new Set(stageDetails.map((stage) => stage.scenario).filter(Boolean))];
  const features = [...new Set(stageDetails.map((stage) => stage.feature).filter(Boolean))];
  const outgoing = callsForSymbol(t, symbol.id, 'out');
  const incoming = callsForSymbol(t, symbol.id, 'in');
  const decisions = decisionsForSymbol(t, symbol.id);
  const types = typesForSymbol(t, symbol);
  return {
    symbol,
    decisions,
    decisionTree: decisionTree(decisions),
    outgoingCalls: outgoing,
    incomingCalls: incoming,
    conditionalCalls: outgoing.filter((call) => Boolean(call.branchId)),
    types,
    bindings: (t.bindings || []).filter((binding) => binding.symbol === symbol.id),
    stages: stageDetails,
    scenarios: scenarios.map((scenarioId) => t.scenarios?.[scenarioId]).filter(Boolean),
    features: features.map((featureId) => t.features?.[featureId]).filter(Boolean),
    diagnostics: (t.diagnostics || []).filter((diagnostic) =>
      stageIds.includes(diagnostic.stage) || scenarios.includes(diagnostic.scenario) || features.includes(diagnostic.feature)),
  };
}

export function listBranches(t, args = {}) {
  const symbol = args.symbol ? findSymbol(t, args.symbol) : null;
  const stage = args.stageId ? t.stages?.[args.stageId] : null;
  const symbolId = symbol?.id || stage?.binding?.symbol || null;
  const q = String(args.q || '').toLowerCase();
  const typeQ = String(args.type || '').toLowerCase();
  const valueQ = args.value === undefined || args.value === null ? null : String(args.value);
  const stages = stageIdsBySymbol(t);
  const names = new Map(implementationSymbols(t).map((item) => [item.id, item.name]));
  let rows = implementationDecisions(t);
  if (symbolId) rows = rows.filter((decision) => decision.symbol === symbolId);
  if (q) rows = rows.filter((decision) => [decision.condition, decision.kind, decision.symbol, names.get(decision.symbol), decision.explain]
    .some((value) => String(value || '').toLowerCase().includes(q)));
  if (typeQ) rows = rows.filter((decision) => (decision.discriminants || []).some((d) =>
    [d.type, d.typeName].some((value) => String(value || '').toLowerCase().includes(typeQ))));
  if (valueQ !== null) rows = rows.filter((decision) => (decision.discriminants || []).some((d) =>
    (d.covers || d.values || []).map(String).includes(valueQ)));
  return rows.slice(0, Math.max(1, Math.min(400, Number(args.limit) || 80))).map((decision) => ({
    id: decision.id, symbol: decision.symbol, symbolName: names.get(decision.symbol) || null,
    kind: decision.kind, condition: decision.condition, line: decision.line, endLine: decision.endLine,
    depth: decision.depth, parent: decision.parent, parentArm: decision.parentArm,
    arms: (decision.arms || []).map((arm) => arm.arm), file: decision.file,
    discriminants: (decision.discriminants || []).map((d) => ({ type: d.typeName, member: d.member, op: d.op, values: d.values, uncovered: d.uncovered })),
    stages: decision.stages?.length ? decision.stages : stages.get(decision.symbol) || [], guarantee: decision.guarantee,
  }));
}

export function listTypes(t, args = {}) {
  const q = String(args.q || args.query || '').toLowerCase();
  let rows = implementationTypes(t);
  if (q) rows = rows.filter((type) => [type.id, type.name, type.doc, type.file].some((value) => String(value || '').toLowerCase().includes(q)));
  return rows.slice(0, Math.max(1, Math.min(300, Number(args.limit) || 80))).map((type) => ({
    id: type.id, name: type.name, kind: type.kind, file: type.file, line: type.line,
    doc: type.doc || null, memberCount: (type.members || []).length,
    stateCount: Object.values(type.states || {}).reduce((sum, st) => sum + (st.domain || []).length, 0),
    usageCount: (type.usedBy || []).length, guarantee: type.guarantee,
  }));
}

export function explainType(t, idOrName) {
  const types = implementationTypes(t);
  const type = types.find((item) => item.id === idOrName)
    || types.find((item) => item.name === idOrName)
    || types.find((item) => item.id.endsWith('#' + idOrName))
    || null;
  if (!type) return null;
  const stages = stageIdsBySymbol(t);
  const bySymbol = new Map(implementationSymbols(t).map((symbol) => [symbol.id, symbol]));
  const usedBy = (type.usedBy || []).map((usage) => {
    const symbol = bySymbol.get(usage.symbol) || null;
    const stageIds = stages.get(usage.symbol) || [];
    const stageDetails = stageIds.map((stageId) => t.stages?.[stageId]).filter(Boolean);
    return {
      ...usage,
      symbolName: symbol?.name || usage.symbolName || null,
      symbolKind: symbol?.kind || null,
      symbolFile: symbol?.file || usage.file || null,
      stages: stageDetails.map((stage) => ({ id: stage.id, name: stage.name, feature: stage.feature })),
    };
  });
  const relatedTypes = types.filter((other) => other.id !== type.id && (other.extends || []).some((base) => base.includes(type.name)));
  const stateIndex = t.typeStateIndex?.[type.id] || null;
  return {
    ...type, usedBy,
    stateUsage: stateIndex ? Object.fromEntries(Object.entries(stateIndex.members).map(([member, m]) => [member, {
      domain: m.domain, meaning: m.meaning, referenced: m.referenced || [], unreferenced: m.unreferenced || [],
      values: Object.fromEntries(Object.entries(m.values).map(([value, use]) => [value, {
        reads: use.reads.map((r) => ({ decisionId: r.decisionId, interface: r.interface, op: r.op, stages: r.stages })),
        writes: use.writes.map((w) => ({ decisionId: w.decisionId, arm: w.arm, interface: w.interface, stages: w.stages })),
        ...(use.outOfDomain ? { outOfDomain: true } : {}),
      }])),
    }])) : null,
    relatedTypes: relatedTypes.map((other) => ({ id: other.id, name: other.name, kind: other.kind })),
  };
}

export function envelope(t, data, args = {}) {
  const evidence = Array.isArray(args._evidence) ? args._evidence : [];
  const guarantees = Array.isArray(args._guarantees) ? args._guarantees : [];
  const result = {
    twinVersion: t.formatVersion,
    sourceRevision: t.build?.sourceRevision,
    data,
    evidence,
    guarantees: [...new Set(guarantees.filter(Boolean))],
    truncated: false,
    nextCursor: null,
  };
  const budget = Number(args.budget || 16000);
  let text = JSON.stringify(result);
  if (text.length > budget) {
    if (Array.isArray(data)) {
      result.data = data.slice(0, Math.max(1, Math.floor(data.length / 2)));
      result.truncated = true;
    } else if (data && typeof data === 'object') {
      for (const key of ['nodes', 'edges', 'stages', 'scenarios', 'features', 'items', 'evidence']) {
        if (Array.isArray(data[key]) && data[key].length > 10) {
          data[key] = data[key].slice(0, Math.max(1, Math.floor(data[key].length / 2)));
          result.truncated = true;
        }
      }
    }
    result.nextCursor = 'truncated:request-with-smaller-scope';
  }
  return result;
}

function diagnosticsForFeature(t, id) {
  const f = t.features[id];
  if (!f) return [];
  const scenarios = new Set(f.scenarios || []);
  const stages = new Set((f.scenarios || []).flatMap((s) => (t.scenarios[s]?.stages || []).map((x) => x.id)));
  return (t.diagnostics || []).filter((d) => d.feature === id || scenarios.has(d.scenario) || stages.has(d.stage));
}

export const listFeatures = (t) => Object.values(t.features || {}).map((f) => ({
  id: f.id, name: f.name, actors: f.actors, channels: f.channels,
  input: f.input, outcomes: f.outcomes, scenarios: f.scenarios,
  coverage: {
    scenarios: (f.scenarios || []).length,
    stages: (f.scenarios || []).flatMap((s) => t.scenarios[s]?.stages || []).length,
    boundStages: (f.scenarios || []).flatMap((s) => (t.scenarios[s]?.stages || []).filter((st) => t.stages[st.id]?.binding?.status === 'resolved')).length,
    evidenceCount: (t.evidence || []).filter((e) => (f.scenarios || []).includes(e.scenario)).length,
  },
  diagnostics: diagnosticsForFeature(t, f.id).map((d) => d.code),
}));

export function explainFeature(t, id) {
  const f = t.features[id];
  if (!f) return null;
  return {
    ...f,
    actorDetails: (f.actors || []).map((x) => t.actors[x]),
    channelDetails: (f.channels || []).map((x) => t.channels[x]),
    inputContract: t.contracts[typeof f.input === 'string' ? f.input : f.input?.contract],
    scenarioDetails: (f.scenarios || []).map((x) => t.scenarios[x]).filter(Boolean),
    outcomeDetails: (f.outcomes || []).map((x) => t.outcomes[x]).filter(Boolean),
    entrypoints: (t.entrypoints?.scenarios || []).filter((e) => e.feature === id),
    diagnostics: diagnosticsForFeature(t, id),
  };
}

export function listScenarios(t, featureId) {
  return Object.values(t.scenarios || {}).filter((s) => !featureId || s.feature === featureId).map((s) => ({
    id: s.id, name: s.name, feature: s.feature, trigger: s.trigger, outcome: s.outcome,
    stages: (s.stages || []).map((x) => x.id),
    pathStatus: t.paths?.[s.id]?.comparison?.status || 'unknown',
  }));
}

export function traceScenario(t, id) {
  const s = t.scenarios[id];
  if (!s) return null;
  return {
    id, name: s.name, feature: s.feature, trigger: s.trigger, context: s.context, input: s.input,
    chain: (s.stages || []).map((x) => t.stages[x.id]).filter(Boolean),
    outcome: t.outcomes[s.outcome], paths: t.paths?.[id] || null,
    diagnostics: (t.diagnostics || []).filter((d) => d.scenario === id),
  };
}

export const explainStage = (t, id) => t.stages[id] || null;

export function compareDeclaredAndObservedPath(t, scenarioId) {
  return t.paths?.[scenarioId] || null;
}

export function getFeatureInputContract(t, id) {
  const f = t.features[id];
  if (!f) return null;
  const contractId = typeof f.input === 'string' ? f.input : f.input?.contract;
  return { feature: id, contract: t.contracts[contractId] || null, scenarios: (f.scenarios || []).map((s) => t.scenarios[s]?.input) };
}

export function getFeatureOutcomes(t, id) {
  const f = t.features[id];
  if (!f) return null;
  return (f.outcomes || []).map((oid) => ({
    ...t.outcomes[oid],
    reachedBy: (t.outcomes[oid]?.reachingScenarios || []).filter((s) => (f.scenarios || []).includes(s)),
  }));
}

export function getStageImplementation(t, id) {
  const stage = t.stages[id];
  if (!stage) return null;
  const binding = stage.binding || null;
  const symbolId = binding?.symbol || null;
  return {
    stage: id, binding,
    implementationUnit: symbolId,
    implementation: stage.implementation || null,
    evidence: stage.evidence || [],
    folding: stage.folding,
    branches: stage.branches || [],
    branchAlignment: stage.branchAlignment || [],
    decisions: symbolId ? decisionsForSymbol(t, symbolId) : [],
    types: symbolId ? typesForSymbol(t, findSymbol(t, symbolId)) : [],
    calls: symbolId ? (t.implementationGraph?.calls || []).filter((c) => c.subject === symbolId).slice(0, 60) : [],
    diagnostics: (t.diagnostics || []).filter((d) => d.stage === id),
  };
}

function affected(t, symbol) {
  const bindings = (t.bindings || []).filter((b) => b.symbol === symbol || b.symbolName === symbol || b.symbol?.endsWith(`#${symbol}`));
  const stageIds = bindings.map((b) => b.stage);
  const scenarios = [...new Set(stageIds.map((id) => t.stages[id]?.scenario).filter(Boolean))];
  const features = [...new Set(scenarios.map((id) => t.scenarios[id]?.feature).filter(Boolean))];
  const outcomes = [...new Set(scenarios.map((id) => t.scenarios[id]?.outcome).filter(Boolean))];
  return { symbol, bindings, stages: stageIds, scenarios, features, outcomes };
}

export function analyzeFeatureImpact(t, symbol) {
  const hit = affected(t, symbol);
  return {
    ...hit,
    stageDetails: hit.stages.map((id) => t.stages[id]).filter(Boolean),
    outcomeDetails: hit.outcomes.map((id) => t.outcomes[id]).filter(Boolean),
    diagnostics: (t.diagnostics || []).filter((d) => hit.stages.includes(d.stage) || hit.scenarios.includes(d.scenario)),
  };
}

export function getEditContract(t, symbol) {
  const hit = affected(t, symbol);
  const stages = hit.stages.map((id) => t.stages[id]).filter(Boolean);
  return {
    target: symbol,
    implements: hit.stages,
    features: hit.features,
    scenarios: hit.scenarios,
    mustPreserve: stages.flatMap((s) => [
      ...(s.stateTransition ? [{ stage: s.id, stateTransition: s.stateTransition, guarantee: 'declared' }] : []),
      ...(s.postconditions || []).map((p) => ({ stage: s.id, postcondition: p, guarantee: 'declared' })),
      ...(s.binding?.guarantee ? [{ stage: s.id, binding: s.binding.symbol, guarantee: s.binding.guarantee }] : []),
    ]),
    forbiddenOutcomeChanges: hit.outcomes.map((id) => ({ outcome: id, kind: t.outcomes[id]?.kind, externalOutput: t.outcomes[id]?.externalOutput })),
    allowedEffects: [...new Set(stages.flatMap((s) => s.effects || []))],
    requiredTests: hit.scenarios.flatMap((id) => (t.paths[id]?.testedEvidenceIds || []).map((x) => ({ scenario: id, evidence: x }))),
    traces: hit.scenarios.flatMap((id) => (t.paths[id]?.runtimeEvidenceIds || []).map((x) => ({ scenario: id, evidence: x }))),
    diagnostics: (t.diagnostics || []).filter((d) => hit.stages.includes(d.stage) || hit.scenarios.includes(d.scenario)),
  };
}

export function getInternalCallSlice(t, args = {}) {
  const stageId = args.stageId;
  const stage = t.stages[stageId];
  const symbol = args.symbol || stage?.binding?.symbol || stageId;
  const calls = (t.implementationGraph?.calls || []).filter((c) => c.subject === symbol || c.targetSymbol === symbol);
  const nodes = new Set([symbol]);
  for (const c of calls) { nodes.add(c.subject); if (c.targetSymbol) nodes.add(c.targetSymbol); }
  return {
    stageId: stageId || null, symbol, direction: args.direction || 'both',
    edges: calls.slice(0, Number(args.maxDepth || 8) * 20).map((c) => ({
      from: c.subject, to: c.targetSymbol || c.object, callee: c.object,
      resolved: Boolean(c.targetSymbol), guarantee: c.targetSymbol?.startsWith('ts:') ? 'symbol-resolved' : 'static-call-present',
      location: c.location, conditionPath: c.conditionPath || null, decisionId: c.branchId || null,
    })),
    nodes: [...nodes].slice(0, 240),
    guarantee: 'static-call-present',
  };
}

export function getDiagnostics(t, severity = 'info') {
  const rank = { info: 0, hint: 0, warning: 1, error: 2, fatal: 3 };
  return (t.diagnostics || []).filter((d) => (rank[d.severity] ?? 0) >= (rank[severity] ?? 0));
}

export function renderView(t, viewId) {
  const view = (t.views || []).find((v) => v.id === viewId) || { id: viewId, kind: viewId };
  return { ...view, features: Object.keys(t.features || {}), scenarios: Object.keys(t.scenarios || {}), paths: t.paths || {} };
}

function summarizeModuleBranches(t, m) {
  const ownSymbols = new Set(m.symbolIds || []);
  const fileSymKeys = new Set((m.symbols || []).map((s) => `${s.file}#${s.symbol}`));
  const out = [];
  const seen = new Set();
  for (const d of implementationDecisions(t)) {
    if (ownSymbols.has(d.symbol)) {
      seen.add(`${d.symbol}::${d.condition}`);
      out.push({
        id: d.id,
        symbol: d.symbol,
        condition: d.condition,
        kind: d.kind,
        explain: d.explain || null,
        armCount: (d.arms || []).length,
      });
    }
  }
  for (const inf of Object.values(t.interfaces || {})) {
    const linked = (inf.modules || []).includes(m.id)
      || (inf.links || []).some((l) => fileSymKeys.has(`${l.file}#${l.symbol}`));
    if (!linked) continue;
    for (const br of inf.branches || []) {
      const key = `${inf.id}::${br.condition}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: br.id || null,
        interface: inf.id,
        condition: br.condition,
        kind: br.kind || 'if',
        explain: br.explain || null,
        armCount: (br.arms || []).length,
      });
    }
  }
  return out.slice(0, 24);
}

export const listRuntimeModules = (t) => Object.values(t.runtimeModules || {}).map((m) => ({
  id: m.id, name: m.name, kind: m.kind, explain: m.explain || null,
  symbols: m.symbolIds, conditions: m.conditions,
  provides: m.provides || [],
  requires: m.requires || [],
  inputSources: (m.inputSources || []).slice(0, 12),
  outputConsumers: (m.outputConsumers || []).slice(0, 12),
  features: m.features, stateLinks: (m.stateLinks || []).slice(0, 12),
  decisionCount: m.decisionCount || 0,
  branches: summarizeModuleBranches(t, m),
  guarantee: m.guarantee, diagnostics: (m.diagnostics || []).map((d) => d.code),
}));

export function explainRuntimeModule(t, id) {
  const m = t.runtimeModules?.[id];
  if (!m) return null;
  return {
    ...m,
    branches: summarizeModuleBranches(t, m),
    evidence: (t.evidence || []).filter((e) => m.evidenceIds?.includes(e.id)),
    stageDetails: (m.stages || []).map((s) => t.stages[s]).filter(Boolean),
    featureDetails: (m.features || []).map((f) => t.features[f]).filter(Boolean),
  };
}

export function traceRuntimeModule(t, id) {
  const m = t.runtimeModules?.[id];
  if (!m) return null;
  return {
    id, name: m.name, explain: m.explain || null,
    provides: m.provides || [],
    requires: m.requires || [],
    callers: m.callers, module: m.symbolIds, callees: m.callees,
    inputs: m.inputSources, outputs: m.outputConsumers, state: m.stateLinks,
    branches: summarizeModuleBranches(t, m),
    features: m.features, guarantee: m.guarantee,
  };
}

export function getRuntimeModuleContract(t, id) {
  const m = t.runtimeModules?.[id];
  if (!m) return null;
  return {
    id, name: m.name, kind: m.kind,
    acceptedInputs: (m.inputSources || []).map((i) => ({ ...i, contract: t.contracts[i.contract] || null })),
    producedOutputs: m.outputConsumers || [],
    contracts: (m.contracts || []).map((c) => t.contracts[c] || { id: c, unresolved: true }),
    stateTransitions: m.stateLinks || [],
    consumers: m.consumers || [],
    mustRemainCompatible: m.features || [],
    evidenceIds: m.evidenceIds || [],
    guarantee: m.guarantee,
  };
}

export function query(t, tool, args = {}) {
  if (!TOOLS.includes(tool)) throw new Error(`unknown tool: ${tool}`);
  const id = args.id || args.module || args.moduleId || args.stageId || args.scenarioId || args.featureId;
  let data = null;
  const meta = { _evidence: [], _guarantees: [] };
  if (tool === 'list_features') data = listFeatures(t);
  else if (tool === 'explain_feature') data = explainFeature(t, id);
  else if (tool === 'list_scenarios') data = listScenarios(t, args.feature);
  else if (tool === 'trace_scenario') data = traceScenario(t, id);
  else if (tool === 'explain_stage') data = explainStage(t, id);
  else if (tool === 'compare_declared_and_observed_path') data = compareDeclaredAndObservedPath(t, id);
  else if (tool === 'get_feature_input_contract') data = getFeatureInputContract(t, id);
  else if (tool === 'get_feature_outcomes') data = getFeatureOutcomes(t, id);
  else if (tool === 'get_stage_implementation') data = getStageImplementation(t, id);
  else if (tool === 'analyze_feature_impact') data = analyzeFeatureImpact(t, args.symbol || id);
  else if (tool === 'get_edit_contract') data = getEditContract(t, args.symbol || args.target || id);
  else if (tool === 'get_internal_call_slice') data = getInternalCallSlice(t, args);
  else if (tool === 'list_runtime_modules') data = listRuntimeModules(t);
  else if (tool === 'explain_runtime_module') data = explainRuntimeModule(t, id);
  else if (tool === 'trace_runtime_module') data = traceRuntimeModule(t, id);
  else if (tool === 'get_runtime_module_contract') data = getRuntimeModuleContract(t, id);
  else if (tool === 'get_diagnostics') data = getDiagnostics(t, args.severity);
  else if (tool === 'render_view') data = renderView(t, args.view || args.viewId || id);
  else if (tool === 'get_stage_flow') data = getStageFlow(t, { ...args, stageId: args.stageId || args.id, symbol: args.symbol });
  else if (tool === 'explain_symbol') data = explainSymbol(t, args.symbol || args.id);
  else if (tool === 'list_branches') data = listBranches(t, args);
  else if (tool === 'list_types') data = listTypes(t, args);
  else if (tool === 'explain_type') data = explainType(t, args.typeId || args.type || args.id);
  if (tool === 'get_stage_implementation' && data?.evidence) {
    meta._evidence = data.evidence;
    meta._guarantees = data.evidence.map((e) => e.guarantee);
  }
  if (tool === 'trace_scenario' && data?.paths) meta._guarantees = Object.values(data.paths.guarantees || {});
  return envelope(t, data, { ...args, ...meta });
}
