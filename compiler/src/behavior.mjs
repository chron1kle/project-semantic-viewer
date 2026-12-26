// Declared behavior layer for skeleton mode.
// Turns interface-level `branches[]` and contract-level `states` (authored or AST-drafted, then reviewed)
// into Decision / TypeRecord / typeStateIndex projections. Never reads source code.
import { interfaceSymbolId } from './skeleton.mjs';
import { diag } from './util.mjs';

const OPS = new Set(['eq', 'neq', 'switch', 'instanceof', 'typeof', 'in', 'nullish', 'present']);
const ARM_VALUE_KEYS = ['values', 'value'];
export const DECLARED = 'declared-interface';

const idTail = (id) => String(id || '').split('/').pop().replace(/@\d+$/, '').split(':').pop();
const typeNameOfRef = (ref) => (ref ? String(ref).split('#').pop() : null);
const asList = (v) => (v === undefined || v === null ? null : Array.isArray(v) ? v : [v]);
const valueKey = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

function indexContracts(protocol) {
  const list = protocol.contracts || [];
  const byId = new Map(list.map((c) => [c.id, c]));
  const byName = new Map();
  const remember = (key, c) => { if (key && !byName.has(String(key))) byName.set(String(key), c); };
  for (const c of list) {
    remember(c.name, c);
    remember(typeNameOfRef(c.typeRef), c);
    remember(idTail(c.id), c);
  }
  return {
    list,
    resolve(ref) {
      if (!ref) return null;
      return byId.get(ref) || byName.get(String(ref)) || null;
    },
  };
}

function normalizeStates(contract) {
  const out = {};
  for (const [member, raw] of Object.entries(contract.states || {})) {
    const domain = Array.isArray(raw) ? raw : asList(raw?.domain);
    out[member] = { domain: domain || null, meaning: (!Array.isArray(raw) && raw?.meaning) || {} };
  }
  for (const f of contract.fields || []) {
    if (typeof f === 'object' && f?.name && Array.isArray(f.domain) && !out[f.name]) out[f.name] = { domain: f.domain, meaning: f.meaning || {} };
  }
  return out;
}

function normalizeMembers(contract, states) {
  const rows = (contract.fields || []).map((f) => {
    const o = typeof f === 'string' ? { name: f } : f;
    return {
      name: o.name, kind: 'property', type: o.type || null, optional: Boolean(o.optional), readonly: Boolean(o.readonly),
      doc: o.doc || o.explain || null, domain: states[o.name]?.domain || null,
    };
  });
  for (const member of Object.keys(states)) {
    if (!rows.some((r) => r.name === member)) rows.push({ name: member, kind: 'property', type: null, optional: false, readonly: false, doc: null, domain: states[member].domain });
  }
  return rows;
}

function resolveTarget(contracts, ref, memberName, memberStates) {
  const contract = contracts.resolve(ref);
  const states = contract ? memberStates.get(contract.id) || {} : {};
  return { contract, states, state: memberName ? states[memberName] || null : null };
}

