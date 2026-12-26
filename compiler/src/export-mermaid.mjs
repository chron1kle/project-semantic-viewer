// Mermaid Emitter & Markdown Document Exporter for PSIL Diagram Graph IR.
// Guarantees Mermaid syntax safety, top-down dependency readability, and structured data-model appendices.
import fs from 'node:fs';
import path from 'node:path';
import { resolveBundleGraph } from './hierarchy.mjs';
import { buildDiagramGraph } from './diagram-graph.mjs';

function safeId(raw) {
  const cleaned = String(raw || 'node')
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return /^[A-Za-z]/.test(cleaned) ? cleaned : `n_${cleaned || 'x'}`;
}

function escapeLabel(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, "'")
    .replace(/`/g, "'")
    .replace(/\|/g, '/')
    .replace(/\r?\n/g, ' ');
}

function escapeEdgeLabel(text) {
  return escapeLabel(text).replace(/\[/g, '(').replace(/\]/g, ')').replace(/\{/g, '(').replace(/\}/g, ')');
}

function formatNodeShape(mid, node) {
  const titleHtml = `<b>${escapeLabel(node.title)}</b>`;
  const subHtml = node.subtitle ? `<br/><i>${escapeLabel(node.subtitle)}</i>` : '';
  const bodyHtml = (node.lines || [])
    .filter(Boolean)
    .map((l) => `<br/>${escapeLabel(l)}`)
    .join('');
  const label = `"${titleHtml}${subHtml}${bodyHtml}"`;
  const cls = node.styleClass ? `:::${node.styleClass}` : '';

  if (node.kind === 'decision') return `${mid}{${label}}${cls}`;
  if (node.kind === 'fail-collector') return `${mid}{{${label}}}${cls}`;
  if (node.kind === 'outcome') return `${mid}([${label}])${cls}`;
  return `${mid}[${label}]${cls}`;
}

function formatEdgeArrow(edge) {
  const label = edge.label ? `|"${escapeEdgeLabel(edge.label)}"|` : '';
  if (edge.reverseArrow) {
    if (edge.style === 'thick') return `<==>${label}`;
    if (edge.style === 'dashed') return `<-.->${label}`;
    return `<-->${label}`;
  }
  if (edge.style === 'thick') return `==>${label}`;
  if (edge.style === 'dashed') return `-.->${label}`;
  return `-->${label}`;
}

export function validateMermaidSyntax(mermaidCode) {
  const lines = String(mermaidCode || '').split('\n');
  let subgraphCount = 0;
  let endCount = 0;
  const oddQuoteLines = [];
  const invalidArrowLines = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('%%')) continue;
    if (/^subgraph\s+/.test(trimmed)) subgraphCount++;
    else if (trimmed === 'end') endCount++;
    const quoteCount = (trimmed.match(/"/g) || []).length;
    if (quoteCount % 2 !== 0) oddQuoteLines.push(i + 1);
    if (/(?:<-\.-|<--|<==)\s*\||\|(?:-|==)\s/.test(trimmed)) invalidArrowLines.push(i + 1);
  }
  return {
    valid: subgraphCount === endCount && oddQuoteLines.length === 0 && invalidArrowLines.length === 0,
    subgraphCount,
    endCount,
    oddQuoteLines,
    invalidArrowLines,
    lineCount: lines.length,
    charCount: mermaidCode.length,
  };
}

/**
 * Emit Mermaid flowchart syntax from a Diagram Graph IR.
 */
export function emitMermaid(graph, options = {}) {
  const direction = options.direction === 'LR' ? 'LR' : 'TB';
  const idMap = new Map();
  const usedIds = new Set();
  const allocId = (prefix, raw) => {
    if (idMap.has(raw)) return idMap.get(raw);
    let candidate = safeId(`${prefix}_${raw}`);
    let suffix = 2;
    while (usedIds.has(candidate)) {
      candidate = `${safeId(`${prefix}_${raw}`)}_${suffix++}`;
    }
    usedIds.add(candidate);
    idMap.set(raw, candidate);
    return candidate;
  };

  for (const sg of graph.subgraphs) allocId('SG', sg.id);
  for (const n of graph.nodes) allocId('N', n.id);
  for (const l of graph.layers) allocId('L', l.id);

  const lines = [
    `flowchart ${direction}`,
    '  %% Styling',
    '  classDef protoNode fill:#eef4ff,stroke:#3b6fd8,stroke-width:1.5px,color:#102a5c;',
    '  classDef hostNode fill:#fff6e6,stroke:#d97706,stroke-width:1.5px,color:#5c3304;',
    '  classDef runtimeNode fill:#ecfdf5,stroke:#059669,stroke-width:1.5px,color:#064e3b;',
    '  classDef uiNode fill:#f0f9ff,stroke:#0284c7,stroke-width:1.5px,color:#0c4a6e;',
    '  classDef branchNode fill:#fffbeb,stroke:#b45309,stroke-dasharray: 4 2,color:#78350f;',
    '  classDef failNode fill:#fef2f2,stroke:#dc2626,stroke-width:1.2px,color:#7f1d1d;',
    '  classDef declNode fill:#f3f4f6,stroke:#6b7280,stroke-dasharray: 3 3,color:#374151;',
    '',
  ];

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

  const multiLayer = graph.layers.length > 1;

  for (const layer of graph.layers) {
    const layerSgs = subgraphsByLayer.get(layer.id) || [];
    const layerNodes = topNodesByLayer.get(layer.id) || [];
    if (!layerSgs.length && !layerNodes.length) continue;

    const indent = multiLayer ? '    ' : '  ';
    if (multiLayer) {
      const lid = allocId('L', layer.id);
      const lTitle = layer.subtitle ? `${layer.title} — ${layer.subtitle}` : layer.title;
      lines.push(`  subgraph ${lid}["${escapeLabel(lTitle)}"]`);
      lines.push(`    direction ${direction}`);
    }

    for (const n of layerNodes) {
      lines.push(`${indent}${formatNodeShape(allocId('N', n.id), n)}`);
    }

    for (const sg of layerSgs) {
      const sgId = allocId('SG', sg.id);
      const sgLabel = [sg.title, sg.subtitle, sg.statsText ? `(${sg.statsText})` : null].filter(Boolean).join(' · ');
      lines.push(`${indent}subgraph ${sgId}["${escapeLabel(sgLabel)}"]`);
      lines.push(`${indent}  direction ${direction}`);
      for (const n of nodesBySubgraph.get(sg.id) || []) {
        lines.push(`${indent}  ${formatNodeShape(allocId('N', n.id), n)}`);
      }
      lines.push(`${indent}end`);
    }

    if (multiLayer) lines.push('  end');
    lines.push('');
  }

  const intraEdges = graph.edges.filter((e) => !['contract-dependency', 'runtime-call', 'runtime-di'].includes(e.kind));
  const runtimeCallEdges = graph.edges.filter((e) => e.kind === 'runtime-call');
  const crossEdges = graph.edges.filter((e) => e.kind === 'contract-dependency');
  const diEdges = graph.edges.filter((e) => e.kind === 'runtime-di');

  const emitEdgeList = (comment, list) => {
    if (!list.length) return;
    lines.push(`  %% ===== ${comment} =====`);
    for (const e of list) {
      const from = idMap.get(e.from);
      const to = idMap.get(e.to);
      if (!from || !to) continue;
      lines.push(`  ${from} ${formatEdgeArrow(e)} ${to}`);
    }
    lines.push('');
  };

  emitEdgeList('模块内调用、分支与阶段流转', intraEdges);
  emitEdgeList('运行时跨模块调用', runtimeCallEdges);
  emitEdgeList('运行时能力注入接线', diEdges);
  emitEdgeList('跨模块静态契约依赖', crossEdges);

  const code = lines.join('\n').trimEnd() + '\n';
  const syntaxCheck = validateMermaidSyntax(code);
  const warnings = [...graph.warnings];
  if (!syntaxCheck.valid) {
    warnings.push(`Mermaid syntax self-check failed: subgraphs=${syntaxCheck.subgraphCount}, ends=${syntaxCheck.endCount}, oddQuoteLines=${syntaxCheck.oddQuoteLines.join(',')}`);
  }
  if (graph.nodes.length > 150 || code.length > 60000) {
    warnings.push(`图表体积较大（${graph.nodes.length} 节点 / ${code.length} 字符），部分 Markdown 预览器可能缩放困难；建议按需使用 --detail overview 或 --mode single / --feature <id> 分层查看。`);
  }

  return { mermaid: code, syntaxCheck, warnings };
}

function renderMarkdownDocument(graph, mermaidCode) {
  const { meta, stats, bundlesSummary, sharedContracts, contractCatalog } = graph;
  const out = [];
  out.push(`# ${meta.title} — PSIL 骨架可视化图谱`);
  out.push('');
  if (meta.purpose) {
    out.push(`> **项目定位**: ${meta.purpose}`);
  }
  out.push(`> **导出模式**: \`mode=${meta.mode}\` · \`depth=${meta.depth}\` · \`detail=${meta.detail}\` · \`layout=${meta.layout}\`${meta.edgeFilter && meta.edgeFilter !== 'all' ? ` · \`edgeFilter=${meta.edgeFilter}\`` : ''}${meta.featureFilter ? ` · \`feature=${meta.featureFilter}\`` : ''}`);
  out.push(`> **覆盖规模**: **${stats.bundles} 个代码包**${stats.stubs ? ` + ${stats.stubs} 个未展开上游包` : ''} · **${stats.interfaces} 个骨架接口** · **${stats.branches} 条业务分支** · **${stats.contracts} 个数据契约**`);
  out.push('');
  out.push('## 图例说明');
  out.push('');
  out.push(`- **布局方向（\`${meta.layout}\`）**：${meta.layout === 'deps-top' ? '上游基础依赖位于最上方，依次向下展开至宿主、执行引擎与消费端。' : '顶层应用/消费端位于最上方，向下指向底层依赖。'}`);
  out.push('- **节点内容**：加粗符号名、中文功能说明（`explain`）、入参/产出契约、业务分支判断摘要（`◇`）及异常出口（`异常:`）。');
  out.push('- **连线语义**：`==>` 运行时跨模块调用（L2 实现方）；`-->` 模块内调用、分支走向或运行时能力注入；`-.->` 跨模块静态契约依赖（L0 协议）、阶段流转、可选软依赖与异常汇聚。');
  out.push('');
  out.push('## 骨架全景 Mermaid 图');
  out.push('');
  out.push('```mermaid');
  out.push(mermaidCode.trimEnd());
  out.push('```');
  out.push('');

  const escMdCell = (text) => String(text ?? '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

  if (bundlesSummary.length > 1) {
    out.push('## 子包职责与规模一览');
    out.push('');
    out.push('| 包 ID | 职责定位 | 接口数 | 分支数 | 数据契约 | 对外暴露契约 |');
    out.push('| :--- | :--- | ---: | ---: | ---: | :--- |');
    for (const b of bundlesSummary) {
      out.push(`| \`${b.id}\` | ${escMdCell(b.role)} | ${b.interfaces} | ${b.branches} | ${b.contracts} | ${b.exposes.length ? escMdCell(b.exposes.join('、')) : '—'} |`);
    }
    out.push('');
  }

  if (sharedContracts.length) {
    out.push('## 跨模块共享契约速查');
    out.push('');
    out.push('| 契约名称 | 协议 ID | 提供方 | 业务说明 |');
    out.push('| :--- | :--- | :--- | :--- |');
    for (const c of sharedContracts) {
      out.push(`| **${escMdCell(c.humanName)}** | \`${c.id}\` | \`${c.provider}\` | ${escMdCell(c.explain || '—')} |`);
    }
    out.push('');
  }

  if (contractCatalog.length) {
    out.push('## 核心数据结构与状态枚举说明');
    out.push('');
    for (const group of contractCatalog) {
      if (contractCatalog.length > 1) {
        out.push(`### ${group.bundleName}`);
        out.push('');
      }
      out.push('| 数据结构 | 业务说明 | 关键字段 | 状态域与业务含义 |');
      out.push('| :--- | :--- | :--- | :--- |');
      for (const c of group.contracts) {
        const fieldsText = c.fields.length
          ? c.fields.slice(0, 6).map((f) => `\`${f.name}\`${f.type ? `: ${f.type}` : ''}`).join(', ') + (c.fields.length > 6 ? ' …' : '')
          : '—';
        const statesText = c.states.length
          ? c.states.map((s) => {
              const entries = Object.entries(s.meaning || {});
              if (entries.length) {
                return `**${s.member}**: ` + entries.slice(0, 5).map(([k, v]) => `\`${k}\`(${v})`).join('；') + (entries.length > 5 ? ` 等 ${entries.length} 态` : '');
              }
              return `**${s.member}** ∈ {${s.domain.join(', ')}}`;
            }).join('<br/>')
          : '—';
        const verSuffix = c.version && !/\bv\d+\b/i.test(c.name) ? ` (v${c.version})` : '';
        out.push(`| **${escMdCell(c.name)}**${verSuffix} | ${escMdCell(c.explain || '—')} | ${escMdCell(fieldsText)} | ${escMdCell(statesText)} |`);
      }
      out.push('');
    }
  }

  return out.join('\n');
}

