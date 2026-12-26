// Read-only digests over a mounted Twin: brief (one-call big picture), coverage_map (territory), locate (reverse lookup).
import fs from 'node:fs';
import path from 'node:path';

const short = (id) => String(id || '').split(':').pop();
const lower = (v) => String(v ?? '').toLowerCase();
const uniq = (xs) => [...new Set(xs.filter(Boolean))];
const top = (map, n) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);

export function diagnosticGroups(twin) {
  const groups = new Map();
  for (const d of twin.diagnostics || []) {
    const key = [d.code, d.severity, d.layer || ''].join('|');
    if (!groups.has(key)) groups.set(key, { code: d.code, severity: d.severity, layer: d.layer || null, count: 0, example: d.message, scopes: new Set() });
    const g = groups.get(key);
    g.count++;
    if (d.scenario || d.scope || d.stage) g.scopes.add(d.scenario || d.scope || d.stage);
  }
  return [...groups.values()].map((g) => ({ code: g.code, severity: g.severity, layer: g.layer, count: g.count, scopesAffected: g.scopes.size, example: g.example }))
    .sort((a, b) => b.count - a.count);
}

export function overviewTerritory(twin) {
  const t = twin.coverage?.territory;
  if (!t) return null;
  return {
    files: t.files, loc: t.loc, fileCoverage: t.fileCoverage, locCoverage: t.locCoverage,
    effectiveFileCoverage: t.effectiveFileCoverage, declaredOutOfScopeFiles: t.declaredOutOfScopeFiles,
    childBundleCount: (t.subBundles || []).length,
    hint: "详见 operation=coverage_map（按目录的建模覆盖与未映射文件）；父+子 Bundle 的子目录覆盖已汇总到 subBundles",
  };
}

export function hierarchyReport(twin, args = {}) {
  const h = twin.bundleHierarchy;
  if (!h) return {
    available: false,
    note: '该 Twin 不是父+子 Bundle 协调产物：在顶层 project.bundle.json 的 project.subBundles 中声明子 Bundle 后重新编译。',
  };
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 60));
  const rows = (h.flatSubBundles || []).slice(0, limit).map((x) => ({
    id: x.id, name: x.name || null, path: x.path || null, role: x.role || null, status: x.status || null,
    depth: x.depth, childCount: x.childCount || 0, featureCount: x.featureCount ?? null,
    responsibilities: x.responsibilities || [], contracts: x.contracts || x.declaredContracts || [],
    boundaries: x.boundaries || null,
  }));
  return {
    available: true,
    role: h.role,
    root: h.root || null,
    parentBundle: h.parentBundle || null,
    subBundleCount: h.subBundleCount || 0,
    totalDescendants: h.totalDescendants || 0,
    subBundles: rows,
    boundaryVerification: {
      status: h.boundaryVerification?.status || null,
      checkedLinks: h.boundaryVerification?.checkedLinks || 0,
      sharedContracts: (h.boundaryVerification?.sharedContracts || []).slice(0, 20),
      issues: (h.boundaryVerification?.issues || []).slice(0, 10),
    },
    discovery: h.discovery ? {
      status: h.discovery.status || null, topLevelCount: h.discovery.topLevelCount || 0,
      multiplePeerBundles: h.discovery.multiplePeerBundles || false, recommendation: h.discovery.recommendation || null,
    } : null,
    ...(h.territory ? { territory: h.territory } : {}),
    hint: '父级只保留职责与边界声明，不复制子级实现细节；需要看某个子 Bundle 的内部行为时，单独 mount_bundle 它的产物。',
  };
}

function featureFiles(twin) {
  const byFeature = new Map();
  for (const b of twin.bindings || []) {
    if (b.status !== 'resolved' || !b.file || !b.feature) continue;
    if (!byFeature.has(b.feature)) byFeature.set(b.feature, new Map());
    const m = byFeature.get(b.feature);
    m.set(b.file, (m.get(b.file) || 0) + 1);
  }
  return byFeature;
}

