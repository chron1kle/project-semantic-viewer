const label = (x) => String(x || '').split(':').pop();

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function stageChain(scenario) {
  const stages = scenario.stages || [];
  const edges = [];
  for (const st of stages) {
    if (st.after) edges.push({ from: st.after, to: st.id, type: 'then', source: 'declared' });
    for (const f of st.failures || []) {
      if (f.mapsTo) edges.push({ from: st.id, to: f.mapsTo, type: `failure:${f.condition}`, source: 'declared' });
      if (f.compensation) edges.push({ from: st.id, to: f.compensation, type: 'compensatedBy', source: 'declared' });
    }
  }
  return edges;
}

function runtimeView(t, args = {}) {
  const id = args.module || args.id || Object.keys(t.runtimeModules || {})[0];
  const m = t.runtimeModules?.[id];
  if (!m) return { id: args.id || 'view:runtime', kind: 'runtime', nodes: [], edges: [], note: '未找到运行时模块' };
  const nodes = [];
  const edges = [];
  const add = (node) => nodes.push(node);
  add({ id: m.id, label: m.name, kind: 'feature', layer: 1, meta: { guarantee: m.guarantee } });
  for (const caller of m.callers || []) {
    add({ id: caller.caller, label: label(caller.caller), kind: 'symbol', layer: 0, meta: { file: caller.file, line: caller.line } });
    edges.push({ from: caller.caller, to: m.id, type: caller.guarantee || 'calls', source: caller.guarantee });
  }
  for (const input of m.inputSources || []) {
    const source = input.source || input.contract || 'input';
    add({ id: source, label: label(source), kind: 'input', layer: 0 });
    edges.push({ from: source, to: m.id, type: input.kind || 'input', source: 'declared' });
  }
  for (const callee of m.callees || []) {
    const to = callee.targetSymbol || callee.callee;
    add({ id: to, label: label(to), kind: 'call', layer: 2, meta: { location: callee.location } });
    edges.push({ from: m.id, to, type: 'calls', source: callee.guarantee });
  }
  for (const output of m.outputConsumers || []) {
    const to = output.consumer || output.destination || output.feature || 'output';
    add({ id: to, label: label(to), kind: 'outcome', layer: 3 });
    edges.push({ from: m.id, to, type: 'consumedBy', source: 'declared' });
  }
  for (const state of m.stateLinks || []) {
    add({ id: state.resource, label: label(state.resource), kind: 'evidence', layer: 3, meta: { mode: state.mode } });
    edges.push({ from: m.id, to: state.resource, type: state.mode || 'state', source: 'declared' });
  }
  return {
    id: args.id || 'view:runtime', kind: 'runtime', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges),
    note: '运行时模块：调用者 / 条件 → 输入来源 → 模块 → 输出消费者 → 状态联动。',
  };
}

function featuresView(t) {
  const nodes = [];
  const edges = [];
  for (const f of Object.values(t.features || {})) {
    const state = diagnosticsFor(t, f.id).length ? 'warn' : 'ok';
    nodes.push({ id: f.id, label: f.name, kind: 'feature', meta: { state, scenarios: (f.scenarios || []).length, outcomes: (f.outcomes || []).length }, layer: 1 });
    for (const a of f.actors || []) {
      nodes.push({ id: a, label: t.actors[a]?.name || label(a), kind: 'actor', layer: 0 });
      edges.push({ from: a, to: f.id, type: 'initiates', source: 'declared' });
    }
    for (const c of f.channels || []) {
      nodes.push({ id: c, label: t.channels[c]?.name || label(c), kind: 'channel', layer: 0 });
      edges.push({ from: c, to: f.id, type: 'carries', source: 'declared' });
    }
    for (const o of f.outcomes || []) {
      nodes.push({ id: o, label: t.outcomes[o]?.name || label(o), kind: 'outcome', meta: { kind: t.outcomes[o]?.kind }, layer: 2 });
      edges.push({ from: f.id, to: o, type: 'produces', source: 'declared' });
    }
  }
  return { id: 'view:features', kind: 'features', nodes: dedupeNodes(nodes), edges, note: '功能目录：Actor / Channel → Feature → Outcome。点击功能进入功能链。' };
}

