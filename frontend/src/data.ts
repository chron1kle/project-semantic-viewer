import type {
  CallRecord, Decision, Diagnostic, NavState, StageEntity, SymbolRecord, Twin, TypeRecord, ViewId,
} from './types';

export interface TwinIndex {
  symbols: Map<string, SymbolRecord>;
  types: Map<string, TypeRecord>;
  typesByName: Map<string, TypeRecord[]>;
  decisions: Map<string, Decision>;
  decisionsBySymbol: Map<string, Decision[]>;
  callsBySubject: Map<string, CallRecord[]>;
  callsByTarget: Map<string, CallRecord[]>;
  stageIdsBySymbol: Map<string, string[]>;
  diagnosticsByFeature: Map<string, Diagnostic[]>;
  diagnosticsByStage: Map<string, Diagnostic[]>;
  featureScenarioCount: Map<string, number>;
  typeUsageCount: Map<string, number>;
}

const addToMap = <T>(map: Map<string, T[]>, key: string, value: T) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key)!.push(value);
};

export function buildIndex(twin: Twin): TwinIndex {
  const symbols = new Map<string, SymbolRecord>();
  const types = new Map<string, TypeRecord>();
  const typesByName = new Map<string, TypeRecord[]>();
  const decisions = new Map<string, Decision>();
  const decisionsBySymbol = new Map<string, Decision[]>();
  const callsBySubject = new Map<string, CallRecord[]>();
  const callsByTarget = new Map<string, CallRecord[]>();
  const stageIdsBySymbol = new Map<string, string[]>();
  const diagnosticsByFeature = new Map<string, Diagnostic[]>();
  const diagnosticsByStage = new Map<string, Diagnostic[]>();
  const featureScenarioCount = new Map<string, number>();
  const typeUsageCount = new Map<string, number>();

  for (const symbol of twin.implementationGraph?.symbols || []) symbols.set(symbol.id, symbol);
  for (const type of twin.implementationGraph?.types || []) {
    types.set(type.id, type);
    if (!typesByName.has(type.name)) typesByName.set(type.name, []);
    typesByName.get(type.name)!.push(type);
    typeUsageCount.set(type.id, (type.usedBy || []).length);
  }
  for (const decision of twin.implementationGraph?.decisions || []) {
    decisions.set(decision.id, decision);
    addToMap(decisionsBySymbol, decision.symbol, decision);
  }
  for (const call of twin.implementationGraph?.calls || []) {
    addToMap(callsBySubject, call.subject, call);
    if (call.targetSymbol) addToMap(callsByTarget, call.targetSymbol, call);
  }
  for (const binding of twin.bindings || []) {
    if (!binding.symbol) continue;
    const ids = stageIdsBySymbol.get(binding.symbol) || [];
    if (!ids.includes(binding.stage)) ids.push(binding.stage);
    stageIdsBySymbol.set(binding.symbol, ids);
  }
  for (const stage of Object.values(twin.stages || {})) {
    if (!stage.binding?.symbol) continue;
    const ids = stageIdsBySymbol.get(stage.binding.symbol) || [];
    if (!ids.includes(stage.id)) ids.push(stage.id);
    stageIdsBySymbol.set(stage.binding.symbol, ids);
  }
  for (const diagnostic of twin.diagnostics || []) {
    if (diagnostic.feature) addToMap(diagnosticsByFeature, diagnostic.feature, diagnostic);
    if (diagnostic.stage) addToMap(diagnosticsByStage, diagnostic.stage, diagnostic);
  }
  for (const feature of Object.values(twin.features || {})) featureScenarioCount.set(feature.id, (feature.scenarios || []).length);

  return {
    symbols, types, typesByName, decisions, decisionsBySymbol, callsBySubject, callsByTarget,
    stageIdsBySymbol, diagnosticsByFeature, diagnosticsByStage, featureScenarioCount, typeUsageCount,
  };
}

