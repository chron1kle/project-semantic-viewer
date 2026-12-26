import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readDoc } from './docs.mjs';

const COMPILER_SRC = path.join(ROOT, 'compiler', 'src');
const TESTING_SRC = path.join(ROOT, 'testing', 'scripts');

async function loadTesting() {
  return await import(pathToFileURL(path.join(TESTING_SRC, 'run.mjs')).href);
}

export async function verifyBundleTool({ bundlePath, projectRoot, strict = false, verifySource = false, dryRun = false, now }) {
  const testing = await loadTesting();
  const { report, written } = testing.runTests({ bundlePath, projectRoot, dryRun: Boolean(dryRun) });
  let releaseGate = null;
  let compileSummary = null;
  if (strict) {
    const { compiler } = await loadCompiler();
    const p = path.resolve(String(bundlePath || ''));
    const twin = compiler.compileBundle(p, {
      verifySource: Boolean(verifySource || strict),
      strict: true,
      ...(now ? { now } : {}),
      testReport: report,
    });
    releaseGate = twin.releaseGate || null;
    compileSummary = {
      errors: twin.diagnostics.filter((d) => d.severity === 'error').length,
      warnings: twin.diagnostics.filter((d) => d.severity === 'warning').length,
      outcomeEvidenceCoverage: twin.coverage?.outcomeEvidenceCoverage ?? 0,
    };
  }
  return {
    status: strict && releaseGate && !releaseGate.passed ? 'gate-failed' : 'verified',
    bundlePath: path.resolve(bundlePath),
    dryRun: Boolean(dryRun),
    written,
    summary: report.summary,
    ...(releaseGate ? { releaseGate } : {}),
    ...(compileSummary ? { compileSummary } : {}),
    testReport: report,
  };
}

export async function fullBundleTool({ bundlePath, projectRoot, strict = false, verifySource = false, dryRun = false, now }) {
  const verified = await verifyBundleTool({ bundlePath, projectRoot, dryRun: Boolean(dryRun) });
  const compiled = await compileBundleTool({
    bundlePath,
    verifySource: Boolean(verifySource || strict),
    strict: Boolean(strict),
    dryRun: Boolean(dryRun),
    ...(now ? { now } : {}),
    testReport: verified.testReport,
  });
  return {
    status: compiled.releaseGate?.strict && !compiled.releaseGate.passed ? 'gate-failed' : 'full',
    bundlePath: compiled.bundlePath,
    dryRun: Boolean(dryRun),
    written: compiled.written,
    verify: verified.summary,
    compile: {
      mode: compiled.mode || 'skeleton',
      errors: compiled.diagnostics?.errors ?? 0,
      coverage: compiled.coverage,
      releaseGate: compiled.releaseGate || null,
    },
  };
}

async function loadCompiler() {
  const [compiler, util, schema, hierarchy] = await Promise.all([
    import(pathToFileURL(path.join(COMPILER_SRC, 'compiler.mjs')).href),
    import(pathToFileURL(path.join(COMPILER_SRC, 'util.mjs')).href),
    import(pathToFileURL(path.join(COMPILER_SRC, 'schema.mjs')).href),
    import(pathToFileURL(path.join(COMPILER_SRC, 'hierarchy.mjs')).href),
  ]);
  return { compiler, util, schema, hierarchy };
}

const DEFAULT_TSCONFIG = {
  compilerOptions: {
    target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler',
    jsx: 'react-jsx', allowJs: true, noEmit: true, skipLibCheck: true,
    types: [], lib: ['ESNext', 'DOM'], maxNodeModuleJsDepth: 0,
  },
  include: ['src/**/*.ts', 'src/**/*.tsx', 'src/**/*.js', 'src/**/*.jsx'],
  exclude: ['node_modules/**', 'dist/**', 'build/**', 'src/types/generated/**', 'src/**/*.generated.ts'],
};

