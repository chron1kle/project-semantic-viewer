// Draw.io (mxGraph XML) Exporter for PSIL Diagram Graph IR.
// Supports arbitrary diagram size with no text limit, collapsible layer/package swimlanes,
// HTML-formatted Chinese business explanations, and a dedicated second tab for data contracts.
import fs from 'node:fs';
import path from 'node:path';
import { resolveBundleGraph } from './hierarchy.mjs';
import { buildDiagramGraph } from './diagram-graph.mjs';

function escapeXmlAttr(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function visualLength(str) {
  let len = 0;
  for (const ch of String(str || '')) {
    len += /[\u2e80-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/.test(ch) ? 1.85 : 1;
  }
  return len;
}

function estimateLines(text, maxVisualPerLine) {
  if (!text) return 0;
  const segments = String(text).split('\n');
  let total = 0;
  for (const seg of segments) {
    const v = visualLength(seg);
    total += Math.max(1, Math.ceil(v / maxVisualPerLine));
  }
  return total;
}

const NODE_STYLES = {
  protoNode: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=8;fillColor=#eef4ff;strokeColor=#3b6fd8;fontColor=#102a5c;fontSize=11;',
  hostNode: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=8;fillColor=#fff6e6;strokeColor=#d97706;fontColor=#5c3304;fontSize=11;',
  runtimeNode: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=8;fillColor=#ecfdf5;strokeColor=#059669;fontColor=#064e3b;fontSize=11;',
  uiNode: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=8;fillColor=#f0f9ff;strokeColor=#0284c7;fontColor=#0c4a6e;fontSize=11;',
  branchNode: 'rhombus;whiteSpace=wrap;html=1;align=center;verticalAlign=middle;spacing=6;fillColor=#fffbeb;strokeColor=#b45309;dashed=1;fontColor=#78350f;fontSize=10;',
  failNode: 'shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;fixedSize=1;size=14;align=center;verticalAlign=middle;spacing=8;fillColor=#fef2f2;strokeColor=#dc2626;fontColor=#7f1d1d;fontSize=11;',
  declNode: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=8;fillColor=#f3f4f6;strokeColor=#6b7280;dashed=1;fontColor=#374151;fontSize=11;',
};

const LAYER_PALETTES = [
  { fill: '#f8faff', stroke: '#93c5fd', headerFill: '#dbeafe', font: '#1e3a8a' },
  { fill: '#fffdf7', stroke: '#fcd34d', headerFill: '#fef3c7', font: '#78350f' },
  { fill: '#f7fef9', stroke: '#6ee7b7', headerFill: '#d1fae5', font: '#065f46' },
  { fill: '#f7fbff', stroke: '#7dd3fc', headerFill: '#e0f2fe', font: '#075985' },
  { fill: '#faf8ff', stroke: '#c4b5fd', headerFill: '#ede9fe', font: '#4c1d95' },
  { fill: '#f9fafb', stroke: '#d1d5db', headerFill: '#f3f4f6', font: '#374151' },
];

function nodeHtmlValue(node) {
  const parts = [`<div style="font-weight:700;font-size:12px;margin-bottom:4px;">${escapeHtml(node.title)}</div>`];
  if (node.subtitle) {
    parts.push(`<div style="font-style:italic;color:#475569;margin-bottom:4px;">${escapeHtml(node.subtitle)}</div>`);
  }
  for (const line of node.lines || []) {
    if (!line) continue;
    if (line.startsWith('◇')) {
      parts.push(`<div style="margin-top:3px;color:#92400e;">${escapeHtml(line)}</div>`);
    } else if (line.startsWith('  ↳')) {
      parts.push(`<div style="padding-left:10px;color:#475569;font-size:10px;">${escapeHtml(line.trim())}</div>`);
    } else if (line.startsWith('异常:')) {
      parts.push(`<div style="margin-top:3px;color:#b91c1c;font-weight:600;">${escapeHtml(line)}</div>`);
    } else if (line.startsWith('入参/产出:')) {
      parts.push(`<div style="margin-top:2px;color:#1d4ed8;font-size:10px;">${escapeHtml(line)}</div>`);
    } else {
      parts.push(`<div style="margin-top:2px;">${escapeHtml(line)}</div>`);
    }
  }
  return parts.join('');
}

function measureNodeSize(node) {
  if (node.kind === 'decision') {
    const w = 280;
    const lineCount = estimateLines(node.title, 26) + (node.lines || []).reduce((acc, l) => acc + estimateLines(l, 26), 0);
    const h = Math.max(96, 48 + lineCount * 19);
    return { width: w, height: h };
  }
  if (node.kind === 'fail-collector') {
    const w = 380;
    const lineCount = estimateLines(node.title, 40) + (node.lines || []).reduce((acc, l) => acc + estimateLines(l, 42), 0);
    const h = Math.max(70, 32 + lineCount * 18);
    return { width: w, height: h };
  }
  if (node.kind === 'package' || node.kind === 'stub') {
    const w = 380;
    const lineCount = estimateLines(node.title, 40)
      + (node.subtitle ? estimateLines(node.subtitle, 44) : 0)
      + (node.lines || []).reduce((acc, l) => acc + estimateLines(l, 46), 0);
    const h = Math.max(92, 36 + lineCount * 18);
    return { width: w, height: h };
  }
  const w = 380;
  const titleLines = estimateLines(node.title, 42);
  const subLines = node.subtitle ? estimateLines(node.subtitle, 48) : 0;
  const bodyLines = (node.lines || []).reduce((acc, l) => acc + estimateLines(l, 48), 0);
  const h = Math.max(68, 32 + titleLines * 20 + subLines * 18 + bodyLines * 18);
  return { width: w, height: h };
}

function edgeStyleFor(edge, routingStyle = '') {
  const base = 'edgeStyle=orthogonalEdgeStyle;rounded=1;orthogonalLoop=1;jettySize=10;jumpStyle=arc;jumpSize=6;html=1;labelBackgroundColor=none;labelBorderColor=none;';
  const arrow = edge.reverseArrow ? 'startArrow=classic;endArrow=classic;' : 'endArrow=classic;';
  const suffix = routingStyle ? `${routingStyle}` : '';
  if (edge.kind === 'runtime-call' || (edge.style === 'thick' && edge.kind !== 'contract-dependency')) {
    return `${base}${arrow}${suffix}strokeWidth=2.0;strokeColor=#059669;fontColor=#065f46;fontSize=10;fontStyle=1;`;
  }
  if (edge.kind === 'runtime-di') {
    const dash = edge.style === 'dashed' ? 'dashed=1;dashPattern=6 4;' : '';
    return `${base}${arrow}${suffix}${dash}strokeWidth=1.8;strokeColor=#7c3aed;fontColor=#4c1d95;fontSize=10;`;
  }
  if (edge.kind === 'contract-dependency') {
    return `${base}${arrow}${suffix}dashed=1;dashPattern=6 4;strokeWidth=1.1;strokeColor=#93c5fd;fontColor=#3b82f6;fontSize=9;`;
  }
  if (edge.kind === 'failure') {
    return `${base}${arrow}${suffix}dashed=1;dashPattern=4 4;strokeWidth=0.9;strokeColor=#dc2626;fontColor=#991b1b;fontSize=9;`;
  }
  if (edge.kind === 'stage' || edge.style === 'dashed') {
    return `${base}${arrow}${suffix}dashed=1;dashPattern=4 4;strokeWidth=0.9;strokeColor=#64748b;fontColor=#475569;fontSize=9;`;
  }
  return `${base}${arrow}${suffix}strokeWidth=1.0;strokeColor=#334155;fontColor=#1e293b;fontSize=10;`;
}

function edgeLabelBorderColor(edge) {
  if (edge.kind === 'runtime-call' || (edge.style === 'thick' && edge.kind !== 'contract-dependency')) return 'rgba(5,150,105,0.55)';
  if (edge.kind === 'runtime-di') return 'rgba(124,58,237,0.5)';
  if (edge.kind === 'contract-dependency') return 'rgba(147,197,253,0.65)';
  if (edge.kind === 'failure') return 'rgba(220,38,38,0.45)';
  if (edge.kind === 'stage' || edge.style === 'dashed') return 'rgba(100,116,139,0.4)';
  return 'rgba(51,65,85,0.4)';
}

function splitEdgeLabelLines(label) {
  if (!label) return [];
  const str = String(label);
  if (str.length > 42 && str.includes('、')) {
    return str.split('、').map((seg, idx, arr) => (idx < arr.length - 1 ? `${seg}、` : seg));
  }
  return [str];
}

function formatEdgeHtmlLabel(label, edge) {
  const lines = splitEdgeLabelLines(label);
  if (!lines.length) return '';
  const border = edgeLabelBorderColor(edge);
  const inner = lines.map((l) => escapeHtml(l)).join('<br/>');
  return `<div style="display:inline-block;padding:2px 5px;border:1px solid ${border};border-radius:4px;background:rgba(255,255,255,0.45);line-height:1.3;">${inner}</div>`;
}

function measureEdgeLabelSize(label, edge) {
  const lines = splitEdgeLabelLines(label);
  if (!lines.length) return { width: 0, height: 0 };
  const fontSize = (edge.kind === 'failure' || edge.kind === 'stage' || edge.style === 'dashed') ? 9 : 10;
  const charPx = fontSize * 0.62;
  let maxW = 0;
  for (const l of lines) {
    maxW = Math.max(maxW, visualLength(l) * charPx);
  }
  return {
    width: Math.ceil(maxW + 14),
    height: Math.ceil(lines.length * (fontSize * 1.35) + 8),
  };
}

function pointAlongPolyline(poly, t) {
  if (!poly.length) return { x: 0, y: 0 };
  if (poly.length === 1) return poly[0];
  let total = 0;
  const segs = [];
  for (let i = 0; i < poly.length - 1; i++) {
    const dx = poly[i + 1].x - poly[i].x;
    const dy = poly[i + 1].y - poly[i].y;
    const len = Math.hypot(dx, dy);
    segs.push({ a: poly[i], b: poly[i + 1], len });
    total += len;
  }
  if (total === 0) return poly[0];
  const target = Math.max(0, Math.min(1, t)) * total;
  let acc = 0;
  for (const s of segs) {
    if (acc + s.len >= target || s === segs[segs.length - 1]) {
      const ratio = s.len > 0 ? (target - acc) / s.len : 0;
      return {
        x: s.a.x + (s.b.x - s.a.x) * ratio,
        y: s.a.y + (s.b.y - s.a.y) * ratio,
      };
    }
    acc += s.len;
  }
  return poly[poly.length - 1];
}

function rectOverlapArea(a, b, pad = 4) {
  const xOverlap = Math.min(a.x + a.width + pad, b.x + b.width + pad) - Math.max(a.x - pad, b.x - pad);
  if (xOverlap <= 0) return 0;
  const yOverlap = Math.min(a.y + a.height + pad, b.y + b.height + pad) - Math.max(a.y - pad, b.y - pad);
  if (yOverlap <= 0) return 0;
  return xOverlap * yOverlap;
}

function placeEdgeLabel(poly, labelSize, obstacleBoxes, placedLabelBoxes) {
  if (!labelSize.width || !labelSize.height || poly.length < 2) return null;
  const tCandidates = [0.5, 0.35, 0.65, 0.22, 0.78, 0.42, 0.58, 0.14, 0.86];
  const offsetCandidates = [
    [0, 0],
    [0, -22], [0, 22],
    [-36, 0], [36, 0],
    [0, -44], [0, 44],
    [-64, -22], [64, -22], [-64, 22], [64, 22],
    [0, -70], [0, 70],
    [-110, 0], [110, 0],
  ];

  let best = null;
  for (const t of tCandidates) {
    const anchor = pointAlongPolyline(poly, t);
    for (const [dx, dy] of offsetCandidates) {
      const box = {
        x: anchor.x + dx - labelSize.width / 2,
        y: anchor.y + dy - labelSize.height / 2,
        width: labelSize.width,
        height: labelSize.height,
      };
      let penalty = Math.abs(t - 0.5) * 40 + (Math.abs(dx) + Math.abs(dy)) * 0.5;
      let hit = false;
      for (const ob of obstacleBoxes) {
        const area = rectOverlapArea(box, ob, 4);
        if (area > 0) {
          penalty += 10000 + area;
          hit = true;
        }
      }
      for (const lb of placedLabelBoxes) {
        const area = rectOverlapArea(box, lb, 6);
        if (area > 0) {
          penalty += 8000 + area;
          hit = true;
        }
      }
      if (!best || penalty < best.penalty) {
        best = { t, dx, dy, box, penalty };
      }
      if (!hit && dx === 0 && dy === 0) break;
    }
    if (best && best.penalty < 20) break;
  }

  if (!best) return null;
  placedLabelBoxes.push(best.box);
  return {
    relX: Number((best.t * 2 - 1).toFixed(3)),
    dx: Math.round(best.dx),
    dy: Math.round(best.dy),
  };
}

function segmentHitsBox(x1, y1, x2, y2, box, pad = 3) {
  const bx1 = box.x - pad;
  const by1 = box.y - pad;
  const bx2 = box.x + box.width + pad;
  const by2 = box.y + box.height + pad;
  if (Math.abs(y1 - y2) < 0.5) {
    const y = (y1 + y2) / 2;
    if (y <= by1 || y >= by2) return false;
    return Math.max(x1, x2) > bx1 && Math.min(x1, x2) < bx2;
  }
  if (Math.abs(x1 - x2) < 0.5) {
    const x = (x1 + x2) / 2;
    if (x <= bx1 || x >= bx2) return false;
    return Math.max(y1, y2) > by1 && Math.min(y1, y2) < by2;
  }
  return false;
}

function segmentHitsAnyBox(x1, y1, x2, y2, boxes, pad = 3) {
  for (const b of boxes) {
    if (segmentHitsBox(x1, y1, x2, y2, b, pad)) return true;
  }
  return false;
}

function channelCollides(channels, coord, spanA, spanB, minGap = 12) {
  const s1 = Math.min(spanA, spanB) - 3;
  const s2 = Math.max(spanA, spanB) + 3;
  return channels.some((ch) => Math.abs(ch.coord - coord) < minGap && !(s2 <= ch.s1 || s1 >= ch.s2));
}

function countChannelOverlap(channels, coord, spanA, spanB, minGap = 12) {
  const s1 = Math.min(spanA, spanB) - 3;
  const s2 = Math.max(spanA, spanB) + 3;
  let hits = 0;
  for (const ch of channels) {
    if (Math.abs(ch.coord - coord) < minGap && !(s2 <= ch.s1 || s1 >= ch.s2)) hits++;
  }
  return hits;
}

function simplifyOrthogonalPolyline(raw) {
  if (!raw.length) return [];
  const dedup = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.abs(raw[i].x - prev.x) < 0.5 && Math.abs(raw[i].y - prev.y) < 0.5) continue;
    dedup.push({ x: raw[i].x, y: raw[i].y });
  }
  const out = [];
  for (const pt of dedup) {
    while (out.length >= 2) {
      const a = out[out.length - 2];
      const b = out[out.length - 1];
      const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - pt.x) < 0.5;
      const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - pt.y) < 0.5;
      if (sameX || sameY) out.pop();
      else break;
    }
    out.push(pt);
  }
  return out;
}

