import type { GraphEdge, GraphNode } from './layout';
import type { Twin } from './types';

export type ViewId = 'features' | 'feature-chain' | 'stage' | 'evidence' | 'runtime';

export interface GraphData { nodes: GraphNode[]; edges: GraphEdge[]; note: string; }

const short = (id: string | undefined) => String(id || '').split(':').pop() || '';
const dedupe = (nodes: GraphNode[]) => {
  const map = new Map<string, GraphNode>();
  for (const n of nodes) if (!map.has(n.id)) map.set(n.id, n);
  return [...map.values()];
};
const dedupeEdges = (edges: GraphEdge[]) => {
  const seen = new Set<string>();
  return edges.filter((e) => {
    const key = e.from + '|' + e.to + '|' + e.type;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
};

export function buildGraph(twin: Twin, view: ViewId, focus: { feature?: string; stage?: string; module?: string }): GraphData {
  if (view === 'features') {
    const nodes: GraphNode[] = []; const edges: GraphEdge[] = [];
    for (const f of Object.values(twin.features || {})) {
      const issueCount = twin.diagnostics.filter((d) => d.feature === f.id).length;
      nodes.push({ id: f.id, label: f.name, kind: 'feature', layer: 1, meta: { issues: issueCount, scenarios: f.scenarios.length } });
      for (const a of f.actors || []) {
        nodes.push({ id: a, label: twin.actors?.[a]?.name || short(a), kind: 'actor', layer: 0 });
        edges.push({ from: a, to: f.id, type: 'initiates' });
      }
      for (const c of f.channels || []) {
        nodes.push({ id: c, label: twin.channels?.[c]?.name || short(c), kind: 'channel', layer: 0 });
        edges.push({ from: c, to: f.id, type: 'carries' });
      }
      for (const o of f.outcomes || []) {
        nodes.push({ id: o, label: twin.outcomes?.[o]?.name || short(o), kind: 'outcome', layer: 2, meta: { outcomeKind: twin.outcomes?.[o]?.kind } });
        edges.push({ from: f.id, to: o, type: 'produces' });
      }
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '功能目录：Actor / Channel → Feature → Outcome。点击功能进入功能链。' };
  }

  if (view === 'feature-chain') {
    const id = focus.feature || Object.keys(twin.features || {})[0];
    const f = twin.features?.[id];
    if (!f) return { nodes: [], edges: [], note: '未找到功能' };
    const nodes: GraphNode[] = [{ id: f.id, label: f.name, kind: 'feature', layer: 0 }];
    const edges: GraphEdge[] = [];
    for (const sid of f.scenarios || []) {
      const s = twin.scenarios?.[sid]; if (!s) continue;
      nodes.push({ id: sid, label: s.name, kind: 'scenario', layer: 1, meta: { status: twin.paths?.[sid]?.comparison?.status } });
      edges.push({ from: f.id, to: sid, type: 'hasScenario' });
      for (const st of s.stages || []) {
        const compiled = twin.stages?.[st.id];
        nodes.push({ id: st.id, label: st.name, kind: 'stage', layer: 2, meta: { binding: compiled?.binding?.status, sliced: compiled?.folding?.sliceHit } });
        edges.push({ from: sid, to: st.id, type: 'startsAt' });
        if (st.after) edges.push({ from: st.after, to: st.id, type: 'then' });
        for (const failure of st.failures || []) {
          if (failure.mapsTo) edges.push({ from: st.id, to: failure.mapsTo, type: 'failure:' + failure.condition });
          if (failure.compensation) edges.push({ from: st.id, to: failure.compensation, type: 'compensatedBy' });
        }
      }
      const last = s.stages?.at(-1)?.id;
      nodes.push({ id: s.outcome, label: twin.outcomes?.[s.outcome]?.name || short(s.outcome), kind: 'outcome', layer: 3, meta: { outcomeKind: twin.outcomes?.[s.outcome]?.kind } });
      if (last) edges.push({ from: last, to: s.outcome, type: 'endsWith' });
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '按 after 构建主链；失败映射与补偿为虚线分支。' };
  }

  if (view === 'stage') {
    const sid = focus.stage || Object.keys(twin.stages || {})[0];
    const st = twin.stages?.[sid];
    if (!st) return { nodes: [], edges: [], note: '未找到阶段' };
    const nodes: GraphNode[] = [{ id: st.id, label: st.name, kind: 'stage', layer: 1 }];
    const edges: GraphEdge[] = [];
    const add = (id: string, kind: string, type: string, layer = 0) => {
      nodes.push({ id, label: short(id), kind, layer });
      edges.push({ from: id, to: st.id, type });
    };
    for (const x of st.inputs || []) add(x, 'contract', 'input');
    for (const x of st.outputs || []) add(x, 'contract', 'output');
    for (const x of st.reads || []) add(x, 'resource', 'reads');
    for (const x of st.writes || []) add(x, 'resource', 'writes');
    for (const x of st.effects || []) add(x, 'effect', 'produces');
    if (st.stateTransition) {
      const id = 'state:' + st.stateTransition.entity + ':' + st.stateTransition.from + '->' + st.stateTransition.to;
      nodes.push({ id, label: short(st.stateTransition.entity) + ' ' + st.stateTransition.from + ' → ' + st.stateTransition.to, kind: 'state', layer: 2 });
      edges.push({ from: st.id, to: id, type: 'transitions' });
    }
    if (st.binding?.symbol) {
      nodes.push({ id: st.binding.symbol, label: short(st.binding.symbol), kind: 'symbol', layer: 2 });
      edges.push({ from: st.id, to: st.binding.symbol, type: 'implementedBy' });
    }
    for (const e of st.evidence || []) {
      nodes.push({ id: e.id, label: e.kind, kind: 'evidence', layer: 3, meta: { guarantee: e.guarantee } });
      edges.push({ from: st.binding?.symbol || st.id, to: e.id, type: 'evidencedBy' });
    }
    for (const failure of st.failures || []) {
      const fid = st.id + ':' + failure.condition;
      nodes.push({ id: fid, label: failure.condition, kind: 'failure', layer: 2 });
      edges.push({ from: st.id, to: fid, type: 'mayFailWith' });
      if (failure.mapsTo) edges.push({ from: fid, to: failure.mapsTo, type: 'mapsTo' });
      if (failure.compensation) edges.push({ from: fid, to: failure.compensation, type: 'compensatedBy' });
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '阶段详情：输入 / 状态 / 副作用 / 失败映射 / 实现证据。' };
  }

  if (view === 'runtime') {
    const id = focus.module || Object.keys(twin.runtimeModules || {})[0];
    const m = twin.runtimeModules?.[id];
    if (!m) return { nodes: [], edges: [], note: '未找到运行时模块' };
    const nodes: GraphNode[] = [{ id: m.id, label: m.name, kind: 'feature', layer: 1, meta: { guarantee: m.guarantee } }];
    const edges: GraphEdge[] = [];
    for (const c of m.callers || []) {
      nodes.push({ id: c.caller, label: short(c.caller), kind: 'symbol', layer: 0, meta: { file: c.file, line: c.line } });
      edges.push({ from: c.caller, to: m.id, type: c.guarantee || 'calls' });
    }
    for (const input of m.inputSources || []) {
      const source = input.source || input.contract || 'input';
      nodes.push({ id: source, label: short(source), kind: 'input', layer: 0 });
      edges.push({ from: source, to: m.id, type: input.kind || 'input' });
    }
    for (const c of m.callees || []) {
      const to = c.targetSymbol || c.callee;
      nodes.push({ id: to, label: short(to), kind: 'call', layer: 2, meta: { location: c.location } });
      edges.push({ from: m.id, to, type: 'calls' });
    }
    for (const o of m.outputConsumers || []) {
      const to = o.consumer || o.destination || o.feature || 'output';
      nodes.push({ id: to, label: short(to), kind: 'outcome', layer: 3 });
      edges.push({ from: m.id, to, type: 'consumedBy' });
    }
    for (const s of m.stateLinks || []) {
      nodes.push({ id: s.resource, label: short(s.resource), kind: 'evidence', layer: 3, meta: { mode: s.mode } });
      edges.push({ from: m.id, to: s.resource, type: s.mode || 'state' });
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '运行时模块：调用者 / 条件 → 输入 → 模块 → 输出消费者 → 状态联动。' };
  }

  const id = focus.feature || Object.keys(twin.features || {})[0];
  const feature = twin.features?.[id];
  const nodes: GraphNode[] = []; const edges: GraphEdge[] = [];
  for (const sid of feature?.scenarios || []) {
    for (const st of twin.scenarios?.[sid]?.stages || []) {
      const binding = twin.stages?.[st.id]?.binding;
      if (!binding?.symbol) continue;
      nodes.push({ id: binding.symbol, label: short(binding.symbol), kind: 'symbol', layer: 0 });
      edges.push({ from: st.id, to: binding.symbol, type: 'implementedBy' });
      for (const c of (twin.implementationGraph?.calls || []).filter((x) => x.subject === binding.symbol).slice(0, 16)) {
        const to = c.targetSymbol || c.object;
        nodes.push({ id: to, label: short(to), kind: 'call', layer: 1 });
        edges.push({ from: binding.symbol, to, type: 'calls' });
      }
    }
  }
  for (const e of twin.evidence || []) {
    if (!(feature?.scenarios || []).some((sid) => twin.scenarios?.[sid]?.stages?.some((st) => st.id === e.stage))) continue;
    nodes.push({ id: e.id, label: e.kind, kind: 'evidence', layer: 2, meta: { guarantee: e.guarantee } });
    edges.push({ from: e.stage || e.scenario || 'project', to: e.id, type: 'evidencedBy' });
  }
  return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '实现证据：符号 → 调用 → 证据 / 测试 / Trace。' };
}
