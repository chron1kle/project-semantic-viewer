import { diag, stableIds } from './util.mjs';
import { checkProtocol } from './schema.mjs';
import { detectStageCycles } from './paths.mjs';
import { isCoordinatorProtocol, validateBundleHierarchy } from './hierarchy.mjs';

function contractId(x) {
  if (!x) return null;
  return typeof x === 'string' ? x : x.contract || x.id || null;
}

export function validateModel({ protocol, bindings = [], stages = {}, paths = {}, entrypoints = [], bundlePath = null, hierarchyResult = null }) {
  const d = [];
  const coordinator = isCoordinatorProtocol(protocol);
  for (const error of checkProtocol(protocol)) {
    d.push(diag('SCHEMA_INVALID', 'error', error, { condition: 'PROTOCOL_SCHEMA', responsibility: 'protocol-author' }));
  }
  if (!coordinator && !(protocol.features || []).length) {
    d.push(diag('SCHEMA_INVALID', 'error', '$.features: expected at least 1 items for non-coordinator protocol', { condition: 'PROTOCOL_SCHEMA', responsibility: 'protocol-author' }));
  }
  const resolvedHierarchy = hierarchyResult || (bundlePath || coordinator || protocol.project?.parentBundle ? validateBundleHierarchy({ protocol, bundlePath }) : null);
  if (resolvedHierarchy?.diagnostics?.length) {
    d.push(...resolvedHierarchy.diagnostics);
  }
  const featureIds = new Set((protocol.features || []).map((f) => f.id));
  const scenarioIds = new Set((protocol.scenarios || []).map((s) => s.id));
  const outcomeIds = new Set((protocol.outcomes || []).map((o) => o.id));
  const contractIds = new Set((protocol.contracts || []).map((c) => c.id));
  const effectIds = new Set((protocol.effects || []).map((e) => e.id));
  const reachedOutcomes = new Set();
  const allDeclaredStages = new Set([
    ...(protocol.scenarios || []).flatMap((s) => (s.stages || []).map((st) => st.id)),
    ...Object.keys(stages || {}),
  ]);

  for (const f of protocol.features || []) {
    const missing = [];
    if (!f.actors?.length) missing.push('actors');
    if (!f.channels?.length) missing.push('channels');
    if (!contractId(f.input)) missing.push('input');
    if (!f.scenarios?.length) missing.push('scenarios');
    if (!f.outcomes?.length) missing.push('outcomes');
    if (missing.length) d.push(diag('FEATURE_INCOMPLETE', 'error', `${f.id} missing ${missing.join(', ')}`, { feature: f.id, condition: 'INPUT_OUTPUT_CONTRACT' }));
    for (const s of f.scenarios || []) if (!scenarioIds.has(s)) d.push(diag('REFERENCE_MISSING', 'error', `${f.id} references unknown scenario ${s}`, { feature: f.id }));
    for (const o of f.outcomes || []) {
      if (!outcomeIds.has(o)) d.push(diag('REFERENCE_MISSING', 'error', `${f.id} references unknown outcome ${o}`, { feature: f.id }));
    }
    if (contractId(f.input) && !contractIds.has(contractId(f.input))) {
      d.push(diag('REFERENCE_MISSING', 'error', `${f.id} references unknown contract ${contractId(f.input)}`, { feature: f.id }));
    }
  }

  const allStageIds = new Set();
  for (const s of protocol.scenarios || []) {
    if (!featureIds.has(s.feature)) d.push(diag('REFERENCE_MISSING', 'error', `${s.id} references unknown feature ${s.feature}`, { scenario: s.id }));
    const missing = [];
    if (!s.trigger) missing.push('trigger');
    if (!s.context) missing.push('context');
    if (!contractId(s.input)) missing.push('input');
    if (!s.stages?.length) missing.push('stages');
    if (!s.outcome) missing.push('outcome');
    if (missing.length) d.push(diag('SCENARIO_INCOMPLETE', 'error', `${s.id} missing ${missing.join(', ')}`, { scenario: s.id }));
    if (s.input && !contractIds.has(s.input)) d.push(diag('REFERENCE_MISSING', 'error', `${s.id} references unknown contract ${s.input}`, { scenario: s.id }));
    if (s.outcome && !outcomeIds.has(s.outcome)) d.push(diag('REFERENCE_MISSING', 'error', `${s.id} references unknown outcome ${s.outcome}`, { scenario: s.id }));
    else if (s.outcome) reachedOutcomes.add(s.outcome);

    const local = new Set((s.stages || []).map((x) => x.id));
    for (const st of s.stages || []) {
      if (allStageIds.has(st.id)) d.push(diag('STAGE_DUPLICATE', 'error', `duplicate stage ${st.id}`, { stage: st.id, scenario: s.id }));
      allStageIds.add(st.id);
      if (st.after && !local.has(st.after) && !local.has(st.after.replace(/^stage:/, ''))) {
        d.push(diag('STAGE_UNREACHABLE', 'error', `${st.id} follows unknown stage ${st.after}`, { stage: st.id, scenario: s.id }));
      }
      for (const e of st.effects || []) {
        if (effectIds.size && !effectIds.has(e)) d.push(diag('REFERENCE_MISSING', 'warning', `${st.id} references unknown effect ${e}`, { stage: st.id, scenario: s.id }));
      }
      for (const f of st.failures || []) {
        if (f.requiresCompensation && !(f.compensation && (local.has(f.compensation) || allDeclaredStages.has(f.compensation)))) {
          d.push(diag('COMPENSATION_MISSING', 'error', `${st.id} failure ${f.condition} lacks compensation stage`, { stage: st.id, scenario: s.id }));
        }
      }
      const stageEvidence = stages[st.id]?.evidence || [];
      if ((st.effects || []).length && !stageEvidence.some((e) => e.kind !== 'declared')) {
        d.push(diag('EFFECT_UNEVIDENCED', 'warning', `${st.id} declares effects ${st.effects.join(', ')} without implementation/test/runtime evidence`, { stage: st.id, scenario: s.id, effects: [...st.effects] }));
      }
    }
    for (const cycle of detectStageCycles(s)) {
      d.push(diag('STAGE_CYCLE', 'error', `${s.id} has undeclared after-cycle: ${cycle.join(' -> ')}`, { scenario: s.id, stages: cycle, condition: 'STAGE_ORDER' }));
    }
    if (!entrypoints.some((e) => e.scenario === s.id)) {
      d.push(diag('STAGE_UNREACHABLE', 'warning', `${s.id} has no discovered entrypoint for trigger ${JSON.stringify(s.trigger)}`, { scenario: s.id, condition: 'BOUNDARY_DISCOVERY' }));
    }
    const cmp = paths[s.id]?.comparison;
    if (cmp?.issues?.length) {
      for (const issue of cmp.issues) {
        d.push(diag('PATH_DIVERGENCE', 'warning', `${s.id} ${issue.layer} path diverged: missing=${issue.missing.length} extra=${issue.extra.length} orderChanged=${issue.orderChanged.length}`, {
          scenario: s.id, layer: issue.layer, missing: issue.missing, extra: issue.extra, orderChanged: issue.orderChanged,
          guarantee: 'declared-vs-observed', condition: 'PATH_COMPARISON',
        }));
      }
    }
  }

  for (const o of protocol.outcomes || []) {
    if (!reachedOutcomes.has(o.id)) d.push(diag('OUTCOME_UNREACHABLE', 'warning', `${o.id} is declared but no scenario reaches it`, { outcome: o.id, condition: 'OUTCOME_REACHABILITY' }));
    const entry = stages && Object.values(stages).find((s) => s.outcome === o.id);
    if (entry && !(o.externalOutput && Object.keys(o.externalOutput).length)) {
      d.push(diag('OUTCOME_UNREACHABLE', 'warning', `${o.id} has no external output`, { outcome: o.id }));
    }
  }

  for (const b of bindings) {
    if (b.status === 'broken') {
      d.push(diag('BINDING_BROKEN', 'error', `${b.stage} binds missing symbol ${b.symbol}`, { stage: b.stage, scenario: b.scenario, file: b.file, line: b.line, certainty: 'proven' }));
    }
  }
  const stageSources = Object.keys(stages || {}).length
    ? Object.values(stages)
    : (protocol.scenarios || []).flatMap((s) => (s.stages || []).map((st) => ({ ...st, scenario: s.id, feature: s.feature })));
  for (const st of stageSources) {
    const bound = bindings.filter((b) => b.stage === st.id && b.status === 'resolved');
    if (!bound.length) d.push(diag('BINDING_MISSING', 'warning', `${st.id} has no resolved implementation binding`, { stage: st.id, scenario: st.scenario, certainty: 'observed' }));
  }
  return d;
}

export function severityCount(diagnostics) {
  return diagnostics.reduce((acc, x) => ({ ...acc, [x.severity]: (acc[x.severity] || 0) + 1 }), {});
}

export function uniqueDiagnostics(list) {
  const seen = new Set();
  return list.filter((x) => {
    const key = [x.code, x.feature, x.scenario, x.stage, x.outcome, x.layer, x.scope || '', x.path || '', ...(x.scope || x.path ? [x.message || ''] : []), ...stableIds(x.stages || [])].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