export function buildSkeletonBehavior(protocol, symbols = []) {
  const interfaces = protocol.interfaces || [];
  const contracts = indexContracts(protocol);
  const diagnostics = [];
  const memberStates = new Map();
  const types = new Map();
  for (const c of contracts.list) {
    const states = normalizeStates(c);
    memberStates.set(c.id, states);
    const [file, line] = String(c.typeRef || '').includes('#') ? [String(c.typeRef).split('#')[0], null] : [null, null];
    types.set(c.id, {
      id: c.id, name: c.name || idTail(c.id), kind: 'contract', contractKind: c.kind || null,
      file, line, endLine: null, exported: true, doc: c.explain || null, typeText: null,
      typeRef: c.typeRef || null, extends: [], implements: [],
      members: normalizeMembers(c, states), states, usedBy: [], guarantee: DECLARED,
    });
  }

  const symbolsByName = new Map();
  for (const s of symbols) {
    if (!symbolsByName.has(s.name)) symbolsByName.set(s.name, new Set());
    symbolsByName.get(s.name).add(s.id);
  }
  const callTarget = (name) => {
    const set = symbolsByName.get(String(name).split('.').pop());
    return set && set.size === 1 ? [...set][0] : null;
  };

  const decisions = [];
  const patches = new Map();
  const patchOf = (id) => {
    if (!patches.has(id)) patches.set(id, { typeRefs: [], signature: null, params: null, returnType: null, doc: null });
    return patches.get(id);
  };
  const addUse = (typeId, symbolId, role, inf, line = null) => {
    const t = types.get(typeId);
    if (!t) return;
    if (!t.usedBy.some((u) => u.symbol === symbolId && u.role === role && u.interface === inf.id)) {
      t.usedBy.push({ symbol: symbolId, role, typeText: null, line, interface: inf.id });
    }
    const p = patchOf(symbolId);
    if (!p.typeRefs.some((r) => r.resolvedId === typeId && r.role === role)) p.typeRefs.push({ name: t.name, resolvedId: typeId, role });
  };

  for (const inf of interfaces) {
    const link = (inf.links || [])[0];
    if (!link) continue;
    const symbolId = interfaceSymbolId(inf, link);
    const p = patchOf(symbolId);
    p.signature = p.signature || inf.signature || null;
    p.params = p.params || inf.params || null;
    p.returnType = p.returnType || inf.returns || inf.returnType || null;
    p.doc = p.doc || inf.explain || null;
    const inputType = contracts.resolve(inf.input);
    const outputType = contracts.resolve(inf.output);
    if (inputType) addUse(inputType.id, symbolId, 'param', inf);
    if (outputType) addUse(outputType.id, symbolId, 'return', inf);

    const branches = inf.branches || [];
    const localIds = new Map();
    branches.forEach((b, i) => localIds.set(b.id || `b${i + 1}`, `decision:${symbolId}#${inf.id}/${b.id || `b${i + 1}`}`));
    const made = branches.map((b, i) => {
      const local = b.id || `b${i + 1}`;
      const decisionId = localIds.get(local);
      const parent = b.parent ? localIds.get(b.parent) || null : null;
      if (b.parent && !parent) diagnostics.push(diag('BRANCH_PARENT_UNRESOLVED', 'warning', `${inf.id} branch ${local} references unknown parent ${b.parent}`, { condition: 'BRANCH', scope: inf.id }));

      const discriminants = (b.discriminants || []).map((d) => {
        const { contract, states, state } = resolveTarget(contracts, d.type, d.member, memberStates);
        const op = OPS.has(d.op) ? d.op : 'eq';
        const values = asList(d.values ?? d.value);
        const domain = d.domain || state?.domain || null;
        const isDrafted = b.source === 'drafted';
        const explicitContractRef = String(d.type || '').startsWith('contract:');
        if (!contract) {
          if (!isDrafted || explicitContractRef) {
            diagnostics.push(diag('BRANCH_TYPE_UNRESOLVED', 'warning', `${inf.id} branch ${local} discriminates on undeclared type ${d.type}`, { condition: 'BRANCH', scope: inf.id }));
          }
        } else if (d.member && !(contract.fields || []).some((f) => (typeof f === 'string' ? f : f?.name) === d.member) && !states[d.member]) {
          if (!isDrafted) diagnostics.push(diag('BRANCH_MEMBER_UNDECLARED', 'warning', `${inf.id} branch ${local} uses ${contract.id}.${d.member} which is not declared on the contract`, { condition: 'BRANCH', scope: inf.id }));
        }
        if (domain && values) {
          const outside = values.filter((v) => !domain.some((x) => valueKey(x) === valueKey(v)));
          if (outside.length) diagnostics.push(diag('BRANCH_VALUE_OUT_OF_DOMAIN', 'warning', `${inf.id} branch ${local} tests ${contract?.id || d.type}.${d.member} against ${outside.join(', ')} outside the declared domain`, { condition: 'BRANCH', scope: inf.id }));
        }
        if (contract) addUse(contract.id, symbolId, 'discriminant', inf, b.line ?? null);
        return {
          type: contract?.id || null, typeName: contract?.name || d.type || null, member: d.member || null, op,
          values, domain, resolved: Boolean(contract),
        };
      });

      const arms = (b.arms || []).map((a) => {
        const armValues = ARM_VALUE_KEYS.map((k) => asList(a[k])).find(Boolean) || null;
        return {
          arm: a.arm || a.name || 'then', explain: a.explain || null, line: a.line ?? null, endLine: a.endLine ?? null,
          calls: (a.calls || []).map((c) => (typeof c === 'string'
            ? { callee: c, targetSymbol: callTarget(c), line: null, conditionPath: null }
            : { callee: c.callee || c.name, targetSymbol: c.targetSymbol || callTarget(c.callee || c.name), line: c.line ?? null, conditionPath: c.conditionPath || null })),
          exits: (a.exits || []).map((e) => (typeof e === 'string'
            ? { kind: /^throw/i.test(e) ? 'throw' : 'return', text: e, line: null, errorType: null }
            : { kind: e.kind || 'return', text: e.text || null, line: e.line ?? null, errorType: e.errorType || null })),
          writes: (a.writes || []).map((w) => {
            const { contract } = resolveTarget(contracts, w.type, w.member, memberStates);
            if (contract) addUse(contract.id, symbolId, 'write', inf, b.line ?? null);
            else if (b.source !== 'drafted' || String(w.type || '').startsWith('contract:')) diagnostics.push(diag('BRANCH_TYPE_UNRESOLVED', 'warning', `${inf.id} branch ${local} writes undeclared type ${w.type}`, { condition: 'BRANCH', scope: inf.id }));
            return { type: contract?.id || null, typeName: contract?.name || w.type || null, member: w.member || null, value: w.value ?? null };
          }),
          values: armValues, mapsTo: a.mapsTo || null,
        };
      });

      for (const d of discriminants) {
        if (d.op === 'switch' && d.domain) {
          const covered = new Set([...(d.values || []), ...arms.flatMap((a) => a.values || [])].map(valueKey));
          d.covers = [...covered];
          d.uncovered = d.domain.filter((x) => !covered.has(valueKey(x)));
        } else if (d.values) {
          d.covers = d.values.map(valueKey);
        }
      }

      return {
        id: decisionId, symbol: symbolId, kind: b.kind || 'if', condition: b.condition || null,
        file: link.file, line: b.line ?? null, endLine: b.endLine ?? null,
        parent, parentArm: b.parentArm || null, depth: 0, arms,
        discriminants, interface: inf.id, stages: inf.stages || [], source: b.source || 'authored',
        explain: b.explain || null, guarantee: DECLARED,
      };
    });
    const byId = new Map(made.map((d) => [d.id, d]));
    for (const d of made) {
      let depth = 0;
      let cur = d;
      while (cur.parent && byId.has(cur.parent) && depth < 32) { cur = byId.get(cur.parent); depth++; }
      d.depth = depth;
    }
    decisions.push(...made);
  }

  const typeStateIndex = {};
  for (const t of types.values()) {
    const members = {};
    for (const [member, st] of Object.entries(t.states)) {
      members[member] = { domain: st.domain, meaning: st.meaning, values: {} };
      for (const v of st.domain || []) members[member].values[valueKey(v)] = { reads: [], writes: [] };
    }
    typeStateIndex[t.id] = { id: t.id, name: t.name, members };
  }
  const slot = (typeId, member, value) => {
    const entry = typeStateIndex[typeId];
    if (!entry || !member) return null;
    if (!entry.members[member]) entry.members[member] = { domain: null, meaning: {}, values: {} };
    const m = entry.members[member];
    const key = valueKey(value);
    if (!m.values[key]) m.values[key] = { reads: [], writes: [], outOfDomain: Boolean(m.domain) };
    return m.values[key];
  };
  for (const d of decisions) {
    for (const disc of d.discriminants) {
      if (!disc.type || !disc.member) continue;
      const values = disc.op === 'nullish' ? ['<nullish>'] : disc.op === 'present' ? ['<present>']
        : [...new Set([...(disc.values || []), ...d.arms.flatMap((a) => a.values || [])])];
      for (const v of values) slot(disc.type, disc.member, v)?.reads.push({ decisionId: d.id, interface: d.interface, symbol: d.symbol, op: disc.op, stages: d.stages });
    }
    for (const arm of d.arms) {
      for (const w of arm.writes) {
        if (w.type && w.member) slot(w.type, w.member, w.value)?.writes.push({ decisionId: d.id, arm: arm.arm, interface: d.interface, symbol: d.symbol, stages: d.stages });
      }
    }
  }
  let stateTotal = 0;
  let stateReferenced = 0;
  for (const entry of Object.values(typeStateIndex)) {
    for (const m of Object.values(entry.members)) {
      const keys = (m.domain || []).map(valueKey);
      m.referenced = keys.filter((k) => m.values[k].reads.length || m.values[k].writes.length);
      m.unreferenced = keys.filter((k) => !m.referenced.includes(k));
      stateTotal += keys.length;
      stateReferenced += m.referenced.length;
    }
  }

  const typeList = [...types.values()];
  const stagesByDecision = (stageId, symbolId) => decisions.filter((d) =>
    (d.stages || []).includes(stageId) || (!(d.stages || []).length && d.symbol === symbolId));
  return {
    decisions, types: typeList, typeStateIndex, symbolPatches: patches, diagnostics,
    decisionsForStage: stagesByDecision,
    typeStateCoverage: { states: stateTotal, referenced: stateReferenced, ratio: stateTotal ? Number((stateReferenced / stateTotal).toFixed(4)) : null },
  };
}

