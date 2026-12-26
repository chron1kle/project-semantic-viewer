import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const serviceDir = path.resolve(import.meta.dirname, '..');
const serverPath = path.join(serviceDir, 'src', 'server.mjs');
const root = path.resolve(serviceDir, '..');
const realBundle = path.join(root, 'compiler', 'example', 'project-twin.json');
const fixtureRaw = JSON.parse(fs.readFileSync(realBundle, 'utf8'));
const expectedTwin = fixtureRaw.kind === 'ProjectBundle' ? fixtureRaw.twin : fixtureRaw;
const expectedFeatures = Object.keys(expectedTwin.features || {}).length;
const expectedModules = Object.keys(expectedTwin.runtimeModules || {}).length;
const firstFeatureId = Object.keys(expectedTwin.features || {})[0];
const firstModuleId = Object.keys(expectedTwin.runtimeModules || {})[0];
const firstModuleName = Object.values(expectedTwin.runtimeModules || {})[0]?.name || firstModuleId;
const decisionStage = Object.values(expectedTwin.stages || {}).find((stage) => stage.implementation?.decisionCount > 0);
const firstDecision = (expectedTwin.implementationGraph?.decisions || [])[0];

let checks = 0;
const failures = [];
function ok(cond, msg) {
  checks++;
  if (!cond) failures.push(msg);
}

const child = spawn(process.execPath, [serverPath, '--stdio'], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = '';
let stderr = '';
const pending = new Map();
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf(String.fromCharCode(10))) >= 0) {
    const line = buffer.slice(0, i).trim();
    buffer = buffer.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});
child.stderr.setEncoding('utf8');
child.stderr.on('data', (c) => { stderr += c; });

let nextId = 1;
function call(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + String.fromCharCode(10));
  });
}
async function tool(name, args = {}) {
  const res = await call('tools/call', { name, arguments: args });
  const result = res.result || {};
  const text = result.content?.[0]?.text || '';
  let data = text;
  try { data = JSON.parse(text); } catch { /* keep raw text */ }
  return { data, isError: !!result.isError, text };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 40 && !stderr.includes('[psil-mcp] ready'); i++) await sleep(50);