export async function inspectProject({ projectDir, maxScan = 300 }) {
  const dir = path.resolve(String(projectDir || ''));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('projectDir 不是目录: ' + dir);
  const { util } = await loadCompiler();
  const all = util.walk(dir).map((f) => util.slash(path.relative(dir, f)));
  const skip = /(^|\/)(node_modules|\.git|dist|build|coverage|\.tmp)(\/|$)/;
  const files = all.filter((f) => !skip.test(f));
  const byExt = {};
  for (const f of files) {
    const e = path.extname(f).toLowerCase() || '(none)';
    byExt[e] = (byExt[e] || 0) + 1;
  }
  const bundleCandidates = files.filter((f) => /(^|\/)project[^/]*\.json$/.test(f));
  const entryCandidates = files.filter((f) => /(^|\/)(index|main|cli|server|app|entrypoints?)[^/]*\.(ts|tsx|js|jsx|mjs)$/i.test(f)).slice(0, 40);
  const tsconfigs = files.filter((f) => /(^|\/)tsconfig[^/]*\.json$/.test(f));
  const sources = files.filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f)).slice(0, maxScan);
  const annotations = { '@psil.stage': 0, '@psil.module': 0, '@psil.branch': 0, '@psil.begin': 0 };
  let scanned = 0;
  for (const f of sources) {
    const full = path.join(dir, f);
    if (fs.statSync(full).size > 2 * 1024 * 1024) continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const key of Object.keys(annotations)) annotations[key] += text.split(key).length - 1;
    scanned++;
  }
  const adapted = files.includes('project.bundle.json');
  const toDeclare = adapted ? declarationBacklog(path.join(dir, 'project.bundle.json')) : null;
  return {
    phase: 'inspect',
    projectDir: dir,
    fileCount: files.length,
    skippedCount: all.length - files.length,
    byExt,
    bundleCandidates,
    entryCandidates,
    tsconfigs,
    annotationScan: { scanned, counts: annotations },
    adapted,
    ...(toDeclare ? { toDeclare } : {}),
    next: adapted
      ? ['compile_bundle 或 sync_project_bundle 更新产物', 'mount_bundle 后先 query_bundle brief 与 coverage_map 看全景、建模深度与盲区', '按 toDeclare 清单补全方法级 interfaces 与 branches（draft_interfaces 可起草分支、suggestedSplit 与同包 calls；规范见 get_guidance topic=interfaces / behavior）']
      : ['按 ONBOARDING（Skeleton+Hierarchy 优先）梳理功能入口与分层边界', 'scaffold_bundle 生成骨架模板', '按方法级粒度填写 interfaces / contracts / runtimeModules（配合 draft_interfaces 起草）后再编译'],
    guidance: readDoc('onboarding'),
  };
}

function declarationBacklog(bundlePath) {
  try {
    const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
    const protocol = bundle.protocol || {};
    const twin = bundle.twin || null;
    const interfaces = protocol.interfaces || [];
    const noBranches = interfaces.filter((i) => !(i.branches || []).length);
    const territory = twin?.coverage?.territory || null;
    return {
      project: { purposeMissing: !protocol.project?.purpose },
      featuresWithoutExplain: (protocol.features || []).filter((f) => !f.explain).map((f) => f.id),
      interfacesWithoutBranches: { count: noBranches.length, of: interfaces.length, sample: noBranches.slice(0, 10).map((i) => i.id) },
      contractsWithoutStates: (protocol.contracts || []).filter((c) => !c.states).map((c) => c.id).slice(0, 20),
      unmappedDirs: territory
        ? territory.byDir.filter((d) => d.fileCoverage < 0.2 && d.files >= 2 && d.declared?.status !== 'out-of-scope')
          .slice(0, 12).map((d) => ({ dir: d.dir, files: d.files, loc: d.loc }))
        : null,
      territoryNote: territory ? undefined : 'Bundle 尚无 twin.coverage.territory：先 compile_bundle 生成后再看盲区目录。',
      rule: '只声明“行为不同的分支”与“判别了已声明数据类型状态的条件”；盲区目录要么建模，要么在 project.territory 里声明 out-of-scope / planned。',
    };
  } catch (err) {
    return { error: 'bundle 无法解析: ' + err.message };
  }
}

