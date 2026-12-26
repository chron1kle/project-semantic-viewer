export function declaredOrder(scenario) {
  const stages = scenario.stages || [];
  const ids = stages.map((s) => s.id);
  const known = new Set(ids);
  const indegree = new Map(ids.map((id) => [id, 0]));
  const children = new Map(ids.map((id) => [id, []]));
  for (const s of stages) {
    if (s.after && known.has(s.after) && s.after !== s.id) {
      indegree.set(s.id, (indegree.get(s.id) || 0) + 1);
      children.get(s.after).push(s.id);
    }
  }
  const order = [];
  const queue = ids.filter((id) => indegree.get(id) === 0);
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const child of children.get(id) || []) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) queue.push(child);
    }
  }
  for (const id of ids) if (!order.includes(id)) order.push(id);
  return order;
}

export function detectStageCycles(scenario) {
  const stages = scenario.stages || [];
  const known = new Set(stages.map((s) => s.id));
  const next = new Map(stages.map((s) => [s.id, s.after && known.has(s.after) ? s.after : null]));
  const cycles = [];
  for (const id of known) {
    const seen = new Set();
    let cursor = id;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = next.get(cursor);
    }
    if (cursor) {
      const cycle = [...seen].slice([...seen].indexOf(cursor));
      const key = [...cycle].sort().join('|');
      if (!cycles.some((c) => [...c].sort().join('|') === key)) cycles.push(cycle);
    }
  }
  return cycles;
}

function layerComparison(declared, actual) {
  const rank = new Map(declared.map((id, i) => [id, i]));
  const missing = declared.filter((id) => !actual.includes(id));
  const extra = actual.filter((id) => !declared.includes(id));
  const inDeclaredOrder = actual.filter((id) => rank.has(id));
  const orderChanged = [];
  for (let i = 1; i < inDeclaredOrder.length; i++) {
    if (rank.get(inDeclaredOrder[i]) < rank.get(inDeclaredOrder[i - 1])) {
      orderChanged.push(inDeclaredOrder[i - 1], inDeclaredOrder[i]);
    }
  }
  return { stages: actual, missing, extra, orderChanged: [...new Set(orderChanged)] };
}

export function comparePath(declared, layers) {
  const comparison = {};
  const issues = [];
  for (const [name, actual] of Object.entries(layers)) {
    const result = layerComparison(declared, actual || []);
    result.status = result.missing.length || result.extra.length || result.orderChanged.length ? 'diverged' : 'aligned';
    comparison[name] = result;
    if (result.status === 'diverged') issues.push({ layer: name, ...result });
  }
  return {
    status: issues.length ? 'diverged' : 'aligned',
    layers: comparison,
    issues,
  };
}

export function pathEvidence(scenario, key, evidenceField, evidenceKey) {
  const entries = scenario[evidenceField] || [];
  const stages = [];
  const evidenceIds = [];
  for (const entry of entries) {
    const tag = entry[evidenceKey];
    if (!tag) continue;
    stages.push(...(entry.stageIds || []));
    evidenceIds.push(`${key}:${tag}:${(entry.stageIds || []).join('+')}`);
  }
  return { stages: [...new Set(stages)], evidenceIds };
}