const init = await call('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'psil-test', version: '1' } });
ok(init.result?.serverInfo?.name === 'psil-semantic-viewer', 'initialize 返回正确的 serverInfo');
ok(init.result?.capabilities?.tools !== undefined, 'initialize 声明 tools 能力');

const list = await call('tools/list');
const toolNames = (list.result?.tools || []).map((t) => t.name);
const expectedTools = [
  'inspect_project', 'get_guidance', 'scaffold_bundle', 'compile_bundle', 'draft_interfaces',
  'sync_project_bundle', 'verify_bundle', 'full_bundle', 'export_mermaid', 'export_drawio',
  'mount_bundle', 'query_bundle', 'unmount_bundle', 'list_sessions',
];
ok(toolNames.length === 14, 'tools/list 返回全部 14 个工具');
for (const name of expectedTools) {
  ok(toolNames.includes(name), 'tools/list 包含 ' + name);
}
const guidanceTool = (list.result?.tools || []).find((t) => t.name === 'get_guidance');
const guidanceTopicSchema = guidanceTool?.inputSchema?.properties?.topic;
ok(
  guidanceTool?.description?.includes('topic="skill"') && guidanceTool?.description?.includes('A/B/C/D'),
  'get_guidance description 引导首次使用优先传 topic="skill"',
);
ok(
  Array.isArray(guidanceTopicSchema?.enum) && guidanceTopicSchema.enum[0] === 'skill' && guidanceTopicSchema.enum.length === 19,
  'get_guidance topic enum 将 skill 置于首位且保留全部 18 个兼容项',
);
ok(guidanceTopicSchema?.description?.includes('"skill"'), 'get_guidance inputSchema.properties.topic.description 引导传 "skill"');
const mountTool = (list.result?.tools || []).find((t) => t.name === 'mount_bundle');
ok(mountTool?.description.includes('unmount_bundle'), 'mount_bundle schema 明确提示必须手动卸载');
const queryTool = (list.result?.tools || []).find((t) => t.name === 'query_bundle');
ok(queryTool?.inputSchema?.properties?.operation?.enum?.includes('runtime_modules'), 'query_bundle schema 列出 operation 枚举');
ok(queryTool?.inputSchema?.properties?.operation?.enum?.length === 36, 'query_bundle 保持全部 36 个 operation 向后兼容');
const qArgsProps = queryTool?.inputSchema?.properties?.args?.properties || {};
ok(
  qArgsProps.depth?.description?.includes('-1 表示无限') && qArgsProps.depth?.description?.includes('0 仅当前包'),
  'query_bundle args.depth 描述修正为 -1 表示无限、0 仅当前包',
);
ok(
  JSON.stringify(qArgsProps.mode?.enum) === JSON.stringify(['auto', 'single', 'recursive']),
  'query_bundle args.mode 枚举包含 auto/single/recursive',
);
for (const key of ['module', 'moduleId', 'featureId', 'scenarioId', 'direction', 'maxDepth', 'view', 'viewId', 'target']) {
  ok(Boolean(qArgsProps[key]), 'query_bundle args schema 包含 ' + key);
}
const draftTool = (list.result?.tools || []).find((t) => t.name === 'draft_interfaces');
ok(
  draftTool?.description?.includes('TS 7') && draftTool?.description?.includes('TS 5.x'),
  'draft_interfaces 描述说明支持 TS 7 与 TS 5.x 双引擎回退',
);
ok(!fs.readFileSync(serverPath, 'utf8').includes('listDocs'), 'server.mjs 已清理未使用的 listDocs 导入');

const skillGuide = await tool('get_guidance', { topic: 'skill' });
const skillText = skillGuide.data?.content || '';
ok(!skillGuide.isError && skillGuide.data?.topic === 'skill' && skillGuide.data?.file?.endsWith('GLOBAL-SKILL.md'), 'get_guidance skill 返回全局 Skill 文档');
ok(
  skillText.includes('*.bundle.json') && skillText.includes('mount_bundle') && skillText.includes('query_bundle') && skillText.includes('unmount_bundle({ all: true })'),
  'get_guidance skill 包含禁整文件读 Bundle 与挂载卸载铁律',
);
ok(
  skillText.includes('Step 0') && skillText.includes('trace_flow') && skillText.includes('depthScore') && skillText.includes('SHALLOW_SKELETON_INTERFACE')
    && skillText.includes('boundaries.exposes') && skillText.includes('export_drawio') && skillText.includes('edgeFilter')
    && skillText.includes('compile_bundle({ bundlePath, verifySource: true })') && skillText.includes('psil.mjs') && skillText.includes('多进程并发'),
  'get_guidance skill 完整承载 A/B/C/D、反浅骨架、L0/L2、CLI 兜底与并发边界',
);
ok(
  !skillText.includes('{{') && !/(?:^|[\s`])\/project-semantic-viewer(?:\s|$|`)/.test(skillText) && !skillText.includes('mcp__psil-semantic-viewer__'),
  'get_guidance skill 保持客户端中立（无专有软引用、命令耦合或硬编码工具前缀）',
);

const testingGuide = await tool('get_guidance', { topic: 'testing' });
ok(!testingGuide.isError && testingGuide.data.content.includes('psil-tests'), 'get_guidance 返回 testing 工作流引导');
const guidance = await tool('get_guidance', { topic: 'onboarding' });
ok(!guidance.isError && guidance.data.content.includes('inspect_project'), 'get_guidance 返回适配引导全文');
const guideIndex = await tool('get_guidance', { topic: 'all' });
ok(guideIndex.data.docs.length === 18 && guideIndex.data.docs.every((d) => d.exists && d.bytes > 0), 'get_guidance all 返回全部 18 个文档且均存在非空');
ok(guideIndex.data.docs[0]?.topic === 'skill', 'get_guidance all 将 skill 列于首位');
for (const legacyTopic of guidanceTopicSchema.enum.filter((t) => t !== 'skill' && t !== 'all')) {
  const res = await tool('get_guidance', { topic: legacyTopic });
  ok(!res.isError && typeof res.data?.content === 'string' && res.data.content.length > 0, '兼容旧 topic: ' + legacyTopic);
}
const indexAlias = await tool('get_guidance', { topic: 'index' });
ok(!indexAlias.isError && Array.isArray(indexAlias.data?.docs) && indexAlias.data.docs.length === 18, 'get_guidance index 别名兼容');
const interfacesGuide = await tool('get_guidance', { topic: 'interfaces' });
ok(!interfacesGuide.isError && interfacesGuide.data.content.includes('Interface'), 'get_guidance interfaces 返回接口骨架规范');
const hierarchyGuide = await tool('get_guidance', { topic: 'hierarchy' });
ok(!hierarchyGuide.isError && hierarchyGuide.data.content.includes('subBundles'), 'get_guidance hierarchy 返回父+子 Bundle 规范');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-mcp-'));
fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'src', 'index.ts'), 'export function main() { console.log("hi"); }\n');
fs.writeFileSync(path.join(tmp, 'tsconfig.psil.json'), JSON.stringify({
  compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', allowJs: true, noEmit: true, skipLibCheck: true, types: [], lib: ['ESNext', 'DOM'] },
  include: ['src/**/*.ts'], exclude: [],
}, null, 2));

