import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrief, coverageMap, locate, diagnosticGroups, overviewTerritory, hierarchyReport } from './brief.mjs';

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
      interfaces: count(twin.interfaces),
      contracts: count(twin.contracts),
      decisions: (twin.implementationGraph?.decisions || []).length,
      types: (twin.implementationGraph?.types || []).length,
      symbols: (twin.implementationGraph?.symbols || []).length,
      diagnostics: diagnostics.length,
    },
    diagnosticsBySeverity: bySeverity,
    diagnosticsDigest: diagnosticGroups(twin).slice(0, 6),
    coverage: twin.coverage ? { ...twin.coverage, territory: overviewTerritory(twin) } : null,
    hierarchy: twin.bundleHierarchy ? {
      role: twin.bundleHierarchy.role,
      subBundleCount: twin.bundleHierarchy.subBundleCount,
      totalDescendants: twin.bundleHierarchy.totalDescendants,
      boundaryStatus: twin.bundleHierarchy.boundaryVerification?.status || null,
    } : null,
    integrity: twin.integrity ? {
      protocolHash: twin.integrity.protocolHash, featureModelHash: twin.integrity.featureModelHash,
      interfaceHash: twin.integrity.interfaceHash || null, artifactHash: twin.integrity.artifactHash,
      semanticHashCount: Object.keys(twin.integrity.semanticHashes || {}).length,
    } : null,
    hint: '先用 brief 一次性获取项目全景（功能目录 / 模块 / 数据模型 / 盲区 / 缺口）；再用 features / scenario / stage 看链路，flow 看方法内分支，type 看数据类型的状态使用，locate 从关键词或代码位置反查，coverage_map 看盲区；diagnostics 已按 code+layer 分组；接口骨架用 interfaces / interface；父+子 Bundle 用 hierarchy 看顶层协调与子 Bundle 树',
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
  const unannotatedInterfaces = Object.values(twin.interfaces || {})
    .filter((i) => !(i.branches || []).length && (i.links || []).length)
    .map((i) => ({ id: i.id, name: i.name, link: `${i.links[0].file}#${i.links[0].symbol}` }));
  const hints = [];
  if (!decisions.length) hints.push(twin.build?.mode === 'skeleton'
    ? '没有声明任何 branches：用 draft_interfaces 起草行为建议稿，补齐方法内的分支与类型状态判别。'
    : '没有抽取到任何 Decision：检查 tsconfig / trackedGlobs 是否覆盖源码，或项目确实没有条件分支。');
  if (hotspots[0]?.decisionCount > 20) hints.push(`Stage ${hotspots[0].stage} 绑定方法含 ${hotspots[0].decisionCount} 个条件，考虑按业务结果拆 Scenario，或只对关键分支写 @psil.branch。`);
  if (thin.length) hints.push(`${thin.length} 个已绑定 Stage 的方法没有静态分支：确认这是薄适配函数，而不是 Stage 绑错了符号。`);
  if (unbound.length) hints.push(`${unbound.length} 个 Stage 没有绑定实现符号：补 @psil.symbol 或 annotationIndex。`);
  if (undocumentedTypes.length) hints.push(`${undocumentedTypes.length} 个类型缺少 JSDoc 说明：给 interface / type / class / enum 补一句用途，前端才能回答“这个类型是做什么的”。`);
  if ((twin.coverage?.branchCoverage ?? 0) < 0.3 && bound.length) hints.push('branchCoverage 较低：如果项目是业务系统，检查是否只绑定了入口函数而漏掉了内部决策方法。');
  return {
    coverage: {
      branchCoverage: twin.coverage?.branchCoverage ?? null,
      typeLinkCoverage: twin.coverage?.typeLinkCoverage ?? null,
      typeStateCoverage: twin.coverage?.typeStateCoverage ?? null,
    },
    counts: { stages: stages.length, boundStages: bound.length, decisions: decisions.length, types: types.length, hotspots: hotspots.filter((item) => item.decisionCount).length, unannotatedInterfaces: unannotatedInterfaces.length },
    hotspots: hotspots.slice(0, 12),
    unannotatedInterfaces: unannotatedInterfaces.slice(0, 20),
    thinStages: thin.slice(0, 20),
    unboundStages: unbound.slice(0, 20),
    undocumentedTypes: undocumentedTypes.slice(0, 20),
    conditionedModules: moduleCondensed.slice(0, 12),
    hints,
  };
}