export function shortId(id: string | null | undefined): string {
  const text = String(id || '');
  if (!text) return '';
  if (text.includes('#')) return text.split('#').pop() || text;
  const colon = text.lastIndexOf(':');
  const tail = colon >= 0 ? text.slice(colon + 1) : text;
  return tail.split('/').pop() || tail;
}

export const kindLabel = (kind: string): string => ({
  feature: '功能', scenario: '场景', stage: '阶段', outcome: '结果', actor: '角色', channel: '通道',
  contract: '契约', resource: '资源', effect: '副作用', state: '状态', symbol: '符号', call: '调用',
  evidence: '证据', failure: '失败', decision: '条件', arm: '分支', exit: '出口', type: '类型',
  member: '成员', input: '输入', output: '输出', consumer: '消费者', module: '模块', note: '汇总', entity: '实体',
}[kind] || kind);

export function resolveEntityKind(twin: Twin, index: TwinIndex, id: string): string {
  if (twin.features?.[id]) return 'feature';
  if (twin.scenarios?.[id]) return 'scenario';
  if (twin.stages?.[id]) return 'stage';
  if (twin.outcomes?.[id]) return 'outcome';
  if (twin.runtimeModules?.[id]) return 'module';
  if (index.types.has(id)) return 'type';
  if (index.symbols.has(id)) return 'symbol';
  if (index.decisions.has(id)) return 'decision';
  if (twin.contracts?.[id]) return 'contract';
  if (twin.resources?.[id]) return 'resource';
  if (twin.effects?.[id]) return 'effect';
  if (twin.actors?.[id]) return 'actor';
  if (twin.channels?.[id]) return 'channel';
  if ((twin.evidence || []).some((item) => item.id === id)) return 'evidence';
  return 'entity';
}

export function entityLabel(twin: Twin, index: TwinIndex, id: string): string {
  if (twin.features?.[id]) return twin.features[id].name;
  if (twin.scenarios?.[id]) return twin.scenarios[id].name;
  if (twin.stages?.[id]) return twin.stages[id].name;
  if (twin.outcomes?.[id]) return twin.outcomes[id].name;
  if (twin.runtimeModules?.[id]) return twin.runtimeModules[id].name;
  if (index.types.has(id)) return index.types.get(id)!.name;
  if (index.symbols.has(id)) return index.symbols.get(id)!.name;
  if (index.decisions.has(id)) {
    const decision = index.decisions.get(id)!;
    return (decision.condition || decision.kind) + ' · ' + (decision.arms || []).map((arm) => arm.arm).join('/');
  }
  if (twin.contracts?.[id]) return twin.contracts[id].name || shortId(id);
  if (twin.resources?.[id]) return twin.resources[id].name || shortId(id);
  if (twin.effects?.[id]) return twin.effects[id].name || shortId(id);
  if (twin.actors?.[id]) return twin.actors[id].name || shortId(id);
  if (twin.channels?.[id]) return twin.channels[id].name || shortId(id);
  const evidence = (twin.evidence || []).find((item) => item.id === id);
  if (evidence) return evidence.kind + ' · ' + shortId(id);
  return shortId(id);
}

export function entitySubLabel(twin: Twin, index: TwinIndex, id: string): string {
  const kind = resolveEntityKind(twin, index, id);
  if (kind === 'feature') return `${(twin.features[id].scenarios || []).length} 场景 · ${(twin.features[id].outcomes || []).length} 结果`;
  if (kind === 'scenario') return (twin.scenarios[id].stages || []).length + ' 阶段';
  if (kind === 'stage') {
    const stage = twin.stages[id];
    return [stage.binding?.symbolName, stage.implementation?.decisionCount ? stage.implementation.decisionCount + ' 分支' : null].filter(Boolean).join(' · ');
  }
  if (kind === 'module') return `${twin.runtimeModules[id].callers?.length || 0} callers · ${twin.runtimeModules[id].callees?.length || 0} callees`;
  if (kind === 'type') {
    const type = index.types.get(id)!;
    return `${type.kind} · ${type.file}:${type.line} · ${(type.members || []).length} 成员`;
  }
  if (kind === 'symbol') {
    const symbol = index.symbols.get(id)!;
    return `${symbol.kind} · ${symbol.file}:${symbol.line}`;
  }
  if (kind === 'decision') {
    const decision = index.decisions.get(id)!;
    return `${decision.kind} · ${decision.file}:${decision.line}`;
  }
  if (kind === 'outcome') return twin.outcomes[id].kind;
  return shortId(id);
}