function featureChainView(t, args = {}) {
  const featureId = args.feature || Object.keys(t.features || {})[0];
  const f = t.features[featureId];
  if (!f) return { id: args.id || 'view:feature-chain', kind: 'feature-chain', nodes: [], edges: [], note: '未找到功能' };
  const nodes = [{ id: featureId, label: f.name, kind: 'feature', layer: 0 }];
  const edges = [];
  for (const sid of f.scenarios || []) {
    const s = t.scenarios[sid];
    if (!s) continue;
    nodes.push({ id: sid, label: s.name, kind: 'scenario', meta: { outcome: s.outcome, pathStatus: t.paths[sid]?.comparison?.status }, layer: 1 });
    edges.push({ from: featureId, to: sid, type: 'hasScenario', source: 'declared' });
    for (const st of s.stages || []) {
      const item = t.stages[st.id];
      nodes.push({
        id: st.id, label: st.name, kind: 'stage', layer: 2,
        meta: { binding: item?.binding?.status, folding: item?.folding?.source, sliced: item?.folding?.sliceHit },
      });
      edges.push({ from: sid, to: st.id, type: 'startsAt', source: 'declared' });
    }
    for (const e of stageChain(s)) edges.push(e);
    if (s.outcome) {
      nodes.push({ id: s.outcome, label: t.outcomes[s.outcome]?.name || label(s.outcome), kind: 'outcome', meta: { kind: t.outcomes[s.outcome]?.kind }, layer: 3 });
      const last = s.stages?.at(-1)?.id;
      if (last) edges.push({ from: last, to: s.outcome, type: 'endsWith', source: 'declared' });
      for (const st of s.stages || []) for (const failure of st.failures || []) {
        if (failure.mapsTo === s.outcome) edges.push({ from: st.id, to: s.outcome, type: `mapsTo:${failure.condition}`, source: 'annotation' });
      }
    }
  }
  return { id: args.id || 'view:feature-chain', kind: 'feature-chain', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges), note: '功能链：主链按 after 排列，虚线标签为失败映射与补偿。' };
}

function stageView(t, args = {}) {
  const stageId = args.stage || Object.keys(t.stages || {})[0];
  const st = t.stages[stageId];
  if (!st) return { id: args.id || 'view:stage', kind: 'stage', nodes: [], edges: [], note: '未找到阶段' };
  const nodes = [{ id: stageId, label: st.name, kind: 'stage', layer: 1, meta: { folding: st.folding } }];
  const edges = [];
  const add = (id, kind, type) => {
    nodes.push({ id, label: t.contracts[id]?.name || t.resources[id]?.name || t.effects[id]?.name || label(id), kind, layer: kind === 'symbol' || kind === 'evidence' ? 2 : 0 });
    edges.push({ from: id, to: stageId, type, source: 'declared' });
  };
  for (const x of st.inputs || []) add(x, 'contract', 'input');
  for (const x of st.reads || []) add(x, 'resource', 'reads');
  for (const x of st.writes || []) add(x, 'resource', 'writes');
  for (const x of st.effects || []) add(x, 'effect', 'produces');
  if (st.stateTransition) {
    const id = `state:${st.stateTransition.entity}:${st.stateTransition.from}->${st.stateTransition.to}`;
    nodes.push({ id, label: `${label(st.stateTransition.entity)} ${st.stateTransition.from} → ${st.stateTransition.to}`, kind: 'state', layer: 0 });
    edges.push({ from: stageId, to: id, type: 'transitions', source: 'declared' });
  }
  if (st.binding?.symbol) {
    nodes.push({ id: st.binding.symbol, label: label(st.binding.symbol), kind: 'symbol', layer: 2, meta: { guarantee: st.binding.guarantee } });
    edges.push({ from: stageId, to: st.binding.symbol, type: 'implementedBy', source: st.binding.guarantee });
  }
  for (const e of st.evidence || []) {
    nodes.push({ id: e.id, label: e.kind, kind: 'evidence', layer: 3, meta: { guarantee: e.guarantee } });
    edges.push({ from: st.binding?.symbol || stageId, to: e.id, type: 'evidencedBy', source: e.guarantee });
  }
  for (const f of st.failures || []) {
    nodes.push({ id: `${stageId}:${f.condition}`, label: f.condition, kind: 'failure', layer: 2 });
    edges.push({ from: stageId, to: `${stageId}:${f.condition}`, type: 'mayFailWith', source: 'declared' });
    if (f.mapsTo) edges.push({ from: `${stageId}:${f.condition}`, to: f.mapsTo, type: 'mapsTo', source: 'declared' });
    if (f.compensation) edges.push({ from: `${stageId}:${f.condition}`, to: f.compensation, type: 'compensatedBy', source: 'declared' });
  }
  return { id: args.id || 'view:stage', kind: 'stage', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges), note: '阶段详情：输入 / 状态 / 副作用 / 失败映射 / 实现与证据。' };
}