function bareId(v) { return String(v || '').replace(/^if:/, ''); }

function compactObject(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) continue;
    if (Array.isArray(v) && !v.length) continue;
    out[k] = v;
  }
  return out;
}

function interfaceContext(twin, bundle) {
  const tests = new Map();
  for (const r of bundle?.testReport?.results || []) tests.set(r.interface, r);
  const guarantees = new Map();
  for (const b of twin.bindings || []) {
    if (!b.interface || !b.guarantee) continue;
    if (!guarantees.has(b.interface)) guarantees.set(b.interface, new Set());
    guarantees.get(b.interface).add(b.guarantee);
  }
  return { tests, guarantees };
}

function interfaceStagesOf(inf) {
  const out = [];
  if (Array.isArray(inf?.stages)) for (const s of inf.stages) if (s) out.push(s);
  if (typeof inf?.stage === 'string' && inf.stage.trim()) out.push(inf.stage.trim());
  return [...new Set(out)];
}

function interfaceRow(inf, ctx) {
  const test = ctx.tests.get(inf.id);
  return compactObject({
    id: inf.id, name: inf.name, kind: inf.kind, language: inf.language,
    signature: inf.signature,
    explain: inf.explain,
    input: inf.input, output: inf.output,
    reads: inf.reads, writes: inf.writes, effects: inf.effects, failures: inf.failures,
    stages: interfaceStagesOf(inf), modules: inf.modules,
    links: (inf.links || []).map((l) => l.file + '#' + l.symbol),
    callsTo: (inf.calls || []).map((c) => c.to),
    linkCount: (inf.links || []).length,
    branchCount: (inf.branches || []).length,
    callCount: (inf.calls || []).length,
    failureCount: (inf.failures || []).length,
    testRef: inf.testRef,
    test: test ? { status: test.status, reason: test.reason || undefined } : undefined,
    guarantee: [...(ctx.guarantees.get(inf.id) || [])],
  });
}

function interfacesNote(twin) {
  return '该 Twin 没有接口骨架（build.mode=' + (twin.build?.mode || 'unknown') + '，protocol.interfaces 为空）。AST 模式请用 stages / symbol / flow 查看实现单元。';
}

function listInterfaces(twin, bundle, args = {}) {
  const all = Object.values(twin.interfaces || {});
  const base = {
    mode: twin.build?.mode || null,
    testSummary: bundle?.testReport?.summary || twin.testReport?.summary || null,
  };
  if (!all.length) return { ...base, total: 0, interfaces: [], note: interfacesNote(twin) };
  const needle = String(args.q || args.query || '').toLowerCase();
  const matched = needle
    ? all.filter((inf) => [inf.id, inf.name, inf.explain, ...(inf.links || []).map((l) => l.file + '#' + l.symbol), ...(inf.stages || [])]
      .some((x) => String(x || '').toLowerCase().includes(needle)))
    : all;
  const offset = Math.max(0, Number(args.offset) || 0);
  const count = Math.max(1, Math.min(500, Number(args.limit) || 100));
  const ctx = interfaceContext(twin, bundle);
  const page = matched.slice(offset, offset + count);
  return {
    ...base, total: all.length, matched: matched.length, offset, returned: page.length,
    ...(offset + page.length < matched.length ? { nextOffset: offset + page.length } : {}),
    interfaces: page.map((inf) => interfaceRow(inf, ctx)),
  };
}