const inspected = await tool('inspect_project', { projectDir: tmp });
ok(!inspected.isError && inspected.data.fileCount >= 2, 'inspect_project 统计目标项目文件');
ok(inspected.data.adapted === false, 'inspect_project 识别为未适配项目');
ok(inspected.data.entryCandidates.some((f) => f.includes('index.ts')), 'inspect_project 发现入口候选');
ok(inspected.data.guidance?.content?.includes('Feature'), 'inspect_project 返回引导文档');

const scaffold = await tool('sync_project_bundle', { projectDir: tmp });
ok(!scaffold.isError && scaffold.data.status === 'needs-adaptation', 'sync_project_bundle 未适配时返回 needs-adaptation');
const bundlePath = scaffold.data.bundlePath;
ok(bundlePath && fs.existsSync(bundlePath), 'sync_project_bundle 返回真实 bundle 路径');
const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
ok(bundle.kind === 'ProjectBundle' && bundle.compilerConfig.tsconfig && Array.isArray(bundle.protocol.features), 'Bundle 内联编译配置与协议骨架');

const compiledEmpty = await tool('compile_bundle', { bundlePath });
ok(!compiledEmpty.isError && compiledEmpty.data.status === 'needs-protocol', '空协议时 compile_bundle 返回 needs-protocol 而不是编造产物');

