import type { GraphEdge, GraphNode } from './layout';
import type { Decision, NavState, StageEntity, Twin, TypeRecord } from './types';
import { shortId, stageDecisionList, stageTypeList, type TwinIndex } from './data';

export interface GraphData { nodes: GraphNode[]; edges: GraphEdge[]; note: string; }
export type Focus = Pick<NavState, 'feature' | 'stage' | 'module' | 'type' | 'symbol'>;

const dedupe = (nodes: GraphNode[]) => {
  const map = new Map<string, GraphNode>();
  for (const node of nodes) if (!map.has(node.id)) map.set(node.id, node);
  return [...map.values()];
};
const dedupeEdges = (edges: GraphEdge[]) => {
  const seen = new Set<string>();
  return edges.filter((edge) => {
    const key = `${edge.from}|${edge.to}|${edge.type}|${edge.label || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
const truncate = (text: string, max = 28) => {
  const value = String(text || '');
  return value.length > max ? value.slice(0, max - 1) + '…' : value;
};
const edge = (from: string, to: string, type: string, label?: string, warn = false): GraphEdge => ({ from, to, type, label, warn });
const firstStageId = (twin: Twin) => {
  for (const stage of Object.values(twin.stages || {})) if (stage.binding?.symbol) return stage.id;
  return Object.keys(twin.stages || {})[0] || null;
};
const stageById = (twin: Twin, id: string | null | undefined) => (id ? twin.stages?.[id] : null);

function decisionsNote(total: number, shown: number): string {
  return total > shown ? ` · 仅展示前 ${shown}/${total} 个条件` : '';
}

export function buildGraph(twin: Twin, index: TwinIndex, view: NavState['view'], focus: Focus): GraphData {
  if (view === 'hierarchy') {
    const hierarchy = twin.bundleHierarchy;
    if (!hierarchy) {
      return { nodes: [], edges: [], note: 'Bundle 层级：当前 Twin 缺少 bundleHierarchy，请先编译声明了 project.subBundles 的顶层协调 Bundle。' };
    }
    const rootLabel = hierarchy.root?.name || hierarchy.root?.id || '未命名 Bundle';
    return {
      nodes: [], edges: [],
      note: `Bundle 层级：${rootLabel} · ${hierarchy.subBundleCount ?? 0} 个直接子 Bundle · ${hierarchy.totalDescendants ?? 0} 个后代 · 边界校验 ${hierarchy.boundaryVerification?.status || 'unknown'}。`,
    };
  }

  if (view === 'features') {
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    for (const feature of Object.values(twin.features || {})) {
      const stages = (feature.scenarios || []).flatMap((scenarioId) => twin.scenarios?.[scenarioId]?.stages || []);
      const decisions = stages.reduce((sum, stage) => sum + (twin.stages?.[stage.id]?.implementation?.decisionCount || 0), 0);
      nodes.push({
        id: feature.id, label: feature.name, kind: 'feature', layer: 1,
        meta: {
          scenarios: feature.scenarios.length, outcomes: feature.outcomes.length,
          issues: (index.diagnosticsByFeature.get(feature.id) || []).length,
          decisions, types: new Set(stages.flatMap((stage) => (twin.stages?.[stage.id]?.implementation?.typeRefs || []).map((ref) => ref.resolvedId).filter(Boolean))).size,
        },
      });
      for (const actor of feature.actors || []) {
        nodes.push({ id: actor, label: twin.actors?.[actor]?.name || shortId(actor), kind: 'actor', layer: 0 });
        edges.push(edge(actor, feature.id, 'initiates', '触发'));
      }
      for (const channel of feature.channels || []) {
        nodes.push({ id: channel, label: twin.channels?.[channel]?.name || shortId(channel), kind: 'channel', layer: 0 });
        edges.push(edge(channel, feature.id, 'carries', '经由'));
      }
      for (const outcome of feature.outcomes || []) {
        nodes.push({ id: outcome, label: twin.outcomes?.[outcome]?.name || shortId(outcome), kind: 'outcome', layer: 2, meta: { outcomeKind: twin.outcomes?.[outcome]?.kind } });
        edges.push(edge(feature.id, outcome, 'produces', '产出'));
      }
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '功能目录：角色 / 通道 → 功能 → 外部结果。单击查看，双击进入功能链。' };
  }

  if (view === 'feature-chain') {
    const featureId = focus.feature || Object.keys(twin.features || {})[0];
    const feature = twin.features?.[featureId];
    if (!feature) return { nodes: [], edges: [], note: '未找到功能' };
    const nodes: GraphNode[] = [{ id: feature.id, label: feature.name, kind: 'feature', layer: 0, meta: { description: feature.description } }];
    const edges: GraphEdge[] = [];
    for (const scenarioId of feature.scenarios || []) {
      const scenario = twin.scenarios?.[scenarioId];
      if (!scenario) continue;
      nodes.push({ id: scenarioId, label: scenario.name, kind: 'scenario', layer: 1, meta: { status: twin.paths?.[scenarioId]?.comparison?.status, trigger: scenario.trigger?.type } });
      edges.push(edge(feature.id, scenarioId, 'hasScenario', '场景'));
      for (const stageDef of scenario.stages || []) {
        const compiled = twin.stages?.[stageDef.id];
        const decisionCount = compiled?.implementation?.decisionCount || 0;
        nodes.push({
          id: stageDef.id, label: stageDef.name, kind: 'stage', layer: 2,
          meta: { binding: compiled?.binding?.status, guarantee: compiled?.binding?.guarantee, decisions: decisionCount },
        });
        edges.push(edge(scenarioId, stageDef.id, 'startsAt', '开始'));
        if (stageDef.after) edges.push(edge(stageDef.after, stageDef.id, 'then', '之后'));
        const declaredBranches = compiled?.branchAlignment?.length ? compiled.branchAlignment : (compiled?.branches || stageDef.branches || []);
        for (const declared of declaredBranches) {
          if (!declared.mapsTo) continue;
          const branchId = `${stageDef.id}#branch:${declared.condition}`;
          nodes.push({ id: branchId, label: '若 ' + declared.condition, kind: 'decision', layer: 2, meta: { declared: true, observed: declared.observed } });
          edges.push(edge(stageDef.id, branchId, 'mayBranch', '条件', true));
          edges.push(edge(branchId, declared.mapsTo, 'mapsTo', '映射', true));
        }
        for (const failure of stageDef.failures || []) {
          const failureId = `${stageDef.id}#fail:${failure.condition}`;
          nodes.push({ id: failureId, label: failure.condition, kind: 'failure', layer: 2 });
          edges.push(edge(stageDef.id, failureId, 'mayFailWith', '失败', true));
          if (failure.mapsTo) edges.push(edge(failureId, failure.mapsTo, 'mapsTo', '映射', true));
          if (failure.compensation) edges.push(edge(failureId, failure.compensation, 'compensatedBy', '补偿', true));
        }
      }
      if (scenario.outcome) {
        nodes.push({ id: scenario.outcome, label: twin.outcomes?.[scenario.outcome]?.name || shortId(scenario.outcome), kind: 'outcome', layer: 3, meta: { outcomeKind: twin.outcomes?.[scenario.outcome]?.kind } });
        const last = (scenario.stages || []).at(-1)?.id;
        if (last) edges.push(edge(last, scenario.outcome, 'endsWith', '结束'));
      }
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '功能链：主链按 after 排列；红色虚线为失败 / 声明分支映射。双击阶段进入阶段详情。' };
  }

  if (view === 'stage') {
    const stageId = focus.stage || firstStageId(twin);
    const stage = stageById(twin, stageId);
    if (!stage) return { nodes: [], edges: [], note: '未找到阶段' };
    const nodes: GraphNode[] = [{ id: stage.id, label: stage.name, kind: 'stage', layer: 0, meta: { binding: stage.binding?.status, guarantee: stage.binding?.guarantee } }];
    const edges: GraphEdge[] = [];
    const addIn = (id: string, kind: string, label: string) => {
      nodes.push({ id, label: twin.contracts?.[id]?.name || twin.resources?.[id]?.name || twin.effects?.[id]?.name || shortId(id), kind, layer: 0 });
      edges.push(edge(id, stage.id, kind, label));
    };
    for (const input of stage.inputs || []) addIn(input, 'contract', '输入');
    for (const read of stage.reads || []) addIn(read, 'resource', '读取');
    for (const write of stage.writes || []) addIn(write, 'resource', '写入');
    for (const effect of stage.effects || []) addIn(effect, 'effect', '副作用');
    if (stage.stateTransition) {
      const stateId = `state:${stage.stateTransition.entity}:${stage.stateTransition.from}->${stage.stateTransition.to}`;
      nodes.push({ id: stateId, label: `${shortId(stage.stateTransition.entity)} ${stage.stateTransition.from} → ${stage.stateTransition.to}`, kind: 'state', layer: 1 });
      edges.push(edge(stage.id, stateId, 'transitions', '状态转换'));
    }
    const symbolId = stage.binding?.symbol || null;
    if (symbolId) {
      nodes.push({ id: symbolId, label: stage.binding?.symbolName || shortId(symbolId), kind: 'symbol', layer: 1, meta: { signature: stage.implementation?.signature, file: stage.binding?.file, line: stage.binding?.line } });
      edges.push(edge(stage.id, symbolId, 'implementedBy', '绑定'));
      const decisions = stageDecisionList(twin, index, stage).slice(0, 8);
      for (const decision of decisions) {
        addDecision(nodes, edges, decision, 2, 4, 4, 2);
      }
      if (stageDecisionList(twin, index, stage).length > decisions.length) {
        nodes.push({ id: `${stage.id}#more-decisions`, label: `还有 ${stageDecisionList(twin, index, stage).length - decisions.length} 个条件`, kind: 'note', layer: 2 });
        edges.push(edge(symbolId, `${stage.id}#more-decisions`, 'more', '未展开'));
      }
      const unconditional = (index.callsBySubject.get(symbolId) || []).filter((call) => !call.branchId).slice(0, 8);
      for (const call of unconditional) {
        const target = call.targetSymbol || `${symbolId}#call:${call.object}`;
        nodes.push({ id: target, label: call.object, kind: 'call', layer: 2, meta: { line: call.location?.line, resolved: Boolean(call.targetSymbol) } });
        edges.push(edge(symbolId, target, 'calls', '调用'));
      }
      for (const type of stageTypeList(twin, index, stage).slice(0, 8)) {
        nodes.push({ id: type.id, label: type.name, kind: 'type', layer: 2, meta: { kind: type.kind, file: type.file } });
        edges.push(edge(symbolId, type.id, 'usesType', type.members?.length ? `${type.members.length} 成员` : '类型'));
      }
    }
    for (const evidence of stage.evidence || []) {
      nodes.push({ id: evidence.id, label: evidence.kind, kind: 'evidence', layer: 3, meta: { guarantee: evidence.guarantee, level: evidence.level } });
      edges.push(edge(stage.id, evidence.id, 'evidencedBy', evidence.guarantee || '证据'));
    }
    for (const failure of stage.failures || []) {
      const failureId = `${stage.id}#fail:${failure.condition}`;
      nodes.push({ id: failureId, label: failure.condition, kind: 'failure', layer: 2 });
      edges.push(edge(stage.id, failureId, 'mayFailWith', '失败', true));
      if (failure.mapsTo) edges.push(edge(failureId, failure.mapsTo, 'mapsTo', '映射', true));
      if (failure.compensation) edges.push(edge(failureId, failure.compensation, 'compensatedBy', '补偿', true));
    }
    return {
      nodes: dedupe(nodes), edges: dedupeEdges(edges),
      note: '阶段详情：输入 / 状态 / 副作用 / 实现绑定 / 关键条件 / 失败映射 / 证据。双击符号或条件进入实现流。',
    };
  }

  if (view === 'flow') {
    const stage = stageById(twin, focus.stage);
    const symbolId = focus.symbol || stage?.binding?.symbol || null;
    if (!symbolId) return { nodes: [], edges: [], note: '未找到实现符号' };
    const symbol = index.symbols.get(symbolId);
    const decisions = index.decisionsBySymbol.get(symbolId) || [];
    const nodes: GraphNode[] = [{
      id: symbolId, label: symbol?.name || shortId(symbolId), kind: 'symbol', layer: 0,
      meta: { signature: symbol?.signature, file: symbol?.file, line: symbol?.line, doc: symbol?.doc, kind: symbol?.kind },
    }];
    const edges: GraphEdge[] = [];
    const shown = decisions.slice(0, 14);
    for (const decision of shown) addDecision(nodes, edges, decision, 1, 5, 5, 3);
    if (decisions.length > shown.length) {
      nodes.push({ id: `${symbolId}#more-decisions`, label: `还有 ${decisions.length - shown.length} 个条件`, kind: 'note', layer: 1 });
      edges.push(edge(symbolId, `${symbolId}#more-decisions`, 'more', '未展开'));
    }
    const unconditional = (index.callsBySubject.get(symbolId) || []).filter((call) => !call.branchId).slice(0, 12);
    for (const call of unconditional) {
      const target = call.targetSymbol || `${symbolId}#call:${call.object}`;
      nodes.push({ id: target, label: call.object, kind: 'call', layer: 1, meta: { line: call.location?.line, resolved: Boolean(call.targetSymbol) } });
      edges.push(edge(symbolId, target, 'calls', '调用'));
    }
    const symbolRecord = index.symbols.get(symbolId);
    for (const ref of symbolRecord?.typeRefs || []) {
      if (!ref.resolvedId) continue;
      const type = index.types.get(ref.resolvedId);
      if (!type) continue;
      nodes.push({ id: type.id, label: type.name, kind: 'type', layer: 2, meta: { kind: type.kind, file: type.file } });
      edges.push(edge(symbolId, type.id, 'usesType', ref.role));
    }
    for (const exit of symbolRecord?.exits || []) {
      const exitId = `${symbolId}#exit:${exit.line}:${exit.text || exit.kind}`;
      nodes.push({ id: exitId, label: (exit.kind === 'throw' ? 'throw ' : 'return ') + truncate(exit.text || '', 24), kind: 'exit', layer: 2, meta: exit });
      edges.push(edge(symbolId, exitId, exit.kind, '顶层出口'));
    }
    return {
      nodes: dedupe(nodes), edges: dedupeEdges(edges),
      note: `实现流：${symbol?.signature || symbol?.name || shortId(symbolId)}。条件节点双击可查看该分支的调用与出口${decisionsNote(decisions.length, shown.length)}。`,
    };
  }

  if (view === 'types') {
    const allTypes = [...index.types.values()];
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    if (focus.type && index.types.has(focus.type)) {
      const type = index.types.get(focus.type)!;
      nodes.push({ id: type.id, label: type.name, kind: 'type', layer: 0, meta: { kind: type.kind, file: type.file, doc: type.doc } });
      for (const member of (type.members || []).slice(0, 30)) {
        const memberId = `${type.id}#member:${member.name}`;
        nodes.push({ id: memberId, label: member.name, kind: 'member', layer: 1, meta: { type: member.type, optional: member.optional, readonly: member.readonly, kind: member.kind, doc: member.doc } });
        edges.push(edge(type.id, memberId, 'hasMember', member.kind));
      }
      const used = (type.usedBy || []).slice(0, 24);
      for (const usage of used) {
        const symbol = index.symbols.get(usage.symbol);
        nodes.push({ id: usage.symbol, label: symbol?.name || usage.symbolName || shortId(usage.symbol), kind: 'symbol', layer: 2, meta: { file: usage.file, line: usage.line, kind: symbol?.kind } });
        edges.push(edge(type.id, usage.symbol, 'usedBy', usage.role));
        const stageId = index.stageIdsBySymbol.get(usage.symbol)?.[0];
        const stage = stageId ? twin.stages?.[stageId] : null;
        if (stage) {
          nodes.push({ id: stage.id, label: stage.name, kind: 'stage', layer: 3 });
          edges.push(edge(usage.symbol, stage.id, 'bindsStage', '绑定'));
        }
      }
      for (const base of [...(type.extends || []), ...(type.implements || [])]) {
        const resolved = index.typesByName.get(base.split('<')[0].trim())?.[0];
        if (!resolved) continue;
        nodes.push({ id: resolved.id, label: resolved.name, kind: 'type', layer: -1 });
        edges.push(edge(type.id, resolved.id, 'inherits', '继承'));
      }
      return {
        nodes: dedupe(nodes), edges: dedupeEdges(edges),
        note: `类型模型：${type.name}（${type.kind}）· ${(type.members || []).length} 个成员 · ${(type.usedBy || []).length} 个使用点。单击成员查看签名，双击使用点进入实现流。`,
      };
    }
    const layerOf = (kind: string) => (kind === 'interface' ? 0 : kind === 'type' ? 1 : kind === 'class' ? 2 : 3);
    for (const type of allTypes.slice(0, 140)) {
      nodes.push({
        id: type.id, label: type.name, kind: 'type', layer: layerOf(type.kind),
        meta: { typeKind: type.kind, file: type.file, line: type.line, members: (type.members || []).length, usages: (type.usedBy || []).length, doc: type.doc },
      });
      for (const base of [...(type.extends || []), ...(type.implements || [])]) {
        const resolved = index.typesByName.get(base.split('<')[0].trim())?.[0];
        if (!resolved) continue;
        edges.push(edge(type.id, resolved.id, 'inherits', '继承'));
      }
    }
    return {
      nodes: dedupe(nodes), edges: dedupeEdges(edges),
      note: `类型目录：${allTypes.length} 个类型（interface / type / class / enum）。按继承关系连线；双击类型查看成员与使用点。`,
    };
  }

  if (view === 'evidence') {
    const featureId = focus.feature || Object.keys(twin.features || {})[0];
    const feature = twin.features?.[featureId];
    if (!feature) return { nodes: [], edges: [], note: '未找到功能' };
    const nodes: GraphNode[] = [{ id: feature.id, label: feature.name, kind: 'feature', layer: 0 }];
    const edges: GraphEdge[] = [];
    for (const scenarioId of feature.scenarios || []) {
      for (const stageDef of twin.scenarios?.[scenarioId]?.stages || []) {
        const stage = twin.stages?.[stageDef.id];
        if (!stage?.binding?.symbol) continue;
        nodes.push({ id: stage.id, label: stage.name, kind: 'stage', layer: 1 });
        edges.push(edge(feature.id, stage.id, 'hasStage', scenarioId.endsWith('/success') ? '主路径' : '场景'));
        nodes.push({ id: stage.binding.symbol, label: stage.binding.symbolName || shortId(stage.binding.symbol), kind: 'symbol', layer: 2, meta: { file: stage.binding.file, line: stage.binding.line, guarantee: stage.binding.guarantee } });
        edges.push(edge(stage.id, stage.binding.symbol, 'implementedBy', stage.binding.guarantee || '绑定'));
        for (const call of (index.callsBySubject.get(stage.binding.symbol) || []).slice(0, 8)) {
          const target = call.targetSymbol || `${stage.binding.symbol}#call:${call.object}`;
          nodes.push({ id: target, label: call.object, kind: 'call', layer: 3, meta: { line: call.location?.line, condition: call.conditionPath } });
          edges.push(edge(stage.binding.symbol, target, 'calls', call.conditionPath ? truncate(call.conditionPath, 18) : '调用'));
        }
        for (const evidence of stage.evidence || []) {
          nodes.push({ id: evidence.id, label: evidence.kind, kind: 'evidence', layer: 4, meta: { guarantee: evidence.guarantee } });
          edges.push(edge(stage.id, evidence.id, 'evidencedBy', evidence.guarantee || '证据'));
        }
      }
    }
    return { nodes: dedupe(nodes), edges: dedupeEdges(edges), note: '实现证据：功能 → 阶段 → 符号 → 调用（含条件路径）→ 证据。没有测试 / Trace 的层级会如实留空。' };
  }

  if (view === 'runtime') {
    const moduleId = focus.module || Object.keys(twin.runtimeModules || {})[0];
    const module = twin.runtimeModules?.[moduleId];
    if (!module) return { nodes: [], edges: [], note: '未找到运行时模块' };
    const nodes: GraphNode[] = [{ id: module.id, label: module.name, kind: 'module', layer: 1, meta: { guarantee: module.guarantee, kind: module.kind, doc: module.explain } }];
    const edges: GraphEdge[] = [];
    for (const caller of module.callers || []) {
      nodes.push({ id: caller.caller, label: shortId(caller.caller), kind: 'symbol', layer: 0, meta: { file: caller.file, line: caller.line } });
      edges.push(edge(caller.caller, module.id, 'callsModule', caller.condition ? truncate(caller.condition, 22) : '调用'));
    }
    for (const input of module.inputSources || []) {
      const source = input.source || input.contract || 'input';
      nodes.push({ id: source, label: twin.contracts?.[source]?.name || shortId(source), kind: 'input', layer: 0 });
      edges.push(edge(source, module.id, input.kind || 'input', input.kind || '输入'));
    }
    for (const callee of module.callees || []) {
      const target = callee.targetSymbol || callee.callee;
      nodes.push({ id: target, label: callee.callee || shortId(target), kind: 'call', layer: 2, meta: { line: callee.location?.line, condition: callee.condition } });
      edges.push(edge(module.id, target, 'calls', callee.condition ? truncate(callee.condition, 22) : '调用'));
    }
    for (const output of module.outputConsumers || []) {
      const target = output.consumer || output.destination || output.feature || 'output';
      nodes.push({ id: target, label: shortId(target), kind: 'consumer', layer: 3 });
      edges.push(edge(module.id, target, 'consumedBy', output.kind || '消费'));
    }
    for (const state of module.stateLinks || []) {
      nodes.push({ id: state.resource, label: shortId(state.resource), kind: 'state', layer: 3, meta: { mode: state.mode } });
      edges.push(edge(module.id, state.resource, state.mode || 'state', state.mode || '状态'));
    }
    for (const decisionId of (module.decisionIds || []).slice(0, 10)) {
      const decision = index.decisions.get(decisionId);
      if (!decision) continue;
      nodes.push({ id: decision.id, label: truncate(decision.condition || decision.kind, 30), kind: 'decision', layer: 2, meta: { kind: decision.kind, line: decision.line } });
      edges.push(edge(module.id, decision.id, 'decides', decision.kind));
    }
    for (const typeId of (module.typeIds || []).slice(0, 10)) {
      const type = index.types.get(typeId);
      if (!type) continue;
      nodes.push({ id: type.id, label: type.name, kind: 'type', layer: 2 });
      edges.push(edge(module.id, type.id, 'usesType', '类型'));
    }
    return {
      nodes: dedupe(nodes), edges: dedupeEdges(edges),
      note: '运行时模块：调用者（含条件路径）→ 输入 → 模块 → 条件 / 调用 / 类型 → 输出消费者 → 状态联动。',
    };
  }

  return { nodes: [], edges: [], note: '未知视图' };
}

