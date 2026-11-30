import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const sessions = new Map();
const COMPILER_SRC = path.resolve(import.meta.dirname, '../..', 'compiler', 'src');

async function loadQueries() {
  return await import(pathToFileURL(path.join(COMPILER_SRC, 'queries.mjs')).href);
}

function sessionOf(sessionId) {
  const sid = sessionId || 'default';
  const s = sessions.get(sid);
  if (!s) throw new Error('未挂载的会话: ' + sid + '；请先调用 mount_bundle');
  return { sid, ...s };
}

function short(id) { return String(id || '').split(':').pop(); }

function buildOverview(twin) {
  const diagnostics = twin.diagnostics || [];
  const count = (x) => Object.keys(x || {}).length;
  const bySeverity = {};
  for (const d of diagnostics) bySeverity[d.severity] = (bySeverity[d.severity] || 0) + 1;
  return {
    project: twin.project || null,
    format: twin.format + '@' + twin.formatVersion,
    build: twin.build || null,
    counts: {
      features: count(twin.features),
      scenarios: count(twin.scenarios),
      stages: count(twin.stages),
      outcomes: count(twin.outcomes),
      runtimeModules: count(twin.runtimeModules),
      contracts: count(twin.contracts),
      decisions: (twin.implementationGraph?.decisions || []).length,
      types: (twin.implementationGraph?.types || []).length,
      symbols: (twin.implementationGraph?.symbols || []).length,
      diagnostics: diagnostics.length,
    },
    diagnosticsBySeverity: bySeverity,
    coverage: twin.coverage || null,
    integrity: twin.integrity || null,
    hint: '用 query_bundle 的 operation 下钻：features / scenarios / stages / runtime_modules / diagnostics / paths / search；深粒度用 granularity（覆盖率与热点）/ flow（Stage 方法内分支）/ symbol / branches / types / type',
  };
}

function granularityReport(twin) {
  const stages = Object.values(twin.stages || {});
  const bound = stages.filter((stage) => stage.binding?.symbol);
  const decisions = twin.implementationGraph?.decisions || [];
  const types = twin.implementationGraph?.types || [];
  const decisionsBySymbol = new Map();
  for (const decision of decisions) {
    if (!decisionsBySymbol.has(decision.symbol)) decisionsBySymbol.set(decision.symbol, []);
    decisionsBySymbol.get(decision.symbol).push(decision);
  }
  const hotspots = bound.map((stage) => {
    const implementation = stage.implementation || {};
    return {
      stage: stage.id, name: stage.name, feature: stage.feature || null,
      symbol: stage.binding?.symbol || null, signature: implementation.signature || null,
      decisionCount: implementation.decisionCount || 0, branchCount: implementation.branchCount || 0,
      callCount: implementation.callCount || 0, typeCount: implementation.typeCount || 0,
    };
  }).sort((a, b) => b.decisionCount - a.decisionCount || b.branchCount - a.branchCount);
  const unbound = stages.filter((stage) => !stage.binding?.symbol).map((stage) => ({ stage: stage.id, name: stage.name }));
  const thin = bound.filter((stage) => (stage.implementation?.decisionCount || 0) === 0).map((stage) => ({ stage: stage.id, name: stage.name, symbol: stage.binding?.symbol }));
  const undocumentedTypes = types.filter((type) => !type.doc).map((type) => ({ id: type.id, name: type.name, kind: type.kind, usages: (type.usedBy || []).length }));
  const moduleCondensed = Object.values(twin.runtimeModules || {}).map((module) => ({
    id: module.id, name: module.name,
    conditionedCallers: (module.callers || []).filter((caller) => caller.condition).length,
    conditionedCallees: (module.callees || []).filter((callee) => callee.condition).length,
    decisions: module.decisionCount || 0,
  })).filter((module) => module.conditionedCallers || module.conditionedCallees || module.decisions);
  const hints = [];
  if (!decisions.length) hints.push('没有抽取到任何 Decision：检查 tsconfig / trackedGlobs 是否覆盖源码，或项目确实没有条件分支。');
  if (hotspots[0]?.decisionCount > 20) hints.push(`Stage ${hotspots[0].stage} 绑定方法含 ${hotspots[0].decisionCount} 个条件，考虑按业务结果拆 Scenario，或只对关键分支写 @psil.branch。`);
  if (thin.length) hints.push(`${thin.length} 个已绑定 Stage 的方法没有静态分支：确认这是薄适配函数，而不是 Stage 绑错了符号。`);
  if (unbound.length) hints.push(`${unbound.length} 个 Stage 没有绑定实现符号：补 @psil.symbol 或 annotationIndex。`);
  if (undocumentedTypes.length) hints.push(`${undocumentedTypes.length} 个类型缺少 JSDoc 说明：给 interface / type / class / enum 补一句用途，前端才能回答“这个类型是做什么的”。`);
  if ((twin.coverage?.branchCoverage ?? 0) < 0.3 && bound.length) hints.push('branchCoverage 较低：如果项目是业务系统，检查是否只绑定了入口函数而漏掉了内部决策方法。');
  return {
    coverage: {
      branchCoverage: twin.coverage?.branchCoverage ?? null,
      typeLinkCoverage: twin.coverage?.typeLinkCoverage ?? null,
    },
    counts: { stages: stages.length, boundStages: bound.length, decisions: decisions.length, types: types.length, hotspots: hotspots.filter((item) => item.decisionCount).length },
    hotspots: hotspots.slice(0, 12),
    thinStages: thin.slice(0, 20),
    unboundStages: unbound.slice(0, 20),
    undocumentedTypes: undocumentedTypes.slice(0, 20),
    conditionedModules: moduleCondensed.slice(0, 12),
    hints,
  };
}