function mergeSortedCoords(values, pinned, minMerge = 4) {
  const sorted = [...values].map((v) => Math.round(v)).sort((a, b) => a - b);
  const pinnedSet = new Set(pinned.map((v) => Math.round(v)));
  const result = [];
  for (const v of sorted) {
    if (!result.length) {
      result.push(v);
      continue;
    }
    const last = result[result.length - 1];
    if (v === last) continue;
    if (v - last < minMerge) {
      if (pinnedSet.has(v) && !pinnedSet.has(last)) {
        result[result.length - 1] = v;
      } else if (pinnedSet.has(v) && pinnedSet.has(last)) {
        result.push(v);
      }
      continue;
    }
    result.push(v);
  }
  return result;
}

function computeStubPoint(port, side, obstacles, defaultStub = 18) {
  let stub = defaultStub;
  for (const b of obstacles) {
    if (side === 'bottom' && port.x > b.x - 3 && port.x < b.x + b.width + 3 && b.y >= port.y) {
      stub = Math.min(stub, Math.max(6, Math.floor((b.y - port.y) / 2)));
    } else if (side === 'top' && port.x > b.x - 3 && port.x < b.x + b.width + 3 && b.y + b.height <= port.y) {
      stub = Math.min(stub, Math.max(6, Math.floor((port.y - (b.y + b.height)) / 2)));
    } else if (side === 'right' && port.y > b.y - 3 && port.y < b.y + b.height + 3 && b.x >= port.x) {
      stub = Math.min(stub, Math.max(6, Math.floor((b.x - port.x) / 2)));
    } else if (side === 'left' && port.y > b.y - 3 && port.y < b.y + b.height + 3 && b.x + b.width <= port.x) {
      stub = Math.min(stub, Math.max(6, Math.floor((port.x - (b.x + b.width)) / 2)));
    }
  }
  if (side === 'bottom') return { x: Math.round(port.x), y: Math.round(port.y + stub) };
  if (side === 'top') return { x: Math.round(port.x), y: Math.round(port.y - stub) };
  if (side === 'right') return { x: Math.round(port.x + stub), y: Math.round(port.y) };
  return { x: Math.round(port.x - stub), y: Math.round(port.y) };
}