function evidenceView(t, args = {}) {
  const featureId = args.feature || Object.keys(t.features || {})[0];
  const nodes = [];
  const edges = [];
  const f = t.features[featureId];
  const stageIds = (f?.scenarios || []).flatMap((sid) => (t.scenarios[sid]?.stages || []).map((s) => s.id));
  for (const id of stageIds) {
    const st = t.stages[id];
    if (!st?.binding?.symbol) continue;
    nodes.push({ id: st.binding.symbol, label: label(st.binding.symbol), kind: 'symbol', layer: 0, meta: { file: st.binding.file, line: st.binding.line } });
    edges.push({ from: id, to: st.binding.symbol, type: 'implementedBy', source: st.binding.guarantee });
    for (const c of (t.implementationGraph?.calls || []).filter((x) => x.subject === st.binding.symbol).slice(0, 30)) {
      const to = c.targetSymbol || c.object;
      nodes.push({ id: to, label: label(to), kind: 'call', layer: 1, meta: { line: c.location?.line, resolved: Boolean(c.targetSymbol) } });
      edges.push({ from: st.binding.symbol, to, type: 'calls', source: c.targetSymbol?.startsWith('ts:') ? 'symbol-resolved' : 'static-call-present' });
    }
  }
  for (const e of t.evidence || []) {
    if (!stageIds.includes(e.stage) && !stageIds.some((id) => (t.paths[t.stages[id]?.scenario]?.tested || []).includes(id))) continue;
    nodes.push({ id: e.id, label: e.kind, kind: 'evidence', layer: 2, meta: { guarantee: e.guarantee, level: e.level } });
    edges.push({ from: e.stage || e.scenario, to: e.id, type: 'evidencedBy', source: e.guarantee });
  }
  return { id: args.id || 'view:evidence', kind: 'evidence', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges), note: '实现证据：符号 → 调用 → 文件 / 测试 / Trace。' };
}

function flowView(t, args = {}) {
  const stage = args.stage ? t.stages?.[args.stage] : null;
  const symbolId = args.symbol || stage?.binding?.symbol || Object.values(t.stages || {}).find((s) => s.implementation?.decisionCount)?.binding?.symbol;
  const symbol = (t.implementationGraph?.symbols || []).find((s) => s.id === symbolId);
  if (!symbol) return { id: args.id || 'view:flow', kind: 'flow', nodes: [], edges: [], note: '未找到实现符号' };
  const nodes = [{ id: symbol.id, label: symbol.name, kind: 'symbol', layer: 0, meta: { signature: symbol.signature, file: symbol.file } }];
  const edges = [];
  const decisions = (t.implementationGraph?.decisions || []).filter((d) => d.symbol === symbol.id).slice(0, 12);
  for (const decision of decisions) {
    nodes.push({ id: decision.id, label: decision.condition || decision.kind, kind: 'decision', layer: 1, meta: { kind: decision.kind, line: decision.line } });
    edges.push({ from: symbol.id, to: decision.id, type: 'decides', source: 'static-observed' });
    for (const arm of (decision.arms || []).slice(0, 4)) {
      const armId = `${decision.id}#arm:${arm.arm}`;
      nodes.push({ id: armId, label: arm.arm, kind: 'arm', layer: 2 });
      edges.push({ from: decision.id, to: armId, type: 'arm', source: 'static-observed' });
      for (const call of (arm.calls || []).slice(0, 4)) {
        const target = call.targetSymbol || `${armId}#call:${call.callee}`;
        nodes.push({ id: target, label: call.callee, kind: 'call', layer: 3 });
        edges.push({ from: armId, to: target, type: 'calls', source: 'static-call-present' });
      }
      for (const exit of (arm.exits || []).slice(0, 2)) {
        const exitId = `${armId}#exit:${exit.kind}:${exit.line}`;
        nodes.push({ id: exitId, label: `${exit.kind} ${exit.text || ''}`.trim(), kind: 'exit', layer: 3 });
        edges.push({ from: armId, to: exitId, type: exit.kind, source: 'static-observed' });
      }
    }
  }
  for (const ref of (symbol.typeRefs || []).slice(0, 10)) {
    if (!ref.resolvedId) continue;
    nodes.push({ id: ref.resolvedId, label: ref.name, kind: 'type', layer: 1 });
    edges.push({ from: symbol.id, to: ref.resolvedId, type: 'usesType', source: 'static-observed' });
  }
  return { id: args.id || 'view:flow', kind: 'flow', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges), note: '实现流：符号 → 条件 → 分支 → 调用 / 出口；类型仅做链接。' };
}

