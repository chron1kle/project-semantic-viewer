// Renderer-agnostic Diagram Graph IR Builder for PSIL skeletons and multi-bundle hierarchies.
// Converts resolved bundle graphs into layered subgraphs, readable nodes, semantic edges, and contract appendices.
import { normalizeFailureEntry } from './util.mjs';
import { normalizeInterfaceStages } from './skeleton.mjs';

function shortId(id) {
  const s = String(id || '');
  const afterColon = s.includes(':') ? s.split(':').slice(1).join(':') : s;
  return afterColon.split('/').pop() || s;
}

function parseContractRef(ref) {
  const s = String(ref || '');
  const m = /([^/:@]+)(?:@(\d+))?$/.exec(s);
  return {
    id: s,
    shortName: m ? m[1] : s,
    version: m?.[2] || null,
  };
}

function cleanText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ');
}

function firstClause(text, maxLen = 28, truncate = false) {
  const clean = cleanText(text);
  if (!clean) return '';
  const cut = clean.split(/[（(。；;]/)[0].trim();
  const target = cut.length >= 4 ? cut : clean;
  if (!truncate) return target;
  return target.length > maxLen ? target.slice(0, maxLen - 1) + '…' : target;
}

function clip(text, maxLen = 48, truncate = false) {
  const clean = cleanText(text);
  if (!clean) return '';
  if (!truncate) return clean;
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + '…' : clean;
}

export function formatContractHumanLabel(contractRef, sharedContracts, localContracts, truncate = false) {
  const parsed = parseContractRef(contractRef);
  const spec = sharedContracts?.get(contractRef) || localContracts?.get(contractRef) || null;
  const verTag = parsed.version ? ` v${parsed.version}` : '';
  if (spec) {
    const rawName = String(spec.name || parsed.shortName).trim();
    const hasVer = /\bv\d+\b/i.test(rawName);
    const title = hasVer ? rawName : `${rawName}${verTag}`;
    const desc = spec.explain ? firstClause(spec.explain, 18, truncate) : '';
    // Prefer Chinese description if title is purely ASCII and desc has CJK
    if (desc && !/[\u4e00-\u9fff]/.test(title) && /[\u4e00-\u9fff]/.test(desc)) {
      return `${desc}(${parsed.shortName}${verTag})`;
    }
    return title;
  }
  return `${parsed.shortName}${verTag}`;
}

function matchArchitectureLayer(bundle, architectureLayers) {
  if (!architectureLayers?.length) return null;
  const rel = String(bundle.relPath || '').replace(/\\/g, '/').replace(/\/project\.bundle\.json$/, '');
  for (let i = 0; i < architectureLayers.length; i++) {
    const layer = architectureLayers[i];
    for (const dir of layer.dirs || []) {
      const cleanDir = String(dir).replace(/\\/g, '/').replace(/\/\*+$/, '');
      if (rel === cleanDir || rel.startsWith(cleanDir + '/') || (dir.endsWith('/*') && rel.startsWith(cleanDir + '/'))) {
        return { index: i, name: layer.name, role: layer.role };
      }
    }
  }
  return null;
}

function computeTopologicalRanks(bundleIds, providerToConsumers) {
  const inDegree = new Map(bundleIds.map((id) => [id, 0]));
  const adj = new Map(bundleIds.map((id) => [id, new Set()]));
  for (const [provider, consumers] of providerToConsumers.entries()) {
    if (!adj.has(provider)) continue;
    for (const consumer of consumers) {
      if (!inDegree.has(consumer) || consumer === provider) continue;
      if (!adj.get(provider).has(consumer)) {
        adj.get(provider).add(consumer);
        inDegree.set(consumer, (inDegree.get(consumer) || 0) + 1);
      }
    }
  }
  const rank = new Map();
  const queue = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      rank.set(id, 0);
      queue.push(id);
    }
  }
  while (queue.length) {
    const cur = queue.shift();
    const curRank = rank.get(cur) || 0;
    for (const next of adj.get(cur) || []) {
      rank.set(next, Math.max(rank.get(next) || 0, curRank + 1));
      const nextDeg = (inDegree.get(next) || 1) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  // Fallback for cycles
  for (const id of bundleIds) {
    if (!rank.has(id)) rank.set(id, 1);
  }
  return rank;
}

/**
 * Topologically sort peer bundles inside the same architectural layer along runtime flow edges
 * (caller -> callee / requester -> provider), preserving original declaration order as tie-breaker.
 */
function computeIntraLayerOrder(layerBundleIds, runtimeFlowAdj) {
  if (!layerBundleIds || layerBundleIds.length <= 1) return layerBundleIds || [];
  const memberSet = new Set(layerBundleIds);
  const declIndex = new Map(layerBundleIds.map((id, i) => [id, i]));
  const inDegree = new Map(layerBundleIds.map((id) => [id, 0]));
  const adj = new Map(layerBundleIds.map((id) => [id, new Set()]));
  let hasIntraEdge = false;

  for (const from of layerBundleIds) {
    for (const to of runtimeFlowAdj.get(from) || []) {
      if (to === from || !memberSet.has(to)) continue;
      if (!adj.get(from).has(to)) {
        adj.get(from).add(to);
        inDegree.set(to, (inDegree.get(to) || 0) + 1);
        hasIntraEdge = true;
      }
    }
  }
  if (!hasIntraEdge) return layerBundleIds;

  const ready = layerBundleIds.filter((id) => (inDegree.get(id) || 0) === 0);
  ready.sort((a, b) => (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0));
  const ordered = [];
  const visited = new Set();

  while (ready.length) {
    const cur = ready.shift();
    ordered.push(cur);
    visited.add(cur);
    for (const next of adj.get(cur) || []) {
      const deg = (inDegree.get(next) || 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        ready.push(next);
        ready.sort((a, b) => (declIndex.get(a) ?? 0) - (declIndex.get(b) ?? 0));
      }
    }
  }
  // Append any remaining nodes (in cycles) in original declaration order
  for (const id of layerBundleIds) {
    if (!visited.has(id)) ordered.push(id);
  }
  return ordered;
}

function summarizeBranch(branch, outcomeMap, contractMap, truncate = false) {
  const explain = branch.explain && branch.explain.trim() !== String(branch.condition || '').trim()
    ? clip(branch.explain, 44, truncate)
    : null;
  const header = explain || clip(branch.condition || branch.kind || 'branch', 36, truncate);
  const rawArms = branch.arms || [];
  const shownArms = truncate ? rawArms.slice(0, 4) : rawArms;
  const arms = shownArms.map((a) => {
    const armLabel = a.explain ? clip(a.explain, 22, truncate) : a.arm;
    const outcome = a.mapsTo ? (outcomeMap.get(a.mapsTo)?.name || shortId(a.mapsTo)) : null;
    if (outcome && !armLabel.includes(outcome)) return `${armLabel}→${clip(outcome, 16, truncate)}`;
    return armLabel;
  });
  const moreArms = truncate && rawArms.length > 4 ? ` (+${rawArms.length - 4})` : '';
  return {
    header,
    armsText: arms.length ? arms.join(' / ') + moreArms : null,
    discriminants: (branch.discriminants || []).map((d) => {
      const c = contractMap.get(d.type);
      const tName = c?.name || d.type;
      return d.member ? `${tName}.${d.member}` : tName;
    }).filter(Boolean),
  };
}

function filterInterfacesByFeature(protocol, featureId) {
  const all = protocol.interfaces || [];
  if (!featureId) return all;
  const feature = (protocol.features || []).find((f) => f.id === featureId || shortId(f.id) === featureId);
  if (!feature) return [];
  const scenarioIds = new Set(feature.scenarios || []);
  const stageIds = new Set(
    (protocol.scenarios || [])
      .filter((s) => scenarioIds.has(s.id) || s.feature === feature.id)
      .flatMap((s) => (s.stages || []).map((st) => st.id)),
  );
  return all.filter((inf) => normalizeInterfaceStages(inf).some((st) => stageIds.has(st)));
}

/**
 * Build a renderer-agnostic Diagram Graph IR from a resolved BundleGraphContext.
 */
export function buildDiagramGraph(context, options = {}) {
  const detail = ['overview', 'interfaces', 'detailed', 'flow'].includes(options.detail)
    ? options.detail
    : 'detailed';
  const layout = options.layout === 'ui-top' ? 'ui-top' : 'deps-top';
  const edgeFilter = ['all', 'runtime', 'contracts'].includes(options.edgeFilter)
    ? options.edgeFilter
    : 'all';
  const featureFilter = options.feature || null;
  const truncate = Boolean(options.truncate);
  const maxBranchesPerNode = Number.isInteger(options.maxBranchesPerNode) ? options.maxBranchesPerNode : 3;
  const includeContracts = options.includeContracts !== false;

  const {
    bundles,
    stubs,
    sharedContracts,
    contractExposers,
    contractImplementers = new Map(),
    capabilityProviders = new Map(),
    architectureLayers,
    territoryDecls,
  } = context;

  // 1. Collect cross-bundle contract dependency edges (L0 provider -> consumer) and L2 runtime call edges (caller -> implementer)
  const providerToConsumers = new Map();
  const crossContractPairs = new Map(); // "provider|consumer" -> { provider, consumer, items: [{ contract, purpose }] }
  const runtimeCallPairs = new Map(); // "caller|callee" -> { caller, callee, items: [{ contract, purpose }] }
  const runtimeFlowAdj = new Map(); // caller/requester -> Set<callee/provider>
  const loadedIds = new Set(bundles.map((b) => b.id));
  const stubIds = new Set(stubs.map((s) => s.id));
  const allBundleIds = [...loadedIds, ...stubIds];

  const addRuntimeFlow = (from, to) => {
    if (!from || !to || from === to) return;
    if (!runtimeFlowAdj.has(from)) runtimeFlowAdj.set(from, new Set());
    runtimeFlowAdj.get(from).add(to);
  };

  for (const b of bundles) {
    const consumedEntries = [
      ...(b.boundaries?.consumes || []),
      ...(b.protocol.runtimeModules || []).flatMap((rm) => (rm.inputs || [])
        .filter((inp) => inp?.contract)
        .map((inp) => ({ contract: inp.contract, purpose: inp.purpose || inp.explain || null }))),
    ];
    for (const c of consumedEntries) {
      const providers = contractExposers.get(c.contract) || [];
      const pureExposerSet = new Set(providers);
      for (const pid of providers) {
        if (pid === b.id || (!loadedIds.has(pid) && !stubIds.has(pid))) continue;
        if (!providerToConsumers.has(pid)) providerToConsumers.set(pid, new Set());
        providerToConsumers.get(pid).add(b.id);
        const key = `${pid}|${b.id}`;
        if (!crossContractPairs.has(key)) crossContractPairs.set(key, { provider: pid, consumer: b.id, items: [] });
        const pair = crossContractPairs.get(key);
        if (!pair.items.some((x) => x.contract === c.contract)) {
          pair.items.push({ contract: c.contract, purpose: c.purpose || null });
        }
      }

      // L2 runtime call edges: consumer (caller) -> contract implementer (callee, excluding pure L0 definers and co-implementers importing L0 to implement it)
      const implementers = contractImplementers.get(c.contract) || [];
      if (implementers.includes(b.id)) continue;
      for (const impId of implementers) {
        if (impId === b.id || pureExposerSet.has(impId) || (!loadedIds.has(impId) && !stubIds.has(impId))) continue;
        addRuntimeFlow(b.id, impId);
        const key = `${b.id}|${impId}`;
        if (!runtimeCallPairs.has(key)) runtimeCallPairs.set(key, { caller: b.id, callee: impId, items: [] });
        const pair = runtimeCallPairs.get(key);
        if (!pair.items.some((x) => x.contract === c.contract)) {
          pair.items.push({ contract: c.contract, purpose: c.purpose || null });
        }
      }
    }
  }

  // 2. Collect runtimeModules[].requires[] DI edges (supports explicit targetProjectId or auto-resolution via capabilityProviders/contractImplementers)
  const runtimeDiEdges = [];
  const runtimeDiSeen = new Set();
  for (const b of bundles) {
    for (const rm of b.protocol.runtimeModules || []) {
      for (const req of rm.requires || []) {
        let targetIds = [];
        if (req.targetProjectId) {
          targetIds = [req.targetProjectId];
        } else {
          const byCap = req.capability
            ? (capabilityProviders.get(req.capability) || []).map((x) => (typeof x === 'string' ? x : x?.bundleId)).filter(Boolean)
            : [];
          const byContract = req.contract ? (contractImplementers.get(req.contract) || []) : [];
          targetIds = [...new Set([...byCap, ...byContract])];
        }
        for (const targetId of targetIds) {
          if (!targetId || targetId === b.id || (!loadedIds.has(targetId) && !stubIds.has(targetId))) continue;
          const dedupKey = `${b.id}|${targetId}|${req.capability || ''}|${req.contract || ''}`;
          if (runtimeDiSeen.has(dedupKey)) continue;
          runtimeDiSeen.add(dedupKey);
          addRuntimeFlow(b.id, targetId);
          runtimeDiEdges.push({
            requester: b.id,
            provider: targetId,
            capability: req.capability,
            contract: req.contract || null,
            purpose: req.purpose || null,
            optional: Boolean(req.optional),
          });
        }
      }
    }
  }

  // 3. Topological ranking so upstream dependencies stay at rank 0 (top in deps-top)
  const ranks = computeTopologicalRanks(allBundleIds, providerToConsumers);

  // Assign each bundle to a layer group
  const layerGroupsMap = new Map();
  for (const b of bundles) {
    const arch = matchArchitectureLayer(b, architectureLayers);
    const rank = ranks.get(b.id) ?? 0;
    const groupKey = arch ? `arch:${arch.index}` : `rank:${rank}`;
    if (!layerGroupsMap.has(groupKey)) {
      layerGroupsMap.set(groupKey, {
        id: groupKey,
        title: arch ? arch.name : (bundles.length > 1 ? `层级 ${rank}` : b.name),
        subtitle: arch?.role || b.role || null,
        order: arch ? arch.index : rank,
        rank,
        bundleIds: [],
      });
    }
    layerGroupsMap.get(groupKey).bundleIds.push(b.id);
  }
  for (const s of stubs) {
    const rank = ranks.get(s.id) ?? 0;
    const groupKey = 'external:stubs';
    if (!layerGroupsMap.has(groupKey)) {
      layerGroupsMap.set(groupKey, {
        id: groupKey,
        title: '外部上游依赖 (未展开)',
        subtitle: '使用 --mode recursive 可递归展开内部骨架',
        order: -1,
        rank: -1,
        bundleIds: [],
      });
    }
    layerGroupsMap.get(groupKey).bundleIds.push(s.id);
  }

  // Sort peer bundles inside each layer along intra-layer runtime flow order
  for (const lg of layerGroupsMap.values()) {
    lg.bundleIds = computeIntraLayerOrder(lg.bundleIds, runtimeFlowAdj);
  }

  const layers = [...layerGroupsMap.values()].sort((a, b) =>
    layout === 'deps-top' ? (a.order - b.order || a.rank - b.rank) : (b.order - a.order || b.rank - a.rank),
  );

  // Build bundle iteration order aligned with layer ordering and intra-layer runtime flow
  const bundleById = new Map(bundles.map((b) => [b.id, b]));
  const orderedBundles = [];
  const emittedBundleIds = new Set();
  for (const lg of layers) {
    for (const bid of lg.bundleIds) {
      if (bundleById.has(bid) && !emittedBundleIds.has(bid)) {
        orderedBundles.push(bundleById.get(bid));
        emittedBundleIds.add(bid);
      }
    }
  }
  for (const b of bundles) {
    if (!emittedBundleIds.has(b.id)) orderedBundles.push(b);
  }

  // 4. Build bundle subgraphs, nodes, intra-bundle edges, and contract appendices
  const subgraphs = [];
  const nodes = [];
  const edges = [];
  const contractCatalog = [];
  const stats = {
    bundles: bundles.length,
    stubs: stubs.length,
    interfaces: 0,
    branches: 0,
    contracts: 0,
    crossBundleEdges: 0,
    runtimeCallEdges: 0,
    intraBundleEdges: 0,
    runtimeDiEdges: 0,
  };

  for (const b of orderedBundles) {
    const protocol = b.protocol || {};
    const outcomeMap = new Map((protocol.outcomes || []).map((o) => [o.id, o]));
    const localContracts = new Map((protocol.contracts || []).map((c) => [c.id, c]));
    const interfaces = filterInterfacesByFeature(protocol, featureFilter);
    const totalBranches = interfaces.reduce((acc, i) => acc + (i.branches || []).length, 0);
    stats.interfaces += interfaces.length;
    stats.branches += totalBranches;

    if (includeContracts && (protocol.contracts || []).length) {
      stats.contracts += protocol.contracts.length;
      contractCatalog.push({
        bundleId: b.id,
        bundleName: b.name,
        contracts: protocol.contracts.map((c) => ({
          id: c.id,
          name: c.name || parseContractRef(c.id).shortName,
          version: parseContractRef(c.id).version,
          explain: c.explain || null,
          typeRef: c.typeRef || null,
          fields: (c.fields || []).map((f) => (typeof f === 'string'
            ? { name: f, type: null, doc: null }
            : { name: f.name, type: f.type || null, optional: Boolean(f.optional), doc: f.doc || f.explain || null })),
          states: Object.entries(c.states || {}).map(([member, st]) => ({
            member,
            domain: Array.isArray(st) ? st : (st?.domain || []),
            meaning: (!Array.isArray(st) && st?.meaning) ? st.meaning : {},
          })),
        })),
      });
    }

    const rank = ranks.get(b.id) ?? 0;
    const arch = matchArchitectureLayer(b, architectureLayers);
    const layerKey = arch ? `arch:${arch.index}` : `rank:${rank}`;
    const styleClass = rank === 0 ? 'protoNode' : rank === 1 ? 'hostNode' : rank === 2 ? 'runtimeNode' : 'uiNode';

    if (detail === 'overview') {
      nodes.push({
        id: `pkg:${b.id}`,
        bundleId: b.id,
        layerId: layerKey,
        kind: 'package',
        styleClass,
        title: b.name,
        subtitle: b.role || firstClause(b.purpose, 46, truncate) || null,
        lines: [
          `接口: ${interfaces.length} · 分支: ${totalBranches} · 数据契约: ${(protocol.contracts || []).length}`,
          ...(b.responsibilities || []).slice(0, truncate ? 2 : 4).map((r) => `• ${clip(r, 44, truncate)}`),
        ],
      });
      continue;
    }

    const sg = {
      id: `sg:${b.id}`,
      bundleId: b.id,
      layerId: layerKey,
      title: b.name,
      subtitle: b.role || firstClause(b.purpose, 50, truncate) || null,
      statsText: `${interfaces.length} 接口 / ${totalBranches} 分支`,
      nodeIds: [],
    };
    subgraphs.push(sg);

    // Map symbolName -> interfaceId for intra-module call resolution
    const infById = new Map();
    const infBySymbol = new Map();
    for (const inf of interfaces) {
      infById.set(inf.id, inf);
      for (const l of inf.links || []) {
        if (l.symbol) {
          infBySymbol.set(l.symbol, inf.id);
          const tail = l.symbol.split('.').pop();
          if (tail && !infBySymbol.has(tail)) infBySymbol.set(tail, inf.id);
        }
      }
    }

    const failOutcomes = new Set();

    for (const inf of interfaces) {
      const symbolName = inf.links?.[0]?.symbol || inf.name;
      const explainText = inf.explain && inf.explain.trim() !== String(inf.name || '').trim()
        ? clip(inf.explain, 54, truncate)
        : null;
      const inLabel = inf.input ? formatContractHumanLabel(inf.input, sharedContracts, localContracts, truncate) : null;
      const outOutcome = inf.output ? outcomeMap.get(inf.output) : null;
      const outLabel = outOutcome
        ? outOutcome.name
        : (inf.output ? formatContractHumanLabel(inf.output, sharedContracts, localContracts, truncate) : null);

      const lines = [];
      if (explainText) lines.push(explainText);
      else if (inf.name && inf.name !== symbolName) lines.push(clip(inf.name, 48, truncate));

      if (inLabel || outLabel) {
        lines.push(`入参/产出: ${inLabel || '—'} → ${outLabel || '—'}`);
      }

      const infBranches = inf.branches || [];
      if (detail === 'detailed' && infBranches.length) {
        const shown = infBranches.slice(0, maxBranchesPerNode);
        for (const br of shown) {
          const sum = summarizeBranch(br, outcomeMap, localContracts, truncate);
          const discTag = sum.discriminants.length ? ` [${sum.discriminants.slice(0, 2).join(', ')}]` : '';
          lines.push(`◇ ${sum.header}${discTag}`);
          if (sum.armsText) lines.push(`  ↳ ${sum.armsText}`);
        }
        if (infBranches.length > maxBranchesPerNode) {
          lines.push(`(+${infBranches.length - maxBranchesPerNode} 条业务分支)`);
        }
      }

      const failCodes = [];
      for (const f of inf.failures || []) {
        const nf = normalizeFailureEntry(f);
        const outcomeLabel = nf.mapsTo ? (outcomeMap.get(nf.mapsTo)?.name || shortId(nf.mapsTo)) : null;
        const target = nf.code && outcomeLabel && nf.code !== outcomeLabel
          ? `${nf.code}→${outcomeLabel}`
          : (outcomeLabel || nf.code || nf.condition);
        if (target) {
          failCodes.push(clip(target, 28, truncate));
          failOutcomes.add(target);
        }
      }
      if (failCodes.length && detail !== 'interfaces') {
        const uniqFails = [...new Set(failCodes)];
        lines.push(`异常: ${(truncate ? uniqFails.slice(0, 3) : uniqFails).join('、')}`);
      }

      const nodeId = `if:${b.id}::${inf.id}`;
      nodes.push({
        id: nodeId,
        bundleId: b.id,
        subgraphId: sg.id,
        kind: 'interface',
        styleClass,
        title: symbolName,
        lines,
      });
      sg.nodeIds.push(nodeId);

      // Explicit intra-module inf.calls (emitted in all detail modes, including 'flow')
      const callPairs = new Set();
      for (const call of inf.calls || []) {
        const targetInf = infById.get(call.to);
        if (targetInf && targetInf.id !== inf.id) {
          const key = `${inf.id}->${targetInf.id}`;
          if (!callPairs.has(key)) {
            callPairs.add(key);
            edges.push({
              from: nodeId,
              to: `if:${b.id}::${targetInf.id}`,
              kind: 'call',
              style: 'solid',
              label: clip(call.name || '调用', 22, truncate),
            });
            stats.intraBundleEdges++;
          }
        }
      }

      // In 'flow' detail mode, expand each branch into decision diamond nodes & arm edges
      if (detail === 'flow' && infBranches.length) {
        infBranches.forEach((br, idx) => {
          const brNodeId = `br:${b.id}::${inf.id}::${br.id || idx}`;
          const sum = summarizeBranch(br, outcomeMap, localContracts, truncate);
          const discText = sum.discriminants.length ? `判别: ${sum.discriminants.join(', ')}` : null;
          nodes.push({
            id: brNodeId,
            bundleId: b.id,
            subgraphId: sg.id,
            kind: 'decision',
            styleClass: 'branchNode',
            title: sum.header,
            lines: [
              ...(discText ? [discText] : []),
              ...(br.explain && br.condition ? [`条件: ${clip(br.condition, 38, truncate)}`] : []),
            ],
          });
          sg.nodeIds.push(brNodeId);
          edges.push({
            from: nodeId,
            to: brNodeId,
            kind: 'branch',
            style: 'solid',
            label: br.kind || 'if',
          });
          stats.intraBundleEdges++;

          for (const arm of br.arms || []) {
            const armLabel = arm.explain ? clip(arm.explain, 28, truncate) : arm.arm;
            const targets = [];
            for (const c of arm.calls || []) {
              const callee = typeof c === 'string' ? c : (c.callee || c.name);
              const targetInfId = infBySymbol.get(callee) || infBySymbol.get(String(callee || '').split('.').pop());
              if (targetInfId && targetInfId !== inf.id) {
                targets.push(`if:${b.id}::${targetInfId}`);
              }
            }
            if (targets.length) {
              for (const t of [...new Set(targets)]) {
                edges.push({ from: brNodeId, to: t, kind: 'call', style: 'solid', label: armLabel });
                stats.intraBundleEdges++;
              }
            } else if (arm.mapsTo) {
              const oName = outcomeMap.get(arm.mapsTo)?.name || shortId(arm.mapsTo);
              const oKind = outcomeMap.get(arm.mapsTo)?.kind || 'success';
              const outNodeId = `out:${b.id}::${arm.mapsTo}`;
              if (!nodes.some((n) => n.id === outNodeId)) {
                nodes.push({
                  id: outNodeId,
                  bundleId: b.id,
                  subgraphId: sg.id,
                  kind: 'outcome',
                  styleClass: oKind === 'success' ? 'runtimeNode' : 'failNode',
                  title: oName,
                  lines: [`结果 (${oKind})`],
                });
                sg.nodeIds.push(outNodeId);
              }
              edges.push({
                from: brNodeId,
                to: outNodeId,
                kind: 'outcome',
                style: oKind === 'success' ? 'solid' : 'dashed',
                label: armLabel,
              });
              stats.intraBundleEdges++;
            }
          }
        });
      } else {
        // Intra-module calls from branch arms
        for (const br of infBranches) {
          for (const arm of br.arms || []) {
            const armLabel = arm.explain ? clip(arm.explain, 20, truncate) : arm.arm;
            for (const c of arm.calls || []) {
              const callee = typeof c === 'string' ? c : (c.callee || c.name);
              const targetInfId = infBySymbol.get(callee) || infBySymbol.get(String(callee || '').split('.').pop());
              if (targetInfId && targetInfId !== inf.id) {
                const key = `${inf.id}->${targetInfId}`;
                if (!callPairs.has(key)) {
                  callPairs.add(key);
                  edges.push({
                    from: nodeId,
                    to: `if:${b.id}::${targetInfId}`,
                    kind: 'call',
                    style: 'solid',
                    label: clip(armLabel || '调用', 22, truncate),
                  });
                  stats.intraBundleEdges++;
                }
              }
            }
          }
        }
      }
    }

    // Intra-module scenario stage flow links (dashed)
    const stageToInf = new Map();
    for (const inf of interfaces) {
      for (const st of normalizeInterfaceStages(inf)) {
        if (!stageToInf.has(st)) stageToInf.set(st, inf.id);
      }
    }
    const stageEdgeSeen = new Set();
    for (const sc of protocol.scenarios || []) {
      for (const st of sc.stages || []) {
        if (!st.after) continue;
        const fromInf = stageToInf.get(st.after);
        const toInf = stageToInf.get(st.id);
        if (fromInf && toInf && fromInf !== toInf) {
          const key = `${fromInf}->${toInf}`;
          if (!stageEdgeSeen.has(key)) {
            stageEdgeSeen.add(key);
            edges.push({
              from: `if:${b.id}::${fromInf}`,
              to: `if:${b.id}::${toInf}`,
              kind: 'stage',
              style: 'dashed',
              label: '阶段流转',
            });
            stats.intraBundleEdges++;
          }
        }
      }
    }

    // Fail outcomes collector node (detailed mode)
    if (detail === 'detailed' && failOutcomes.size > 0) {
      const failList = [...failOutcomes];
      const failNodeId = `fail:${b.id}`;
      const preview = truncate && failList.length > 5
        ? failList.slice(0, 5).join('、') + ` 等 ${failList.length} 项`
        : failList.join('、');
      nodes.push({
        id: failNodeId,
        bundleId: b.id,
        subgraphId: sg.id,
        kind: 'fail-collector',
        styleClass: 'failNode',
        title: `异常/拒绝出口 (${failList.length})`,
        lines: [preview],
      });
      sg.nodeIds.push(failNodeId);

      // Connect interfaces with failures to failNode (cap at 5 edges per bundle to avoid clutter)
      let failEdgeCount = 0;
      for (const inf of interfaces) {
        if ((inf.failures || []).length && failEdgeCount < 5) {
          edges.push({
            from: `if:${b.id}::${inf.id}`,
            to: failNodeId,
            kind: 'failure',
            style: 'dashed',
            label: '异常/拒绝',
          });
          failEdgeCount++;
          stats.intraBundleEdges++;
        }
      }
    }
  }

  // 5. Stub nodes for external/unexpanded bundles
  for (const s of stubs) {
    nodes.push({
      id: `stub:${s.id}`,
      bundleId: s.id,
      layerId: 'external:stubs',
      kind: 'stub',
      styleClass: 'declNode',
      title: s.name,
      subtitle: s.role || '外部依赖包',
      lines: s.contracts.length
        ? [`提供契约: ${(truncate ? s.contracts.slice(0, 3) : s.contracts).map((c) => formatContractHumanLabel(c, sharedContracts, null, truncate)).join('、')}`]
        : ['(未展开子包)'],
    });
  }

  // 6. Optional territory declarations (pure manifest/out-of-scope groups in coordinator overview/multi-bundle)
  if (context.entryIsCoordinator && territoryDecls.length && detail !== 'flow') {
    const declLayerId = 'decl:territory';
    const declSg = {
      id: 'sg:territory',
      bundleId: null,
      layerId: declLayerId,
      title: '纯声明 / 外部范围目录',
      subtitle: 'coordinator project.territory 声明',
      statsText: `${territoryDecls.length} 项`,
      nodeIds: [],
    };
    layers.push({
      id: declLayerId,
      title: '声明式目录分组 (Territory)',
      subtitle: null,
      order: 999,
      rank: 999,
      bundleIds: [],
    });
    subgraphs.push(declSg);
    for (const t of territoryDecls) {
      const tid = `decl:${t.dir}`;
      nodes.push({
        id: tid,
        bundleId: null,
        subgraphId: declSg.id,
        kind: 'territory',
        styleClass: 'declNode',
        title: t.dir,
        lines: [clip(t.role || t.note || t.status || '', 44, truncate)],
      });
      declSg.nodeIds.push(tid);
    }
  }

  // Helper to resolve bundle anchor ID (subgraph ID in detailed/interfaces/flow, package node ID in overview, stub node ID for stubs)
  const anchorOf = (bundleId) => {
    if (stubIds.has(bundleId)) return `stub:${bundleId}`;
    if (detail === 'overview') return `pkg:${bundleId}`;
    return `sg:${bundleId}`;
  };

  // 7. Cross-bundle L0 static contract edges (demoted to dashed so L2 runtime edges stand out)
  const sharedContractSummary = new Map();
  for (const pair of crossContractPairs.values()) {
    const labels = pair.items.map((item) => {
      const human = formatContractHumanLabel(item.contract, sharedContracts, null, truncate);
      if (!sharedContractSummary.has(item.contract)) {
        const spec = sharedContracts.get(item.contract);
        sharedContractSummary.set(item.contract, {
          id: item.contract,
          humanName: human,
          explain: spec?.explain || null,
          provider: pair.provider,
          consumers: new Set(),
        });
      }
      sharedContractSummary.get(item.contract).consumers.add(pair.consumer);
      return item.purpose ? `${human}（${clip(item.purpose, 20, truncate)}）` : human;
    });

    if (edgeFilter === 'runtime') continue;

    const shown = truncate && labels.length > 3
      ? labels.slice(0, 3).join('、') + ` 等 ${labels.length} 项`
      : labels.join('、');
    const providerAnchor = anchorOf(pair.provider);
    const consumerAnchor = anchorOf(pair.consumer);

    if (layout === 'deps-top') {
      edges.push({
        from: providerAnchor,
        to: consumerAnchor,
        kind: 'contract-dependency',
        style: 'dashed',
        label: `提供: ${shown}`,
      });
    } else {
      edges.push({
        from: consumerAnchor,
        to: providerAnchor,
        kind: 'contract-dependency',
        style: 'dashed',
        label: `依赖: ${shown}`,
      });
    }
    stats.crossBundleEdges++;
  }

  // 8. Cross-bundle L2 runtime call edges (caller -> implementer, prominent bold solid)
  if (edgeFilter !== 'contracts') {
    for (const pair of runtimeCallPairs.values()) {
      const labels = pair.items.map((item) => {
        const human = formatContractHumanLabel(item.contract, sharedContracts, null, truncate);
        return item.purpose ? `${human}（${clip(item.purpose, 20, truncate)}）` : human;
      });
      const shown = truncate && labels.length > 3
        ? labels.slice(0, 3).join('、') + ` 等 ${labels.length} 项`
        : labels.join('、');
      edges.push({
        from: anchorOf(pair.caller),
        to: anchorOf(pair.callee),
        kind: 'runtime-call',
        style: 'thick',
        label: `调用: ${shown}`,
      });
      stats.runtimeCallEdges++;
    }
  }

  // 9. Runtime DI edges from runtimeModules[].requires[]
  if (edgeFilter !== 'contracts') {
    for (const di of runtimeDiEdges) {
      const pRank = ranks.get(di.provider) ?? 0;
      const rRank = ranks.get(di.requester) ?? 0;
      const labelText = di.purpose
        ? `注入 ${di.capability}: ${clip(di.purpose, 22, truncate)}`
        : `注入能力: ${di.capability}`;
      const pAnchor = anchorOf(di.provider);
      const rAnchor = anchorOf(di.requester);

      // Keep Dagre vertical ordering consistent with layout
      if (layout === 'deps-top') {
        if (pRank <= rRank) {
          edges.push({ from: pAnchor, to: rAnchor, kind: 'runtime-di', style: di.optional ? 'dashed' : 'solid', label: labelText });
        } else {
          const reqLabel = di.purpose
            ? `依赖 ${di.capability}: ${clip(di.purpose, 22, truncate)}`
            : `依赖能力: ${di.capability}`;
          edges.push({ from: rAnchor, to: pAnchor, kind: 'runtime-di', style: di.optional ? 'dashed' : 'solid', label: reqLabel });
        }
      } else {
        edges.push({ from: rAnchor, to: pAnchor, kind: 'runtime-di', style: di.optional ? 'dashed' : 'solid', label: labelText });
      }
      stats.runtimeDiEdges++;
    }
  }

  return {
    meta: {
      title: context.entryName || context.entryId,
      entryId: context.entryId,
      entryBundlePath: context.entryBundlePath,
      purpose: (context.entryIsCoordinator ? context.coordinator?.purpose : bundles[0]?.purpose) || context.coordinator?.purpose || null,
      mode: context.mode,
      depth: context.depth,
      detail,
      layout,
      edgeFilter,
      featureFilter,
      generatedAt: new Date().toISOString(),
    },
    layers,
    subgraphs,
    nodes,
    edges,
    sharedContracts: [...sharedContractSummary.values()].map((x) => ({
      ...x,
      consumers: [...x.consumers],
    })),
    contractCatalog,
    bundlesSummary: bundles.map((b) => ({
      id: b.id,
      name: b.name,
      role: b.role || firstClause(b.purpose, 40) || '—',
      relPath: b.relPath,
      interfaces: (b.protocol.interfaces || []).length,
      branches: (b.protocol.interfaces || []).reduce((acc, i) => acc + (i.branches || []).length, 0),
      contracts: (b.protocol.contracts || []).length,
      exposes: (b.boundaries?.exposes || []).map((c) => formatContractHumanLabel(c, sharedContracts)),
      consumes: (b.boundaries?.consumes || []).length,
    })),
    stats,
    warnings: [...context.warnings],
  };
}