class MinHeap {
  constructor() { this.data = []; }
  get size() { return this.data.length; }
  push(item) {
    this.data.push(item);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].f <= this.data[i].f) break;
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
      i = p;
    }
  }
  pop() {
    if (!this.data.length) return null;
    const top = this.data[0];
    const last = this.data.pop();
    if (this.data.length) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        if (l < n && this.data[l].f < this.data[best].f) best = l;
        if (r < n && this.data[r].f < this.data[best].f) best = r;
        if (best === i) break;
        [this.data[i], this.data[best]] = [this.data[best], this.data[i]];
        i = best;
      }
    }
    return top;
  }
}

function collectCorridorAxis(boxes, minBound, maxBound, pinned, isX) {
  const vals = [minBound, maxBound, ...pinned];
  const edges = [];
  for (const b of boxes) {
    const a = isX ? b.x : b.y;
    const z = isX ? b.x + b.width : b.y + b.height;
    edges.push(a, z);
  }
  edges.push(minBound, maxBound);
  const uniq = [...new Set(edges.map((v) => Math.round(v)))].sort((a, b) => a - b);
  for (let i = 0; i < uniq.length - 1; i++) {
    const gap = uniq[i + 1] - uniq[i];
    if (gap >= 12) {
      vals.push((uniq[i] + uniq[i + 1]) / 2);
      if (gap >= 56) {
        vals.push(uniq[i] + 18, uniq[i + 1] - 18);
      }
    }
  }
  return mergeSortedCoords(vals, pinned, 4);
}

function routeOrthogonalEdge({
  ex,
  en,
  exitSide,
  entrySide,
  sBox,
  tBox,
  obstacles,
  scopeBox,
  horizontalChannels,
  verticalChannels,
  channelGap = 12,
}) {
  const pStart = computeStubPoint(ex, exitSide, obstacles, 18);
  const pEnd = computeStubPoint(en, entrySide, obstacles, 18);
  const routeObstacles = [...obstacles, sBox, tBox];

  const xs = collectCorridorAxis(routeObstacles, scopeBox.minX, scopeBox.maxX, [pStart.x, pEnd.x], true);
  const ys = collectCorridorAxis(routeObstacles, scopeBox.minY, scopeBox.maxY, [pStart.y, pEnd.y], false);

  const sx = xs.indexOf(pStart.x);
  const sy = ys.indexOf(pStart.y);
  const tx = xs.indexOf(pEnd.x);
  const ty = ys.indexOf(pEnd.y);

  const nx = xs.length;
  const ny = ys.length;
  const startDir = (exitSide === 'left' || exitSide === 'right') ? 1 : 2;
  const endDir = (entrySide === 'left' || entrySide === 'right') ? 1 : 2;

  const stateId = (ix, iy, dir) => ((iy * nx + ix) * 3 + dir);
  const gScore = new Map();
  const prevMap = new Map();
  const heap = new MinHeap();

  const initKey = stateId(sx, sy, startDir);
  gScore.set(initKey, 0);
  heap.push({ ix: sx, iy: sy, dir: startDir, g: 0, f: Math.abs(pStart.x - pEnd.x) + Math.abs(pStart.y - pEnd.y) });

  const BEND_PENALTY = 120;
  const CONGESTION_PENALTY = 500;
  let foundKey = null;

  const dirs = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 2],
    [0, -1, 2],
  ];

  while (heap.size > 0) {
    const cur = heap.pop();
    const curKey = stateId(cur.ix, cur.iy, cur.dir);
    if (cur.g > (gScore.get(curKey) ?? Infinity)) continue;
    if (cur.ix === tx && cur.iy === ty) {
      foundKey = curKey;
      break;
    }

    const x1 = xs[cur.ix];
    const y1 = ys[cur.iy];

    for (const [dx, dy, nextDir] of dirs) {
      const nix = cur.ix + dx;
      const niy = cur.iy + dy;
      if (nix < 0 || nix >= nx || niy < 0 || niy >= ny) continue;
      const x2 = xs[nix];
      const y2 = ys[niy];
      if (segmentHitsAnyBox(x1, y1, x2, y2, routeObstacles, 3)) continue;

      const dist = Math.abs(x2 - x1) + Math.abs(y2 - y1);
      const bend = cur.dir !== nextDir ? BEND_PENALTY : 0;
      const endBend = (nix === tx && niy === ty && nextDir !== endDir) ? BEND_PENALTY : 0;
      const cong = nextDir === 1
        ? countChannelOverlap(horizontalChannels, y1, x1, x2, channelGap) * CONGESTION_PENALTY
        : countChannelOverlap(verticalChannels, x1, y1, y2, channelGap) * CONGESTION_PENALTY;
      const ng = cur.g + dist + bend + endBend + cong;
      const nKey = stateId(nix, niy, nextDir);
      if (ng < (gScore.get(nKey) ?? Infinity)) {
        gScore.set(nKey, ng);
        prevMap.set(nKey, { key: curKey, ix: cur.ix, iy: cur.iy });
        const h = Math.abs(x2 - pEnd.x) + Math.abs(y2 - pEnd.y);
        heap.push({ ix: nix, iy: niy, dir: nextDir, g: ng, f: ng + h });
      }
    }
  }

  let poly;
  if (foundKey !== null) {
    const mid = [];
    let k = foundKey;
    let curIx = tx;
    let curIy = ty;
    mid.push({ x: xs[curIx], y: ys[curIy] });
    while (prevMap.has(k)) {
      const p = prevMap.get(k);
      mid.push({ x: xs[p.ix], y: ys[p.iy] });
      k = p.key;
    }
    mid.reverse();
    poly = simplifyOrthogonalPolyline([
      { x: Math.round(ex.x), y: Math.round(ex.y) },
      ...mid,
      { x: Math.round(en.x), y: Math.round(en.y) },
    ]);
  } else {
    // Fallback via outer gutter
    const gx = Math.abs(ex.x - scopeBox.minX) <= Math.abs(ex.x - scopeBox.maxX) ? scopeBox.minX : scopeBox.maxX;
    poly = simplifyOrthogonalPolyline([
      { x: Math.round(ex.x), y: Math.round(ex.y) },
      pStart,
      { x: Math.round(gx), y: pStart.y },
      { x: Math.round(gx), y: pEnd.y },
      pEnd,
      { x: Math.round(en.x), y: Math.round(en.y) },
    ]);
  }

  return allocatePolylineTracks({
    poly,
    exitSide,
    entrySide,
    routeObstacles,
    horizontalChannels,
    verticalChannels,
    channelGap,
  });
}

