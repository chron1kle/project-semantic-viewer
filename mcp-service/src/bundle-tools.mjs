import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readDoc } from './docs.mjs';

const COMPILER_SRC = path.join(ROOT, 'compiler', 'src');
const TESTING_SRC = path.join(ROOT, 'testing', 'scripts');

async function loadTesting() {
  return await import(pathToFileURL(path.join(TESTING_SRC, 'run.mjs')).href);
}

export async function verifyBundleTool({ bundlePath, projectRoot }) {
  const testing = await loadTesting();
  const { report } = testing.runTests({ bundlePath, projectRoot });
  return { status: 'verified', bundlePath: path.resolve(bundlePath), summary: report.summary, testReport: report };
}

export async function fullBundleTool({ bundlePath, projectRoot }) {
  const verified = await verifyBundleTool({ bundlePath, projectRoot });
  const compiled = await compileBundleTool({ bundlePath });
  return { status: 'full', bundlePath: compiled.bundlePath, verify: verified.summary, compile: { mode: compiled.mode || 'skeleton', errors: compiled.diagnostics?.errors ?? 0, coverage: compiled.coverage } };
}

async function loadCompiler() {
  const [compiler, util, schema] = await Promise.all([
    import(pathToFileURL(path.join(COMPILER_SRC, 'compiler.mjs')).href),
    import(pathToFileURL(path.join(COMPILER_SRC, 'util.mjs')).href),
    import(pathToFileURL(path.join(COMPILER_SRC, 'schema.mjs')).href),
  ]);
  return { compiler, util, schema };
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
    next: adapted
      ? ['compile_bundle 或 sync_project_bundle 更新产物', 'mount_bundle 查询孪生图景']
      : ['按 ONBOARDING 梳理结构', 'scaffold_bundle 生成骨架', '完善协议与注释后再编译'],
    guidance: readDoc('onboarding'),
  };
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
      project: { id, name: displayName, root: '.', tsconfig: tsFile, trackedGlobs, excludedGlobs },
      hierarchy: [], actors: [], channels: [], contracts: [],
      resources: [], effects: [], features: [], scenarios: [], outcomes: [],
      annotationIndex: [], runtimeModules: [], views: [],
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
    note: '协议骨架为空。必须由 Agent 按引导文档梳理 Feature/Scenario/Stage/Outcome、补充注释后再编译。',
    guidance: readDoc('onboarding'),
  };
}

export async function compileBundleTool({ bundlePath }) {
  const { compiler, schema } = await loadCompiler();
  const p = path.resolve(String(bundlePath || ''));
  if (!fs.existsSync(p)) throw new Error('bundle 文件不存在: ' + p);
  const bundle = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (bundle.kind !== 'ProjectBundle') throw new Error('文件不是 ProjectBundle: ' + p);
  if (!(bundle.protocol?.features || []).length) {
    return {
      status: 'needs-protocol',
      bundlePath: p,
      reason: 'protocol.features 为空，不能编译出有意义的功能地图',
      guidance: readDoc('onboarding'),
      next: ['get_guidance onboarding', '完善 protocol 与 @psil 注释', '再次 compile_bundle'],
    };
  }
  const protocolErrors = schema.checkProtocol(bundle.protocol);
  if (protocolErrors.length) {
    return { status: 'invalid-protocol', bundlePath: p, errors: protocolErrors, guidance: readDoc('bundle') };
  }
  const twin = compiler.compileBundle(p);
  bundle.twin = twin;
  bundle.integrity = twin.integrity || bundle.integrity;
  fs.writeFileSync(p, JSON.stringify(bundle));
  const errors = twin.diagnostics.filter((d) => d.severity === 'error');
  const warnings = twin.diagnostics.filter((d) => d.severity === 'warning');
  return {
    status: 'compiled',
    bundlePath: p,
    bytes: fs.statSync(p).size,
    formatVersion: twin.formatVersion,
    coverage: twin.coverage,
    diagnostics: {
      total: twin.diagnostics.length,
      errors: errors.length,
      warnings: warnings.length,
      sample: warnings.slice(0, 8).map((d) => ({ code: d.code, message: d.message, scenario: d.scenario || null, layer: d.layer || null })),
    },
    integrity: twin.integrity,
    note: errors.length ? '存在阻断性诊断，请先修正协议或实现' : '编译完成；警告按证据等级如实保留',
  };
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
