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
          arm: a.arm || a.name || 'then', line: a.line ?? null, endLine: a.endLine ?? null,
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

export function narrativeStats(protocol) {
  const features = protocol.features || [];
  const interfaces = protocol.interfaces || [];
  const stageIds = (protocol.scenarios || []).flatMap((s) => s.stages || []);
  const explained = (st) => {
    if (st.explain) return true;
    const inf = interfaces.find((i) => (i.stages || []).includes(st.id));
    return Boolean(inf?.explain && inf.explain !== st.name);
  };
  const ratio = (a, b) => (b ? Number((a / b).toFixed(4)) : null);
  const featuresExplained = features.filter((f) => f.explain).length;
  const stagesExplained = stageIds.filter(explained).length;
  return {
    features: { explained: featuresExplained, total: features.length, ratio: ratio(featuresExplained, features.length) },
    stages: { explained: stagesExplained, total: stageIds.length, ratio: ratio(stagesExplained, stageIds.length) },
    missingFeatures: features.filter((f) => !f.explain).map((f) => f.id),
  };
}