function allocatePolylineTracks({
  poly,
  exitSide,
  entrySide,
  routeObstacles,
  horizontalChannels,
  verticalChannels,
  channelGap = 12,
}) {
  const pts = poly.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  const n = pts.length;

  const respectsPortDir = (idx, cand) => {
    if (idx === 1) {
      if (exitSide === 'bottom' && cand <= pts[0].y + 4) return false;
      if (exitSide === 'top' && cand >= pts[0].y - 4) return false;
      if (exitSide === 'right' && cand <= pts[0].x + 4) return false;
      if (exitSide === 'left' && cand >= pts[0].x - 4) return false;
    }
    if (idx === n - 3) {
      if (entrySide === 'bottom' && cand <= pts[n - 1].y + 4) return false;
      if (entrySide === 'top' && cand >= pts[n - 1].y - 4) return false;
      if (entrySide === 'right' && cand <= pts[n - 1].x + 4) return false;
      if (entrySide === 'left' && cand >= pts[n - 1].x - 4) return false;
    }
    return true;
  };

  // Shift every intermediate segment (1 .. n-3) off any colliding track while staying obstacle-free
  for (let i = 1; i <= n - 3; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const isHoriz = Math.abs(a.y - b.y) < 0.5;
    if (isHoriz) {
      const origY = a.y;
      const needsShift = channelCollides(horizontalChannels, origY, a.x, b.x, channelGap)
        || (i === 1 && channelCollides(verticalChannels, pts[0].x, pts[0].y, origY, channelGap))
        || (i === n - 3 && channelCollides(verticalChannels, pts[n - 1].x, origY, pts[n - 1].y, channelGap));
      if (needsShift) {
        const tryY = (candY) => {
          if (!respectsPortDir(i, candY)) return false;
          if (channelCollides(horizontalChannels, candY, a.x, b.x, channelGap)) return false;
          if (segmentHitsAnyBox(a.x, candY, b.x, candY, routeObstacles, 3)) return false;
          if (i > 1 && segmentHitsAnyBox(pts[i - 1].x, pts[i - 1].y, a.x, candY, routeObstacles, 3)) return false;
          if (i + 2 < n - 1 && segmentHitsAnyBox(b.x, candY, pts[i + 2].x, pts[i + 2].y, routeObstacles, 3)) return false;
          if (i === 1 && channelCollides(verticalChannels, pts[0].x, pts[0].y, candY, channelGap)) return false;
          if (i === n - 3 && channelCollides(verticalChannels, pts[n - 1].x, candY, pts[n - 1].y, channelGap)) return false;
          return true;
        };
        for (let step = 1; step <= 20; step++) {
          const plus = origY + step * channelGap;
          if (tryY(plus)) { a.y = plus; b.y = plus; break; }
          const minus = origY - step * channelGap;
          if (tryY(minus)) { a.y = minus; b.y = minus; break; }
        }
      }
    } else {
      const origX = a.x;
      const needsShift = channelCollides(verticalChannels, origX, a.y, b.y, channelGap)
        || (i === 1 && channelCollides(horizontalChannels, pts[0].y, pts[0].x, origX, channelGap))
        || (i === n - 3 && channelCollides(horizontalChannels, pts[n - 1].y, origX, pts[n - 1].x, channelGap));
      if (needsShift) {
        const tryX = (candX) => {
          if (!respectsPortDir(i, candX)) return false;
          if (channelCollides(verticalChannels, candX, a.y, b.y, channelGap)) return false;
          if (segmentHitsAnyBox(candX, a.y, candX, b.y, routeObstacles, 3)) return false;
          if (i > 1 && segmentHitsAnyBox(pts[i - 1].x, pts[i - 1].y, candX, a.y, routeObstacles, 3)) return false;
          if (i + 2 < n - 1 && segmentHitsAnyBox(candX, b.y, pts[i + 2].x, pts[i + 2].y, routeObstacles, 3)) return false;
          if (i === 1 && channelCollides(horizontalChannels, pts[0].y, pts[0].x, candX, channelGap)) return false;
          if (i === n - 3 && channelCollides(horizontalChannels, pts[n - 1].y, candX, pts[n - 1].x, channelGap)) return false;
          return true;
        };
        for (let step = 1; step <= 20; step++) {
          const plus = origX + step * channelGap;
          if (tryX(plus)) { a.x = plus; b.x = plus; break; }
          const minus = origX - step * channelGap;
          if (tryX(minus)) { a.x = minus; b.x = minus; break; }
        }
      }
    }
  }

  const finalPoly = simplifyOrthogonalPolyline(pts);
  for (let i = 0; i < finalPoly.length - 1; i++) {
    const a = finalPoly[i];
    const b = finalPoly[i + 1];
    if (Math.abs(a.y - b.y) < 0.5 && Math.abs(a.x - b.x) >= 2) {
      horizontalChannels.push({
        coord: Math.round(a.y),
        s1: Math.min(a.x, b.x),
        s2: Math.max(a.x, b.x),
      });
    } else if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) >= 2) {
      verticalChannels.push({
        coord: Math.round(a.x),
        s1: Math.min(a.y, b.y),
        s2: Math.max(a.y, b.y),
      });
    }
  }
  return finalPoly;
}