export function buildBrief(twin, bundle) {
  const project = twin.project || {};
  const features = Object.values(twin.features || {});
  const scenarios = Object.values(twin.scenarios || {});
  const stages = Object.values(twin.stages || {});
  const outcomes = twin.outcomes || {};
  const files = featureFiles(twin);
  const modulesByFeature = new Map();
  for (const m of Object.values(twin.runtimeModules || {})) for (const f of m.features || []) {
    if (!modulesByFeature.has(f)) modulesByFeature.set(f, []);
    modulesByFeature.get(f).push(short(m.id));
  }
  const clip = (text, n) => { const s = String(text || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length) && v !== ''));
  const featureRows = features.map((f) => {
    const own = scenarios.filter((s) => s.feature === f.id);
    const stageCount = stages.filter((s) => s.feature === f.id).length;
    return compact({
      id: f.id, name: f.name, explain: f.explain || null, requirements: f.requirements || null,
      actors: (f.actors || []).map(short).join(', '), channels: (f.channels || []).map(short).join(', '),
      input: twin.contracts?.[f.input]?.name || (typeof f.input === 'string' ? short(f.input) : null),
      scenarios: own.map((s) => {
        const o = outcomes[s.outcome];
        return `${s.name} [${[s.trigger?.type, s.trigger?.operation].filter(Boolean).join(' ')}] → ${o ? `${o.name} (${o.kind})` : s.outcome} · ${(s.stages || []).length} stages · ${short(s.id)}`;
      }),
      stages: stageCount, keyFiles: top(files.get(f.id) || new Map(), 3), modules: uniq(modulesByFeature.get(f.id) || []).slice(0, 6),
    });
  });

  const modules = Object.values(twin.runtimeModules || {}).map((m) =>
    `${short(m.id)} · ${m.name}${m.kind ? ` (${m.kind})` : ''}${m.explain ? ' — ' + clip(m.explain, 70) : ''} [${uniq((m.symbols || []).map((s) => s.file)).slice(0, 2).join(', ')}]`);

  const types = (twin.implementationGraph?.types || []);
  const dataModel = types
    .map((t) => ({ t, stateKeys: Object.keys(t.states || {}) }))
    .sort((a, b) => b.stateKeys.length - a.stateKeys.length || (b.t.usedBy || []).length - (a.t.usedBy || []).length).slice(0, 14)
    .map(({ t, stateKeys }) => `${t.name}${t.doc ? ' — ' + clip(t.doc, 50) : ''}: ${(t.members || []).map((m) => m.name).slice(0, 6).join(', ')}${stateKeys.length ? ' | states ' + stateKeys.map((k) => `${k}∈{${(t.states[k].domain || []).join('|')}}`).join('; ') : ''} | used ${(t.usedBy || []).length}×`);

  const territory = twin.coverage?.territory || null;
  const blindSpots = territory ? {
    fileCoverage: territory.fileCoverage, locCoverage: territory.locCoverage, effectiveFileCoverage: territory.effectiveFileCoverage,
    totalFiles: territory.files,
    unmappedDirs: territory.byDir.filter((d) => d.fileCoverage < 0.2 && d.files >= 2 && d.declared?.status !== 'out-of-scope')
      .slice(0, 12).map((d) => ({ dir: d.dir, files: d.files, loc: d.loc, mappedFiles: d.mappedFiles, declared: d.declared || undefined })),
    declared: territory.declared,
    childBundles: territory.subBundles || [],
    warning: '未映射目录在图景中不存在：不要据此推断“项目没有这类功能”，需要回到源码确认。',
  } : { note: 'Twin 没有 territory（编译时项目根不可访问）。重新在源码旁运行 compile 可生成。' };

  const stagesWithBranches = stages.filter((s) => (s.implementation?.decisionCount || 0) > 0).length;
  const bound = stages.filter((s) => s.binding?.symbol).length;
  const narrative = twin.coverage?.narrativeCoverage || null;
  const gaps = [];
  if (!project.purpose) gaps.push('project.purpose 缺失');
  if (narrative?.missingFeatures?.length) gaps.push(`${narrative.missingFeatures.length} 个 Feature 缺 explain`);
  if (narrative && narrative.stages.total && narrative.stages.ratio < 0.5) gaps.push(`仅 ${narrative.stages.explained}/${narrative.stages.total} 个 Stage 有实质 explain`);
  if (narrative?.interfaces?.total && narrative.interfaces.ratio < 1) gaps.push(`仅 ${narrative.interfaces.explained}/${narrative.interfaces.total} 个接口有实质 explain`);
  if (narrative?.branches?.total && narrative.branches.ratio < 0.8) gaps.push(`仅 ${narrative.branches.explained}/${narrative.branches.total} 条业务分支有 explain`);
  if (narrative?.contracts?.total && narrative.contracts.ratio < 1) gaps.push(`仅 ${narrative.contracts.explained}/${narrative.contracts.total} 个 Contract 有 explain`);
  if (bound && stagesWithBranches / bound < 0.3) gaps.push(`仅 ${stagesWithBranches}/${bound} 个已绑定 Stage 声明了方法内分支`);
  if (territory && territory.fileCoverage !== null && territory.fileCoverage < 0.2) gaps.push(`仅 ${Math.round(territory.fileCoverage * 100)}% 源文件被建模`);

  const testSummary = bundle?.testReport?.summary || twin.testReport?.summary || null;
  return {
    project: {
      id: project.id, name: project.name, purpose: project.purpose || null,
      architecture: project.architecture || undefined, glossary: project.glossary || undefined, nonGoals: project.nonGoals || undefined,
    },
    scale: {
      features: features.length, scenarios: scenarios.length, stages: stages.length, outcomes: Object.keys(outcomes).length,
      runtimeModules: modules.length, interfaces: Object.keys(twin.interfaces || {}).length, contracts: Object.keys(twin.contracts || {}).length,
    },
    hierarchy: hierarchyReport(twin),
    features: featureRows,
    runtimeModules: modules,
    dataModel,
    behaviorDepth: {
      decisions: (twin.implementationGraph?.decisions || []).length,
      boundStagesWithBranches: `${stagesWithBranches}/${bound}`,
      typeStateCoverage: twin.coverage?.typeStateCoverage ?? null,
    },
    blindSpots,
    narrativeGaps: gaps,
    freshness: {
      generatedAt: twin.build?.generatedAt || null, mode: twin.build?.mode || null, sourceRevision: twin.build?.sourceRevision || null,
      sourceCheck: twin.sourceCheck || null,
      note: twin.build?.mode === 'skeleton' ? '骨架模式不读取源码；是否过期需运行 compile --verify-source 核对。' : undefined,
    },
    tests: testSummary,
    ...(twin.releaseGate ? { releaseGate: twin.releaseGate } : {}),
    ...(twin.knownSecurityRisks?.length ? { knownSecurityRisks: twin.knownSecurityRisks } : {}),
    diagnostics: diagnosticGroups(twin).slice(0, 8),
  };
}