const coordDir = path.join(tmp, 'coordinator');
const emptyProtocol = (id, extra = {}) => ({
  apiVersion: 'psil.dev/v0.5', kind: 'ProjectProtocol', project: { id, ...(extra.project || {}) },
  hierarchy: [], actors: [], channels: [], contracts: [], resources: [], effects: [],
  features: [], scenarios: [], outcomes: [], annotationIndex: [], runtimeModules: [], views: [], ...extra,
});
const wrapBundle = (protocol) => ({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', protocol, twin: null, integrity: null });
const coordPath = path.join(coordDir, 'project.bundle.json');
fs.mkdirSync(path.join(coordDir, 'a'), { recursive: true });
fs.mkdirSync(path.join(coordDir, 'b'), { recursive: true });
fs.writeFileSync(coordPath, JSON.stringify(wrapBundle(emptyProtocol('project:root', {
  project: { id: 'project:root', name: 'Coordinator', subBundles: [
    { id: 'project:a', path: 'a/project.bundle.json', role: 'ui', responsibilities: ['UI'] },
    { id: 'project:b', path: 'b/project.bundle.json', role: 'api', responsibilities: ['API'] },
  ] },
}))));
for (const name of ['a', 'b']) fs.writeFileSync(path.join(coordDir, name, 'project.bundle.json'), JSON.stringify(wrapBundle(emptyProtocol('project:' + name))));
const coordCompiled = await tool('compile_bundle', { bundlePath: coordPath });
ok(!coordCompiled.isError && coordCompiled.data.status === 'compiled' && coordCompiled.data.mode === 'skeleton', 'compile_bundle 接受零功能但声明 subBundles 的顶层协调 Bundle');
ok(coordCompiled.data.bundleHierarchy?.role === 'coordinator' && coordCompiled.data.bundleHierarchy.subBundleCount === 2, 'compile_bundle 返回 bundleHierarchy 摘要');
await tool('mount_bundle', { bundlePath: coordPath, sessionId: 'coordinator' });
const hierarchyQuery = await tool('query_bundle', { sessionId: 'coordinator', operation: 'hierarchy' });
const hierarchyData = JSON.parse(hierarchyQuery.data.text);
ok(!hierarchyQuery.isError && hierarchyData.available && hierarchyData.subBundles.length === 2 && hierarchyData.subBundles[0].role === 'ui', 'query_bundle hierarchy 返回子 Bundle 树');
const coordBrief = await tool('query_bundle', { sessionId: 'coordinator', operation: 'brief' });
const coordBriefData = JSON.parse(coordBrief.data.text);
ok(coordBriefData.hierarchy?.available && coordBriefData.hierarchy.subBundleCount === 2, 'brief 内嵌父子 Bundle 摘要');
await tool('unmount_bundle', { sessionId: 'coordinator' });

const mounted = await tool('mount_bundle', { bundlePath: realBundle });
ok(!mounted.isError && mounted.data.sessionId === 'default', 'mount_bundle 挂载真实 Bundle');
ok(mounted.data.lifecycle.autoUnmount === false && mounted.data.lifecycle.warning.includes('unmount_bundle'), 'mount 返回手动卸载警告');
ok(mounted.data.overview.counts.features === expectedFeatures, 'overview 返回正确的 Feature 数量');
ok(mounted.data.overview.counts.runtimeModules === expectedModules, 'overview 返回正确的运行时模块数量');

const overview = await tool('query_bundle', { operation: 'overview' });
ok(!overview.isError && overview.data.operation === 'overview', 'query_bundle overview 可用');
const features = await tool('query_bundle', { operation: 'features' });
ok(features.text.includes(firstFeatureId), 'query_bundle features 返回功能列表');
const modules = await tool('query_bundle', { operation: 'runtime_modules' });
ok(modules.text.includes(firstModuleId), 'query_bundle runtime_modules 返回模块列表');
const searched = await tool('query_bundle', { operation: 'search', args: { q: firstModuleName } });
ok(searched.text.includes(firstModuleId), 'query_bundle search 跨实体搜索');
const deepSearched = await tool('query_bundle', { operation: 'search', args: { q: firstDecision?.condition || 'payment.declined' } });
ok(deepSearched.text.includes('decision') && deepSearched.text.includes(firstDecision.symbol), 'query_bundle search 覆盖方法内条件');
const granularity = await tool('query_bundle', { operation: 'granularity' });
ok(!granularity.isError && granularity.text.includes('hotspots') && granularity.text.includes('branchCoverage'), 'query_bundle granularity 返回深粒度覆盖率与热点');
const flow = await tool('query_bundle', { operation: 'flow', args: { id: decisionStage?.id } });
const flowText = typeof flow.data?.text === 'string' ? flow.data.text : flow.text;
ok(!flow.isError && flowText.includes('"decisions"') && flowText.includes(decisionStage.implementation.symbol), 'query_bundle flow 返回 Stage 方法内条件');
const symbolInfo = await tool('query_bundle', { operation: 'symbol', args: { symbol: firstDecision.symbol } });
ok(!symbolInfo.isError && symbolInfo.text.includes('outgoingCalls') && symbolInfo.text.includes('decisionTree'), 'query_bundle symbol 返回符号 / 调用 / 条件树');
const branches = await tool('query_bundle', { operation: 'branches', args: { symbol: firstDecision.symbol } });
ok(!branches.isError && branches.text.includes(firstDecision.condition), 'query_bundle branches 返回分支列表');
const types = await tool('query_bundle', { operation: 'types' });
ok(!types.isError && types.text.includes('[]'), 'query_bundle types 在无类型声明时返回空列表');
const astInterfaces = await tool('query_bundle', { operation: 'interfaces' });
const astInterfacesData = JSON.parse(astInterfaces.data.text);
ok(!astInterfaces.isError && astInterfacesData.total === 0 && astInterfacesData.note.includes('没有接口骨架'), 'query_bundle interfaces 在 AST 模式返回空列表与说明而不是报错');

const skeletonSrc = path.join(root, 'compiler', 'example', 'testing-case.bundle.json');
const skeletonCopy = path.join(tmp, 'skeleton.bundle.json');
const skeletonBundle = JSON.parse(fs.readFileSync(skeletonSrc, 'utf8'));
for (const sc of skeletonBundle.protocol.scenarios) for (const st of sc.stages) st.name = st.name || st.id;
fs.writeFileSync(skeletonCopy, JSON.stringify(skeletonBundle));
const skeletonCompiled = await tool('compile_bundle', { bundlePath: skeletonCopy });
ok(!skeletonCompiled.isError, 'compile_bundle 编译骨架模式 Bundle');
const skeletonMounted = await tool('mount_bundle', { bundlePath: skeletonCopy, sessionId: 'skeleton' });
ok(!skeletonMounted.isError && skeletonMounted.data.overview.counts.interfaces === 1, 'overview 返回接口骨架数量');
const ifaces = await tool('query_bundle', { sessionId: 'skeleton', operation: 'interfaces' });
const ifaceData = JSON.parse(ifaces.data.text);
ok(ifaceData.mode === 'skeleton' && ifaceData.total === 1 && ifaceData.interfaces[0].id === 'if:v/Add@1', 'query_bundle interfaces 列出接口骨架');
ok(ifaceData.interfaces[0].links[0] === 'add.test.mjs#run' && ifaceData.interfaces[0].testRef === 'psil-tests/add.test.mjs', 'interfaces 行包含 links 与 testRef');
ok(ifaceData.interfaces[0].test?.status === 'passed' && ifaceData.testSummary?.passed === 1, 'interfaces 行与摘要带出 testReport 结果');
const ifaceFiltered = await tool('query_bundle', { sessionId: 'skeleton', operation: 'interfaces', args: { q: 'no-such-thing' } });
ok(JSON.parse(ifaceFiltered.data.text).matched === 0, 'interfaces 支持 q 过滤');
const ifaceOne = await tool('query_bundle', { sessionId: 'skeleton', operation: 'interface', args: { id: 'v/Add@1' } });
const ifaceOneData = JSON.parse(ifaceOne.data.text);
ok(ifaceOneData.found === true && ifaceOneData.interface.id === 'if:v/Add@1' && ifaceOneData.testResult?.status === 'passed', 'query_bundle interface 返回单个接口详情（接受省略 if: 前缀的 ID）');
ok(ifaceOneData.bindings.some((b) => b.guarantee === 'verified-by-test'), 'interface 详情带出绑定保证等级');
const ifaceMissing = await tool('query_bundle', { sessionId: 'skeleton', operation: 'interface', args: { id: 'if:nope@1' } });
ok(JSON.parse(ifaceMissing.data.text).found === false, 'interface 未命中时返回 found:false 与提示');
await tool('unmount_bundle', { sessionId: 'skeleton' });

const behaviorProtocol = JSON.parse(fs.readFileSync(path.join(root, 'compiler', 'example', 'behavior-project.psil.json'), 'utf8'));
const behaviorDir = path.join(tmp, 'behavior');
fs.mkdirSync(path.join(behaviorDir, 'src'), { recursive: true });
fs.writeFileSync(path.join(behaviorDir, 'src', 'order.ts'), 'export const a = 1;\n');
fs.writeFileSync(path.join(behaviorDir, 'src', 'extra.ts'), 'export const b = 2;\nexport const c = 3;\n');
fs.mkdirSync(path.join(behaviorDir, 'tools'), { recursive: true });
fs.writeFileSync(path.join(behaviorDir, 'tools', 'bash.ts'), 'export const bash = 1;\n');
const behaviorBundlePath = path.join(behaviorDir, 'project.bundle.json');
fs.writeFileSync(behaviorBundlePath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: behaviorProtocol.project, compilerConfig: {}, protocol: behaviorProtocol }));
const behaviorCompiled = await tool('compile_bundle', { bundlePath: behaviorBundlePath });
ok(!behaviorCompiled.isError, 'compile_bundle 编译带分支与类型状态声明的 Bundle');
await tool('mount_bundle', { bundlePath: behaviorBundlePath, sessionId: 'behavior' });
const bOverview = await tool('query_bundle', { sessionId: 'behavior', operation: 'overview' });
const bOverviewData = JSON.parse(bOverview.data.text);
ok(bOverviewData.integrity.semanticHashCount === 2 && !bOverviewData.integrity.semanticHashes, 'overview 不再返回逐接口哈希，只返回数量');
ok(bOverviewData.coverage.territory?.files >= 3 && bOverviewData.diagnosticsDigest.length > 0, 'overview 带 territory 摘要与诊断分组');
const brief = await tool('query_bundle', { sessionId: 'behavior', operation: 'brief' });
const briefData = JSON.parse(brief.data.text);
ok(briefData.features[0].explain.includes('授权') && briefData.features[0].requirements.length === 2, 'brief 返回 Feature 叙事与需求');
ok(briefData.features[0].scenarios[0].includes('已授权 (success)') && briefData.features[0].keyFiles.includes('src/payment.ts'), 'brief 返回场景→结果与关键文件');
ok(briefData.dataModel.some((t) => t.startsWith('Payment') && t.includes('status∈{authorized|declined|timedOut}')), 'brief 返回带状态域的数据模型');
ok(briefData.blindSpots.unmappedDirs.some((d) => d.dir.includes('tools')) || briefData.blindSpots.fileCoverage < 1, 'brief 暴露未建模目录（盲区）');
ok(briefData.project.purpose && Array.isArray(briefData.narrativeGaps), 'brief 返回项目目的与叙事缺口');
const cmap = await tool('query_bundle', { sessionId: 'behavior', operation: 'coverage_map', args: { q: 'tools' } });
const cmapData = JSON.parse(cmap.data.text);
ok(cmapData.available && cmapData.byDir.every((d) => d.dir.includes('tools')) && cmapData.byDir[0].fileCoverage === 0, 'coverage_map 按目录过滤并显示 0 覆盖');
const locFile = await tool('query_bundle', { sessionId: 'behavior', operation: 'locate', args: { file: 'tools/bash.ts' } });
const locFileData = JSON.parse(locFile.data.text);
ok(locFileData.file.mapped === false && locFileData.file.note.includes('没有信息'), 'locate 对未映射文件如实说明没有信息');
const locSym = await tool('query_bundle', { sessionId: 'behavior', operation: 'locate', args: { symbol: 'authorizePayment' } });
const locSymData = JSON.parse(locSym.data.text);
ok(locSymData.symbol.stages[0].id === 'stage:pay/submit-payment/authorize' && locSymData.symbol.decisions.length === 4, 'locate 按符号反查 Stage 与分支');
const locQ = await tool('query_bundle', { sessionId: 'behavior', operation: 'locate', args: { q: 'declined' } });
const locQData = JSON.parse(locQ.data.text);
ok(locQData.matches.some((m) => m.kind === 'decision') && locQData.matches.some((m) => m.kind === 'type'), 'locate 按关键词跨 Feature / 类型状态 / 分支条件排序命中');
const locBlind = await tool('query_bundle', { sessionId: 'behavior', operation: 'locate', args: { q: 'bash' } });
ok(JSON.parse(locBlind.data.text).possibleUnmappedFiles?.some((f) => f.file.includes('tools/bash.ts')), 'locate 无命中时提示可能落在未映射文件 / 目录');
const byState = await tool('query_bundle', { sessionId: 'behavior', operation: 'branches', args: { type: 'Payment', value: 'timedOut' } });
ok(JSON.parse(byState.data.text).data.length === 1, 'branches 支持按类型与状态值过滤');
const typeState = await tool('query_bundle', { sessionId: 'behavior', operation: 'type', args: { typeId: 'Order' } });
ok(JSON.parse(typeState.data.text).data.stateUsage.status.unreferenced.includes('cancelled'), 'type 返回状态使用情况并标出未引用状态');
const bDiag = await tool('query_bundle', { sessionId: 'behavior', operation: 'diagnostics' });
ok(Array.isArray(JSON.parse(bDiag.data.text).groups), 'diagnostics 返回按 code+layer 的分组');
await tool('unmount_bundle', { sessionId: 'behavior' });