function buildArchitectureDiagramPage(graph) {
  const cells = [];
  let seq = 2;
  const nextId = (prefix) => `${prefix}_${seq++}`;
  const cellIdByIrId = new Map();
  const absBounds = new Map();
  const cellMeta = new Map();
  const obstacleBoxes = [];
  const sgBoxes = [];
  const topNodeBoxes = [];
  const nodesBySgCell = new Map();

  const MARGIN_X = 110;
  const LAYER_GAP_Y = 140;
  const LAYER_PAD_X = 44;
  const LAYER_PAD_TOP = 56;
  const LAYER_PAD_BOTTOM = 40;
  const SG_GAP_X = 84;
  const SG_GAP_Y = 80;
  const SG_PAD_X = 44;
  const SG_PAD_TOP = 54;
  const SG_PAD_BOTTOM = 40;
  const NODE_GAP_X = 64;
  const NODE_GAP_Y = 56;
  const MAX_ROW_WIDTH = 2800;

  // Header card
  const headerId = nextId('hdr');
  const headerLines = [
    `<div style="font-weight:700;font-size:15px;margin-bottom:4px;">${escapeHtml(graph.meta.title)} — PSIL 骨架全景图</div>`,
    graph.meta.purpose ? `<div style="color:#334155;margin-bottom:4px;">${escapeHtml(graph.meta.purpose)}</div>` : '',
    `<div style="color:#475569;font-size:11px;">布局: ${escapeHtml(graph.meta.layout)} · 模式: ${escapeHtml(graph.meta.mode)} · 粒度: ${escapeHtml(graph.meta.detail)}${graph.meta.edgeFilter && graph.meta.edgeFilter !== 'all' ? ` · 边过滤: ${escapeHtml(graph.meta.edgeFilter)}` : ''} · 规模: ${graph.stats.bundles} 包 / ${graph.stats.interfaces} 接口 / ${graph.stats.branches} 分支 / ${graph.stats.contracts} 数据契约</div>`,
    `<div style="color:#64748b;font-size:10px;margin-top:3px;">图例: 绿粗实线=运行时调用 · 紫实线=运行时能力注入 · 浅蓝虚线=静态契约依赖 · 灰实线=模块内调用/分支 · 灰虚线=阶段流转 · 红虚线=异常出口（点击容器左上角可折叠/展开）</div>`,
  ].filter(Boolean).join('');
  const headerBox = { x: MARGIN_X, y: 20, width: 1240, height: 112 };
  cells.push({
    id: headerId,
    value: headerLines,
    style: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=middle;spacing=12;fillColor=#f8fafc;strokeColor=#cbd5e1;fontColor=#0f172a;fontSize=11;',
    vertex: true,
    parent: '1',
    geo: headerBox,
  });
  obstacleBoxes.push(headerBox);

  const nodesBySubgraph = new Map();
  const topNodesByLayer = new Map();
  for (const n of graph.nodes) {
    if (n.subgraphId) {
      if (!nodesBySubgraph.has(n.subgraphId)) nodesBySubgraph.set(n.subgraphId, []);
      nodesBySubgraph.get(n.subgraphId).push(n);
    } else if (n.layerId) {
      if (!topNodesByLayer.has(n.layerId)) topNodesByLayer.set(n.layerId, []);
      topNodesByLayer.get(n.layerId).push(n);
    }
  }

  const subgraphsByLayer = new Map();
  for (const sg of graph.subgraphs) {
    if (!subgraphsByLayer.has(sg.layerId)) subgraphsByLayer.set(sg.layerId, []);
    subgraphsByLayer.get(sg.layerId).push(sg);
  }

  let cursorY = 160;

  for (let li = 0; li < graph.layers.length; li++) {
    const layer = graph.layers[li];
    const layerSgs = subgraphsByLayer.get(layer.id) || [];
    const layerNodes = topNodesByLayer.get(layer.id) || [];
    if (!layerSgs.length && !layerNodes.length) continue;

    const palette = LAYER_PALETTES[li % LAYER_PALETTES.length];
    const layerCellId = nextId('layer');
    cellIdByIrId.set(layer.id, layerCellId);

    // Pre-layout each subgraph in this layer
    const sgLayouts = [];
    for (const sg of layerSgs) {
      const sgNodes = nodesBySubgraph.get(sg.id) || [];
      const cols = sgNodes.length <= 2 ? Math.max(1, sgNodes.length) : sgNodes.length <= 6 ? 2 : 3;
      const measured = sgNodes.map((n) => ({ node: n, ...measureNodeSize(n) }));

      const colWidths = Array(cols).fill(0);
      const rowHeights = [];
      measured.forEach((m, idx) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        colWidths[c] = Math.max(colWidths[c], m.width);
        rowHeights[r] = Math.max(rowHeights[r] || 0, m.height);
      });

      const innerW = colWidths.reduce((a, b) => a + b, 0) + Math.max(0, cols - 1) * NODE_GAP_X;
      const innerH = rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rowHeights.length - 1) * NODE_GAP_Y;
      const sgW = Math.max(380, innerW + SG_PAD_X * 2);
      const sgH = Math.max(110, innerH + SG_PAD_TOP + SG_PAD_BOTTOM);

      const placedNodes = measured.map((m, idx) => {
        const c = idx % cols;
        const r = Math.floor(idx / cols);
        let nx = SG_PAD_X;
        for (let k = 0; k < c; k++) nx += colWidths[k] + NODE_GAP_X;
        let ny = SG_PAD_TOP;
        for (let k = 0; k < r; k++) ny += rowHeights[k] + NODE_GAP_Y;
        return { node: m.node, x: nx, y: ny, width: m.width, height: m.height };
      });

      sgLayouts.push({ sg, width: sgW, height: sgH, placedNodes });
    }

    // Place top-level nodes (overview/stubs) and subgraphs in wrapped rows inside the layer
    let rowX = LAYER_PAD_X;
    let rowY = LAYER_PAD_TOP;
    let rowMaxH = 0;
    let layerMaxRight = LAYER_PAD_X;

    const placedTopNodes = [];
    for (const n of layerNodes) {
      const sz = measureNodeSize(n);
      if (rowX > LAYER_PAD_X && rowX + sz.width > MAX_ROW_WIDTH) {
        rowX = LAYER_PAD_X;
        rowY += rowMaxH + SG_GAP_Y;
        rowMaxH = 0;
      }
      placedTopNodes.push({ node: n, x: rowX, y: rowY, width: sz.width, height: sz.height });
      rowX += sz.width + SG_GAP_X;
      rowMaxH = Math.max(rowMaxH, sz.height);
      layerMaxRight = Math.max(layerMaxRight, rowX - SG_GAP_X);
    }

    if (placedTopNodes.length && sgLayouts.length) {
      rowX = LAYER_PAD_X;
      rowY += rowMaxH + SG_GAP_Y;
      rowMaxH = 0;
    }

    const placedSgs = [];
    for (const sgl of sgLayouts) {
      if (rowX > LAYER_PAD_X && rowX + sgl.width > MAX_ROW_WIDTH) {
        rowX = LAYER_PAD_X;
        rowY += rowMaxH + SG_GAP_Y;
        rowMaxH = 0;
      }
      placedSgs.push({ ...sgl, x: rowX, y: rowY });
      rowX += sgl.width + SG_GAP_X;
      rowMaxH = Math.max(rowMaxH, sgl.height);
      layerMaxRight = Math.max(layerMaxRight, rowX - SG_GAP_X);
    }

    const layerW = Math.max(600, layerMaxRight + LAYER_PAD_X);
    const layerH = Math.max(140, rowY + rowMaxH + LAYER_PAD_BOTTOM);
    const layerTitle = layer.subtitle ? `${layer.title} — ${layer.subtitle}` : layer.title;

    cells.push({
      id: layerCellId,
      value: `<b>${escapeHtml(layerTitle)}</b>`,
      style: `swimlane;horizontal=1;startSize=36;collapsible=1;html=1;whiteSpace=wrap;rounded=1;fillColor=${palette.headerFill};swimlaneFillColor=${palette.fill};strokeColor=${palette.stroke};fontColor=${palette.font};fontSize=13;fontStyle=1;`,
      vertex: true,
      parent: '1',
      geo: { x: MARGIN_X, y: cursorY, width: layerW, height: layerH },
    });
    absBounds.set(layerCellId, { x: MARGIN_X, y: cursorY, width: layerW, height: layerH });
    cellMeta.set(layerCellId, { kind: 'layer', layerCellId });
    obstacleBoxes.push({ x: MARGIN_X, y: cursorY, width: layerW, height: 36 });

    for (const tn of placedTopNodes) {
      const nid = nextId('node');
      cellIdByIrId.set(tn.node.id, nid);
      cells.push({
        id: nid,
        value: nodeHtmlValue(tn.node),
        style: NODE_STYLES[tn.node.styleClass] || NODE_STYLES.protoNode,
        vertex: true,
        parent: layerCellId,
        geo: { x: tn.x, y: tn.y, width: tn.width, height: tn.height },
      });
      const tnBox = { x: MARGIN_X + tn.x, y: cursorY + tn.y, width: tn.width, height: tn.height };
      absBounds.set(nid, tnBox);
      cellMeta.set(nid, { kind: 'top-node', layerCellId, sgCellId: null });
      topNodeBoxes.push({ id: nid, box: tnBox });
      obstacleBoxes.push(tnBox);
    }

    for (const psg of placedSgs) {
      const sgCellId = nextId('sg');
      cellIdByIrId.set(psg.sg.id, sgCellId);
      const sgTitle = [psg.sg.title, psg.sg.subtitle, psg.sg.statsText ? `(${psg.sg.statsText})` : null]
        .filter(Boolean)
        .join(' · ');
      cells.push({
        id: sgCellId,
        value: `<b>${escapeHtml(sgTitle)}</b>`,
        style: `swimlane;horizontal=1;startSize=34;collapsible=1;html=1;whiteSpace=wrap;rounded=1;fillColor=#ffffff;swimlaneFillColor=#ffffff;strokeColor=${palette.stroke};fontColor=#0f172a;fontSize=12;`,
        vertex: true,
        parent: layerCellId,
        geo: { x: psg.x, y: psg.y, width: psg.width, height: psg.height },
      });
      const sgAbsX = MARGIN_X + psg.x;
      const sgAbsY = cursorY + psg.y;
      const sgBox = { x: sgAbsX, y: sgAbsY, width: psg.width, height: psg.height };
      absBounds.set(sgCellId, sgBox);
      cellMeta.set(sgCellId, { kind: 'subgraph', layerCellId, sgCellId });
      sgBoxes.push({ id: sgCellId, box: sgBox });
      nodesBySgCell.set(sgCellId, []);
      obstacleBoxes.push({ x: sgAbsX, y: sgAbsY, width: psg.width, height: 34 });

      for (const pn of psg.placedNodes) {
        const nid = nextId('node');
        cellIdByIrId.set(pn.node.id, nid);
        cells.push({
          id: nid,
          value: nodeHtmlValue(pn.node),
          style: NODE_STYLES[pn.node.styleClass] || NODE_STYLES.protoNode,
          vertex: true,
          parent: sgCellId,
          geo: { x: pn.x, y: pn.y, width: pn.width, height: pn.height },
        });
        const pnBox = { x: sgAbsX + pn.x, y: sgAbsY + pn.y, width: pn.width, height: pn.height };
        absBounds.set(nid, pnBox);
        cellMeta.set(nid, { kind: 'node', layerCellId, sgCellId });
        nodesBySgCell.get(sgCellId).push({ id: nid, box: pnBox });
        obstacleBoxes.push(pnBox);
      }
    }

    cursorY += layerH + LAYER_GAP_Y;
  }

  let canvasMaxRight = headerBox.x + headerBox.width;
  let canvasMaxBottom = Math.max(headerBox.y + headerBox.height, cursorY - LAYER_GAP_Y);
  for (const box of absBounds.values()) {
    canvasMaxRight = Math.max(canvasMaxRight, box.x + box.width);
    canvasMaxBottom = Math.max(canvasMaxBottom, box.y + box.height);
  }

  // Emit all edges with unified per-side port pools, obstacle-aware corridor A* routing,
  // and full-segment track reservation to eliminate overlapping lines and block crossings.
  const resolvedEdges = [];
  for (const e of graph.edges) {
    const src = cellIdByIrId.get(e.from);
    const tgt = cellIdByIrId.get(e.to);
    if (!src || !tgt) continue;
    const sBox = absBounds.get(src);
    const tBox = absBounds.get(tgt);
    const sMeta = cellMeta.get(src) || null;
    const tMeta = cellMeta.get(tgt) || null;
    const sameSg = Boolean(sMeta?.sgCellId && tMeta?.sgCellId && sMeta.sgCellId === tMeta.sgCellId && sMeta.kind === 'node' && tMeta.kind === 'node');

    let exitSide = 'bottom';
    let entrySide = 'top';
    if (sBox && tBox) {
      if (tBox.y >= sBox.y + sBox.height - 10) {
        exitSide = 'bottom';
        entrySide = 'top';
      } else if (sBox.y >= tBox.y + tBox.height - 10) {
        exitSide = 'top';
        entrySide = 'bottom';
      } else if (tBox.x >= sBox.x + sBox.width - 10) {
        exitSide = 'right';
        entrySide = 'left';
      } else {
        exitSide = 'left';
        entrySide = 'right';
      }
    }
    const dist = (sBox && tBox)
      ? Math.abs((sBox.x + sBox.width / 2) - (tBox.x + tBox.width / 2))
        + Math.abs((sBox.y + sBox.height / 2) - (tBox.y + tBox.height / 2))
      : 0;
    resolvedEdges.push({ edge: e, src, tgt, sBox, tBox, sMeta, tMeta, sameSg, exitSide, entrySide, dist });
  }

  // Unified port pool per (cellId, side) so exits and entries on the same side never collide
  const sideBuckets = new Map();
  const pushSidePort = (cellId, side, entry) => {
    const key = `${cellId}|${side}`;
    if (!sideBuckets.has(key)) sideBuckets.set(key, []);
    sideBuckets.get(key).push(entry);
  };
  for (const item of resolvedEdges) {
    pushSidePort(item.src, item.exitSide, { item, role: 'exit', otherBox: item.tBox });
    pushSidePort(item.tgt, item.entrySide, { item, role: 'entry', otherBox: item.sBox });
  }

  const centerOf = (box) => (box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: 0, y: 0 });
  const distributePort = (index, total) => (total <= 1 ? 0.5 : Number((0.12 + (0.76 * index) / (total - 1)).toFixed(3)));

  for (const [key, list] of sideBuckets.entries()) {
    const side = key.split('|')[1];
    list.sort((a, b) => {
      const ca = centerOf(a.otherBox);
      const cb = centerOf(b.otherBox);
      const diff = (side === 'top' || side === 'bottom') ? (ca.x - cb.x) : (ca.y - cb.y);
      if (Math.abs(diff) > 1) return diff;
      return a.role === b.role ? 0 : (a.role === 'exit' ? -1 : 1);
    });
    list.forEach((slot, idx) => {
      const ratio = distributePort(idx, list.length);
      if (slot.role === 'exit') slot.item.exitRatio = ratio;
      else slot.item.entryRatio = ratio;
    });
  }

  // Route shorter / intra-subgraph edges before longer / cross-layer edges
  resolvedEdges.sort((a, b) => {
    if (a.sameSg !== b.sameSg) return a.sameSg ? -1 : 1;
    return a.dist - b.dist;
  });

  const portCoords = (box, side, ratio) => {
    if (side === 'top') return { rx: ratio, ry: 0, x: box.x + box.width * ratio, y: box.y };
    if (side === 'bottom') return { rx: ratio, ry: 1, x: box.x + box.width * ratio, y: box.y + box.height };
    if (side === 'left') return { rx: 0, ry: ratio, x: box.x, y: box.y + box.height * ratio };
    return { rx: 1, ry: ratio, x: box.x + box.width, y: box.y + box.height * ratio };
  };

  const horizontalChannels = [];
  const verticalChannels = [];
  const placedLabelBoxes = [];
  const CHANNEL_GAP = 10;

  for (const item of resolvedEdges) {
    let routingStyle = '';
    let points = [];
    let labelPos = null;
    if (item.sBox && item.tBox) {
      const ex = portCoords(item.sBox, item.exitSide, item.exitRatio ?? 0.5);
      const en = portCoords(item.tBox, item.entrySide, item.entryRatio ?? 0.5);
      routingStyle = `exitX=${ex.rx};exitY=${ex.ry};exitDx=0;exitDy=0;entryX=${en.rx};entryY=${en.ry};entryDx=0;entryDy=0;`;

      let obstacles;
      let scopeBox;
      if (item.sameSg) {
        const sgBox = absBounds.get(item.sMeta.sgCellId);
        obstacles = (nodesBySgCell.get(item.sMeta.sgCellId) || [])
          .filter((n) => n.id !== item.src && n.id !== item.tgt)
          .map((n) => n.box);
        scopeBox = {
          minX: Math.round(sgBox.x + 14),
          maxX: Math.round(sgBox.x + sgBox.width - 14),
          minY: Math.round(sgBox.y + 42),
          maxY: Math.round(sgBox.y + sgBox.height - 14),
        };
      } else {
        obstacles = [
          headerBox,
          ...sgBoxes.filter((s) => s.id !== item.src && s.id !== item.tgt && s.id !== item.sMeta?.sgCellId && s.id !== item.tMeta?.sgCellId).map((s) => s.box),
          ...topNodeBoxes.filter((t) => t.id !== item.src && t.id !== item.tgt).map((t) => t.box),
        ];
        scopeBox = {
          minX: 28,
          maxX: Math.round(canvasMaxRight + 70),
          minY: 146,
          maxY: Math.round(canvasMaxBottom + 60),
        };
      }

      const fullPoly = routeOrthogonalEdge({
        ex,
        en,
        exitSide: item.exitSide,
        entrySide: item.entrySide,
        sBox: item.sBox,
        tBox: item.tBox,
        obstacles,
        scopeBox,
        horizontalChannels,
        verticalChannels,
        channelGap: CHANNEL_GAP,
      });

      points = fullPoly.slice(1, -1);

      if (item.edge.label) {
        const labelSize = measureEdgeLabelSize(item.edge.label, item.edge);
        labelPos = placeEdgeLabel(fullPoly, labelSize, obstacleBoxes, placedLabelBoxes);
      }
    }

    cells.push({
      id: nextId('edge'),
      value: formatEdgeHtmlLabel(item.edge.label, item.edge),
      style: edgeStyleFor(item.edge, routingStyle),
      edge: true,
      parent: '1',
      source: item.src,
      target: item.tgt,
      points,
      labelPos,
    });
  }

  return { id: 'arch_diagram', name: '骨架全景图', cells };
}

