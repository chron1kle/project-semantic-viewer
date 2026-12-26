// Interface skeleton projection: compile from declared contracts, not from source code.
// Language-agnostic: links carry their own language + file + symbol + selector.

export const SKELETON_EXTRACTOR = 'interface-skeleton@0.5';

function otherId(v) {
  return String(v || '').replace(/^if:/, '');
}

export function interfaceSymbolId(inf, link) {
  const language = link.language || inf.language || 'unknown';
  return link.id || language + ':' + link.file + '#' + link.symbol;
}

export function resolveInterfaceRef(interfaces, ref) {
  if (!ref) return null;
  const rid = otherId(ref);
  for (const inf of interfaces) {
    if (inf.id === ref || otherId(inf.id) === rid) {
      return inf;
    }
  }
  return null;
}

export function normalizeInterfaceStages(inf) {
  if (!inf || typeof inf !== 'object') return [];
  const out = [];
  if (Array.isArray(inf.stages)) {
    for (const s of inf.stages) {
      if (typeof s === 'string' && s.trim()) out.push(s.trim());
    }
  }
  if (typeof inf.stage === 'string' && inf.stage.trim()) {
    out.push(inf.stage.trim());
  }
  return [...new Set(out)];
}

function findSymbolForStage(interfaces, stageId) {
  for (const inf of interfaces) {
    const stages = normalizeInterfaceStages(inf);
    if (stages.includes(stageId) || stages.some((s) => otherId(s) === otherId(stageId))) {
      return inf;
    }
  }
  return null;
}

export function buildSkeletonFacts(protocol) {
  const interfaces = protocol.interfaces || [];
  const symbols = [];
  const calls = [];
  const facts = [];
  const imports = [];

  for (const inf of interfaces) {
    const infId = inf.id;
    for (const link of inf.links || []) {
      const sid = interfaceSymbolId(inf, link);
      const symbol = {
        id: sid,
        name: link.symbol,
        kind: link.kind || 'function',
        file: link.file,
        language: link.language || inf.language || 'unknown',
        line: link.line ?? null,
        endLine: link.endLine ?? null,
        selector: link.selector || null,
        signatureHash: link.signatureHash || null,
        exported: link.exported ?? true,
        interface: infId,
        skeleton: true,
      };
      symbols.push(symbol);
      facts.push({
        id: 'fact:interface:' + infId + ':links:' + sid,
        subject: infId,
        predicate: 'linksTo',
        object: sid,
        source: 'interface-skeleton',
        certainty: 'declared',
        location: { file: link.file, line: link.line ?? null, column: null, endLine: link.endLine ?? null },
        extractor: SKELETON_EXTRACTOR,
        resolved: true,
        targetSymbol: sid,
        condition: null,
      });
    }

    for (const call of inf.calls || []) {
      const fromInf = resolveInterfaceRef(interfaces, call.from);
      const toInf = resolveInterfaceRef(interfaces, call.to);
      const from = fromInf?.links?.[0] ? interfaceSymbolId(fromInf, fromInf.links[0]) : null;
      const to = toInf?.links?.[0] ? interfaceSymbolId(toInf, toInf.links[0]) : null;
      if (!from || !to) continue;
      const fact = {
        id: 'fact:interface:' + infId + ':calls:' + from + '->' + to,
        subject: from,
        predicate: 'calls',
        object: call.name || toInf?.name || to,
        objectBase: null,
        file: fromInf.links[0].file,
        targetSymbol: to,
        location: { file: fromInf.links[0].file, line: fromInf.links[0].line ?? null, column: null, endLine: null },
        source: 'interface-skeleton',
        certainty: 'declared',
        resolved: true,
        condition: null,
      };
      calls.push({ ...fact });
      facts.push({ ...fact });
    }
  }

  return {
    symbols,
    calls,
    imports,
    facts,
    heritage: [],
    dynamicImports: [],
    annotations: [],
    extractor: SKELETON_EXTRACTOR,
    projectFiles: 0,
    parseFailures: [],
    interfaces,
  };
}

export function skeletonAnnotationIndex(protocol) {
  const interfaces = protocol.interfaces || [];
  const index = [];
  for (const inf of interfaces) {
    for (const stageId of normalizeInterfaceStages(inf)) {
      for (const link of inf.links || []) {
        index.push({
          id: 'annotation:' + inf.id + ':' + stageId,
          stage: stageId,
          scenario: inf.scenario || null,
          file: link.file,
          symbol: link.symbol,
          interface: inf.id,
          language: link.language || inf.language || 'unknown',
          source: 'interface-skeleton',
        });
      }
    }
  }
  return index;
}

export function skeletonEvidence(protocol, bindings) {
  const interfaces = protocol.interfaces || [];
  const out = [];
  for (const b of bindings) {
    if (b.status !== 'resolved') continue;
    const inf = interfaces.find((x) => x.id === b.interface) || findSymbolForStage(interfaces, b.stage);
    if (!inf) continue;
    out.push({
      id: 'evidence:interface:' + b.stage,
      kind: 'interface-declaration',
      level: 'E1',
      stage: b.stage,
      scenario: b.scenario,
      implementationUnit: b.symbol,
      interface: inf.id,
      language: b.language || inf.language || 'unknown',
      factIds: (inf.links || []).map((l) => 'fact:interface:' + inf.id + ':links:' + interfaceSymbolId(inf, l)),
      guarantee: 'declared-interface',
      certainty: 'declared',
      source: 'interface-skeleton',
    });
  }
  return out;
}

export function skeletonEntrypoints(protocol, bindings, stages) {
  const scenarios = [];
  for (const s of protocol.scenarios || []) {
    const first = (s.stages || [])[0];
    const binding = bindings.find((b) => b.stage === first?.id && b.status === 'resolved');
    scenarios.push({
      id: 'entrypoint:' + s.id,
      scenario: s.id,
      feature: s.feature,
      type: s.trigger?.type || 'unknown',
      operation: s.trigger?.operation || '',
      file: binding?.file || s.trigger?.entry?.file || null,
      symbolId: binding?.symbol || null,
      confidence: binding ? 'declared-interface' : 'missing',
    });
  }
  return { scenarios };
}

export function skeletonSlices(protocol, bindings = []) {
  const resolvedByStage = new Map();
  for (const b of bindings || []) {
    if (b.status === 'resolved' && b.symbol && !resolvedByStage.has(b.stage)) {
      resolvedByStage.set(b.stage, b.symbol);
    }
  }
  const nodeOf = (stageId) => resolvedByStage.get(stageId) || ('interface:' + stageId);
  const slices = {};
  for (const s of protocol.scenarios || []) {
    const nodes = [];
    const edges = [];
    for (const st of s.stages || []) {
      const nodeId = nodeOf(st.id);
      if (!nodes.includes(nodeId)) nodes.push(nodeId);
      if (st.after) {
        edges.push({ from: nodeOf(st.after), to: nodeId, type: 'declared-after', guarantee: 'declared-interface', factId: 'fact:interface:after:' + st.id });
      }
    }
    slices[s.id] = { root: nodes[0] || null, nodes, edges, truncated: false, guarantee: 'declared-interface' };
  }
  return slices;
}
