import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { edgePath, type LayoutResult, type PositionedNode } from '../layout';

interface Props {
  layout: LayoutResult;
  selectedId: string | null;
  onSelect: (node: PositionedNode) => void;
}

const specialEdge = (type: string) => /failure|mapsTo|compensatedBy|mayFailWith/.test(type);

export function GraphCanvas({ layout, selectedId, onSelect }: Props) {
  const [transform, setTransform] = useState({ x: 0, y: 0, k: 1 });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const transformRef = useRef(transform);
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const applyTransform = (next: { x: number; y: number; k: number }) => { transformRef.current = next; setTransform(next); };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const current = transformRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const k = Math.min(2.4, Math.max(0.35, current.k * factor));
      const ratio = k / current.k;
      const next = { k, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
      transformRef.current = next;
      setTransform(next);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, []);
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if ((e.target as Element).closest('.graph-node')) return;
    drag.current = { sx: e.clientX, sy: e.clientY, ox: transform.x, oy: transform.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    applyTransform({ ...transformRef.current, x: drag.current!.ox + e.clientX - drag.current!.sx, y: drag.current!.oy + e.clientY - drag.current!.sy });
  };
  const onPointerUp = () => { drag.current = null; };

  return (
    <div className="canvas-wrap">
      <div className="canvas-toolbar">
        <button onClick={() => applyTransform({ x: 0, y: 0, k: 1 })}>适配画布</button>
        <button onClick={() => applyTransform({ ...transformRef.current, k: Math.min(2.4, transformRef.current.k * 1.2) })}>放大</button>
        <button onClick={() => applyTransform({ ...transformRef.current, k: Math.max(0.35, transformRef.current.k / 1.2) })}>缩小</button>
        <span className="zoom-label">{Math.round(transform.k * 100)}%</span>
      </div>
      <div className="canvas-scroll">
        <svg
          ref={svgRef}
          className="graph-svg"
          width={layout.width}
          height={layout.height}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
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
            {layout.edges.map((e, i) => {
              const from = byId.get(e.from); const to = byId.get(e.to);
              if (!from || !to) return null;
              const warn = specialEdge(e.type);
              return <path key={i} className={'graph-edge' + (warn ? ' edge-warn' : '')} d={edgePath(from, to)} markerEnd={warn ? 'url(#arrow-warn)' : 'url(#arrow)'}><title>{e.type}</title></path>;
            })}
            {layout.nodes.map((n) => (
              <g
                key={n.id}
                className={'graph-node node-' + n.kind + (selectedId === n.id ? ' selected' : '')}
                transform={`translate(${n.x - 82} ${n.y - 21})`}
                role="button"
                tabIndex={0}
                aria-label={n.kind + ' ' + n.label}
                onClick={() => onSelect(n)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n); } }}
              >
                <rect width="164" height="42" rx="9" />
                <text x="12" y="18" className="node-label">{n.label.length > 21 ? n.label.slice(0, 20) + '…' : n.label}</text>
                <text x="12" y="33" className="node-kind">{n.kind}{n.meta?.guarantee ? ' · ' + n.meta.guarantee : ''}</text>
                <title>{n.id + '\n' + n.label}</title>
              </g>
            ))}
          </g>
        </svg>
      </div>
      <div className="canvas-legend">
        <span><i className="dot feature" />Feature</span><span><i className="dot scenario" />Scenario</span>
        <span><i className="dot stage" />Stage</span><span><i className="dot outcome" />Outcome</span>
        <span><i className="dot symbol" />Symbol</span><span><i className="dot evidence" />Evidence</span>
        <span className="legend-note">滚轮缩放 · 拖拽平移 · 点击节点下钻</span>
      </div>
    </div>
  );
}