function addDecision(
  nodes: GraphNode[], edges: GraphEdge[], decision: Decision,
  decisionLayer: number, maxArms: number, maxCalls: number, maxExits: number,
) {
  nodes.push({
    id: decision.id, label: truncate(decision.condition || decision.kind, 34), kind: 'decision', layer: decisionLayer,
    meta: { kind: decision.kind, line: decision.line, file: decision.file, arms: (decision.arms || []).length, depth: decision.depth },
  });
  edges.push(edge(decision.symbol, decision.id, 'decides', decision.kind));
  for (const arm of (decision.arms || []).slice(0, maxArms)) {
    const armId = `${decision.id}#arm:${arm.arm}`;
    nodes.push({ id: armId, label: arm.arm, kind: 'arm', layer: decisionLayer + 1, meta: { line: arm.line, endLine: arm.endLine } });
    edges.push(edge(decision.id, armId, 'arm', '分支'));
    const calls = (arm.calls || []).slice(0, maxCalls);
    for (const call of calls) {
      const target = call.targetSymbol || `${armId}#call:${call.callee}`;
      nodes.push({ id: target, label: call.callee, kind: 'call', layer: decisionLayer + 2, meta: { line: call.line, resolved: Boolean(call.targetSymbol) } });
      edges.push(edge(armId, target, 'calls', '调用'));
    }
    if ((arm.calls || []).length > calls.length) {
      const moreId = `${armId}#more-calls`;
      nodes.push({ id: moreId, label: `+${arm.calls!.length - calls.length} 调用`, kind: 'note', layer: decisionLayer + 2 });
      edges.push(edge(armId, moreId, 'more', '未展开'));
    }
    const exits = (arm.exits || []).slice(0, maxExits);
    for (const exit of exits) {
      const exitId = `${armId}#exit:${exit.line}:${exit.text || exit.kind}`;
      nodes.push({ id: exitId, label: truncate((exit.kind === 'throw' ? 'throw ' : 'return ') + (exit.text || ''), 30), kind: 'exit', layer: decisionLayer + 2, meta: exit });
      edges.push(edge(armId, exitId, exit.kind, '出口'));
    }
    if ((arm.exits || []).length > exits.length) {
      const moreId = `${armId}#more-exits`;
      nodes.push({ id: moreId, label: `+${arm.exits!.length - exits.length} 出口`, kind: 'note', layer: decisionLayer + 2 });
      edges.push(edge(armId, moreId, 'more', '未展开'));
    }
  }
  if ((decision.arms || []).length > maxArms) {
    const moreId = `${decision.id}#more-arms`;
    nodes.push({ id: moreId, label: `+${decision.arms.length - maxArms} 分支`, kind: 'note', layer: decisionLayer + 1 });
    edges.push(edge(decision.id, moreId, 'more', '未展开'));
  }
}