const verifyProtoSrc = JSON.parse(fs.readFileSync(path.join(root, 'compiler', 'example', 'behavior-verify.psil.json'), 'utf8'));
const verifyBundleCopy = path.join(tmp, 'verify-copy.bundle.json');
fs.cpSync(path.join(root, 'compiler', 'example', 'behavior-src'), path.join(tmp, 'behavior-src'), { recursive: true });
verifyProtoSrc.project.root = 'behavior-src';
fs.writeFileSync(verifyBundleCopy, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: verifyProtoSrc.project, compilerConfig: {}, protocol: verifyProtoSrc }));
const drafted = await tool('draft_interfaces', { bundlePath: verifyBundleCopy, apply: true, candidates: false });
ok(!drafted.isError && drafted.data.stats?.keptBranches >= 3 && drafted.data.applied?.interfacesPopulated === 1, 'draft_interfaces 起草并按非破坏性方式合入 Bundle');
const verifiedCompile = await tool('compile_bundle', { bundlePath: verifyBundleCopy, verifySource: true });
ok(!verifiedCompile.isError && verifiedCompile.data.sourceCheck?.checked === true && verifiedCompile.data.sourceCheck?.verifiedInterfaces >= 1, 'compile_bundle verifySource=true 运行源码核对并升级一致接口');