export async function scaffoldBundle({ projectDir, projectId, name, force = false }) {
  const info = await inspectProject({ projectDir });
  const out = path.join(info.projectDir, 'project.bundle.json');
  if (fs.existsSync(out) && !force) {
    return { status: 'already-exists', bundlePath: out, projectDir: info.projectDir, note: '未覆盖；如要重建请传 force:true' };
  }
  const tsFile = info.tsconfigs[0] || 'tsconfig.psil.json';
  let tsconfig = DEFAULT_TSCONFIG;
  if (info.tsconfigs[0]) {
    try { tsconfig = JSON.parse(fs.readFileSync(path.join(info.projectDir, info.tsconfigs[0]), 'utf8')); }
    catch { tsconfig = DEFAULT_TSCONFIG; }
  }
  const id = projectId || 'project:' + path.basename(info.projectDir);
  const displayName = name || path.basename(info.projectDir);
  const trackedGlobs = tsconfig.include && tsconfig.include.length ? tsconfig.include : DEFAULT_TSCONFIG.include;
  const excludedGlobs = tsconfig.exclude && tsconfig.exclude.length ? tsconfig.exclude : DEFAULT_TSCONFIG.exclude;
  const bundle = {
    kind: 'ProjectBundle',
    apiVersion: 'psil.dev/v0.5',
    bundleVersion: '0.5.0',
    project: { id, name: displayName, root: '.' },
    compilerConfig: {
      compilerVersion: '0.5.0',
      tsconfig,
      trackedGlobs,
      excludedGlobs,
      sourceTsconfig: info.tsconfigs[0] || null,
    },
    protocol: {
      apiVersion: 'psil.dev/v0.5',
      kind: 'ProjectProtocol',
      project: {
        id,
        name: displayName,
        purpose: '',
        root: '.',
        tsconfig: tsFile,
        trackedGlobs,
        excludedGlobs,
        territory: [],
      },
      hierarchy: [],
      actors: [],
      channels: [],
      contracts: [],
      resources: [],
      effects: [],
      features: [],
      scenarios: [],
      outcomes: [],
      interfaces: [],
      runtimeModules: [],
      annotationIndex: [],
      views: [],
    },
    twin: null,
    integrity: null,
  };
  fs.writeFileSync(out, JSON.stringify(bundle, null, 2) + String.fromCharCode(10));
  return {
    status: 'scaffolded',
    bundlePath: out,
    projectDir: info.projectDir,
    entryCandidates: info.entryCandidates,
    tsconfigSource: info.tsconfigs[0] || 'default',
    note: '已生成 Skeleton+Hierarchy 优先的空骨架模板。请按引导文档填写 project.purpose / territory、Feature/Scenario/Stage/Outcome、方法级 interfaces[]（禁止 1 类 1 接口空壳）与 runtimeModules[] 后再编译；多包仓库顶层协调器改为填写 project.subBundles[]。',
    guidance: readDoc('onboarding'),
  };
}

export async function compileBundleTool({ bundlePath, verifySource = false, strict = false, dryRun = false, now, testReport }) {
  const { compiler, schema, hierarchy } = await loadCompiler();
  const p = path.resolve(String(bundlePath || ''));
  if (!fs.existsSync(p)) throw new Error('bundle 文件不存在: ' + p);
  const bundle = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (bundle.kind !== 'ProjectBundle') throw new Error('文件不是 ProjectBundle: ' + p);
  const coordinator = hierarchy.isCoordinatorProtocol(bundle.protocol);
  if (!(bundle.protocol?.features || []).length && !coordinator) {
    return {
      status: 'needs-protocol',
      bundlePath: p,
      reason: 'protocol.features 为空且未声明 project.subBundles，不能编译出有意义的功能地图',
      guidance: readDoc('onboarding'),
      next: ['get_guidance onboarding', '完善 protocol 与 @psil 注释', '再次 compile_bundle'],
    };
  }
  const protocolErrors = schema.checkProtocol(bundle.protocol);
  if (protocolErrors.length) {
    return { status: 'invalid-protocol', bundlePath: p, errors: protocolErrors, guidance: readDoc('bundle') };
  }
  const twin = compiler.compileBundle(p, {
    verifySource: Boolean(verifySource),
    ...(strict ? { strict: true } : {}),
    ...(now ? { now } : {}),
    ...(testReport !== undefined ? { testReport } : {}),
  });
  if (!dryRun) {
    bundle.twin = twin;
    bundle.integrity = twin.integrity || bundle.integrity;
    fs.writeFileSync(p, JSON.stringify(bundle));
  }
  const errors = twin.diagnostics.filter((d) => d.severity === 'error');
  const warnings = twin.diagnostics.filter((d) => d.severity === 'warning');
  const samplePool = errors.length ? errors : warnings;
  return {
    status: twin.releaseGate?.strict && !twin.releaseGate.passed ? 'gate-failed' : 'compiled',
    bundlePath: p,
    dryRun: Boolean(dryRun),
    written: !dryRun,
    bytes: fs.statSync(p).size,
    formatVersion: twin.formatVersion,
    mode: twin.build?.mode || 'skeleton',
    coverage: twin.coverage,
    releaseGate: twin.releaseGate || null,
    ...(twin.knownSecurityRisks?.length ? { knownSecurityRisks: twin.knownSecurityRisks } : {}),
    ...(twin.bundleHierarchy ? { bundleHierarchy: {
      role: twin.bundleHierarchy.role,
      subBundleCount: twin.bundleHierarchy.subBundleCount,
      totalDescendants: twin.bundleHierarchy.totalDescendants,
      boundaryStatus: twin.bundleHierarchy.boundaryVerification?.status || null,
    } } : {}),
    ...(twin.sourceCheck ? { sourceCheck: twin.sourceCheck } : {}),
    diagnostics: {
      total: twin.diagnostics.length,
      errors: errors.length,
      warnings: warnings.length,
      sample: samplePool.slice(0, 8).map((d) => ({ code: d.code, severity: d.severity, message: d.message, scenario: d.scenario || null, layer: d.layer || null })),
    },
    integrity: twin.integrity,
    note: errors.length ? '存在阻断性诊断，请先修正协议或实现' : '编译完成；警告按证据等级如实保留',
  };
}