export function applySymbolPatches(symbols, patches) {
  for (const s of symbols) {
    const p = patches.get(s.id);
    if (!p) continue;
    s.signature = s.signature || p.signature;
    s.params = s.params || p.params || [];
    s.returnType = s.returnType || p.returnType;
    s.doc = s.doc || p.doc;
    s.typeRefs = p.typeRefs;
  }
}

const hasSubstantiveExplain = (text, fallbackName) => Boolean(text && String(text).trim() && String(text).trim() !== String(fallbackName || '').trim());

function hasSubstantiveInvariants(invariants) {
  if (!Array.isArray(invariants) || invariants.length === 0) return false;
  return invariants.some((item) => {
    if (typeof item === 'string') return item.trim().length > 0;
    if (item && typeof item === 'object') {
      return Boolean(
        (typeof item.rule === 'string' && item.rule.trim())
        || (typeof item.statement === 'string' && item.statement.trim())
        || (typeof item.explain === 'string' && item.explain.trim())
        || (typeof item.description === 'string' && item.description.trim())
      );
    }
    return false;
  });
}

function resolveStrictFlag(options = {}, gatePolicy = {}) {
  const policyStrict = gatePolicy?.mode !== undefined
    ? gatePolicy.mode === 'strict'
    : gatePolicy?.strict;
  return Boolean(options.strict ?? policyStrict);
}