function pack(data, budget) {
  const text = JSON.stringify(data, null, 2);
  if (text.length <= budget) return text;
  return JSON.stringify({
    truncated: true,
    originalChars: text.length,
    budget,
    hint: '输出超过预算。请使用更具体的 operation 或 id，或增大 budget 参数。',
    preview: text.slice(0, budget),
  }, null, 2);
}

export function mountBundle({ bundlePath, sessionId }) {
  const p = path.resolve(String(bundlePath || ''));
  if (!fs.existsSync(p)) throw new Error('bundle 文件不存在: ' + p);
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const twin = raw && raw.kind === 'ProjectBundle' ? raw.twin : raw;
  if (!twin || twin.format !== 'psil-feature-twin') throw new Error('文件不是有效的 Twin / ProjectBundle: ' + p);
  const sid = sessionId || 'default';
  const replaced = sessions.has(sid);
  sessions.set(sid, {
    bundlePath: p,
    mountedAt: new Date().toISOString(),
    bundle: raw,
    twin,
  });
  return {
    sessionId: sid,
    bundlePath: p,
    mountedAt: sessions.get(sid).mountedAt,
    replaced,
    overview: buildOverview(twin),
    lifecycle: {
      autoUnmount: false,
      warning: '此 Bundle 已常驻运行时，不会自动卸载。调用方不再使用时必须显式调用 unmount_bundle（或 all=true）解除挂载。',
    },
  };
}

export function unmountBundle({ sessionId, all = false } = {}) {
  if (all) {
    const ids = [...sessions.keys()];
    sessions.clear();
    return { unmounted: ids, remaining: 0 };
  }
  const sid = sessionId || 'default';
  if (!sessions.has(sid)) return { unmounted: [], remaining: sessions.size, note: '会话未挂载: ' + sid };
  sessions.delete(sid);
  return { unmounted: [sid], remaining: sessions.size };
}

export function listSessions() {
  return [...sessions.entries()].map(([id, s]) => ({
    sessionId: id,
    bundlePath: s.bundlePath,
    mountedAt: s.mountedAt,
    projectId: s.twin?.project?.id || null,
    features: Object.keys(s.twin?.features || {}).length,
    modules: Object.keys(s.twin?.runtimeModules || {}).length,
  }));
}

function searchTwin(twin, q, limit = 20) {
  const needle = String(q || '').toLowerCase();
  const out = [];
  const push = (kind, id, label) => {
    if (!needle || String(id).toLowerCase().includes(needle) || String(label).toLowerCase().includes(needle)) out.push({ kind, id, label });
  };
  for (const x of Object.values(twin.features || {})) push('feature', x.id, x.name);
  for (const x of Object.values(twin.scenarios || {})) push('scenario', x.id, x.name);
  for (const x of Object.values(twin.stages || {})) push('stage', x.id, x.name);
  for (const x of Object.values(twin.outcomes || {})) push('outcome', x.id, x.name);
  for (const x of Object.values(twin.runtimeModules || {})) push('runtimeModule', x.id, x.name);
  for (const x of Object.values(twin.contracts || {})) push('contract', x.id, x.name || x.id);
  for (const x of twin.implementationGraph?.symbols || []) {
    if (String(x.id).startsWith('ts:') || x.kind === 'function' || x.kind === 'method') push('symbol', x.id, x.name);
  }
  for (const x of twin.implementationGraph?.types || []) push('type', x.id, x.name);
  for (const x of twin.implementationGraph?.decisions || []) push('decision', x.id, x.condition || x.kind);
  return out.slice(0, limit);
}