// Strict release gate & dryRun on MCP compile_bundle / verify_bundle / brief
const rawBeforeDryRun = fs.readFileSync(verifyBundleCopy, 'utf8');
const strictDryCompile = await tool('compile_bundle', { bundlePath: verifyBundleCopy, verifySource: true, strict: true, dryRun: true, now: '2026-12-14' });
ok(!strictDryCompile.isError && strictDryCompile.data.dryRun === true && strictDryCompile.data.written === false && strictDryCompile.data.releaseGate?.strict === true, 'MCP compile_bundle 支持 strict + dryRun 并返回 releaseGate 且零写盘');
ok(fs.readFileSync(verifyBundleCopy, 'utf8') === rawBeforeDryRun, 'MCP compile_bundle dryRun=true 不修改磁盘上的 Bundle 文件');
const strictVerify = await tool('verify_bundle', { bundlePath: verifyBundleCopy, strict: true, now: '2026-12-14' });
ok(!strictVerify.isError && strictVerify.data.releaseGate?.strict === true && typeof strictVerify.data.releaseGate?.passed === 'boolean', 'MCP verify_bundle 支持 strict 并透出 releaseGate 汇总');

const exportedInline = await tool('export_mermaid', { bundlePath: verifyBundleCopy, mode: 'single', detail: 'detailed', layout: 'deps-top' });
ok(!exportedInline.isError && exportedInline.data.syntaxCheck?.valid === true && exportedInline.data.content?.includes('```mermaid'), 'export_mermaid 返回合法 Markdown 与 Mermaid 图');
const mermaidOutFile = path.join(tmp, 'exported-diagram.md');
const exportedFile = await tool('export_mermaid', { bundlePath: verifyBundleCopy, mode: 'single', detail: 'flow', outPath: mermaidOutFile });
ok(!exportedFile.isError && exportedFile.data.outPath && fs.existsSync(mermaidOutFile) && fs.readFileSync(mermaidOutFile, 'utf8').includes('flowchart TB'), 'export_mermaid 支持写入 outPath 文件');
const queryMermaid = await tool('query_bundle', { operation: 'mermaid', args: { detail: 'interfaces', format: 'mermaid' } });
ok(!queryMermaid.isError && queryMermaid.text.includes('flowchart TB'), 'query_bundle operation=mermaid 返回轻量 Mermaid 预览');