export function draftedBranchStats(protocol) {
  const interfaces = protocol.interfaces || [];
  const ratio = (a, b) => (b ? Number((a / b).toFixed(4)) : 0);
  let totalBranches = 0;
  let draftedBranches = 0;
  const byInterface = [];
  const allDraftedInterfaces = [];

  for (const inf of interfaces) {
    const branches = inf.branches || [];
    const total = branches.length;
    const drafted = branches.filter((b) => b.source === 'drafted').length;
    const authored = total - drafted;
    const explainedBranches = branches.filter((b) => hasSubstantiveExplain(b.explain, b.condition)).length;
    const hasInvariants = hasSubstantiveInvariants(inf.invariants);
    const allDrafted = total > 0 && drafted === total && explainedBranches === 0;
    totalBranches += total;
    draftedBranches += drafted;
    if (total > 0) {
      byInterface.push({
        id: inf.id,
        name: inf.name || inf.id,
        totalBranches: total,
        draftedBranches: drafted,
        authoredBranches: authored,
        draftedRatio: ratio(drafted, total),
        explainedBranches,
        hasInvariants,
        allDrafted,
      });
    }
    if (allDrafted) allDraftedInterfaces.push(inf.id);
  }

  return {
    totalBranches,
    draftedBranches,
    authoredBranches: totalBranches - draftedBranches,
    draftedRatio: totalBranches ? ratio(draftedBranches, totalBranches) : 0,
    allDraftedInterfaces,
    byInterface,
  };
}