function typesView(t, args = {}) {
  const types = t.implementationGraph?.types || [];
  const focus = args.type || args.id;
  const nodes = [];
  const edges = [];
  if (focus) {
    const type = types.find((x) => x.id === focus || x.name === focus);
    if (!type) return { id: args.id || 'view:types', kind: 'types', nodes: [], edges: [], note: '未找到类型' };
    nodes.push({ id: type.id, label: type.name, kind: 'type', layer: 0, meta: { kind: type.kind, doc: type.doc } });
    for (const member of (type.members || []).slice(0, 30)) {
      const id = `${type.id}#member:${member.name}`;
      nodes.push({ id, label: member.name, kind: 'member', layer: 1, meta: { type: member.type } });
      edges.push({ from: type.id, to: id, type: 'hasMember', source: 'static-observed' });
    }
    for (const usage of (type.usedBy || []).slice(0, 20)) {
      nodes.push({ id: usage.symbol, label: label(usage.symbol), kind: 'symbol', layer: 2 });
      edges.push({ from: type.id, to: usage.symbol, type: 'usedBy', source: 'static-observed' });
    }
    return { id: args.id || 'view:types', kind: 'types', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges), note: `类型模型：${type.name} · ${(type.members || []).length} 成员 · ${(type.usedBy || []).length} 使用点。` };
  }
  const byName = new Map(types.map((type) => [type.name, type]));
  for (const type of types.slice(0, 140)) {
    nodes.push({ id: type.id, label: type.name, kind: 'type', layer: type.kind === 'interface' ? 0 : type.kind === 'type' ? 1 : type.kind === 'class' ? 2 : 3, meta: { typeKind: type.kind, members: (type.members || []).length, usages: (type.usedBy || []).length } });
    for (const base of [...(type.extends || []), ...(type.implements || [])]) {
      const resolved = byName.get(base.split('<')[0].trim());
      if (resolved) edges.push({ from: type.id, to: resolved.id, type: 'inherits', source: 'static-observed' });
    }
  }
  return { id: args.id || 'view:types', kind: 'types', nodes: dedupeNodes(nodes), edges: dedupeEdges(edges), note: `类型目录：${types.length} 个类型；按继承关系连线。` };
}

function diagnosticsFor(t, featureId) {
  const f = t.features[featureId];
  if (!f) return [];
  const scenarios = new Set(f.scenarios || []);
  const stages = new Set((f.scenarios || []).flatMap((s) => (t.scenarios[s]?.stages || []).map((x) => x.id)));
  return (t.diagnostics || []).filter((d) => d.feature === featureId || scenarios.has(d.scenario) || stages.has(d.stage));
}

function dedupeNodes(nodes) {
  const map = new Map();
  for (const n of nodes) if (!map.has(n.id)) map.set(n.id, n);
  return [...map.values()];
}