function buildContractsDiagramPage(graph) {
  const cells = [];
  let seq = 2;
  const nextId = (prefix) => `${prefix}_${seq++}`;
  const MARGIN_X = 40;
  let cursorY = 30;
  const CARD_W = 400;
  const CARD_GAP_X = 24;
  const CARD_GAP_Y = 20;
  const PAD_X = 24;
  const PAD_TOP = 46;
  const PAD_BOTTOM = 24;

  const renderSection = (title, cards, palette) => {
    if (!cards.length) return;
    const cols = Math.min(4, Math.max(1, cards.length));
    const measured = cards.map((card) => {
      const linesCount = card.lines.reduce((acc, l) => acc + estimateLines(l, 50), 0) + estimateLines(card.title, 42);
      return { card, width: CARD_W, height: Math.max(80, 32 + linesCount * 18) };
    });

    const rowHeights = [];
    measured.forEach((m, idx) => {
      const r = Math.floor(idx / cols);
      rowHeights[r] = Math.max(rowHeights[r] || 0, m.height);
    });

    const secW = PAD_X * 2 + cols * CARD_W + Math.max(0, cols - 1) * CARD_GAP_X;
    const secH = PAD_TOP + PAD_BOTTOM + rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rowHeights.length - 1) * CARD_GAP_Y;
    const secId = nextId('csec');

    cells.push({
      id: secId,
      value: `<b>${escapeHtml(title)}</b>`,
      style: `swimlane;horizontal=1;startSize=34;collapsible=1;html=1;whiteSpace=wrap;rounded=1;fillColor=${palette.headerFill};swimlaneFillColor=${palette.fill};strokeColor=${palette.stroke};fontColor=${palette.font};fontSize=12;`,
      vertex: true,
      parent: '1',
      geo: { x: MARGIN_X, y: cursorY, width: secW, height: secH },
    });

    measured.forEach((m, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const x = PAD_X + c * (CARD_W + CARD_GAP_X);
      let y = PAD_TOP;
      for (let k = 0; k < r; k++) y += rowHeights[k] + CARD_GAP_Y;
      const html = [
        `<div style="font-weight:700;font-size:12px;margin-bottom:4px;">${escapeHtml(m.card.title)}</div>`,
        ...m.card.lines.map((l) => `<div style="margin-top:2px;font-size:11px;">${escapeHtml(l)}</div>`),
      ].join('');
      cells.push({
        id: nextId('ccard'),
        value: html,
        style: 'rounded=1;whiteSpace=wrap;html=1;align=left;verticalAlign=top;spacing=8;fillColor=#ffffff;strokeColor=#cbd5e1;fontColor=#0f172a;fontSize=11;',
        vertex: true,
        parent: secId,
        geo: { x, y, width: m.width, height: m.height },
      });
    });

    cursorY += secH + 40;
  };

  if (graph.sharedContracts.length) {
    const sharedCards = graph.sharedContracts.map((c) => ({
      title: `${c.humanName}`,
      lines: [
        `协议 ID: ${c.id}`,
        `提供方: ${c.provider}`,
        c.explain ? `说明: ${c.explain}` : null,
        c.consumers?.length ? `消费方 (${c.consumers.length}): ${c.consumers.join(', ')}` : null,
      ].filter(Boolean),
    }));
    renderSection(`跨模块共享契约 (${sharedCards.length})`, sharedCards, LAYER_PALETTES[0]);
  }

  for (let i = 0; i < graph.contractCatalog.length; i++) {
    const group = graph.contractCatalog[i];
    const cards = group.contracts.map((c) => {
      const verSuffix = c.version && !/\bv\d+\b/i.test(c.name) ? ` (v${c.version})` : '';
      const fieldsLine = c.fields.length
        ? `字段: ${c.fields.map((f) => (f.type ? `${f.name}: ${f.type}` : f.name)).join(', ')}`
        : null;
      const stateLines = c.states.map((s) => {
        const entries = Object.entries(s.meaning || {});
        if (entries.length) {
          return `状态 ${s.member}: ` + entries.map(([k, v]) => `${k}(${v})`).join('；');
        }
        return `状态 ${s.member} ∈ {${s.domain.join(', ')}}`;
      });
      return {
        title: `${c.name}${verSuffix}`,
        lines: [
          c.explain || '—',
          fieldsLine,
          ...stateLines,
        ].filter(Boolean),
      };
    });
    renderSection(`${group.bundleName} — 核心数据结构 (${cards.length})`, cards, LAYER_PALETTES[(i + 1) % LAYER_PALETTES.length]);
  }

  return { id: 'contracts_diagram', name: '核心数据结构与契约', cells };
}