export async function draftInterfacesTool({ bundlePath, projectRoot, apply = false, candidates = true }) {
  const p = path.resolve(String(bundlePath || ''));
  if (!fs.existsSync(p)) throw new Error('bundle 文件不存在: ' + p);
  const { draftBundleFile } = await import(pathToFileURL(path.join(COMPILER_SRC, 'draft.mjs')).href);
  return draftBundleFile({ bundlePath: p, projectRoot, apply: Boolean(apply), options: { candidates: Boolean(candidates) } });
}

export async function exportMermaidTool({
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
}) {
  const p = path.resolve(String(bundlePath || ''));
  if (!fs.existsSync(p)) throw new Error('bundle 文件不存在: ' + p);
  const { exportMermaid } = await import(pathToFileURL(path.join(COMPILER_SRC, 'export-mermaid.mjs')).href);
  const parsedDepth = Number.isFinite(Number(depth)) ? parseInt(String(depth), 10) : -1;
  const res = exportMermaid({
    bundlePath: p,
    mode,
    depth: parsedDepth,
    detail,
    layout,
    edgeFilter,
    feature: feature || null,
    format,
    direction,
    includeContracts: includeContracts !== false,
    outPath: outPath || null,
  });
  if (!res.outPath && typeof res.content === 'string' && res.content.length > 40000) {
    return {
      ...res,
      truncated: true,
      originalChars: res.content.length,
      content: res.content.slice(0, 40000),
      hint: '导出内容超过 40000 字符已截断。请传入 outPath 将完整 Mermaid 文档直接写入文件。',
    };
  }
  return res;
}

export async function exportDrawioTool({
  bundlePath,
  mode = 'auto',
  depth = -1,
  detail = 'detailed',
  layout = 'deps-top',
  edgeFilter = 'all',
  feature = null,
  includeContracts = true,
  outPath = null,
}) {
  const p = path.resolve(String(bundlePath || ''));
  if (!fs.existsSync(p)) throw new Error('bundle 文件不存在: ' + p);
  const { exportDrawio } = await import(pathToFileURL(path.join(COMPILER_SRC, 'export-drawio.mjs')).href);
  const parsedDepth = Number.isFinite(Number(depth)) ? parseInt(String(depth), 10) : -1;
  const res = exportDrawio({
    bundlePath: p,
    mode,
    depth: parsedDepth,
    detail,
    layout,
    edgeFilter,
    feature: feature || null,
    includeContracts: includeContracts !== false,
    outPath: outPath || null,
  });
  if (!res.outPath && typeof res.content === 'string' && res.content.length > 40000) {
    return {
      ...res,
      truncated: true,
      originalChars: res.content.length,
      content: res.content.slice(0, 40000),
      hint: 'Draw.io XML 超过 40000 字符已截断。请传入 outPath 将完整 .drawio 文件直接写入磁盘。',
    };
  }
  return res;
}

export async function syncProjectBundle({ projectDir, phase = 'auto', force = false, projectId, name }) {
  const dir = path.resolve(String(projectDir || ''));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('projectDir 不是目录: ' + dir);
  const bundlePath = path.join(dir, 'project.bundle.json');
  if (phase === 'inspect') return await inspectProject({ projectDir: dir });
  if (!fs.existsSync(bundlePath)) {
    const scaffold = await scaffoldBundle({ projectDir: dir, projectId, name, force });
    return {
      phase: 'scaffold',
      status: 'needs-adaptation',
      bundlePath: scaffold.bundlePath,
      scaffold,
      note: '项目尚未适配：已生成骨架，请按引导文档完善协议与注释后再调用 compile_bundle。',
    };
  }
  if (phase === 'scaffold') return { phase: 'scaffold', ...(await scaffoldBundle({ projectDir: dir, projectId, name, force })) };
  return { phase: 'compile', ...(await compileBundleTool({ bundlePath })) };
}