const drawioOutFile = path.join(tmp, 'exported-diagram.drawio');
const exportedDrawio = await tool('export_drawio', { bundlePath: verifyBundleCopy, mode: 'single', detail: 'detailed', outPath: drawioOutFile });
ok(!exportedDrawio.isError && exportedDrawio.data.xmlCheck?.valid === true && exportedDrawio.data.outPath && fs.existsSync(drawioOutFile) && fs.readFileSync(drawioOutFile, 'utf8').includes('<mxfile'), 'export_drawio 生成合法 .drawio 文件并支持写入 outPath');

const granularityGuide = await tool('get_guidance', { topic: 'granularity' });
ok(!granularityGuide.isError && granularityGuide.data.content.includes('Decision') && granularityGuide.data.content.includes('TypeRecord'), 'get_guidance 返回实现细节层引导');
const behaviorGuide = await tool('get_guidance', { topic: 'behavior' });
ok(!behaviorGuide.isError && behaviorGuide.data.content.includes('discriminants'), 'get_guidance 返回行为声明引导');
const draftGuide = await tool('get_guidance', { topic: 'draft' });
ok(!draftGuide.isError && draftGuide.data.content.includes('verified-source'), 'get_guidance 返回 draft 与 verify-source 适用场景引导');
const diag = await tool('query_bundle', { operation: 'diagnostics', args: { severity: 'warning', limit: 3 } });
ok(diag.text.includes('total'), 'query_bundle diagnostics 支持过滤与限制');
const tiny = await tool('query_bundle', { operation: 'features', budget: 500 });
ok(tiny.text.includes('truncated'), 'query_bundle 输出超预算时截断');
// Phase 4 & 5 MCP upgrades: scaffold Skeleton-first template, interface depth counts, coverage_map depthScore, diagnostics code/layer filter, trace_flow
const scaffoldTmpDir = path.join(tmp, 'scaffold-v5');
fs.mkdirSync(path.join(scaffoldTmpDir, 'src'), { recursive: true });
fs.writeFileSync(path.join(scaffoldTmpDir, 'src', 'app.ts'), 'export function boot() { return 1; }\n');
const scafRes = await tool('scaffold_bundle', { projectDir: scaffoldTmpDir });
const scafJson = JSON.parse(fs.readFileSync(scafRes.data.bundlePath, 'utf8'));
ok(!scafRes.isError && Array.isArray(scafJson.protocol.interfaces) && Array.isArray(scafJson.protocol.project.territory) && 'purpose' in scafJson.protocol.project, 'scaffold_bundle 默认产出 Skeleton+Hierarchy-first 模板');

await tool('mount_bundle', { bundlePath: verifyBundleCopy, sessionId: 'verify-depth' });
const briefCheck = await tool('query_bundle', { sessionId: 'verify-depth', operation: 'brief' });
ok(!briefCheck.isError && briefCheck.text.includes('releaseGate'), 'MCP brief 透出 releaseGate 状态');
const vdIfaces = JSON.parse((await tool('query_bundle', { sessionId: 'verify-depth', operation: 'interfaces' })).data.text);
ok(vdIfaces.interfaces.every((i) => typeof i.branchCount === 'number' && typeof i.callCount === 'number' && typeof i.linkCount === 'number') && vdIfaces.interfaces.some((i) => i.branchCount >= 3 && i.signature), 'interfaces 列表行返回 branchCount/callCount/linkCount 与 signature');
const vdCmap = JSON.parse((await tool('query_bundle', { sessionId: 'verify-depth', operation: 'coverage_map' })).data.text);
ok(vdCmap.summary.modelingDepth?.depthScore === 'deep' && vdCmap.byFile.some((f) => f.depthScore === 'deep' && f.branchCount >= 3), 'coverage_map 输出文件级与包级 depthScore=deep 建模深度');
const vdDiagByCode = JSON.parse((await tool('query_bundle', { sessionId: 'verify-depth', operation: 'diagnostics', args: { code: 'PATH_DIVERGENCE', layer: 'tested' } })).data.text);
ok(vdDiagByCode.rows.every((r) => r.code === 'PATH_DIVERGENCE' && r.layer === 'tested'), 'diagnostics 支持按 code 与 layer 精确过滤');
await tool('unmount_bundle', { sessionId: 'verify-depth' });

