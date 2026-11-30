export interface GraphNode {
  id: string;
  label: string;
  kind: string;
  layer?: number;
  meta?: Record<string, any>;
  w?: number;
  h?: number;
}
export interface GraphEdge { from: string; to: string; type: string; label?: string; warn?: boolean; kind?: string; }
export interface PositionedNode extends GraphNode { x: number; y: number; layer: number; w: number; h: number; }
export interface LayoutResult {
  nodes: PositionedNode[];
  edges: GraphEdge[];
  width: number;
  height: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const KIND_WIDTH: Record<string, number> = {
  feature: 180, scenario: 176, stage: 180, outcome: 170, module: 190, symbol: 190, type: 190,
  decision: 220, arm: 150, exit: 190, call: 176, member: 190, evidence: 160, failure: 180,
  actor: 130, channel: 130, contract: 160, resource: 150, effect: 150, state: 180, input: 150,
  output: 160, consumer: 160, note: 170, entity: 160,
};

export function nodeSize(node: GraphNode): { w: number; h: number } {
  const label = String(node.label || '');
  const base = KIND_WIDTH[node.kind] || 168;
  const h = node.kind === 'decision' ? 48 : node.kind === 'arm' ? 38 : 42;
  const w = Math.max(132, Math.min(286, base + Math.max(0, label.length - 14) * 6));
  return { w, h };
}

const KIND_ORDER = ['actor', 'channel', 'input', 'contract', 'resource', 'feature', 'scenario', 'stage', 'symbol', 'module', 'decision', 'arm', 'call', 'exit', 'type', 'member', 'evidence', 'failure', 'state', 'effect', 'output', 'consumer', 'outcome', 'note', 'entity'];

export function layoutGraph(nodes: GraphNode[], edges: GraphEdge[]): LayoutResult {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const layers = new Map<string, number>();
  const indegree = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    if (!byId.has(edge.from) || !byId.has(edge.to) || edge.from === edge.to) continue;
    indegree.set(edge.to, (indegree.get(edge.to) || 0) + 1);
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from)!.push(edge.to);
  }
  const queue = nodes.filter((node) => (indegree.get(node.id) || 0) === 0).map((node) => node.id);
  const visited = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const current = layers.get(id) ?? 0;
    for (const next of outgoing.get(id) || []) {
      layers.set(next, Math.max(layers.get(next) ?? 0, current + 1));
      indegree.set(next, (indegree.get(next) || 1) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  for (const node of nodes) {
    if (typeof node.layer === 'number') layers.set(node.id, node.layer);
    else if (!layers.has(node.id)) layers.set(node.id, 0);
  }
  const groups = new Map<number, PositionedNode[]>();
  for (const node of nodes) {
    const layer = layers.get(node.id) ?? 0;
    if (!groups.has(layer)) groups.set(layer, []);
    const size = nodeSize(node);
    groups.get(layer)!.push({ ...node, layer, x: 0, y: 0, w: node.w || size.w, h: node.h || size.h });
  }
  const layerKeys = [...groups.keys()].sort((a, b) => a - b);
  const kindRank = (kind: string) => {
    const index = KIND_ORDER.indexOf(kind);
    return index < 0 ? KIND_ORDER.length : index;
  };
  for (const group of groups.values()) {
    group.sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || a.label.localeCompare(b.label, 'zh-Hans-CN') || a.id.localeCompare(b.id));
  }
  const maxCount = Math.max(1, ...[...groups.values()].map((group) => group.length));
  const height = Math.max(620, maxCount * 66 + 140);
  const gap = 84;
  let cursor = 40;
  const layerCenter = new Map<number, number>();
  for (const layer of layerKeys) {
    const group = groups.get(layer)!;
    const maxWidth = Math.max(...group.map((node) => node.w));
    const center = cursor + maxWidth / 2;
    layerCenter.set(layer, center);
    cursor += maxWidth + gap;
  }
  for (const layer of layerKeys) {
    const group = groups.get(layer)!;
    const center = layerCenter.get(layer)!;
    group.forEach((node, i) => {
      node.x = center;
      node.y = height / 2 + (i - (group.length - 1) / 2) * 66;
    });
  }
  const positioned = layerKeys.flatMap((layer) => groups.get(layer)!);
  const minX = Math.min(...positioned.map((node) => node.x - node.w / 2));
  const maxX = Math.max(...positioned.map((node) => node.x + node.w / 2));
  const minY = Math.min(...positioned.map((node) => node.y - node.h / 2));
  const maxY = Math.max(...positioned.map((node) => node.y + node.h / 2));
  return {
    nodes: positioned,
    edges,
    width: Math.max(980, cursor + 40),
    height,
    minX: Number.isFinite(minX) ? minX : 0,
    minY: Number.isFinite(minY) ? minY : 0,
    maxX: Number.isFinite(maxX) ? maxX : 980,
    maxY: Number.isFinite(maxY) ? maxY : 620,
  };
}

export interface EdgeGeometry { d: string; lx: number; ly: number; }

export function edgeGeometry(from: PositionedNode, to: PositionedNode): EdgeGeometry {
  const forward = to.x >= from.x;
  const x1 = forward ? from.x + from.w / 2 : from.x - from.w / 2;
  const x2 = forward ? to.x - to.w / 2 : to.x + to.w / 2;
  const y1 = from.y;
  const y2 = to.y;
  const midX = (x1 + x2) / 2;
  const midY = (y1 + y2) / 2;
  if (Math.abs(to.x - from.x) < from.w / 2 + to.w / 2 + 20) {
    const c1x = x1 + (forward ? 60 : -60);
    const c2x = x2 - (forward ? 60 : -60);
    return {
      d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
      lx: (x1 + 3 * c1x + 3 * c2x + x2) / 8,
      ly: (y1 + 3 * y1 + 3 * y2 + y2) / 8 - 7,
    };
  }
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.42);
  const c1x = forward ? x1 + dx : x1 - dx;
  const c2x = forward ? x2 - dx : x2 + dx;
  return {
    d: `M ${x1} ${y1} C ${c1x} ${y1}, ${c2x} ${y2}, ${x2} ${y2}`,
    lx: (x1 + 3 * c1x + 3 * c2x + x2) / 8,
    ly: (y1 + 3 * y1 + 3 * y2 + y2) / 8 - 7,
  };
}

export function edgePath(from: PositionedNode, to: PositionedNode): string {
  return edgeGeometry(from, to).d;
}