function dedupeEdges(edges) {
  const seen = new Set();
  return edges.filter((e) => {
    const key = `${e.from}|${e.to}|${e.type}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildView(t, viewId, args = {}) {
  const view = (t.views || []).find((v) => v.id === viewId) || { kind: String(viewId).replace(/^view:/, '') };
  const kind = String(view.kind || viewId).replace(/^view:/, '');
  if (kind === 'features' || kind === 'overview') return featuresView(t);
  if (kind === 'feature-chain') return featureChainView(t, args);
  if (kind === 'stage') return stageView(t, args);
  if (kind === 'evidence' || kind === 'call' || kind === 'architecture') return evidenceView(t, args);
  if (kind === 'runtime') return runtimeView(t, args);
  if (kind === 'flow') return flowView(t, args);
  if (kind === 'types') return typesView(t, args);
  return featuresView(t);
}

export function mermaid(view) {
  const lines = ['flowchart LR'];
  const safe = (id) => id.replace(/[^\w:-]/g, '_');
  for (const n of view.nodes) lines.push(`  ${safe(n.id)}["${String(n.label).replace(/"/g, "'")}"]`);
  for (const e of view.edges) {
    const special = e.type.startsWith('failure:') || e.type.startsWith('mapsTo') || e.type === 'compensatedBy';
    const label = special ? `|${e.type.replace(/[|\[\]]/g, '')}|` : '';
    lines.push(`  ${safe(e.from)} ${special ? '-.->' : '-->'}${label} ${safe(e.to)}`);
  }
  return lines.join('\n');
}

export function renderFeature(t, id) {
  return mermaid(featureChainView(t, { feature: id }));
}

function compactTwin(t) {
  return {
    format: t.format, formatVersion: t.formatVersion,
    build: { projectId: t.build?.projectId, sourceRevision: t.build?.sourceRevision, provider: t.build?.provider },
    project: t.project, features: t.features, scenarios: t.scenarios, stages: t.stages,
    outcomes: t.outcomes, actors: t.actors, channels: t.channels, contracts: t.contracts,
    resources: t.resources, effects: t.effects, paths: t.paths, diagnostics: t.diagnostics,
    coverage: t.coverage, runtimeModules: t.runtimeModules, integrity: { protocolHash: t.integrity?.protocolHash, featureModelHash: t.integrity?.featureModelHash, artifactHash: t.integrity?.artifactHash },
    hierarchy: t.hierarchy, files: t.files,
    implementationGraph: { calls: (t.implementationGraph?.calls || []).slice(0, 3000) },
  };
}

export function renderHtml(t) {
  const data = JSON.stringify(compactTwin(t)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028');
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>PSIL 功能行为地图 · ${escHtml(t.build?.projectId)}</title>
<style>
:root{--bg:#080d19;--panel:#111a2d;--line:#26324c;--text:#e7eefd;--muted:#96a7c4;--accent:#6ea8ff;--ok:#4ade80;--warn:#fbbf24;--err:#fb7185}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:13px/1.55 ui-sans-serif,system-ui,"Microsoft YaHei",sans-serif}
header{display:flex;align-items:center;gap:12px;padding:11px 16px;background:var(--panel);border-bottom:1px solid var(--line)}header h1{font-size:15px;margin:0;font-weight:650}header .tag{font-size:11px;color:var(--muted);border:1px solid var(--line);padding:2px 7px;border-radius:10px}
main{display:grid;grid-template-columns:250px 1fr 320px;height:calc(100vh - 49px)}aside,section{overflow:auto;padding:12px;border-right:1px solid var(--line)}
h2{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin:0 0 8px}
button{background:transparent;color:var(--text);border:1px solid var(--line);border-radius:6px;padding:5px 9px;cursor:pointer;margin:0 4px 8px 0}button.active{background:#1d4ed8;border-color:#3b82f6;color:white}
.feature{display:block;width:100%;text-align:left;background:#111b30;border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:6px;line-height:1.35}.feature b{display:block;margin-bottom:3px}.feature small{color:var(--muted)}
svg{width:100%;height:66vh;background:radial-gradient(circle at 45% 35%,#101b34,#080d19);border:1px solid var(--line);border-radius:8px}
.edge{stroke:#3d4e70;stroke-width:1.3;fill:none}.edge.warn{stroke:var(--err);stroke-dasharray:4 3}.node{cursor:pointer}.node rect{fill:#16223d;stroke:#4a7fd6;rx:6}.node text{fill:#dce9ff;font-size:11px}.node.feature rect{stroke:var(--accent)}.node.outcome rect{stroke:var(--ok)}.node.scenario rect{stroke:#a78bfa}.node.failure rect{stroke:var(--err)}.node.evidence rect{stroke:var(--warn)}
.card{background:#111b30;border:1px solid var(--line);border-radius:8px;padding:9px;margin-bottom:7px}.card b{color:var(--accent)}.kv{display:grid;grid-template-columns:92px 1fr;gap:2px 8px;color:var(--muted);word-break:break-all}.kv span:nth-child(even){color:var(--text)}
.err{color:var(--err)}.warn{color:var(--warn)}.ok{color:var(--ok)}.muted{color:var(--muted)}.pill{display:inline-block;background:#1d2943;border-radius:8px;padding:0 6px;margin-right:4px;font-size:11px}
</style></head><body>
<header><h1>PSIL 功能行为地图</h1><span class="tag" id="meta"></span><span class="tag" id="kpi"></span></header>
<main><aside><h2>功能目录</h2><div id="features"></div><h2>文件归属（第四层）</h2><div id="tree" class="muted"></div></aside>
<section><div id="tabs"><button data-view="view:features">功能全景</button><button data-view="view:feature-chain">功能链</button><button data-view="view:stage">阶段详情</button><button data-view="view:evidence">实现证据</button><button data-view="view:runtime">运行时模块</button></div><h2 id="viewTitle"></h2><svg id="graph" viewBox="0 0 1200 640"></svg><div id="note" class="muted"></div></section>
<section><h2>节点详情</h2><div id="detail"></div><h2>诊断与路径</h2><div id="diags"></div></section></main>
<script id="twin-data" type="application/json">${data}</script>
<script>
var twin=JSON.parse(document.getElementById('twin-data').textContent);
var $=function(id){return document.getElementById(id)};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var short=function(id){return String(id||'').split(':').pop()};
var selectedFeature=Object.keys(twin.features||{})[0], selectedStage=null, active='view:features';
$('meta').textContent=(twin.build&&twin.build.projectId)+' · '+(twin.build&&twin.build.sourceRevision)+' · '+twin.formatVersion+' · '+twin.build.provider;
var cov=twin.coverage||{};
$('kpi').textContent='功能覆盖 '+(cov.featureCoverage||0)+' · 场景覆盖 '+(cov.scenarioCoverage||0)+' · 阶段绑定 '+(cov.stageBindingCoverage||0)+' · Outcome 证据 '+(cov.outcomeEvidenceCoverage||0)+' · 压缩比 '+(cov.semanticCompressionRate||0);
function renderFeatures(){var out='';Object.keys(twin.features||{}).forEach(function(id){var f=twin.features[id];var ds=(twin.diagnostics||[]).filter(function(d){return d.feature===id});out+='<button class="feature" data-id="'+esc(id)+'"><b>'+esc(f.name)+'</b><small>'+(f.actors||[]).map(short).join(',')+' → '+(f.outcomes||[]).map(short).join(',')+' · '+(f.scenarios||[]).length+' 场景 · '+ds.length+' 告警</small></button>'});$('features').innerHTML=out;Array.prototype.forEach.call(document.querySelectorAll('.feature'),function(b){b.onclick=function(){selectedFeature=b.dataset.id;selectedStage=null;active='view:feature-chain';render()}})}
function renderTree(){var out='';(twin.hierarchy||[]).forEach(function(h){(h.children||[]).forEach(function(c){out+='<div>'+esc(short(c.id))+': '+(c.files||[]).map(function(f){return esc(f.path)}).join(', ')+'</div>'})});$('tree').innerHTML=out||'<div>无层级声明</div>'}
function viewData(view){var nodes=[],edges=[],note='';var f=twin.features[selectedFeature];
if(view==='view:runtime'){var ms=Object.keys(twin.runtimeModules||{});var m=twin.runtimeModules[ms[0]];if(m){nodes.push({id:m.id,label:m.name,kind:'feature',layer:1});(m.callers||[]).forEach(function(c){nodes.push({id:c.caller,label:short(c.caller),kind:'symbol',layer:0});edges.push({from:c.caller,to:m.id,type:c.guarantee||'calls'})});(m.inputSources||[]).forEach(function(i){var s=i.source||i.contract||'input';nodes.push({id:s,label:short(s),kind:'input',layer:0});edges.push({from:s,to:m.id,type:i.kind||'input'})});(m.callees||[]).forEach(function(c){var to=c.targetSymbol||c.callee;nodes.push({id:to,label:short(to),kind:'call',layer:2});edges.push({from:m.id,to:to,type:'calls'})});(m.outputConsumers||[]).forEach(function(o){var to=o.consumer||o.destination||o.feature||'output';nodes.push({id:to,label:short(to),kind:'outcome',layer:3});edges.push({from:m.id,to:to,type:'consumedBy'})});(m.stateLinks||[]).forEach(function(s){nodes.push({id:s.resource,label:short(s.resource),kind:'evidence',layer:3});edges.push({from:m.id,to:s.resource,type:s.mode||'state'})})}note='运行时模块：调用者 / 条件 → 输入 → 模块 → 输出消费者 → 状态联动';return{nodes:nodes,edges:edges,note:note}}

if(view==='view:features'){Object.keys(twin.features||{}).forEach(function(id){var x=twin.features[id];nodes.push({id:id,label:x.name,kind:'feature',layer:1});(x.actors||[]).forEach(function(a){nodes.push({id:a,label:(twin.actors[a]||{}).name||short(a),kind:'actor',layer:0});edges.push({from:a,to:id,type:'initiates'})});(x.outcomes||[]).forEach(function(o){nodes.push({id:o,label:(twin.outcomes[o]||{}).name||short(o),kind:'outcome',layer:2});edges.push({from:id,to:o,type:'produces'})})});note='功能目录：Actor / Channel → Feature → Outcome。'}
else if(view==='view:feature-chain'){if(!f)return{nodes:[],edges:[],note:'无功能'};nodes.push({id:selectedFeature,label:f.name,kind:'feature',layer:0});(f.scenarios||[]).forEach(function(sid){var s=twin.scenarios[sid];if(!s)return;nodes.push({id:sid,label:s.name,kind:'scenario',layer:1});edges.push({from:selectedFeature,to:sid,type:'hasScenario'});(s.stages||[]).forEach(function(st){var x=twin.stages[st.id]||{};nodes.push({id:st.id,label:st.name,kind:'stage',layer:2,meta:{binding:x.binding&&x.binding.status,sliced:x.folding&&x.folding.sliceHit}});edges.push({from:sid,to:st.id,type:'startsAt'});if(st.after)edges.push({from:st.after,to:st.id,type:'then'});(st.failures||[]).forEach(function(fl){if(fl.mapsTo)edges.push({from:st.id,to:fl.mapsTo,type:'failure:'+fl.condition});if(fl.compensation)edges.push({from:st.id,to:fl.compensation,type:'compensatedBy'})});});if(s.outcome){nodes.push({id:s.outcome,label:(twin.outcomes[s.outcome]||{}).name||short(s.outcome),kind:'outcome',layer:3});var last=(s.stages||[]).slice(-1)[0];if(last)edges.push({from:last.id,to:s.outcome,type:'endsWith'})}});note='按 after 构建主链；失败与补偿为单独分支。'}
else if(view==='view:stage'){var sid=selectedStage||(((twin.features[selectedFeature]||{}).scenarios||[])[0]&&(twin.scenarios[((twin.features[selectedFeature]||{}).scenarios||[])[0]]||{}).stages||[])[0]&&((twin.scenarios[((twin.features[selectedFeature]||{}).scenarios||[])[0]]||{}).stages||[])[0].id;var st=twin.stages[sid];if(!st)return{nodes:[],edges:[],note:'无阶段'};nodes.push({id:sid,label:st.name,kind:'stage',layer:1});['inputs','reads','writes','effects'].forEach(function(k){(st[k]||[]).forEach(function(x){nodes.push({id:x,label:short(x),kind:k,layer:0});edges.push({from:x,to:sid,type:k})})});if(st.binding&&st.binding.symbol){nodes.push({id:st.binding.symbol,label:short(st.binding.symbol),kind:'symbol',layer:2});edges.push({from:sid,to:st.binding.symbol,type:'implementedBy'})};(st.evidence||[]).forEach(function(e){nodes.push({id:e.id,label:e.kind,kind:'evidence',layer:3});edges.push({from:st.binding&&st.binding.symbol||sid,to:e.id,type:'evidencedBy'})});(st.failures||[]).forEach(function(fl){nodes.push({id:sid+':'+fl.condition,label:fl.condition,kind:'failure',layer:2});edges.push({from:sid,to:sid+':'+fl.condition,type:'mayFailWith'});if(fl.mapsTo)edges.push({from:sid+':'+fl.condition,to:fl.mapsTo,type:'mapsTo'})});note='阶段：输入 / 状态 / 副作用 / 失败映射 / 实现证据。'}
else{var ids=[];(f&&f.scenarios||[]).forEach(function(sid){((twin.scenarios[sid]||{}).stages||[]).forEach(function(x){ids.push(x.id)})});ids.forEach(function(id){var st=twin.stages[id];if(!st||!st.binding||!st.binding.symbol)return;nodes.push({id:st.binding.symbol,label:short(st.binding.symbol),kind:'symbol',layer:0});edges.push({from:id,to:st.binding.symbol,type:'implementedBy'});((twin.implementationGraph&&twin.implementationGraph.calls)||[]).filter(function(c){return c.subject===st.binding.symbol}).slice(0,20).forEach(function(c){var to=c.targetSymbol||c.object;nodes.push({id:to,label:short(to),kind:'call',layer:1});edges.push({from:st.binding.symbol,to:to,type:'calls'})})});note='下钻证据：符号 → 调用；保留保证等级与代码位置。'}
var seen={};nodes=nodes.filter(function(n){if(seen[n.id])return false;seen[n.id]=1;return true});var seenE={};edges=edges.filter(function(e){var k=e.from+'|'+e.to+'|'+e.type;if(seenE[k])return false;seenE[k]=1;return true});return{nodes:nodes,edges:edges,note:note}}
function draw(){var v=viewData(active);var W=1200,H=640;var layers={};v.nodes.forEach(function(n){var l=n.layer||0;layers[l]=layers[l]||[];layers[l].push(n)});var pos={};Object.keys(layers).sort().forEach(function(l){layers[l].forEach(function(n,i){var count=layers[l].length;pos[n.id]=[110+Number(l)*250,70+i*(500/Math.max(1,count-1||1))]})});var out='';v.edges.forEach(function(e){var a=pos[e.from],b=pos[e.to];if(!a||!b)return;var warn=String(e.type).indexOf('failure')===0||e.type==='compensatedBy'?' warn':'';out+='<path class="edge'+warn+'" d="M'+a[0].toFixed(0)+' '+a[1].toFixed(0)+' C'+(a[0]+120)+' '+a[1]+','+(b[0]-120)+' '+b[1]+','+b[0].toFixed(0)+' '+b[1].toFixed(0)+'"/>'});v.nodes.forEach(function(n){var p=pos[n.id];if(!p)return;var w=Math.max(72,Math.min(180,String(n.label).length*8+16));out+='<g class="node '+n.kind+'" data-id="'+esc(n.id)+'"><rect x="'+(p[0]-w/2)+'" y="'+(p[1]-15)+'" width="'+w+'" height="30" rx="6"/><text x="'+p[0]+'" y="'+p[1]+'" text-anchor="middle">'+esc(String(n.label).slice(0,24))+'</text></g>'});$('graph').innerHTML=out;Array.prototype.forEach.call(document.querySelectorAll('.node'),function(g){g.onclick=function(){showDetail(g.dataset.id)}});$('viewTitle').textContent=active+' · '+v.nodes.length+' 节点 / '+v.edges.length+' 边';$('note').textContent=v.note}
function kv(rows){return '<div class="kv">'+rows.map(function(r){return '<span>'+esc(r[0])+'</span><span>'+esc(typeof r[1]==='object'?JSON.stringify(r[1]):r[1])+'</span>'}).join('')+'</div>'}
function showDetail(id){var st=twin.stages[id],f=twin.features[id],s=twin.scenarios[id],o=twin.outcomes[id],e=(twin.evidence||[]).filter(function(x){return x.stage===id||x.id===id})[0];var h='<div class="card"><b>'+esc(id)+'</b>';if(f)h+=kv([['名称',f.name],['Actor',f.actors],['Channel',f.channels],['输入',f.input],['场景',f.scenarios],['Outcome',f.outcomes]]);if(s)h+=kv([['触发',s.trigger],['上下文',s.context],['阶段',(s.stages||[]).map(function(x){return x.id})],['Outcome',s.outcome],['路径',twin.paths&&twin.paths[id]]]);if(st){selectedStage=id;h+=kv([['名称',st.name],['顺序',st.after||'首阶段'],['状态转换',st.stateTransition],['读写',[].concat(st.reads||[],st.writes||[])],['副作用',st.effects],['失败',st.failures],['绑定',st.binding],['折叠来源',st.folding&&st.folding.source]])}if(o)h+=kv([['名称',o.name],['类型',o.kind],['外部输出',o.externalOutput],['到达场景',o.reachingScenarios]]);if(e)h+=kv([['证据',e.kind],['保证',e.guarantee],['事实',e.factIds]]);h+='</div>';h+='<div class="card"><b>相关诊断</b>'+((twin.diagnostics||[]).filter(function(d){return d.feature===id||d.scenario===id||d.stage===id||d.outcome===id}).map(function(d){return '<div class="'+(d.severity==='error'?'err':'warn')+'">'+esc(d.code)+' '+esc(d.message)+'</div>'}).join('')||'<div class="muted">无</div>')+'</div>';if(s&&twin.paths&&twin.paths[s.id]){var cmp=twin.paths[s.id].comparison;h+='<div class="card"><b>四层路径</b>'+kv([['declared',twin.paths[s.id].declared],['staticAnnotated',twin.paths[s.id].staticAnnotated],['staticSliced',twin.paths[s.id].staticSliced],['tested',twin.paths[s.id].tested],['runtime',twin.paths[s.id].runtime],['状态',cmp.status],['差异',cmp.issues]])+'</div>'}$('detail').innerHTML=h}
$('diags').innerHTML=(twin.diagnostics||[]).slice(0,80).map(function(d){return '<div class="card"><b class="'+(d.severity==='error'?'err':'warn')+'">'+esc(d.code)+'</b> '+esc(d.message)+'<div class="muted">'+esc(d.phase)+' / '+esc(d.scope||'')+' / '+esc(d.guarantee||'')+'</div></div>'}).join('')||'<div class="muted">无诊断</div>';
Array.prototype.forEach.call(document.querySelectorAll('#tabs button'),function(b){b.onclick=function(){active=b.dataset.view;Array.prototype.forEach.call(document.querySelectorAll('#tabs button'),function(x){x.className=x===b?'active':''});b.className='active';draw()}});
renderFeatures();renderTree();document.querySelector('#tabs button').className='active';draw();showDetail(selectedFeature);
</script></body></html>`;
}