function isClassLevelLink(inf, link) {
  if (inf?.kind === 'class' || link?.kind === 'class') return true;
  if (!link?.kind && !inf?.kind && !/\.(?:tsx|jsx)$/i.test(link?.file || '')) {
    const sym = String(link?.symbol || '');
    return /^[A-Z][A-Za-z0-9]*$/.test(sym) && !sym.includes('.');
  }
  return false;
}

function scoreModelingDepth({ interfaceCount, branchCount, callCount, classLevelLinks, isProtocolPkg = false, hasDecisions = false }) {
  if (!interfaceCount && !hasDecisions) return 'unmodeled';
  if (isProtocolPkg && interfaceCount > 0 && classLevelLinks === 0) return 'deep';
  if (classLevelLinks > 0 && branchCount === 0) return 'shallow';
  if (branchCount > 0 || callCount > 0 || hasDecisions) return 'deep';
  return 'shallow';
}

function collectInterfaceDepthByFile(interfacesList, decisionsList = [], projectId = '') {
  const isProtocolPkg = /-protocol(?:$|[@/])/i.test(projectId || '');
  const byFile = new Map();
  const normFile = (f) => String(f || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const ensure = (f) => {
    const key = normFile(f);
    if (!key) return null;
    if (!byFile.has(key)) {
      byFile.set(key, { file: key, interfaceIds: new Set(), branchCount: 0, callCount: 0, failureCount: 0, classLevelLinks: 0, decisionCount: 0 });
    }
    return byFile.get(key);
  };

  for (const inf of interfacesList) {
    const bCount = (inf.branches || []).length;
    const cCount = (inf.calls || []).length;
    const fCount = (inf.failures || []).length;
    for (const l of inf.links || []) {
      const rec = ensure(l.file);
      if (!rec) continue;
      if (!rec.interfaceIds.has(inf.id)) {
        rec.interfaceIds.add(inf.id);
        rec.branchCount += bCount;
        rec.callCount += cCount;
        rec.failureCount += fCount;
      }
      if (isClassLevelLink(inf, l)) rec.classLevelLinks++;
    }
  }

  for (const dec of decisionsList) {
    if (!dec?.file) continue;
    const rec = ensure(dec.file);
    if (rec) rec.decisionCount++;
  }

  const rows = [];
  for (const rec of byFile.values()) {
    const interfaceCount = rec.interfaceIds.size;
    const depthScore = scoreModelingDepth({
      interfaceCount,
      branchCount: rec.branchCount,
      callCount: rec.callCount,
      failureCount: rec.failureCount,
      classLevelLinks: rec.classLevelLinks,
      isProtocolPkg,
      hasDecisions: rec.decisionCount > 0,
    });
    rows.push({
      file: rec.file,
      interfaceCount,
      branchCount: rec.branchCount,
      callCount: rec.callCount,
      classLevelLinks: rec.classLevelLinks,
      depthScore,
    });
  }
  return rows.sort((a, b) => b.branchCount - a.branchCount || b.interfaceCount - a.interfaceCount || a.file.localeCompare(b.file));
}

function summarizePackageDepth(interfacesList, decisionsList = [], projectId = '') {
  const isProtocolPkg = /-protocol(?:$|[@/])/i.test(projectId || '');
  const interfaceCount = interfacesList.length;
  let branchCount = 0;
  let callCount = 0;
  let failureCount = 0;
  let classLevelLinks = 0;
  for (const inf of interfacesList) {
    branchCount += (inf.branches || []).length;
    callCount += (inf.calls || []).length;
    failureCount += (inf.failures || []).length;
    if ((inf.links || []).some((l) => isClassLevelLink(inf, l))) classLevelLinks++;
  }
  return {
    interfaceCount,
    branchCount,
    callCount,
    classLevelLinks,
    depthScore: scoreModelingDepth({
      interfaceCount,
      branchCount,
      callCount,
      failureCount,
      classLevelLinks,
      isProtocolPkg,
      hasDecisions: decisionsList.length > 0,
    }),
  };
}

export function coverageMap(twin, args = {}, ctx = {}) {
  const t = twin.coverage?.territory;
  const q = lower(args.q || args.query || args.dir);
  const projectId = twin.project?.id || '';
  const isProtocolPkg = /-protocol(?:$|[@/])/i.test(projectId);
  const interfacesList = Object.values(twin.interfaces || {});
  const decisionsList = twin.implementationGraph?.decisions || [];
  const fileDepthRows = collectInterfaceDepthByFile(interfacesList, decisionsList, projectId);
  if (!t) {
    const filteredFiles = q ? fileDepthRows.filter((f) => lower(f.file).includes(q)) : fileDepthRows;
    return {
      available: false,
      summary: {
        modelingDepth: summarizePackageDepth(interfacesList, decisionsList, projectId),
      },
      byFile: filteredFiles.slice(0, Math.min(200, Number(args.limit) || 60)),
      note: 'Twin 没有 territory：编译时项目根不可访问，或没有可扫描的源文件；仅返回已声明接口的建模深度摘要。在源码旁重新 compile 可生成完整目录覆盖率。',
    };
  }

  // Enrich subBundles with modeling depth (reading child bundle protocol/twin on disk when available)
  const flatMetaById = new Map((twin.bundleHierarchy?.flatSubBundles || []).map((s) => [s.id, s]));
  const baseDir = ctx.bundlePath ? path.dirname(path.resolve(ctx.bundlePath)) : null;
  const subDepthById = new Map();
  const subFileRows = [];

  const enrichedSubBundles = (t.subBundles || []).map((sb) => {
    const hMeta = flatMetaById.get(sb.id);
    const resolved = hMeta?.resolvedPath
      || (baseDir && sb.path ? path.resolve(baseDir, sb.path.endsWith('.json') ? sb.path : path.join(sb.path, 'project.bundle.json')) : null);
    let depth = { interfaceCount: 0, branchCount: 0, callCount: 0, classLevelLinks: 0, depthScore: sb.mappedFiles > 0 ? 'shallow' : 'unmodeled' };
    if (resolved && fs.existsSync(resolved)) {
      try {
        const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        const childProto = raw.protocol || raw;
        const childTwin = raw.twin || null;
        const childInfs = childProto.interfaces || Object.values(childTwin?.interfaces || {});
        const childDecs = childTwin?.implementationGraph?.decisions || [];
        depth = summarizePackageDepth(childInfs, childDecs, childProto.project?.id || sb.id);
        const relPkgDir = baseDir ? path.relative(baseDir, path.dirname(resolved)).split(path.sep).join('/') : '';
        const pkgPrefix = relPkgDir && relPkgDir !== '.' && !relPkgDir.startsWith('..') ? relPkgDir + '/' : '';
        for (const fr of collectInterfaceDepthByFile(childInfs, childDecs, childProto.project?.id || sb.id)) {
          subFileRows.push({ ...fr, file: pkgPrefix + fr.file, subBundle: sb.id });
        }
      } catch { /* keep fallback depth */ }
    }
    subDepthById.set(sb.id, depth);
    return { ...sb, ...depth };
  });

  const allFileRows = [...fileDepthRows, ...subFileRows];
  const matchDirFile = (dirName, file) => {
    if (dirName.endsWith('(root files)')) {
      const prefix = dirName.slice(0, -'(root files)'.length);
      if (!file.startsWith(prefix)) return false;
      return !file.slice(prefix.length).includes('/');
    }
    return file === dirName || file.startsWith(dirName.replace(/\/?$/, '/'));
  };

  const enrichedDirs = (t.byDir || []).map((d) => {
    const matchedFiles = allFileRows.filter((fr) => matchDirFile(d.dir, fr.file));
    if (!matchedFiles.length) {
      const sbDepth = d.subBundle ? subDepthById.get(d.subBundle) : null;
      return {
        ...d,
        interfaceCount: 0,
        branchCount: 0,
        callCount: 0,
        classLevelLinks: 0,
        depthScore: d.mappedFiles > 0 ? (sbDepth?.depthScore === 'deep' ? 'deep' : 'shallow') : 'unmodeled',
      };
    }
    const interfaceCount = matchedFiles.reduce((s, r) => s + r.interfaceCount, 0);
    const branchCount = matchedFiles.reduce((s, r) => s + r.branchCount, 0);
    const callCount = matchedFiles.reduce((s, r) => s + r.callCount, 0);
    const classLevelLinks = matchedFiles.reduce((s, r) => s + r.classLevelLinks, 0);
    const subIsProtocol = d.subBundle ? /-protocol(?:$|[@/])/i.test(d.subBundle) : isProtocolPkg;
    const depthScore = scoreModelingDepth({
      interfaceCount,
      branchCount,
      callCount,
      classLevelLinks,
      isProtocolPkg: subIsProtocol,
      hasDecisions: matchedFiles.some((r) => r.depthScore === 'deep'),
    });
    return { ...d, interfaceCount, branchCount, callCount, classLevelLinks, depthScore };
  });

  const filteredDirs = q ? enrichedDirs.filter((d) => lower(d.dir).includes(q)) : enrichedDirs;
  const filteredFiles = q ? allFileRows.filter((f) => lower(f.file).includes(q)) : allFileRows;
  const filteredSubBundles = q
    ? enrichedSubBundles.filter((s) => [s.id, s.name, s.path, s.role].some((v) => lower(v).includes(q)))
    : enrichedSubBundles;

  const pkgDepth = enrichedSubBundles.length
    ? {
        deep: enrichedSubBundles.filter((s) => s.depthScore === 'deep').length,
        shallow: enrichedSubBundles.filter((s) => s.depthScore === 'shallow').length,
        unmodeled: enrichedSubBundles.filter((s) => s.depthScore === 'unmodeled').length,
      }
    : summarizePackageDepth(interfacesList, decisionsList, projectId);

  return {
    available: true,
    summary: {
      files: t.files, loc: t.loc, mappedFiles: t.mappedFiles, fileCoverage: t.fileCoverage, locCoverage: t.locCoverage,
      effectiveFileCoverage: t.effectiveFileCoverage, declaredOutOfScopeFiles: t.declaredOutOfScopeFiles,
      groupingPrefix: t.groupingPrefix, dirCount: t.dirCount, note: t.note,
      modelingDepth: pkgDepth,
    },
    byDir: filteredDirs.slice(0, Math.min(200, Number(args.limit) || 60)),
    byFile: filteredFiles.slice(0, Math.min(200, Number(args.limit) || 60)),
    unmappedTop: q ? t.unmappedTop.filter((f) => lower(f.file).includes(q)) : t.unmappedTop,
    declared: t.declared,
    linkedFilesMissingOnDisk: t.linkedFilesMissingOnDisk,
    subBundles: filteredSubBundles,
  };
}

function scoreFields(needles, fields) {
  let score = 0;
  const why = [];
  for (const [name, weight, value] of fields) {
    const text = lower(Array.isArray(value) ? value.join(' ') : value);
    if (!text) continue;
    const hits = needles.filter((n) => text.includes(n)).length;
    if (hits) { score += weight * hits; why.push(name); }
  }
  return { score, why };
}

export function locate(twin, args = {}) {
  const limit = Math.max(1, Math.min(50, Number(args.limit) || 15));
  const decisions = twin.implementationGraph?.decisions || [];
  const symbols = twin.implementationGraph?.symbols || [];
  const bindings = twin.bindings || [];
  const out = { query: { file: args.file || null, symbol: args.symbol || null, q: args.q || args.query || null } };

  const describeStage = (stageId) => {
    const s = twin.stages?.[stageId];
    return s ? { id: s.id, name: s.name, feature: s.feature, scenario: s.scenario } : { id: stageId };
  };

  if (args.file) {
    const needle = lower(args.file).replace(/\\/g, '/');
    const hit = bindings.filter((b) => b.file && lower(b.file).includes(needle));
    const interfaces = Object.values(twin.interfaces || {}).filter((i) => (i.links || []).some((l) => lower(l.file).includes(needle)));
    const modules = Object.values(twin.runtimeModules || {}).filter((m) => (m.symbols || []).some((s) => lower(s.file).includes(needle)));
    out.file = {
      stages: uniq(hit.map((b) => b.stage)).map(describeStage),
      interfaces: interfaces.map((i) => ({ id: i.id, name: i.name, symbols: (i.links || []).map((l) => l.symbol) })),
      runtimeModules: modules.map((m) => ({ id: m.id, name: m.name })),
      decisions: decisions.filter((d) => lower(d.file).includes(needle)).slice(0, 20).map((d) => ({ id: d.id, condition: d.condition, line: d.line, arms: d.arms.map((a) => a.arm) })),
    };
    if (!out.file.stages.length && !out.file.modules?.length && !out.file.interfaces.length) {
      const t = twin.coverage?.territory;
      const dir = t?.byDir.filter((d) => needle.startsWith(lower(d.dir)) || lower(d.dir).startsWith(needle.split('/').slice(0, 2).join('/'))).slice(0, 3) || [];
      out.file.mapped = false;
      out.file.note = '该文件未被任何 Stage / 接口 / 模块引用，Bundle 对它没有信息。';
      if (dir.length) out.file.nearbyDirs = dir.map((d) => ({ dir: d.dir, fileCoverage: d.fileCoverage, features: d.features, declared: d.declared || undefined }));
    } else out.file.mapped = true;
  }

  if (args.symbol) {
    const needle = lower(args.symbol);
    const matched = symbols.filter((s) => lower(s.name) === needle || lower(s.id).endsWith('#' + needle) || lower(s.id) === needle);
    const ids = new Set(matched.map((s) => s.id));
    out.symbol = {
      matched: uniq(matched.map((s) => s.id)).map((id) => { const s = matched.find((x) => x.id === id); return { id, file: s.file, line: s.line, endLine: s.endLine }; }),
      stages: uniq(bindings.filter((b) => ids.has(b.symbol)).map((b) => b.stage)).map(describeStage),
      runtimeModules: Object.values(twin.runtimeModules || {}).filter((m) => (m.symbolIds || []).some((id) => ids.has(id))).map((m) => ({ id: m.id, name: m.name })),
      decisions: decisions.filter((d) => ids.has(d.symbol)).slice(0, 30).map((d) => ({ id: d.id, condition: d.condition, arms: d.arms.map((a) => a.arm), discriminants: (d.discriminants || []).map((x) => `${x.typeName}.${x.member} ${x.op} ${(x.values || []).join('|')}`) })),
      types: uniq(matched.flatMap((s) => (s.typeRefs || []).map((r) => r.name))),
    };
  }

  const text = lower(args.q || args.query);
  if (text) {
    const needles = text.split(/\s+/).filter(Boolean);
    const rows = [];
    const push = (kind, id, label, fields, extra = {}) => {
      const { score, why } = scoreFields(needles, fields);
      if (score) rows.push({ kind, id, label, score, why, ...extra });
    };
    for (const f of Object.values(twin.features || {})) push('feature', f.id, f.name, [['name', 5, f.name], ['id', 3, f.id], ['explain', 2, f.explain], ['requirements', 2, f.requirements]]);
    for (const s of Object.values(twin.scenarios || {})) push('scenario', s.id, s.name, [['name', 5, s.name], ['id', 3, s.id], ['trigger', 2, [s.trigger?.type, s.trigger?.operation]]], { feature: s.feature });
    for (const s of Object.values(twin.stages || {})) push('stage', s.id, s.name, [['name', 5, s.name], ['id', 3, s.id], ['explain', 2, s.explain]], { feature: s.feature, file: s.binding?.file, symbol: s.binding?.symbolName });
    for (const i of Object.values(twin.interfaces || {})) push('interface', i.id, i.name, [['name', 4, i.name], ['explain', 2, i.explain], ['link', 2, (i.links || []).map((l) => l.file + '#' + l.symbol)]], { files: (i.links || []).map((l) => l.file) });
    for (const m of Object.values(twin.runtimeModules || {})) push('runtimeModule', m.id, m.name, [['name', 5, m.name], ['explain', 2, m.explain], ['conditions', 2, m.conditions]], { features: (m.features || []).map(short) });
    for (const t of twin.implementationGraph?.types || []) {
      const meanings = Object.values(t.states || {}).flatMap((s) => [...(s.domain || []), ...Object.values(s.meaning || {})]);
      push('type', t.id, t.name, [['name', 5, t.name], ['doc', 2, t.doc], ['members', 2, (t.members || []).map((m) => m.name)], ['states', 3, meanings]]);
    }
    for (const d of decisions) {
      push('decision', d.id, d.condition || d.kind, [['condition', 4, d.condition], ['explain', 2, d.explain], ['states', 3, (d.discriminants || []).flatMap((x) => [x.member, ...(x.values || [])])]], { file: d.file, line: d.line, symbol: d.symbol });
    }
    rows.sort((a, b) => b.score - a.score);
    out.matches = rows.slice(0, limit);
    if (!rows.length) {
      const t = twin.coverage?.territory;
      const hit = t ? t.byDir.filter((d) => needles.some((n) => lower(d.dir).includes(n))).slice(0, 5) : [];
      const hitFiles = t ? t.unmappedTop.filter((f) => needles.some((n) => lower(f.file).includes(n))).slice(0, 8) : [];
      out.matches = [];
      out.note = '没有匹配的功能 / 阶段 / 类型 / 分支。这不等于项目没有该能力：它可能落在未建模区域。';
      if (hit.length || hitFiles.length) {
        out.possibleBlindSpots = hit.map((d) => ({ dir: d.dir, files: d.files, fileCoverage: d.fileCoverage, declared: d.declared || undefined }));
        if (hitFiles.length) out.possibleUnmappedFiles = hitFiles;
      }
    }
  }
  if (!args.file && !args.symbol && !text) out.hint = '传入 args.file / args.symbol / args.q 之一';
  return out;
}