export function navTargetFor(twin: Twin, index: TwinIndex, id: string): Partial<NavState> | null {
  const kind = resolveEntityKind(twin, index, id);
  if (kind === 'feature') return { view: 'feature-chain', feature: id, stage: null };
  if (kind === 'scenario') {
    const scenario = twin.scenarios[id];
    return { view: 'feature-chain', feature: scenario?.feature || null, stage: null };
  }
  if (kind === 'stage') {
    const stage = twin.stages[id];
    return { view: 'stage', feature: stage.feature || null, stage: id, symbol: stage.binding?.symbol || null };
  }
  if (kind === 'module') return { view: 'runtime', module: id };
  if (kind === 'type') return { view: 'types', type: id };
  if (kind === 'symbol') {
    const stageId = index.stageIdsBySymbol.get(id)?.[0] || null;
    const stage = stageId ? twin.stages[stageId] : null;
    return { view: 'flow', symbol: id, stage: stageId, feature: stage?.feature || null };
  }
  if (kind === 'decision') {
    const decision = index.decisions.get(id)!;
    const stageId = index.stageIdsBySymbol.get(decision.symbol)?.[0] || null;
    const stage = stageId ? twin.stages[stageId] : null;
    return { view: 'flow', symbol: decision.symbol, stage: stageId, feature: stage?.feature || null };
  }
  if (kind === 'outcome') {
    const scenario = Object.values(twin.scenarios || {}).find((item) => item.outcome === id);
    return { view: 'feature-chain', feature: scenario?.feature || null, stage: null };
  }
  return null;
}

export function stageDecisionList(_twin: Twin, index: TwinIndex, stage: StageEntity | null | undefined): Decision[] {
  const symbol = stage?.implementation?.symbol || stage?.binding?.symbol;
  return symbol ? index.decisionsBySymbol.get(symbol) || [] : [];
}

export function stageTypeList(_twin: Twin, index: TwinIndex, stage: StageEntity | null | undefined): TypeRecord[] {
  const symbolId = stage?.implementation?.symbol || stage?.binding?.symbol;
  const symbol = symbolId ? index.symbols.get(symbolId) : null;
  return (symbol?.typeRefs || []).map((ref) => (ref.resolvedId ? index.types.get(ref.resolvedId) : null)).filter(Boolean) as TypeRecord[];
}

export function featureStages(twin: Twin, featureId: string | null | undefined): StageEntity[] {
  if (!featureId) return [];
  const feature = twin.features?.[featureId];
  if (!feature) return [];
  const ids = new Set<string>();
  for (const scenarioId of feature.scenarios || []) for (const stage of twin.scenarios?.[scenarioId]?.stages || []) ids.add(stage.id);
  return [...ids].map((id) => twin.stages?.[id]).filter(Boolean) as StageEntity[];
}

export function moduleStages(twin: Twin, stageIds: string[] | undefined): StageEntity[] {
  return (stageIds || []).map((id) => twin.stages?.[id]).filter(Boolean) as StageEntity[];
}

export function viewLabel(view: ViewId): string {
  return ({
    features: '功能全景', 'feature-chain': '功能链', stage: '阶段详情', flow: '实现流',
    types: '类型模型', evidence: '实现证据', runtime: '运行时模块', hierarchy: 'Bundle 层级',
  } as Record<ViewId, string>)[view];
}