export function narrativeStats(protocol) {
  const features = protocol.features || [];
  const interfaces = protocol.interfaces || [];
  const contracts = protocol.contracts || [];
  const branches = interfaces.flatMap((inf) => (inf.branches || []).map((b, i) => ({
    infId: inf.id,
    id: b.id || `b${i + 1}`,
    explain: b.explain,
    condition: b.condition,
  })));
  const stageIds = (protocol.scenarios || []).flatMap((s) => s.stages || []);
  const explained = (st) => {
    if (st.explain) return true;
    const inf = interfaces.find((i) => (i.stages || []).includes(st.id));
    return Boolean(inf?.explain && inf.explain !== st.name);
  };
  const ratio = (a, b) => (b ? Number((a / b).toFixed(4)) : null);
  const featuresExplained = features.filter((f) => hasSubstantiveExplain(f.explain, f.name)).length;
  const stagesExplained = stageIds.filter(explained).length;
  const interfacesExplained = interfaces.filter((i) => hasSubstantiveExplain(i.explain, i.name)).length;
  const branchesExplained = branches.filter((b) => hasSubstantiveExplain(b.explain, b.condition)).length;
  const contractsExplained = contracts.filter((c) => hasSubstantiveExplain(c.explain, c.name)).length;
  const drafted = draftedBranchStats(protocol);
  return {
    features: { explained: featuresExplained, total: features.length, ratio: ratio(featuresExplained, features.length) },
    stages: { explained: stagesExplained, total: stageIds.length, ratio: ratio(stagesExplained, stageIds.length) },
    interfaces: { explained: interfacesExplained, total: interfaces.length, ratio: ratio(interfacesExplained, interfaces.length) },
    branches: { explained: branchesExplained, total: branches.length, ratio: ratio(branchesExplained, branches.length) },
    contracts: { explained: contractsExplained, total: contracts.length, ratio: ratio(contractsExplained, contracts.length) },
    drafted: {
      totalBranches: drafted.totalBranches,
      draftedBranches: drafted.draftedBranches,
      authoredBranches: drafted.authoredBranches,
      draftedRatio: drafted.draftedRatio,
      allDraftedInterfaces: drafted.allDraftedInterfaces,
    },
    missingFeatures: features.filter((f) => !hasSubstantiveExplain(f.explain, f.name)).map((f) => f.id),
    missingInterfaces: interfaces.filter((i) => !hasSubstantiveExplain(i.explain, i.name)).map((i) => i.id),
    missingContracts: contracts.filter((c) => !hasSubstantiveExplain(c.explain, c.name)).map((c) => c.id),
  };
}