/**
 * End-to-end 3-stage Mermaid export pipeline:
 * 1. resolveBundleGraph (single / recursive + depth)
 * 2. buildDiagramGraph (IR + topological deps-top/ui-top + human semantics)
 * 3. emitMermaid (+ optional Markdown document & file output)
 */
export function exportMermaid({
  bundlePath,
  mode = 'auto',
  depth = -1,
  detail = 'detailed',
  layout = 'deps-top',
  edgeFilter = 'all',
  feature = null,
  format = 'markdown',
  direction = 'TB',
  includeContracts = true,
  outPath = null,
} = {}) {
  const context = resolveBundleGraph({ bundlePath, mode, depth });
  const graph = buildDiagramGraph(context, { detail, layout, edgeFilter, feature, includeContracts });
  const emitted = emitMermaid(graph, { direction });
  const content = format === 'mermaid' ? emitted.mermaid : renderMarkdownDocument(graph, emitted.mermaid);

  let writtenPath = null;
  let bytes = Buffer.byteLength(content, 'utf8');
  if (outPath) {
    writtenPath = path.resolve(String(outPath));
    fs.mkdirSync(path.dirname(writtenPath), { recursive: true });
    fs.writeFileSync(writtenPath, content, 'utf8');
    bytes = fs.statSync(writtenPath).size;
  }

  return {
    meta: graph.meta,
    stats: {
      ...graph.stats,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      subgraphs: graph.subgraphs.length,
      bytes,
    },
    syntaxCheck: emitted.syntaxCheck,
    warnings: emitted.warnings,
    ...(writtenPath ? { outPath: writtenPath } : { content }),
  };
}