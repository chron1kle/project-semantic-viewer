export interface GraphNode {
  id: string;
  label: string;
  kind: string;
  layer?: number;
  meta?: Record<string, any>;
}
export interface GraphEdge { from: string; to: string; type: string; source?: string; }
export interface PositionedNode extends GraphNode { x: number; y: number; layer: number; }
export interface LayoutResult { nodes: PositionedNode[]; edges: GraphEdge[]; width: number; height: number; }

export function layoutGraph(nodes: GraphNode[], edges: GraphEdge[]): LayoutResult {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const layers = new Map<string, number>();
  const indegree = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    indegree.set(e.to, (indegree.get(e.to) || 0) + 1);
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    outgoing.get(e.from)!.push(e.to);
  }
  const queue = nodes.filter((n) => (indegree.get(n.id) || 0) === 0).map((n) => n.id);
  while (queue.length) {
    const id = queue.shift()!;
    const current = layers.get(id) ?? 0;
    for (const next of outgoing.get(id) || []) {
      layers.set(next, Math.max(layers.get(next) ?? 0, current + 1));
      indegree.set(next, (indegree.get(next) || 1) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  for (const n of nodes) {
    const declared = typeof n.layer === 'number' ? n.layer : undefined;
    layers.set(n.id, declared !== undefined ? declared : (layers.get(n.id) ?? 0));
  }
  const groups = new Map<number, PositionedNode[]>();
  for (const n of nodes) {
    const layer = layers.get(n.id) ?? 0;
    if (!groups.has(layer)) groups.set(layer, []);
    groups.get(layer)!.push({ ...n, layer, x: 0, y: 0 });
  }
  const layerKeys = [...groups.keys()].sort((a, b) => a - b);
  const colWidth = 230;
  const nodeHeight = 42;
  const maxCount = Math.max(1, ...[...groups.values()].map((g) => g.length));
  const height = Math.max(620, maxCount * 58 + 100);
  const width = Math.max(980, layerKeys.length * colWidth + 120);
  for (const layer of layerKeys) {
    const group = groups.get(layer)!;
    group.forEach((n, i) => {
      n.x = 80 + layer * colWidth + 80;
      n.y = height / 2 + (i - (group.length - 1) / 2) * 58;
    });
  }
  return { nodes: layerKeys.flatMap((l) => groups.get(l)!), edges, width, height };
}

export function edgePath(from: PositionedNode, to: PositionedNode): string {
  const x1 = from.x + 82;
  const x2 = to.x - 82;
  const y1 = from.y;
  const y2 = to.y;
  if (x2 <= x1 + 20) {
    const mid = (x1 + x2) / 2;
    return `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`;
  }
  const dx = Math.max(40, (x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}
