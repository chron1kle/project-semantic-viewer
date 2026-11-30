import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { edgeGeometry, type LayoutResult, type PositionedNode } from '../layout';

interface Props {
  layout: LayoutResult;
  selectedId: string | null;
  fitToken: string;
  centerId: string | null;
  centerNonce: number;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
}

const specialEdge = (type: string) => /failure|mapsTo|compensatedBy|mayFailWith|mayBranch|arm|decides/.test(type);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function GraphCanvas({ layout, selectedId, fitToken, centerId, centerNonce, onSelect, onOpen }: Props) {
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 });
  const [hoverId, setHoverId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const transformRef = useRef(transform);
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const byId = useMemo(() => new Map(layout.nodes.map((node) => [node.id, node])), [layout.nodes]);
  const neighbors = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const edge of layout.edges) {
      if (!map.has(edge.from)) map.set(edge.from, new Set());
      if (!map.has(edge.to)) map.set(edge.to, new Set());
      map.get(edge.from)!.add(edge.to);
      map.get(edge.to)!.add(edge.from);
    }
    return map;
  }, [layout.edges]);

  const applyTransform = useCallback((next: { x: number; y: number; k: number }) => {
    transformRef.current = next;
    setTransform(next);
  }, []);

  const fit = useCallback(() => {
    const container = scrollRef.current;
    if (!container) return;
    const width = Math.max(120, layout.maxX - layout.minX);
    const height = Math.max(120, layout.maxY - layout.minY);
    const cw = Math.max(320, container.clientWidth - 36);
    const ch = Math.max(260, container.clientHeight - 36);
    const k = clamp(Math.min(cw / width, ch / height), 0.3, 1.35);
    const x = (cw + 36 - width * k) / 2 - layout.minX * k;
    const y = (ch + 36 - height * k) / 2 - layout.minY * k;
    applyTransform({ x, y, k });
    container.scrollLeft = 0;
    container.scrollTop = 0;
  }, [applyTransform, layout.maxX, layout.maxY, layout.minX, layout.minY]);

  const center = useCallback((id: string | null) => {
    if (!id) return;
    const node = byId.get(id);
    const container = scrollRef.current;
    if (!node || !container) return;
    const k = clamp(transformRef.current.k, 0.45, 1.4);
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    applyTransform({ k, x: cw / 2 - node.x * k, y: ch / 2 - node.y * k });
    container.scrollLeft = 0;
    container.scrollTop = 0;
  }, [applyTransform, byId]);

  useEffect(() => {
    const raf = requestAnimationFrame(fit);
    return () => cancelAnimationFrame(raf);
  }, [fit, fitToken]);

  useEffect(() => {
    if (!centerNonce) return;
    const raf = requestAnimationFrame(() => center(centerId));
    return () => cancelAnimationFrame(raf);
  }, [center, centerId, centerNonce]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const current = transformRef.current;
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      const k = clamp(current.k * factor, 0.25, 2.6);
      const ratio = k / current.k;
      applyTransform({ k, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio });
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [applyTransform]);

  const zoomBy = (factor: number) => {
    const container = scrollRef.current;
    if (!container) return;
    const current = transformRef.current;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const k = clamp(current.k * factor, 0.25, 2.6);
    const ratio = k / current.k;
    applyTransform({ k, x: cw / 2 - (cw / 2 - current.x) * ratio, y: ch / 2 - (ch / 2 - current.y) * ratio });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if ((event.target as Element).closest('.graph-node')) return;
    if (event.button !== 0 && event.button !== 1) return;
    drag.current = { sx: event.clientX, sy: event.clientY, ox: transformRef.current.x, oy: transformRef.current.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    applyTransform({
      ...transformRef.current,
      x: drag.current.ox + event.clientX - drag.current.sx,
      y: drag.current.oy + event.clientY - drag.current.sy,
    });
  };
  const onPointerUp = () => { drag.current = null; };

  const hoverNeighbors = hoverId ? neighbors.get(hoverId) : null;
  const selectedNeighbors = selectedId ? neighbors.get(selectedId) : null;
  const isDim = (id: string) => {
    if (hoverId && id !== hoverId && !hoverNeighbors?.has(id)) return true;
    if (!hoverId && selectedId && id !== selectedId && !selectedNeighbors?.has(id)) return false;
    return false;
  };

  return (
    <div className="canvas-wrap">
      <div className="canvas-toolbar">
        <button onClick={fit} title="缩放到全部节点">适配画布</button>
        <button onClick={() => center(selectedId)} disabled={!selectedId} title="把选中节点放到视口中央">居中选中</button>
        <button onClick={() => zoomBy(1.2)} title="放大">＋</button>
        <button onClick={() => zoomBy(1 / 1.2)} title="缩小">－</button>
        <button onClick={() => applyTransform({ x: 0, y: 0, k: 1 })} title="恢复 100%">100%</button>
        <span className="zoom-label">{Math.round(transform.k * 100)}%</span>
        <span className="canvas-hint">单击查看 · 双击下钻 · 滚轮缩放 · 拖拽平移</span>
      </div>
      <div className="canvas-scroll" ref={scrollRef}>
        <svg
          ref={svgRef}
          className="graph-svg"
          width={layout.width}
          height={layout.height}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#5c739e" />
            </marker>
            <marker id="arrow-warn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#f59e0b" />
            </marker>
          </defs>
          <g transform={`translate(${transform.x} ${transform.y}) scale(${transform.k})`}>
            {layout.edges.map((item, index) => {
              const from = byId.get(item.from);
              const to = byId.get(item.to);
              if (!from || !to) return null;
              const warn = item.warn || specialEdge(item.type);
              const geometry = edgeGeometry(from, to);
              const highlighted = !hoverId && !selectedId ? false : (hoverId ? item.from === hoverId || item.to === hoverId : item.from === selectedId || item.to === selectedId);
              const dim = (hoverId || selectedId) && !highlighted;
              return (
                <g key={`${item.from}-${item.to}-${item.type}-${index}`} className={'graph-edge-group' + (dim ? ' dim' : '') + (highlighted ? ' hot' : '')}>
                  <path className={'graph-edge' + (warn ? ' edge-warn' : '')} d={geometry.d} markerEnd={warn ? 'url(#arrow-warn)' : 'url(#arrow)'}>
                    <title>{item.label ? `${item.label} · ${item.type}` : item.type}</title>
                  </path>
                  {item.label && (
                    <text className={'edge-label' + (warn ? ' warn' : '')} x={geometry.lx} y={geometry.ly} textAnchor="middle">
                      {item.label}
                    </text>
                  )}
                </g>
              );
            })}
            {layout.nodes.map((node) => {
              const dim = isDim(node.id);
              const selected = selectedId === node.id;
              const hot = hoverId === node.id;
              const label = node.label.length > Math.max(8, Math.floor((node.w - 22) / 7)) ? node.label.slice(0, Math.max(8, Math.floor((node.w - 22) / 7)) - 1) + '…' : node.label;
              const meta = node.meta || {};
              const metaParts = [node.kind];
              if (meta.decisionCount) metaParts.push(meta.decisionCount + ' 条件');
              if (meta.decisions) metaParts.push(meta.decisions + ' 条件');
              if (meta.members) metaParts.push(meta.members + ' 成员');
              if (meta.usages) metaParts.push(meta.usages + ' 使用');
              if (meta.guarantee) metaParts.push(String(meta.guarantee));
              if (meta.kind && node.kind === 'type') metaParts[0] = String(meta.kind);
              return (
                <g
                  key={node.id}
                  className={'graph-node node-' + node.kind + (selected ? ' selected' : '') + (hot ? ' hot' : '') + (dim ? ' dim' : '')}
                  transform={`translate(${node.x - node.w / 2} ${node.y - node.h / 2})`}
                  role="button"
                  tabIndex={0}
                  aria-label={node.kind + ' ' + node.label}
                  onClick={(event) => { event.stopPropagation(); onSelect(node.id); }}
                  onDoubleClick={(event) => { event.stopPropagation(); onOpen(node.id); }}
                  onMouseEnter={() => setHoverId(node.id)}
                  onMouseLeave={() => setHoverId(null)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(node.id); }
                    if (event.key === 'o' || event.key === 'O') { event.preventDefault(); onOpen(node.id); }
                  }}
                >
                  <rect width={node.w} height={node.h} rx={node.kind === 'decision' ? 4 : 9} />
                  <text x="11" y="18" className="node-label">{node.kind === 'decision' ? '◇ ' : ''}{label}</text>
                  <text x="11" y={node.h - 10} className="node-kind">{metaParts.join(' · ')}</text>
                  <title>{`${node.label}\n${node.id}${meta.file ? '\n' + meta.file + (meta.line ? ':' + meta.line : '') : ''}`}</title>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <div className="canvas-legend">
        <span><i className="dot feature" />功能</span>
        <span><i className="dot scenario" />场景</span>
        <span><i className="dot stage" />阶段</span>
        <span><i className="dot symbol" />符号</span>
        <span><i className="dot decision" />条件</span>
        <span><i className="dot type" />类型</span>
        <span><i className="dot evidence" />证据</span>
        <span className="legend-note">{layout.nodes.length} 节点 · {layout.edges.length} 边</span>
      </div>
    </div>
  );
}