// Federated trace_flow over L0 exposes -> L2 implements/provides -> L2 consumes/requires
const tfDir = path.join(tmp, 'trace-flow');
for (const sub of ['l0', 'prov', 'call']) fs.mkdirSync(path.join(tfDir, sub), { recursive: true });
const tfCoordPath = path.join(tfDir, 'project.bundle.json');
fs.writeFileSync(path.join(tfDir, 'l0/project.bundle.json'), JSON.stringify(wrapBundle(emptyProtocol('project:tf-l0', {
  project: { id: 'project:tf-l0', parentBundle: '../project.bundle.json' },
  contracts: [{ id: 'contract:tf/Plan@1', name: 'Plan', explain: '规划契约' }],
}))));
fs.writeFileSync(path.join(tfDir, 'prov/project.bundle.json'), JSON.stringify(wrapBundle(emptyProtocol('project:tf-prov', {
  project: { id: 'project:tf-prov', parentBundle: '../project.bundle.json' },
  runtimeModules: [{
    id: 'runtime:tf-prov/Svc', name: 'Svc', symbols: [{ file: 'src/s.ts', symbol: 'plan' }],
    provides: [{ capability: 'planner-cap', contract: 'contract:tf/Plan@1', facet: 'planner' }],
  }],
  interfaces: [{
    id: 'if:tf-prov/plan@1', name: 'plan', links: [{ file: 'src/s.ts', symbol: 'plan', kind: 'function' }],
    input: 'contract:tf/Plan@1', explain: '执行规划',
  }],
}))));
fs.writeFileSync(path.join(tfDir, 'call/project.bundle.json'), JSON.stringify(wrapBundle(emptyProtocol('project:tf-call', {
  project: { id: 'project:tf-call', parentBundle: '../project.bundle.json' },
  runtimeModules: [{
    id: 'runtime:tf-call/Disp', name: 'Disp', symbols: [{ file: 'src/d.ts', symbol: 'dispatch' }],
    requires: [{ capability: 'planner-cap', contract: 'contract:tf/Plan@1', purpose: '请求前规划' }],
  }],
}))));
fs.writeFileSync(tfCoordPath, JSON.stringify(wrapBundle(emptyProtocol('project:tf-root', {
  project: {
    id: 'project:tf-root', name: 'TF Root',
    subBundles: [
      { id: 'project:tf-l0', path: 'l0/project.bundle.json', boundaries: { exposes: ['contract:tf/Plan@1'] } },
      { id: 'project:tf-prov', path: 'prov/project.bundle.json', boundaries: { consumes: ['contract:tf/Plan@1'], implements: [{ contract: 'contract:tf/Plan@1', capability: 'planner-cap' }] } },
      { id: 'project:tf-call', path: 'call/project.bundle.json', boundaries: { consumes: [{ contract: 'contract:tf/Plan@1', purpose: '调用规划服务' }] } },
    ],
  },
  contracts: [{ id: 'contract:tf/Plan@1', name: 'Plan', explain: '规划契约' }],
}))));
await tool('compile_bundle', { bundlePath: tfCoordPath });
await tool('mount_bundle', { bundlePath: tfCoordPath, sessionId: 'tf' });
const tfRes = JSON.parse((await tool('query_bundle', { sessionId: 'tf', operation: 'trace_flow', args: { contract: 'Plan' } })).data.text);
ok(
  tfRes.available
  && tfRes.contractFlows[0]?.definedByL0.includes('project:tf-l0')
  && tfRes.contractFlows[0]?.implementedByL2.includes('project:tf-prov')
  && tfRes.contractFlows[0]?.consumedBy.some((c) => c.bundleId === 'project:tf-call')
  && tfRes.runtimeEdges.some((e) => e.from === 'project:tf-call' && e.to === 'project:tf-prov'),
  'query_bundle trace_flow 串联 L0 定义方 -> L2 实现方 -> L2 调用方与运行时边',
);
const rtDrawio = await tool('export_drawio', { bundlePath: tfCoordPath, mode: 'recursive', detail: 'overview', edgeFilter: 'runtime' });
ok(!rtDrawio.isError && rtDrawio.data.xmlCheck?.valid && rtDrawio.data.stats?.crossBundleEdges === 0 && rtDrawio.data.stats?.runtimeCallEdges >= 1, 'MCP export_drawio 支持 edgeFilter=runtime');
await tool('unmount_bundle', { sessionId: 'tf' });

const sessionsBefore = await tool('list_sessions');
ok(sessionsBefore.data.length === 1, 'list_sessions 显示已挂载会话');

const unmounted = await tool('unmount_bundle', { all: true });
ok(unmounted.data.unmounted.includes('default') && unmounted.data.remaining === 0, 'unmount_bundle all 解除全部挂载');
const afterUnmount = await tool('query_bundle', { operation: 'overview' });
ok(afterUnmount.isError && afterUnmount.text.includes('未挂载'), '卸载后查询报错并提示重新挂载');
const sessionsAfter = await tool('list_sessions');
ok(sessionsAfter.data.length === 0, '卸载后 list_sessions 为空');

child.kill();
fs.rmSync(tmp, { recursive: true, force: true });

if (failures.length) {
  console.error('FAIL · ' + failures.length + '/' + checks);
  for (const f of failures) console.error('  - ' + f);
  if (stderr.includes('Error')) console.error(stderr.slice(-800));
  process.exitCode = 1;
} else {
  console.log('ALL PASS · ' + checks + ' checks · PSIL MCP service');
}