function explainInterface(twin, bundle, id) {
  const all = Object.values(twin.interfaces || {});
  if (!all.length) return { found: false, note: interfacesNote(twin) };
  const rid = bareId(id);
  const inf = all.find((x) => x.id === id || bareId(x.id) === rid);
  if (!inf) return { found: false, id, hint: '用 operation=interfaces（可带 args.q）查看可用接口 ID' };
  const ctx = interfaceContext(twin, bundle);
  const test = ctx.tests.get(inf.id);
  return {
    found: true,
    interface: inf,
    summary: interfaceRow(inf, ctx),
    inputContract: twin.contracts?.[inf.input] || null,
    outputContract: twin.contracts?.[inf.output] || null,
    calledBy: all.filter((x) => (x.calls || []).some((c) => bareId(c.to) === bareId(inf.id))).map((x) => x.id),
    bindings: (twin.bindings || []).filter((b) => b.interface === inf.id)
      .map((b) => ({ stage: b.stage, status: b.status, guarantee: b.guarantee, source: b.source })),
    testResult: test || null,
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

async function buildTraceFlow(bundlePath, args = {}) {
  const [{ resolveBundleGraph }, { buildDiagramGraph }] = await Promise.all([
    import(pathToFileURL(path.join(COMPILER_SRC, 'hierarchy.mjs')).href),
    import(pathToFileURL(path.join(COMPILER_SRC, 'diagram-graph.mjs')).href),
  ]);
  const ctx = resolveBundleGraph({ bundlePath, mode: 'recursive', depth: -1 });
  const graph = buildDiagramGraph(ctx, { detail: 'overview', layout: 'deps-top', edgeFilter: 'all' });

  const matchFilter = (val, filter) => {
    if (!filter) return true;
    return String(val || '').toLowerCase().includes(String(filter).toLowerCase());
  };

  const contractFilter = args.contract || null;
  const capabilityFilter = args.capability || null;
  const fromFilter = args.fromBundle || null;
  const toFilter = args.toBundle || null;
  const qFilter = args.q || args.query || null;

  const bundleById = new Map(ctx.bundles.map((b) => [b.id, b]));
  const participatingInterfacesFor = (b, contractIds = []) => {
    if (!b) return [];
    const cSet = new Set(contractIds.filter(Boolean));
    return (b.protocol.interfaces || [])
      .filter((inf) => !cSet.size || cSet.has(inf.input) || cSet.has(inf.output))
      .slice(0, 12)
      .map((inf) => ({
        id: inf.id,
        name: inf.name,
        explain: inf.explain || null,
        links: (inf.links || []).map((l) => `${l.file}#${l.symbol}`),
        branchCount: (inf.branches || []).length,
      }));
  };

  const allContractIds = new Set([
    ...ctx.sharedContracts.keys(),
    ...ctx.contractExposers.keys(),
    ...ctx.contractImplementers.keys(),
  ]);
  for (const b of ctx.bundles) {
    for (const c of b.boundaries?.consumes || []) if (c.contract) allContractIds.add(c.contract);
  }

  const contractFlows = [];
  for (const cid of [...allContractIds].sort()) {
    const spec = ctx.sharedContracts.get(cid) || null;
    if (contractFilter && !matchFilter(cid, contractFilter) && !matchFilter(spec?.name, contractFilter)) continue;
    const definedBy = ctx.contractExposers.get(cid) || [];
    const implementedBy = (ctx.contractImplementers.get(cid) || []).filter((id) => !definedBy.includes(id));
    const consumers = [];
    for (const b of ctx.bundles) {
      if (implementedBy.includes(b.id) || definedBy.includes(b.id)) continue;
      const hit = (b.boundaries?.consumes || []).find((c) => c.contract === cid)
        || (b.protocol.runtimeModules || []).flatMap((rm) => rm.inputs || []).find((inp) => inp?.contract === cid);
      if (hit) {
        consumers.push({ bundleId: b.id, purpose: hit.purpose || hit.explain || null });
      }
    }
    if (fromFilter && !consumers.some((c) => matchFilter(c.bundleId, fromFilter)) && !definedBy.some((id) => matchFilter(id, fromFilter))) continue;
    if (toFilter && !implementedBy.some((id) => matchFilter(id, toFilter)) && !consumers.some((c) => matchFilter(c.bundleId, toFilter))) continue;
    if (qFilter && ![cid, spec?.name, spec?.explain, ...definedBy, ...implementedBy, ...consumers.map((c) => c.bundleId)].some((v) => matchFilter(v, qFilter))) continue;

    const participantBundles = [...new Set([...definedBy, ...implementedBy, ...consumers.map((c) => c.bundleId)])];
    const participatingInterfaces = {};
    for (const bid of participantBundles) {
      const infs = participatingInterfacesFor(bundleById.get(bid), [cid]);
      if (infs.length) participatingInterfaces[bid] = infs;
    }

    contractFlows.push({
      contract: cid,
      name: spec?.name || short(cid),
      explain: spec?.explain || null,
      definedByL0: definedBy,
      implementedByL2: implementedBy,
      consumedBy: consumers,
      participatingInterfaces,
    });
  }

  const capabilityFlows = [];
  const allCapabilities = new Set([...ctx.capabilityProviders.keys()]);
  for (const b of ctx.bundles) {
    for (const rm of b.protocol.runtimeModules || []) {
      for (const req of rm.requires || []) if (req?.capability) allCapabilities.add(req.capability);
    }
  }
  for (const cap of [...allCapabilities].sort()) {
    if (capabilityFilter && !matchFilter(cap, capabilityFilter)) continue;
    const providers = ctx.capabilityProviders.get(cap) || [];
    const requesters = [];
    for (const b of ctx.bundles) {
      for (const rm of b.protocol.runtimeModules || []) {
        for (const req of rm.requires || []) {
          if (req?.capability === cap) {
            requesters.push({
              bundleId: b.id,
              runtimeModuleId: rm.id,
              contract: req.contract || null,
              targetProjectId: req.targetProjectId || null,
              purpose: req.purpose || null,
              optional: Boolean(req.optional),
            });
          }
        }
      }
    }
    if (fromFilter && !requesters.some((r) => matchFilter(r.bundleId, fromFilter))) continue;
    if (toFilter && !providers.some((p) => matchFilter(p.bundleId, toFilter)) && !requesters.some((r) => matchFilter(r.targetProjectId, toFilter))) continue;
    if (qFilter && ![cap, ...providers.map((p) => p.bundleId), ...requesters.map((r) => r.bundleId)].some((v) => matchFilter(v, qFilter))) continue;
    capabilityFlows.push({ capability: cap, providers, requesters });
  }

  const stripAnchor = (a) => String(a || '').replace(/^(?:pkg|sg|stub):/, '');
  const runtimeEdges = graph.edges
    .filter((e) => e.kind === 'runtime-call' || e.kind === 'runtime-di')
    .map((e) => ({
      kind: e.kind,
      from: stripAnchor(e.from),
      to: stripAnchor(e.to),
      label: e.label || null,
      optional: e.style === 'dashed',
    }))
    .filter((e) => {
      const viaMatchedContract = contractFlows.some(
        (cf) => cf.consumedBy.some((c) => c.bundleId === e.from) && cf.implementedByL2.includes(e.to),
      );
      const viaMatchedCap = capabilityFlows.some(
        (cap) => cap.requesters.some((r) => r.bundleId === e.from) && cap.providers.some((p) => p.bundleId === e.to),
      );
      return (!fromFilter || matchFilter(e.from, fromFilter))
        && (!toFilter || matchFilter(e.to, toFilter))
        && (!contractFilter || matchFilter(e.label, contractFilter) || viaMatchedContract)
        && (!capabilityFilter || matchFilter(e.label, capabilityFilter) || viaMatchedCap)
        && (!qFilter || [e.from, e.to, e.label].some((v) => matchFilter(v, qFilter)) || viaMatchedContract || viaMatchedCap);
    });

  return {
    available: ctx.bundles.length > 1 || contractFlows.length > 0 || capabilityFlows.length > 0,
    entryId: ctx.entryId,
    bundleCount: ctx.bundles.length,
    filters: compactObject({ contract: contractFilter, capability: capabilityFilter, fromBundle: fromFilter, toBundle: toFilter, q: qFilter }),
    summary: {
      contracts: contractFlows.length,
      capabilities: capabilityFlows.length,
      runtimeEdges: runtimeEdges.length,
    },
    contractFlows: contractFlows.slice(0, Number(args.limit) || 40),
    capabilityFlows: capabilityFlows.slice(0, Number(args.limit) || 40),
    runtimeEdges: runtimeEdges.slice(0, Number(args.limit) || 80),
    warnings: ctx.warnings,
  };
}

export async function queryBundle({ sessionId, operation = 'overview', args = {}, budget = 20000 }) {
  const { sid, bundlePath, twin, bundle } = sessionOf(sessionId);
  const q = await loadQueries();
  const limit = Math.max(500, Math.min(200000, Number(budget) || 20000));
  const id = args.id || args.featureId || args.scenarioId || args.stageId || args.moduleId || null;
  let data;
  switch (operation) {
    case 'overview': data = buildOverview(twin); break;
    case 'brief': data = buildBrief(twin, bundle); break;
    case 'hierarchy': data = hierarchyReport(twin, args); break;
    case 'coverage_map': data = coverageMap(twin, args, { bundlePath, bundle }); break;
    case 'trace_flow': data = await buildTraceFlow(bundlePath, args); break;
    case 'locate': data = locate(twin, args); break;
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
    case 'interfaces': data = listInterfaces(twin, bundle, args); break;
    case 'interface': data = explainInterface(twin, bundle, id); break;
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
      const code = args.code ? String(args.code).toUpperCase() : null;
      const layer = args.layer ? String(args.layer) : null;
      const rows = (twin.diagnostics || []).filter((d) => (
        (!sev || d.severity === sev)
        && (!feature || d.feature === feature)
        && (!code || String(d.code || '').toUpperCase() === code)
        && (!layer || String(d.layer || '') === layer)
      ));
      data = { total: rows.length, groups: diagnosticGroups({ diagnostics: rows }), rows: rows.slice(0, Math.min(200, Number(args.limit) || 40)) };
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
    case 'mermaid': {
      const { exportMermaid } = await import(pathToFileURL(path.join(COMPILER_SRC, 'export-mermaid.mjs')).href);
      data = exportMermaid({
        bundlePath,
        mode: args.mode || 'single',
        depth: Number.isFinite(Number(args.depth)) ? parseInt(String(args.depth), 10) : 0,
        detail: args.detail || 'detailed',
        layout: args.layout || 'deps-top',
        edgeFilter: args.edgeFilter || 'all',
        feature: args.feature || id || null,
        format: args.format || 'mermaid',
        direction: args.direction || 'TB',
        includeContracts: Boolean(args.includeContracts),
      });
      break;
    }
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
  'overview', 'brief', 'hierarchy', 'coverage_map', 'trace_flow', 'locate', 'granularity', 'features', 'feature', 'scenarios', 'scenario', 'stages', 'stage', 'flow', 'symbol',
  'branches', 'types', 'type', 'interfaces', 'interface',
  'outcomes', 'outcome', 'runtime_modules', 'runtime_module', 'trace_module', 'module_contract',
  'contracts', 'contract', 'diagnostics', 'paths', 'evidence', 'slice', 'search', 'mermaid', 'raw', 'sessions',
];