export function narrativeDiagnostics(protocol, options = {}) {
  const diagnostics = [];
  const gatePolicy = protocol.project?.gatePolicy || {};
  const strict = resolveStrictFlag(options, gatePolicy);
  const allowAllDrafted = Boolean(gatePolicy.allowAllDraftedInterfaces);

  for (const inf of protocol.interfaces || []) {
    if (!hasSubstantiveExplain(inf.explain, inf.name)) {
      diagnostics.push(diag('INTERFACE_EXPLAIN_MISSING', 'info', `${inf.id} (${inf.name}) lacks a substantive explain description`, {
        condition: 'NARRATIVE_COMPLETENESS', scope: inf.id, responsibility: 'protocol-author',
      }));
    }
    const branches = inf.branches || [];
    for (const [idx, b] of branches.entries()) {
      const local = b.id || `b${idx + 1}`;
      if (!hasSubstantiveExplain(b.explain, b.condition)) {
        diagnostics.push(diag('BRANCH_EXPLAIN_MISSING', 'info', `${inf.id} branch ${local} (${b.condition || b.kind || 'if'}) lacks business explain`, {
          condition: 'NARRATIVE_COMPLETENESS', scope: inf.id, responsibility: 'protocol-author',
        }));
      }
    }
    if (!allowAllDrafted && branches.length > 0) {
      const allDrafted = branches.every((b) => b.source === 'drafted');
      const explainedBranches = branches.filter((b) => hasSubstantiveExplain(b.explain, b.condition)).length;
      const hasInvariants = hasSubstantiveInvariants(inf.invariants);
      if (allDrafted && explainedBranches === 0) {
        diagnostics.push(diag(
          'ALL_DRAFTED_INTERFACE',
          strict ? 'error' : 'warning',
          `${inf.id} (${inf.name || inf.id}) has ${branches.length} branch(es) that are 100% source="drafted" with no substantive branch explain; supplement Spec-First branch narratives before release`,
          { condition: 'SPEC_FIRST_DISCIPLINE', scope: inf.id, draftedBranches: branches.length, hasInvariants, responsibility: 'protocol-author' },
        ));
      }
    }
  }
  for (const c of protocol.contracts || []) {
    if (!hasSubstantiveExplain(c.explain, c.name)) {
      diagnostics.push(diag('CONTRACT_EXPLAIN_MISSING', 'info', `${c.id} (${c.name || c.id}) lacks explain description`, {
        condition: 'NARRATIVE_COMPLETENESS', scope: c.id, responsibility: 'protocol-author',
      }));
    }
  }

  const stats = narrativeStats(protocol);
  const rawMin = options.minNarrativeCoverage ?? gatePolicy.minNarrativeCoverage;
  const hasExplicitMin = typeof rawMin === 'number' && Number.isFinite(rawMin) && rawMin >= 0 && rawMin <= 1;
  if (rawMin !== undefined && !hasExplicitMin) {
    diagnostics.push(diag(
      'SCHEMA_INVALID',
      'error',
      `$.project.gatePolicy.minNarrativeCoverage: expected finite number within [0, 1], got ${JSON.stringify(rawMin)}`,
      { condition: 'GATE_POLICY', scope: protocol.project?.id || 'project', responsibility: 'protocol-author' },
    ));
  }
  if (hasExplicitMin) {
    if (stats.branches.total > 0 && stats.branches.ratio !== null && stats.branches.ratio < rawMin) {
      diagnostics.push(diag(
        'NARRATIVE_COVERAGE_LOW',
        strict ? 'error' : 'warning',
        `Branch narrativeCoverage (${stats.branches.explained}/${stats.branches.total} = ${stats.branches.ratio}) is below threshold ${rawMin}`,
        { condition: 'NARRATIVE_COMPLETENESS', scope: protocol.project?.id || 'project', metric: 'branches', ratio: stats.branches.ratio, threshold: rawMin, responsibility: 'protocol-author' },
      ));
    }
    if (stats.interfaces.total > 0 && stats.interfaces.ratio !== null && stats.interfaces.ratio < rawMin) {
      diagnostics.push(diag(
        'NARRATIVE_COVERAGE_LOW',
        strict ? 'error' : 'warning',
        `Interface narrativeCoverage (${stats.interfaces.explained}/${stats.interfaces.total} = ${stats.interfaces.ratio}) is below threshold ${rawMin}`,
        { condition: 'NARRATIVE_COMPLETENESS', scope: protocol.project?.id || 'project', metric: 'interfaces', ratio: stats.interfaces.ratio, threshold: rawMin, responsibility: 'protocol-author' },
      ));
    }
  } else {
    if (stats.branches.total > 0 && stats.branches.ratio !== null && stats.branches.explained === 0) {
      diagnostics.push(diag(
        'NARRATIVE_COVERAGE_LOW',
        strict ? 'error' : 'info',
        `Branch narrativeCoverage is 0/${stats.branches.total} (0%); add substantive business explain to branches (strict mode requires > 0)`,
        { condition: 'NARRATIVE_COMPLETENESS', scope: protocol.project?.id || 'project', metric: 'branches', ratio: 0, threshold: 0, responsibility: 'protocol-author' },
      ));
    }
    if (strict && stats.interfaces.total > 0 && stats.interfaces.ratio !== null && stats.interfaces.explained === 0) {
      diagnostics.push(diag(
        'NARRATIVE_COVERAGE_LOW',
        'error',
        `Interface narrativeCoverage is 0/${stats.interfaces.total} (0%); strict mode requires substantive explain on interfaces`,
        { condition: 'NARRATIVE_COMPLETENESS', scope: protocol.project?.id || 'project', metric: 'interfaces', ratio: 0, threshold: 0, responsibility: 'protocol-author' },
      ));
    }
  }

  return diagnostics;
}