export async function queryBundle({ sessionId, operation = 'overview', args = {}, budget = 20000 }) {
  const { sid, twin } = sessionOf(sessionId);
  const q = await loadQueries();
  const limit = Math.max(500, Math.min(200000, Number(budget) || 20000));
  const id = args.id || args.featureId || args.scenarioId || args.stageId || args.moduleId || null;
  let data;
  switch (operation) {
    case 'overview': data = buildOverview(twin); break;
    case 'granularity': data = granularityReport(twin); break;
    case 'features': data = q.query(twin, 'list_features', args); break;
    case 'feature': data = q.query(twin, 'explain_feature', { id, budget: limit }); break;
    case 'scenarios': data = q.query(twin, 'list_scenarios', args); break;
    case 'scenario': data = q.query(twin, 'trace_scenario', { id, budget: limit }); break;
    case 'stages':
      data = Object.values(twin.stages || {}).map((s) => ({
        id: s.id, name: s.name, scenario: s.scenario, feature: s.feature,
        binding: s.binding?.symbolName || null, guarantee: s.binding?.guarantee || null,
        folding: s.folding?.source || null, evidence: (s.evidence || []).length,
      }));
      break;
    case 'stage': data = q.query(twin, 'explain_stage', { id }); break;
    case 'flow': data = q.query(twin, 'get_stage_flow', {
      stageId: id && twin.stages?.[id] ? id : null,
      symbol: args.symbol || (id && !twin.stages?.[id] ? id : null),
    }); break;
    case 'symbol': data = q.query(twin, 'explain_symbol', { symbol: args.symbol || id }); break;
    case 'branches': data = q.query(twin, 'list_branches', { ...args, symbol: args.symbol || id }); break;
    case 'types': data = q.query(twin, 'list_types', { ...args, q: args.q || args.query || id }); break;
    case 'type': data = q.query(twin, 'explain_type', { typeId: args.typeId || id, type: args.type }); break;
    case 'outcomes': data = Object.values(twin.outcomes || {}); break;
    case 'outcome': data = twin.outcomes?.[id] || null; break;
    case 'runtime_modules': data = q.query(twin, 'list_runtime_modules', { budget: limit }); break;
    case 'runtime_module': data = q.query(twin, 'explain_runtime_module', { id }); break;
    case 'trace_module': data = q.query(twin, 'trace_runtime_module', { id }); break;
    case 'module_contract': data = q.query(twin, 'get_runtime_module_contract', { id }); break;
    case 'contracts': data = Object.values(twin.contracts || {}); break;
    case 'contract': data = twin.contracts?.[id] || null; break;
    case 'diagnostics': {
      const sev = args.severity ? String(args.severity).toLowerCase() : null;
      const feature = args.feature || null;
      const rows = (twin.diagnostics || []).filter((d) => (!sev || d.severity === sev) && (!feature || d.feature === feature));
      data = { total: rows.length, rows: rows.slice(0, Math.min(200, Number(args.limit) || 40)) };
      break;
    }
    case 'paths': {
      if (id) data = twin.paths?.[id] || null;
      else data = Object.entries(twin.paths || {}).map(([k, v]) => ({
        scenario: k, status: v.comparison?.status, declared: (v.declared || []).length,
        staticSliced: (v.staticSliced || []).length, divergences: (v.comparison?.issues || []).length,
      }));
      break;
    }
    case 'evidence': data = (twin.evidence || []).filter((e) => !args.stage || e.stage === args.stage).slice(0, Math.min(100, Number(args.limit) || 30)); break;
    case 'slice': data = q.query(twin, 'get_internal_call_slice', args); break;
    case 'search': data = searchTwin(twin, args.q || args.query || '', Number(args.limit) || 20); break;
    case 'raw': data = q.query(twin, args.tool, args.args || {}); break;
    case 'sessions': data = listSessions(); break;
    default: throw new Error('未知 operation: ' + operation + '；可传 operations 查看列表');
  }
  return {
    sessionId: sid,
    operation,
    budget: limit,
    text: pack(data, limit),
  };
}

export const OPERATIONS = [
  'overview', 'granularity', 'features', 'feature', 'scenarios', 'scenario', 'stages', 'stage', 'flow', 'symbol',
  'branches', 'types', 'type',
  'outcomes', 'outcome', 'runtime_modules', 'runtime_module', 'trace_module', 'module_contract',
  'contracts', 'contract', 'diagnostics', 'paths', 'evidence', 'slice', 'search', 'raw', 'sessions',
];