function serializeCell(cell) {
  if (cell.edge) {
    const relXAttr = cell.labelPos && cell.labelPos.relX !== 0 ? ` x="${cell.labelPos.relX}"` : '';
    const hasOffset = cell.labelPos && (cell.labelPos.dx !== 0 || cell.labelPos.dy !== 0);
    const hasPoints = Boolean(cell.points?.length);
    if (hasPoints || hasOffset) {
      const inner = [];
      if (hasPoints) {
        inner.push('            <Array as="points">');
        for (const p of cell.points) inner.push(`              <mxPoint x="${Math.round(p.x)}" y="${Math.round(p.y)}" />`);
        inner.push('            </Array>');
      }
      if (hasOffset) {
        inner.push(`            <mxPoint x="${Math.round(cell.labelPos.dx)}" y="${Math.round(cell.labelPos.dy)}" as="offset" />`);
      }
      return [
        `        <mxCell id="${escapeXmlAttr(cell.id)}" value="${escapeXmlAttr(cell.value)}" style="${escapeXmlAttr(cell.style)}" edge="1" parent="${escapeXmlAttr(cell.parent)}" source="${escapeXmlAttr(cell.source)}" target="${escapeXmlAttr(cell.target)}">`,
        `          <mxGeometry${relXAttr} relative="1" as="geometry">`,
        ...inner,
        '          </mxGeometry>',
        '        </mxCell>',
      ].join('\n');
    }
    return [
      `        <mxCell id="${escapeXmlAttr(cell.id)}" value="${escapeXmlAttr(cell.value)}" style="${escapeXmlAttr(cell.style)}" edge="1" parent="${escapeXmlAttr(cell.parent)}" source="${escapeXmlAttr(cell.source)}" target="${escapeXmlAttr(cell.target)}">`,
      `          <mxGeometry${relXAttr} relative="1" as="geometry" />`,
      '        </mxCell>',
    ].join('\n');
  }
  const { x, y, width, height } = cell.geo;
  return [
    `        <mxCell id="${escapeXmlAttr(cell.id)}" value="${escapeXmlAttr(cell.value)}" style="${escapeXmlAttr(cell.style)}" vertex="1" parent="${escapeXmlAttr(cell.parent)}">`,
    `          <mxGeometry x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(width)}" height="${Math.round(height)}" as="geometry" />`,
    '        </mxCell>',
  ].join('\n');
}

