export const TOOLS = [
  'list_features', 'explain_feature', 'list_scenarios', 'trace_scenario', 'explain_stage',
  'compare_declared_and_observed_path', 'get_feature_input_contract', 'get_feature_outcomes',
  'get_stage_implementation', 'analyze_feature_impact', 'get_edit_contract',
  'get_internal_call_slice', 'list_runtime_modules', 'explain_runtime_module',
  'trace_runtime_module', 'get_runtime_module_contract', 'get_diagnostics', 'render_view',
];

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
  return {
    stage: id, binding,
    implementationUnit: binding?.symbol || null,
    evidence: stage.evidence || [],
    folding: stage.folding,
    calls: binding?.symbol ? (t.implementationGraph?.calls || []).filter((c) => c.subject === binding.symbol).slice(0, 40) : [],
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
      location: c.location,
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

export const listRuntimeModules = (t) => Object.values(t.runtimeModules || {}).map((m) => ({
  id: m.id, name: m.name, kind: m.kind, symbols: m.symbolIds, conditions: m.conditions,
  inputSources: (m.inputSources || []).slice(0, 12),
  outputConsumers: (m.outputConsumers || []).slice(0, 12),
  features: m.features, stateLinks: (m.stateLinks || []).slice(0, 12),
  guarantee: m.guarantee, diagnostics: (m.diagnostics || []).map((d) => d.code),
}));

export function explainRuntimeModule(t, id) {
  const m = t.runtimeModules?.[id];
  if (!m) return null;
  return {
    ...m,
    evidence: (t.evidence || []).filter((e) => m.evidenceIds?.includes(e.id)),
    stageDetails: (m.stages || []).map((s) => t.stages[s]).filter(Boolean),
    featureDetails: (m.features || []).map((f) => t.features[f]).filter(Boolean),
  };
}

export function traceRuntimeModule(t, id) {
  const m = t.runtimeModules?.[id];
  if (!m) return null;
  return {
    id, callers: m.callers, module: m.symbolIds, callees: m.callees,
    inputs: m.inputSources, outputs: m.outputConsumers, state: m.stateLinks,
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
  if (tool === 'get_stage_implementation' && data?.evidence) {
    meta._evidence = data.evidence;
    meta._guarantees = data.evidence.map((e) => e.guarantee);
  }
  if (tool === 'trace_scenario' && data?.paths) meta._guarantees = Object.values(data.paths.guarantees || {});
  return envelope(t, data, { ...args, ...meta });
}