function serializeDiagram(page) {
  return [
    `  <diagram id="${escapeXmlAttr(page.id)}" name="${escapeXmlAttr(page.name)}">`,
    '    <mxGraphModel dx="1422" dy="794" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="0" pageScale="1" pageWidth="1600" pageHeight="1200" math="0" shadow="0">',
    '      <root>',
    '        <mxCell id="0" />',
    '        <mxCell id="1" parent="0" />',
    ...page.cells.map(serializeCell),
    '      </root>',
    '    </mxGraphModel>',
    '  </diagram>',
  ].join('\n');
}

export function validateDrawioXml(xml) {
  const str = String(xml || '');
  const hasRoot = str.includes('<mxfile') && str.includes('</mxfile>');
  const openDiagrams = (str.match(/<diagram\b/g) || []).length;
  const closeDiagrams = (str.match(/<\/diagram>/g) || []).length;
  const openCells = (str.match(/<mxCell\b/g) || []).length;
  const selfCloseCells = (str.match(/<mxCell\b[^>]*\/>/g) || []).length;
  const closeCells = (str.match(/<\/mxCell>/g) || []).length;
  const cellsBalanced = openCells === selfCloseCells + closeCells;

  // Check duplicate IDs per diagram
  const duplicateIds = [];
  const diagramBlocks = str.split('<diagram ').slice(1);
  for (const block of diagramBlocks) {
    const seen = new Set();
    const idMatches = block.matchAll(/<mxCell\b[^>]*\bid="([^"]+)"/g);
    for (const m of idMatches) {
      if (seen.has(m[1])) duplicateIds.push(m[1]);
      seen.add(m[1]);
    }
  }

  return {
    valid: hasRoot && openDiagrams > 0 && openDiagrams === closeDiagrams && cellsBalanced && duplicateIds.length === 0,
    diagrams: openDiagrams,
    cells: openCells,
    duplicateIds,
    bytes: Buffer.byteLength(str, 'utf8'),
  };
}

/**
 * Emit Draw.io (.drawio) mxGraph XML from a Diagram Graph IR.
 */
export function emitDrawio(graph, options = {}) {
  const includeContracts = options.includeContracts !== false;
  const pages = [buildArchitectureDiagramPage(graph)];
  if (includeContracts && (graph.sharedContracts.length || graph.contractCatalog.length)) {
    pages.push(buildContractsDiagramPage(graph));
  }
  const modified = graph.meta?.generatedAt || new Date().toISOString();
  const xml = [
    `<mxfile host="psil-compiler" modified="${escapeXmlAttr(modified)}" agent="PSIL v0.5" version="24.0.0" type="device">`,
    ...pages.map(serializeDiagram),
    '</mxfile>',
    '',
  ].join('\n');

  const xmlCheck = validateDrawioXml(xml);
  const warnings = [...(graph.warnings || [])];
  if (!xmlCheck.valid) {
    warnings.push(`Draw.io XML self-check failed: diagrams=${xmlCheck.diagrams}, cells=${xmlCheck.cells}, duplicateIds=${xmlCheck.duplicateIds.join(',')}`);
  }
  return { xml, pages: pages.length, xmlCheck, warnings };
}

/**
 * End-to-end 3-stage Draw.io export pipeline:
 * 1. resolveBundleGraph (single / recursive + depth)
 * 2. buildDiagramGraph (IR + topological deps-top/ui-top + human semantics)
 * 3. emitDrawio (uncompressed mxGraph XML with collapsible containers & contracts tab)
 */
export function exportDrawio({
  bundlePath,
  mode = 'auto',
  depth = -1,
  detail = 'detailed',
  layout = 'deps-top',
  edgeFilter = 'all',
  feature = null,
  includeContracts = true,
  outPath = null,
} = {}) {
  const context = resolveBundleGraph({ bundlePath, mode, depth });
  const graph = buildDiagramGraph(context, { detail, layout, edgeFilter, feature, includeContracts });
  const emitted = emitDrawio(graph, { includeContracts });

  let writtenPath = null;
  let bytes = Buffer.byteLength(emitted.xml, 'utf8');
  if (outPath) {
    writtenPath = path.resolve(String(outPath));
    fs.mkdirSync(path.dirname(writtenPath), { recursive: true });
    fs.writeFileSync(writtenPath, emitted.xml, 'utf8');
    bytes = fs.statSync(writtenPath).size;
  }

  return {
    meta: graph.meta,
    stats: {
      ...graph.stats,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      subgraphs: graph.subgraphs.length,
      pages: emitted.pages,
      bytes,
    },
    xmlCheck: emitted.xmlCheck,
    warnings: emitted.warnings,
    ...(writtenPath ? { outPath: writtenPath } : { content: emitted.xml }),
  };
}