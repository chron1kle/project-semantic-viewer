import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compile, compileBundle } from '../src/compiler.mjs';
import { validateBundleHierarchy } from '../src/hierarchy.mjs';
import { migrateProtocol } from '../src/migrator.mjs';
import { parseAnnotations } from '../src/annotations.mjs';
import { checkProtocol, checkTwin } from '../src/schema.mjs';
import { comparePath, declaredOrder, detectStageCycles } from '../src/paths.mjs';
import { validateModel } from '../src/validator.mjs';
import { query, TOOLS } from '../src/queries.mjs';
import { buildView, mermaid, renderFeature, renderHtml } from '../src/maps.mjs';
import { exportMermaid } from '../src/export-mermaid.mjs';
import { exportDrawio } from '../src/export-drawio.mjs';
import { KIND_CANONICAL } from '../src/ts5-adapter.mjs';
import { parseRunnerArgs, runTests } from '../../testing/scripts/run.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
const ok = (condition, message) => {
  checks++;
  if (!condition) throw new Error(`FAIL ${message}`);
  console.log(`PASS ${message}`);
};

const twin = compile(path.join(root, 'example/project.psil.json'));

ok(twin.formatVersion === '0.5.0' && twin.format === 'psil-feature-twin', 'Twin 使用 0.5 Feature-first 格式');
ok(checkTwin(twin).length === 0, 'Twin 通过 v0.5 JSON Schema 校验');
ok(Object.keys(twin.features).length === 3, '示例覆盖三个 Feature');
ok(Object.keys(twin.scenarios).length === 7, '示例覆盖七个 Scenario');
ok(Object.keys(twin.stages).length === 22 && Object.keys(twin.outcomes).length === 7, 'Stage / Outcome 实体齐备');
ok(Object.values(twin.stages).every((s) => s.binding?.status === 'resolved'), '每个 Stage 都有 AST 实现绑定');
ok(twin.coverage.stageBindingCoverage === 1, 'stageBindingCoverage 为 1');
ok(twin.coverage.featureCoverage === 1 && twin.coverage.scenarioCoverage === 1, 'Feature / Scenario 覆盖率为 1');
ok(twin.coverage.outcomeEvidenceCoverage > 0 && twin.coverage.outcomeEvidenceCoverage < 1, 'Outcome 证据覆盖率如实反映未测试 Outcome');
ok(twin.coverage.semanticCompressionRate > 0 && twin.coverage.evidenceScale.resolvedCalls > 0, `主 KPI 改为语义压缩率，调用数降为证据规模 (rate=${twin.coverage.semanticCompressionRate}, resolvedCalls=${twin.coverage.evidenceScale.resolvedCalls}, provider=${twin.build.provider})`);
ok(twin.build.provider.startsWith('ts-ast@'), `复用 TS AST Provider（支持 TS 7 / TS 5.x 双引擎，当前：${twin.build.provider}）`);
ok(!twin.diagnostics.some((d) => d.severity === 'error'), '示例没有阻断性诊断');
const acceptedExit = twin.outcomes['outcome:ordering/order-accepted'].exits.find((e) => e.scenario === 'scenario:ordering/submit-order/success');
ok(acceptedExit.exitKinds.includes('http-response') && acceptedExit.evidenceIds.length > 0, '出口解析把 HTTP Response 与 AST 证据绑定到 Outcome');

const success = 'scenario:ordering/submit-order/success';
const successPath = twin.paths[success];
ok(['declared', 'staticAnnotated', 'staticSliced', 'tested', 'runtime'].every((k) => Array.isArray(successPath[k])), 'paths 区分五层路径');
ok(successPath.declared.length === 5 && successPath.comparison.status === 'aligned', '成功路径声明 / 注解 / 切片 / 测试 / 运行对齐');
ok(successPath.comparison.layers.staticSliced.missing.length === 0, 'staticSliced 来自真实入口切片，而非仅注解存在');
ok(Object.keys(successPath.comparison.layers).every((k) => Array.isArray(successPath.comparison.layers[k].missing) && Array.isArray(successPath.comparison.layers[k].extra) && Array.isArray(successPath.comparison.layers[k].orderChanged)), '逐层输出 missing / extra / orderChanged');
ok(twin.diagnostics.some((d) => d.code === 'PATH_DIVERGENCE' && ['tested', 'runtime'].includes(d.layer)), '未测试 / 未观察路径产生 PATH_DIVERGENCE');
ok(twin.evidence.every((e) => !['runtime-observed', 'trace-observed'].includes(e.guarantee) || e.source === 'runtime'), '证据保证等级没有被越级提升');
ok(twin.integrity.protocolHash?.length === 64 && twin.integrity.featureModelHash?.length === 64, '保留协议 Hash 并新增功能模型 Hash');
ok(twin.integrity.artifactHash?.length === 64 && Object.keys(twin.integrity.semanticHashes).length === 4, '保留逐文件语义 Hash 与产物 Hash');
ok(twin.claims.every((c) => ['verified', 'unknown'].includes(c.status)) && twin.claims.some((c) => c.status === 'verified'), 'Claim / Guarantee 纪律保留');

const features = query(twin, 'list_features', {});
ok(features.twinVersion === '0.5.0' && 'sourceRevision' in features && 'truncated' in features && 'nextCursor' in features, '查询信封保留 0.4 字段');
ok(features.data.length === 3 && Array.isArray(features.guarantees), 'list_features 是默认功能目录入口');
ok(query(twin, 'explain_feature', { id: 'feature:ordering/submit-order' }).data.actorDetails.length === 2, 'explain_feature 返回 Actor / Input / Outcome');
ok(query(twin, 'list_scenarios', { feature: 'feature:billing/import-statement' }).data.length === 2, 'list_scenarios 可按 Feature 过滤');
ok(query(twin, 'trace_scenario', { id: success }).data.chain.length === 5, 'trace_scenario 按 Stage Chain 遍历');
ok(query(twin, 'compare_declared_and_observed_path', { id: success }).data.comparison.status === 'aligned', 'compare_declared_and_observed_path 可用');
ok(query(twin, 'get_feature_input_contract', { id: 'feature:ordering/submit-order' }).data.contract.fields.includes('orderId'), 'get_feature_input_contract 返回输入契约字段');
ok(query(twin, 'get_feature_outcomes', { id: 'feature:identity/reset-password' }).data.length === 2, 'get_feature_outcomes 返回对外结果');
const stageId = 'stage:ordering/submit-order/authorize-payment';
const stageInfo = query(twin, 'get_stage_implementation', { id: stageId }).data;
ok(stageInfo.binding.symbol?.includes('authorizePayment') && stageInfo.evidence.length > 0, 'get_stage_implementation 返回绑定与证据');
const impact = query(twin, 'analyze_feature_impact', { symbol: stageInfo.binding.symbol }).data;
ok(impact.features.includes('feature:ordering/submit-order') && impact.outcomes.includes('outcome:ordering/order-accepted'), 'analyze_feature_impact 沿符号 → Stage → Scenario → Feature → Outcome');
const edit = query(twin, 'get_edit_contract', { symbol: stageInfo.binding.symbol }).data;
ok(edit.mustPreserve.some((x) => x.binding) && edit.forbiddenOutcomeChanges.length > 0, 'get_edit_contract 返回必须维持的绑定与禁止改变的 Outcome');
ok(query(twin, 'get_internal_call_slice', { stageId }).data.edges.length > 0, 'get_internal_call_slice 作为阶段下钻工具');
ok(TOOLS[0] === 'list_features' && TOOLS.includes('get_internal_call_slice') && !TOOLS.includes('get_call_chain'), 'MCP 工具以 list_features 为入口，调用图仅作下钻');

const featureChain = renderFeature(twin, 'feature:ordering/submit-order');
ok(featureChain.startsWith('flowchart LR') && featureChain.includes('-.->|failure:PaymentDeclined|'), '地图按 after / 失败映射渲染功能链');
for (const view of ['view:features', 'view:feature-chain', 'view:stage', 'view:evidence']) {
  const v = buildView(twin, view, { feature: 'feature:ordering/submit-order', stage: stageId, id: view });
  ok(v.nodes.length > 0 && v.edges.length > 0, `${view} 有可展示节点与边`);
}
const flowMap = buildView(twin, 'view:flow', { id: 'view:flow', stage: 'stage:ordering/submit-order/validate-cart' });
ok(flowMap.nodes.some((node) => node.kind === 'decision') && flowMap.nodes.some((node) => node.kind === 'exit'), 'view:flow 渲染方法内条件与出口');
ok(buildView(twin, 'view:types', { id: 'view:types' }).nodes.length === 0, 'view:types 在无类型声明时诚实为空');
ok(mermaid(buildView(twin, 'view:features')).startsWith('flowchart LR'), '视图可输出 Mermaid');
const html = renderHtml(twin);
ok(html.includes('功能全景') && html.includes('view:feature-chain') && html.includes('staticSliced') && html.length > 20000, 'HTML 地图首屏为功能目录并含四层视图');

const draft = migrateProtocol(path.join(root, 'example/legacy-project.psil.json'));
ok(draft.migration.status === 'needs-human-review' && draft.migration.neverAutoApply === true, '旧注释 / Entity 迁移只输出人工确认草案');
ok(draft.features.length === 2 && draft.stages.length >= 2, '旧 usecase / capability 迁移为 Feature / Stage 草案');
ok(draft.stages.some((s) => s.binding?.symbol === 'submitOrder'), 'annotationIndex 中的符号进入 Stage 草案');
ok(draft.migration.requiresHumanReview.includes('outcome.kind') && draft.migration.requiresHumanReview.includes('scenario.trigger'), '迁移器显式要求人工确认 Scenario 与 Outcome');

const source = `/**\n * @psil.stage scenario:ordering/submit-order/success#authorize-payment\n * @psil.scenario scenario:ordering/submit-order/success\n * @psil.implements feature:payment/authorize\n * @psil.symbol authorizePayment\n * @psil.effect external-call resource:payment-provider\n * @psil.failure PaymentDeclined -> outcome:ordering/payment-declined\n */`;
const parsed = parseAnnotations(source, 'src/order.ts')[0];
ok(parsed.symbol === 'authorizePayment' && parsed.failures[0].mapsTo === 'outcome:ordering/payment-declined' && parsed.effects[0].includes('resource:payment-provider'), '同时解析 @psil.stage 全套标签');
const branchParsed = parseAnnotations('/**\n * @psil.stage stage:ordering/submit-order/success#authorize-payment\n * @psil.branch payment.declined -> outcome:ordering/payment-declined\n * @psil.branch payment.timedOut -> outcome:ordering/payment-pending compensation=stage:ordering/retry\n */', 'src/http.ts')[0];
ok(branchParsed.branches.length === 2 && branchParsed.branches[0].condition === 'payment.declined' && branchParsed.branches[0].mapsTo === 'outcome:ordering/payment-declined' && branchParsed.branches[1].compensation === 'stage:ordering/retry', '解析 @psil.branch 条件分支与补偿');
const legacy = parseAnnotations('/**\n * @psil.begin usecase:order/Submit kind=usecase category=behavioral\n * @psil.bind primaryImplementation: submitOrder\n * @psil.formal\n * MUST calls authorize\n */', 'src/order.ts')[0];
ok(legacy.syntax === 'legacy' && legacy.kind === 'usecase' && legacy.formal.some((x) => x.includes('calls authorize')), '兼容 @psil.begin 旧注释');

const negative = {
  apiVersion: 'psil.dev/v0.5', project: { id: 'project:negative' },
  actors: [{ id: 'actor:a' }], channels: [{ id: 'channel:c' }], contracts: [{ id: 'contract:i' }],
  features: [{ id: 'feature:x/y', name: 'X', actors: ['actor:a'], channels: ['channel:c'], input: 'contract:i', scenarios: ['scenario:x/y/a'], outcomes: ['outcome:x/ok', 'outcome:x/unused', 'outcome:x/missing'] }],
  scenarios: [{ id: 'scenario:x/y/a', name: 'A', feature: 'feature:x/y', trigger: { type: 'http', operation: 'GET /x' }, context: {}, input: 'contract:i',
    stages: [{ id: 'stage:x/y/a', name: 'A1', effects: ['effect:e'], after: 'stage:x/y/b' }, { id: 'stage:x/y/b', name: 'A2', after: 'stage:x/y/a' }], outcome: 'outcome:x/ok' }],
  outcomes: [{ id: 'outcome:x/ok', name: 'ok', kind: 'success', externalOutput: { httpStatus: 200 } }, { id: 'outcome:x/unused', name: 'unused', kind: 'failed', externalOutput: {} }],
  effects: [{ id: 'effect:e' }],
};
const negativeDiagnostics = validateModel({ protocol: negative, bindings: [], stages: {}, paths: {}, entrypoints: [] });
for (const code of ['STAGE_CYCLE', 'OUTCOME_UNREACHABLE', 'EFFECT_UNEVIDENCED', 'BINDING_MISSING', 'REFERENCE_MISSING']) {
  ok(negativeDiagnostics.some((d) => d.code === code), `行为诊断 ${code} 可触发`);
}
ok(detectStageCycles(negative.scenarios[0]).length === 1, 'STAGE_CYCLE 能定位未声明 after 环');
ok(declaredOrder(negative.scenarios[0]).length === 2, 'declaredOrder 在异常顺序下仍能终止');
const cmp = comparePath(['a', 'b', 'c'], { staticSliced: ['a', 'c', 'b'] });
ok(cmp.status === 'diverged' && cmp.layers.staticSliced.orderChanged.includes('b'), '路径比较能指出 orderChanged 位置');

const pdPaths = {
  'scenario:x/y/a': {
    comparison: comparePath(['stage:x/y/a', 'stage:x/y/b'], {
      staticAnnotated: ['stage:x/y/a'],
      staticSliced: [],
      tested: [],
      runtime: ['stage:x/y/b'],
    }),
  },
};
const pdSkeleton = validateModel({ protocol: negative, bindings: [], stages: {}, paths: pdPaths, entrypoints: [], mode: 'skeleton' })
  .filter((d) => d.code === 'PATH_DIVERGENCE');
ok(
  pdSkeleton.find((d) => d.layer === 'staticSliced')?.severity === 'info'
  && pdSkeleton.find((d) => d.layer === 'tested')?.severity === 'info'
  && pdSkeleton.find((d) => d.layer === 'staticAnnotated')?.severity === 'warning'
  && pdSkeleton.find((d) => d.layer === 'runtime')?.severity === 'warning',
  '骨架模式下空数据源层（staticSliced/tested/runtime）PATH_DIVERGENCE 降级为 info，非空或 staticAnnotated 保持 warning'
);
const pdNonSkeleton = validateModel({ protocol: negative, bindings: [], stages: {}, paths: pdPaths, entrypoints: [], mode: 'ast' })
  .filter((d) => d.code === 'PATH_DIVERGENCE');
ok(pdNonSkeleton.length === 4 && pdNonSkeleton.every((d) => d.severity === 'warning'), '非骨架模式下 PATH_DIVERGENCE 保持 warning');

const cli = spawnSync(process.execPath, ['bin/psil.mjs', 'features', 'example/project-twin.json'], { cwd: root, encoding: 'utf8' });
ok(cli.status === 0 && JSON.parse(cli.stdout).length === 3, 'CLI features 命令可用');
const mcp = spawnSync(process.execPath, ['bin/psil.mjs', 'mcp', 'example/project-twin.json'], {
  cwd: root, encoding: 'utf8',
  input: `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_features', arguments: {} } })}\n`,
});
const mcpLines = mcp.stdout.trim().split('\n').map((x) => JSON.parse(x));
ok(mcpLines.some((x) => x.result?.serverInfo?.name === 'psil-feature-map'), 'MCP initialize 返回 0.5 服务信息');
ok(mcpLines.find((x) => x.id === 2)?.result?.tools?.[0]?.name === 'list_features', 'MCP tools/list 以功能工具开头');
ok(mcpLines.find((x) => x.id === 3)?.result?.content?.[0]?.text.includes('feature:ordering/submit-order'), 'MCP tools/call 返回功能目录');

const rm = twin.runtimeModules['runtime:commerce/PaymentGatewayClient'];
ok(Object.keys(twin.runtimeModules).length === 3 && rm.symbolIds.length === 1, '运行时模块进入 Twin 并解析到 AST 符号');
ok(rm.callers.length > 0 && rm.callees.length > 0, '运行时模块聚合调用者与被调用者');
ok(rm.inputSources.some((x) => x.source.includes('stage:')) && rm.outputConsumers.some((x) => x.consumer), '运行时模块包含输入来源与输出消费者');
ok(rm.stateLinks.some((x) => x.resource === 'resource:payment-provider'), '运行时模块与外部状态 / 资源联动');
ok(rm.guarantee === 'symbol-resolved' && rm.evidenceIds.length > 0, '运行时模块继承实现证据与保证等级');
ok(twin.runtimeModules['runtime:commerce/CheckoutEntry'].conditions.includes('user submits checkout form'), '@psil.module 注释补充触发条件');
ok(Object.values(twin.runtimeModules).every((m) => !m.diagnostics.some((d) => d.code === 'RUNTIME_MODULE_UNRESOLVED')), '运行时模块没有未解析符号');
const rmList = query(twin, 'list_runtime_modules', {}).data;
ok(rmList.length === 3 && rmList[0].guarantee, 'list_runtime_modules 可用');
const rmTrace = query(twin, 'trace_runtime_module', { id: 'runtime:commerce/PaymentGatewayClient' }).data;
ok(rmTrace.callers.length > 0 && rmTrace.state.length > 0, 'trace_runtime_module 串联调用者 / 输入 / 输出 / 状态');
const rmContract = query(twin, 'get_runtime_module_contract', { id: 'runtime:commerce/PaymentGatewayClient' }).data;
ok(rmContract.contracts[0].fields.includes('errorCode') && rmContract.stateTransitions.length > 0, 'get_runtime_module_contract 返回格式标准与状态契约');
const rmView = buildView(twin, 'view:runtime', { id: 'view:runtime', module: 'runtime:commerce/PaymentGatewayClient' });
ok(rmView.nodes.length > 0 && rmView.edges.length > 0, 'view:runtime 可渲染运行时模块关系');
ok(renderHtml(twin).includes('view:runtime') && renderHtml(twin).includes('支付网关客户端'), 'HTML 地图包含运行时模块视图与数据');
ok(TOOLS.includes('list_runtime_modules') && TOOLS.includes('get_runtime_module_contract'), 'MCP 工具清单包含运行时模块工具');

const deepDecisions = twin.implementationGraph.decisions || [];
ok(deepDecisions.length >= 5 && twin.implementationGraph.types.length === 0, '实现细节层抽取方法内 Decision，且无类型声明时诚实为空');
const declineDecision = deepDecisions.find((d) => d.symbol.endsWith('#submitOrderHandler') && d.condition === 'payment.declined');
ok(Boolean(declineDecision), 'Decision 保留代码条件 payment.declined');
ok(declineDecision.arms[0].calls.some((c) => c.targetSymbol?.includes('mapPaymentDeclined')) && declineDecision.arms[0].exits.some((e) => e.kind === 'return'), 'Decision 分支记录条件调用与 return 出口');
const validateStage = twin.stages['stage:ordering/submit-order/validate-cart'];
ok(validateStage.implementation?.decisionCount === 1 && validateStage.implementation.signature.includes('validateCart'), 'Stage 挂载方法实现摘要');
ok(validateStage.branchAlignment?.some((branch) => branch.condition === '!order.lines?.length' && branch.observed), '声明分支 @psil.branch 与静态 Decision 对齐');
ok(twin.stages['stage:ordering/submit-order/authorize-payment'].implementation?.callCount > 0, 'Stage 实现摘要统计调用数');
ok(twin.coverage.branchCoverage > 0 && twin.coverage.evidenceScale.decisions >= 5, 'coverage 输出条件覆盖率与 Decision 规模');
const flow = query(twin, 'get_stage_flow', { stageId: 'stage:ordering/submit-order/validate-cart' }).data;
ok(flow.symbol.name === 'validateCart' && flow.decisions.length === 1 && flow.decisions[0].arms[0].exits[0].errorType === 'Error', 'get_stage_flow 返回方法内条件与 throw 出口');
const explainedSymbol = query(twin, 'explain_symbol', { symbol: declineDecision.symbol }).data;
ok(explainedSymbol.decisions.length >= 2 && explainedSymbol.outgoingCalls.some((c) => c.conditionPath), 'explain_symbol 串联条件分支与条件调用');
const branchList = query(twin, 'list_branches', { symbol: declineDecision.symbol }).data;
ok(branchList.length >= 2 && branchList[0].arms.length > 0, 'list_branches 可按符号过滤并返回分支臂');
ok(query(twin, 'list_types', {}).data.length === 0, 'list_types 在无类型声明时返回空数组');
ok(twin.runtimeModules['runtime:commerce/CheckoutEntry'].callees.some((c) => c.condition === 'payment.declined → then'), 'Runtime Module 调用点携带条件路径');
ok(['get_stage_flow', 'explain_symbol', 'list_branches', 'list_types', 'explain_type'].every((tool) => TOOLS.includes(tool)), 'MCP 工具清单包含实现细节查询');

const skeletonTwin = compile(path.join(root, 'example/skeleton-project.psil.json'));
ok(skeletonTwin.build.mode === 'skeleton' && skeletonTwin.build.extractor === 'interface-skeleton@0.5', '骨架模式从接口声明编译，不依赖源码');
ok(Object.keys(skeletonTwin.interfaces || {}).length === 3, '骨架协议包含三个多语言接口');
ok(skeletonTwin.bindings.every((b) => b.guarantee === 'declared-interface' && b.source === 'interface-skeleton'), '骨架绑定使用声明保证，不伪造 AST 保证');
ok(skeletonTwin.evidence.every((e) => e.kind === 'interface-declaration' && e.guarantee === 'declared-interface'), '骨架证据来自接口声明');
ok(skeletonTwin.implementationGraph.symbols.some((s) => s.language === 'python') && skeletonTwin.implementationGraph.symbols.some((s) => s.language === 'go'), '骨架支持 Python / Go 跨语言链接');
ok(skeletonTwin.implementationGraph.symbols.every((s) => s.skeleton === true) && skeletonTwin.implementationGraph.facts.length < 10, '骨架模式不生成海量 AST 事实');
ok(!skeletonTwin.diagnostics.some((d) => d.severity === 'error') && checkTwin(skeletonTwin).length === 0, '骨架产物无阻断性诊断且通过 Schema');
const skeletonPathDiv = skeletonTwin.diagnostics.filter((d) => d.code === 'PATH_DIVERGENCE');
ok(skeletonPathDiv.length > 0 && skeletonPathDiv.every((d) => d.severity === 'info'), '骨架模式编译产物的空层 PATH_DIVERGENCE 均为 info');
const skeletonCli = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'compile', path.join(root, 'example/skeleton-project.psil.json')], { encoding: 'utf8' });
ok(!skeletonCli.status && skeletonCli.stdout.includes('"mode": "skeleton"'), 'CLI 默认走骨架模式并输出 mode');

const behaviorTwin = compile(path.join(root, 'example/behavior-project.psil.json'));
const bDecisions = behaviorTwin.implementationGraph.decisions;
ok(checkTwin(behaviorTwin).length === 0 && bDecisions.length === 5, '行为声明编译通过 Schema，接口 branches 生成 Decision');
ok(bDecisions.every((d) => d.guarantee === 'declared-interface'), '声明分支保证等级为 declared-interface，不冒充 static-observed');
const switchDecision = bDecisions.find((d) => d.kind === 'switch');
ok(switchDecision.discriminants[0].type === 'contract:pay/Order@1' && switchDecision.discriminants[0].uncovered.join() === 'cancelled', 'switch 判别式给出取值域并算出未覆盖状态');
const chain = bDecisions.filter((d) => d.interface === 'if:pay/Authorizer@1');
ok(chain.find((d) => d.id.endsWith('/mark-paid')).depth === 2 && chain.find((d) => d.id.endsWith('/timed-out')).parent === chain.find((d) => d.id.endsWith('/declined')).id, 'else-if 链通过 parent / depth 还原嵌套');
ok(behaviorTwin.diagnostics.some((d) => d.code === 'BRANCH_VALUE_OUT_OF_DOMAIN') && behaviorTwin.diagnostics.some((d) => d.code === 'BRANCH_TYPE_UNRESOLVED'), '越域取值与未声明类型产生诊断，不静默通过');
const payType = behaviorTwin.implementationGraph.types.find((t) => t.id === 'contract:pay/Payment@1');
ok(payType.kind === 'contract' && payType.members.some((m) => m.name === 'status' && m.domain.length === 3), 'Contract 投影为类型记录并带状态域');
const orderIndex = behaviorTwin.typeStateIndex['contract:pay/Order@1'].members.status;
ok(orderIndex.values.paid.writes.length === 1 && orderIndex.values.paid.reads.length === 1 && orderIndex.unreferenced.join() === 'cancelled', 'typeStateIndex 汇总状态值被谁判别 / 写入，并标出未引用状态');
ok(behaviorTwin.coverage.typeStateCoverage > 0 && behaviorTwin.coverage.typeStates.states === 7, 'coverage 输出 typeStateCoverage');
ok(behaviorTwin.coverage.branchCoverage === 1 && behaviorTwin.coverage.typeLinkCoverage === 1, '骨架模式下 branchCoverage / typeLinkCoverage 基于声明计算');
ok(behaviorTwin.coverage.narrativeCoverage.features.ratio === 1 && behaviorTwin.coverage.narrativeCoverage.stages.ratio === 0.5, 'narrativeCoverage 统计 Feature / Stage 的说明覆盖');
const authStage = behaviorTwin.stages['stage:pay/submit-payment/authorize'];
ok(authStage.implementation.decisionCount === 4 && authStage.implementation.typeCount === 2 && authStage.implementation.guarantee === 'declared-interface', 'Stage 实现摘要消费声明分支与类型引用');
const bFlow = query(behaviorTwin, 'get_stage_flow', { stageId: 'stage:pay/submit-payment/guard' }).data;
ok(bFlow.decisions.length === 1 && bFlow.guarantee === 'declared-interface', 'get_stage_flow 返回声明分支');
const byType = query(behaviorTwin, 'list_branches', { type: 'Payment', value: 'declined' }).data;
ok(byType.length === 1 && byType[0].discriminants[0].member === 'status', 'list_branches 支持按类型 + 状态值过滤');
const typeDetail = query(behaviorTwin, 'explain_type', { typeId: 'Payment' }).data;
ok(typeDetail.stateUsage.status.values.authorized.reads.length === 1 && typeDetail.stateUsage.status.referenced.includes('declined'), 'explain_type 返回状态值使用情况');
ok(query(behaviorTwin, 'list_types', {}).data.find((t) => t.name === 'Order').stateCount === 4, 'list_types 汇总状态数');

const hierarchyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-hierarchy-'));
const emptyProtocol = (id, extra = {}) => ({
  apiVersion: 'psil.dev/v0.5', kind: 'ProjectProtocol', project: { id, ...(extra.project || {}) },
  hierarchy: [], actors: [], channels: [], contracts: [], resources: [], effects: [],
  features: [], scenarios: [], outcomes: [], annotationIndex: [], runtimeModules: [], views: [],
  ...extra,
});
const wrapBundle = (protocol) => ({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', protocol, twin: null, integrity: null });
const parentProtocol = emptyProtocol('project:root', {
  project: { id: 'project:root', name: 'Coordinator', subBundles: [
    { id: 'project:a', path: 'a/project.bundle.json', role: 'ui', responsibilities: ['UI'], boundaries: { owns: ['shared/**'], exposes: ['contract:shared/Thing'] }, contracts: ['contract:shared/Thing'] },
    { id: 'project:b', path: 'b/project.bundle.json', role: 'api', responsibilities: ['API'], boundaries: { owns: ['shared/**'], exposes: ['contract:shared/Thing'] }, contracts: ['contract:shared/Thing'] },
  ] },
});
const parentBundlePath = path.join(hierarchyTmp, 'project.bundle.json');
fs.writeFileSync(parentBundlePath, JSON.stringify(wrapBundle(parentProtocol)));
for (const dir of ['a', 'b']) {
  fs.mkdirSync(path.join(hierarchyTmp, dir), { recursive: true });
  fs.writeFileSync(path.join(hierarchyTmp, dir, 'project.bundle.json'), JSON.stringify(wrapBundle(emptyProtocol('project:' + dir))));
  fs.writeFileSync(path.join(hierarchyTmp, dir, 'index.ts'), 'export const value = 1;\n');
}
const hierarchyDirect = validateBundleHierarchy({ protocol: parentProtocol, bundlePath: parentBundlePath });
ok(hierarchyDirect.hierarchy.role === 'coordinator' && hierarchyDirect.hierarchy.subBundleCount === 2, '顶层 Bundle 被识别为协调者并遍历两个子 Bundle');
ok(hierarchyDirect.diagnostics.some((d) => d.code === 'SIBLING_OWNERSHIP_OVERLAP'), '兄弟 Bundle 重复声明 owns 时产生归属重叠诊断');
ok(hierarchyDirect.diagnostics.some((d) => d.code === 'SIBLING_CONTRACT_AMBIGUITY'), '兄弟 Bundle 同时暴露同一契约且父级未仲裁时产生歧义诊断');
const hierarchyTwin = compileBundle(parentBundlePath);
ok(hierarchyTwin.bundleHierarchy?.role === 'coordinator' && hierarchyTwin.build.mode === 'skeleton', '父+子 Bundle 可编译为骨架模式 Twin 并带 bundleHierarchy');
ok(checkTwin(hierarchyTwin).length === 0, '父+子 Bundle Twin 通过 schema 校验');
ok(hierarchyTwin.coverage.territory?.subBundles?.length === 2 && hierarchyTwin.coverage.territory.subBundles.every((s) => s.hasTerritory), '父级 territory 汇总两个子 Bundle 的覆盖');
ok(hierarchyTwin.coverage.territory.files === 2, '父级排除子目录后由子 Bundle 回填覆盖，不重复计数');
fs.rmSync(hierarchyTmp, { recursive: true, force: true });

const verifyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-verify-case-'));
fs.cpSync(path.join(root, 'example/psil-tests'), path.join(verifyTmp, 'psil-tests'), { recursive: true });
fs.cpSync(path.join(root, 'example/src'), path.join(verifyTmp, 'src'), { recursive: true });
const testingBundlePath = path.join(verifyTmp, 'testing-case.bundle.json');
const testingBundle = JSON.parse(fs.readFileSync(path.join(root, 'example/testing-case.bundle.json'), 'utf8'));
delete testingBundle.testReport;
delete testingBundle.twin;
fs.writeFileSync(testingBundlePath, JSON.stringify(testingBundle, null, 2) + String.fromCharCode(10));
try {
  const verifyCli = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'verify', testingBundlePath], { encoding: 'utf8' });
  ok(!verifyCli.status && verifyCli.stdout.includes('"passed": 1'), 'verify 执行独立测试案例');
  const testedBundle = JSON.parse(fs.readFileSync(testingBundlePath, 'utf8'));
  ok(testedBundle.testReport.summary.passed === 1 && testedBundle.testReport.summary.failed === 0, 'testReport 写入 Bundle 且无失败');
  ok(!testedBundle.verification, '旧 verification 机制已彻底移除');
  const testedTwin = compile(testingBundlePath);
  ok(testedTwin.evidence.every((e) => e.guarantee === 'verified-by-test'), '编译消费 testReport 并升级证据为 verified-by-test');
  ok(testedTwin.bindings.every((b) => b.guarantee === 'verified-by-test'), '骨架绑定等级由测试案例决定');
} finally {
  fs.rmSync(verifyTmp, { recursive: true, force: true });
}

// Stage 1 + Stage 2: narrative completeness, protocol extensions, and 3-stage Mermaid export
const exportTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-export-mermaid-'));
const protoBase = {
  apiVersion: 'psil.dev/v0.5',
  project: { id: 'project:base', name: 'Base Protocol', purpose: '提供核心跨包协议定义', parentBundle: '../project.bundle.json' },
  actors: [{ id: 'actor:dev', name: '开发者' }],
  channels: [{ id: 'channel:api', name: 'API' }],
  contracts: [
    {
      id: 'contract:base/Token@1',
      name: 'Token',
      explain: '标准鉴权令牌结构',
      fields: [{ name: 'status', type: 'string', doc: '令牌状态' }],
      states: { status: { domain: ['active', 'revoked'], meaning: { active: '有效可用', revoked: '已吊销' } } },
    },
    { id: 'contract:base/NoExplain@1', name: 'NoExplain' },
  ],
  features: [{ id: 'feature:base/verify', name: '校验令牌', explain: '校验令牌合法性', actors: ['actor:dev'], channels: ['channel:api'], input: 'contract:base/Token@1', scenarios: ['scenario:base/verify/ok'], outcomes: ['outcome:base/valid', 'outcome:base/invalid'] }],
  scenarios: [{
    id: 'scenario:base/verify/ok',
    name: '校验通过',
    feature: 'feature:base/verify',
    trigger: { type: 'api', operation: 'verifyToken' },
    context: {},
    input: 'contract:base/Token@1',
    stages: [{ id: 'stage:base/verify/check', name: '检查状态', explain: '检查令牌是否有效' }],
    outcome: 'outcome:base/valid',
  }],
  outcomes: [
    { id: 'outcome:base/valid', name: '令牌有效', kind: 'success', externalOutput: { ok: true } },
    { id: 'outcome:base/invalid', name: '令牌失效', kind: 'rejected', externalOutput: { ok: false } },
  ],
  interfaces: [{
    id: 'if:base/verify',
    name: 'verifyToken',
    language: 'typescript',
    links: [{ file: 'src/token.ts', symbol: 'verifyToken', kind: 'function', language: 'typescript' }],
    input: 'contract:base/Token@1',
    output: 'outcome:base/valid',
    failures: [{ condition: 'revoked', mapsTo: 'outcome:base/invalid' }],
    stages: ['stage:base/verify/check'],
    explain: '校验令牌是否处于有效状态',
    branches: [
      {
        id: 'check-status',
        condition: "token.status === 'active'",
        kind: 'if',
        explain: '按令牌状态区分放行与拒绝',
        discriminants: [{ type: 'contract:base/Token@1', member: 'status', op: 'eq', values: ['active'] }],
        arms: [
          { arm: 'then', explain: '状态有效时放行', mapsTo: 'outcome:base/valid' },
          { arm: 'else', explain: '已吊销时拒绝', mapsTo: 'outcome:base/invalid' },
        ],
      },
      {
        id: 'no-explain-branch',
        condition: 'token.exp > 0',
        kind: 'if',
        arms: [{ arm: 'then', mapsTo: 'outcome:base/valid' }],
      },
    ],
  }],
};
const protoApp = {
  apiVersion: 'psil.dev/v0.5',
  project: { id: 'project:app', name: 'App Service', purpose: '业务消费端应用', parentBundle: '../project.bundle.json' },
  actors: [{ id: 'actor:user', name: '用户' }],
  channels: [{ id: 'channel:http', name: 'HTTP' }],
  contracts: [{ id: 'contract:app/Req@1', name: 'Req', explain: '业务请求体' }],
  features: [{ id: 'feature:app/run', name: '执行请求', explain: '执行业务请求', actors: ['actor:user'], channels: ['channel:http'], input: 'contract:app/Req@1', scenarios: ['scenario:app/run/ok'], outcomes: ['outcome:app/done'] }],
  scenarios: [{
    id: 'scenario:app/run/ok',
    name: '成功执行',
    feature: 'feature:app/run',
    trigger: { type: 'http', operation: 'POST /run' },
    context: {},
    input: 'contract:app/Req@1',
    stages: [{ id: 'stage:app/run/exec', name: '处理请求' }],
    outcome: 'outcome:app/done',
  }],
  outcomes: [{ id: 'outcome:app/done', name: '已完成', kind: 'success', externalOutput: { status: 200 } }],
  runtimeModules: [{
    id: 'runtime:app/Handler',
    name: 'AppHandler',
    symbols: [{ file: 'src/app.ts', symbol: 'handleRequest' }],
    requires: [{ capability: 'token-verifier', contract: 'contract:federation/Token@1', targetProjectId: 'project:base', purpose: '校验上游请求令牌' }],
    explain: '入口处理器',
  }],
  interfaces: [{
    id: 'if:app/handle',
    name: 'handleRequest',
    language: 'typescript',
    links: [{ file: 'src/app.ts', symbol: 'handleRequest', kind: 'function', language: 'typescript' }],
    input: 'contract:app/Req@1',
    output: 'outcome:app/done',
    stages: ['stage:app/run/exec'],
  }],
};
const protoCoord = {
  apiVersion: 'psil.dev/v0.5',
  project: {
    id: 'project:demo-ws',
    name: 'Demo Workspace',
    purpose: '演示工作区协调骨架',
    architecture: [
      { name: 'L0 基础协议', role: '共享契约底座', dirs: ['base'] },
      { name: 'L1 业务应用', role: '消费协议实现业务', dirs: ['app'] },
    ],
    subBundles: [
      {
        id: 'project:base',
        path: 'base/project.bundle.json',
        name: 'Base Protocol',
        role: 'L0 鉴权协议底座',
        boundaries: { owns: ['base/**'], consumes: [], exposes: ['contract:federation/Token@1'] },
      },
      {
        id: 'project:app',
        path: 'app/project.bundle.json',
        name: 'App Service',
        role: 'L1 业务消费端',
        boundaries: {
          owns: ['app/**'],
          consumes: [{ contract: 'contract:federation/Token@1', purpose: '用于入口请求鉴权' }],
          exposes: [],
        },
      },
    ],
  },
  contracts: [{ id: 'contract:federation/Token@1', name: '鉴权令牌契约', explain: '跨包统一鉴权令牌标准' }],
  features: [],
  scenarios: [],
  outcomes: [],
};
fs.mkdirSync(path.join(exportTmp, 'base'), { recursive: true });
fs.mkdirSync(path.join(exportTmp, 'app'), { recursive: true });
const coordPath = path.join(exportTmp, 'project.bundle.json');
const basePath = path.join(exportTmp, 'base/project.bundle.json');
const appPath = path.join(exportTmp, 'app/project.bundle.json');
fs.writeFileSync(coordPath, JSON.stringify(wrapBundle(protoCoord)));
fs.writeFileSync(basePath, JSON.stringify(wrapBundle(protoBase)));
fs.writeFileSync(appPath, JSON.stringify(wrapBundle(protoApp)));

const baseTwin = compileBundle(basePath);
const appTwin = compileBundle(appPath);
const coordTwin = compileBundle(coordPath);
ok(baseTwin.implementationGraph.decisions[0].arms[0].explain === '状态有效时放行', '分支臂 explain 保留在编译产物 Decision 中');
ok(baseTwin.coverage.narrativeCoverage.interfaces.ratio === 1 && baseTwin.coverage.narrativeCoverage.branches.ratio === 0.5 && baseTwin.coverage.narrativeCoverage.contracts.ratio === 0.5, 'narrativeCoverage 扩展统计接口 / 分支 / 契约说明覆盖率');
ok(baseTwin.diagnostics.some((d) => d.code === 'BRANCH_EXPLAIN_MISSING') && baseTwin.diagnostics.some((d) => d.code === 'CONTRACT_EXPLAIN_MISSING'), '缺失分支与契约 explain 时产出 info 诊断');
ok(appTwin.diagnostics.some((d) => d.code === 'INTERFACE_EXPLAIN_MISSING'), '缺失接口 explain 时产出 INTERFACE_EXPLAIN_MISSING 诊断');
ok(coordTwin.bundleHierarchy?.boundaryVerification?.status === 'valid', 'boundaries.consumes 支持 { contract, purpose } 对象写法并通过校验');

const recExport = exportMermaid({ bundlePath: coordPath, mode: 'recursive', detail: 'detailed', layout: 'deps-top' });
ok(recExport.syntaxCheck.valid && recExport.stats.bundles === 2 && recExport.stats.crossBundleEdges === 1 && recExport.stats.runtimeDiEdges === 1, 'exportMermaid 递归导出多包、契约依赖边与运行时 DI 边且语法自检通过');
ok(recExport.content.includes('校验令牌是否处于有效状态') && recExport.content.includes('状态有效时放行') && recExport.content.includes('鉴权令牌契约 v1（用于入口请求鉴权）'), 'Mermaid 节点与连线包含接口/分支臂中文说明与消费意图映射');
ok(recExport.content.includes('核心数据结构与状态枚举说明') && recExport.content.includes('已吊销'), 'Markdown 文档附带核心数据结构与状态枚举业务含义');
const baseSgPos = recExport.content.indexOf('SG_sg_project_base');
const appSgPos = recExport.content.indexOf('SG_sg_project_app');
ok(baseSgPos > 0 && appSgPos > baseSgPos && recExport.content.includes('SG_sg_project_base -.->|"提供:'), 'deps-top 布局下上游依赖包排在消费端之前且边方向由提供方指向消费方');

const singleApp = exportMermaid({ bundlePath: appPath, mode: 'single', detail: 'detailed' });
ok(singleApp.syntaxCheck.valid && singleApp.stats.bundles === 1 && singleApp.stats.stubs === 1, '子包 single 模式仅展开当前包并将上游依赖绘为 Stub');

const exportCliOut = path.join(exportTmp, 'cli-out.md');
const exportCli = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'export-mermaid', coordPath, '--mode', 'recursive', '--detail', 'overview', '--out', exportCliOut], { encoding: 'utf8' });
ok(!exportCli.status && fs.existsSync(exportCliOut) && fs.readFileSync(exportCliOut, 'utf8').includes('flowchart TB'), 'CLI psil export-mermaid 可正常运行并写入文件');

const drawioRes = exportDrawio({ bundlePath: coordPath, mode: 'recursive', detail: 'detailed', layout: 'deps-top' });
ok(drawioRes.xmlCheck.valid && drawioRes.stats.pages === 2 && drawioRes.content.includes('<mxfile') && drawioRes.content.includes('骨架全景图') && drawioRes.content.includes('核心数据结构与契约'), 'exportDrawio 生成合法双标签页 Draw.io XML');
ok(drawioRes.content.includes('校验令牌是否处于有效状态') && drawioRes.content.includes('鉴权令牌契约 v1（用于入口请求鉴权）') && drawioRes.content.includes('已吊销'), 'Draw.io XML 包含中文业务说明、消费意图与状态枚举');
ok(!drawioRes.content.includes('…') && drawioRes.content.includes('strokeWidth=1.1') && drawioRes.content.includes('<Array as="points">') && drawioRes.content.includes('exitX=') && drawioRes.content.includes('labelBackgroundColor=none') && drawioRes.content.includes('rgba(255,255,255,0.45)'), 'Draw.io 默认不截断文本、蓝色连线收细、标签半透明带边框且具备防重合路由与避让定位');
const drawioCliOut = path.join(exportTmp, 'cli-out.drawio');
const drawioCli = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'export-drawio', coordPath, '--mode', 'recursive', '--detail', 'detailed', '--out', drawioCliOut], { encoding: 'utf8' });
ok(!drawioCli.status && fs.existsSync(drawioCliOut) && fs.readFileSync(drawioCliOut, 'utf8').includes('<mxfile'), 'CLI psil export-drawio 可正常运行并写入 .drawio 文件');

// Stage 3: Draw.io obstacle-aware corridor routing & non-overlapping dashed edges check
const routeTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-drawio-route-'));
const mkLayerBundle = (id, name, interfaces, stages, outcomes) => ({
  apiVersion: 'psil.dev/v0.5',
  project: { id, name, purpose: `${name} 服务`, parentBundle: '../project.bundle.json' },
  actors: [{ id: 'actor:u', name: '用户' }],
  channels: [{ id: 'channel:c', name: 'API' }],
  contracts: [{ id: `contract:${id.split(':')[1]}/Data@1`, name: 'Data', explain: '数据契约' }],
  features: [{
    id: `feature:${id.split(':')[1]}/f`,
    name: '主流程',
    actors: ['actor:u'],
    channels: ['channel:c'],
    input: `contract:${id.split(':')[1]}/Data@1`,
    scenarios: [`scenario:${id.split(':')[1]}/s`],
    outcomes: outcomes.map((o) => o.id),
  }],
  scenarios: [{
    id: `scenario:${id.split(':')[1]}/s`,
    name: '默认场景',
    feature: `feature:${id.split(':')[1]}/f`,
    trigger: { type: 'api', operation: 'run' },
    context: {},
    input: `contract:${id.split(':')[1]}/Data@1`,
    stages,
    outcome: outcomes[0].id,
  }],
  outcomes,
  interfaces,
});

const l0Stages = [
  { id: 'stage:l0/s1', name: '步骤1' },
  { id: 'stage:l0/s2', name: '步骤2', after: 'stage:l0/s1' },
  { id: 'stage:l0/s3', name: '步骤3', after: 'stage:l0/s2' },
  { id: 'stage:l0/s4', name: '步骤4', after: 'stage:l0/s3' },
  { id: 'stage:l0/s5', name: '步骤5', after: 'stage:l0/s4' },
];
const l0Outcomes = [
  { id: 'outcome:l0/ok', name: '成功', kind: 'success', externalOutput: {} },
  { id: 'outcome:l0/err', name: '失败', kind: 'rejected', externalOutput: {} },
];
const l0Interfaces = l0Stages.map((st, idx) => ({
  id: `if:l0/fn${idx + 1}`,
  name: `fn${idx + 1}`,
  language: 'typescript',
  links: [{ file: 'src/l0.ts', symbol: `fn${idx + 1}`, kind: 'function', language: 'typescript' }],
  output: 'outcome:l0/ok',
  failures: [{ condition: `err_${idx + 1}`, mapsTo: 'outcome:l0/err' }],
  stages: [st.id],
  explain: `阶段 ${idx + 1} 处理`,
}));
const l1Bundle = mkLayerBundle('project:l1', 'L1 Middle', [{
  id: 'if:l1/mid',
  name: 'midOp',
  language: 'typescript',
  links: [{ file: 'src/l1.ts', symbol: 'midOp', kind: 'function', language: 'typescript' }],
  output: 'outcome:l1/ok',
  stages: ['stage:l1/s1'],
  explain: '中间层处理',
}], [{ id: 'stage:l1/s1', name: '中间处理' }], [{ id: 'outcome:l1/ok', name: '完成', kind: 'success', externalOutput: {} }]);
const l2Bundle = mkLayerBundle('project:l2', 'L2 Leaf', [{
  id: 'if:l2/leaf',
  name: 'leafOp',
  language: 'typescript',
  links: [{ file: 'src/l2.ts', symbol: 'leafOp', kind: 'function', language: 'typescript' }],
  output: 'outcome:l2/ok',
  stages: ['stage:l2/s1'],
  explain: '消费层处理',
}], [{ id: 'stage:l2/s1', name: '消费处理' }], [{ id: 'outcome:l2/ok', name: '完成', kind: 'success', externalOutput: {} }]);
const routeCoord = {
  apiVersion: 'psil.dev/v0.5',
  project: {
    id: 'project:route-ws',
    name: 'Route Test Workspace',
    purpose: '验证跳层布线与虚线防重合',
    architecture: [
      { name: 'L0 底层', role: '底层', dirs: ['l0'] },
      { name: 'L1 中层', role: '中层', dirs: ['l1'] },
      { name: 'L2 顶层', role: '顶层', dirs: ['l2'] },
    ],
    subBundles: [
      { id: 'project:l0', path: 'l0/project.bundle.json', name: 'L0 Base', role: 'L0', boundaries: { owns: ['l0/**'], consumes: [], exposes: ['contract:fed/L0@1'] } },
      { id: 'project:l1', path: 'l1/project.bundle.json', name: 'L1 Middle', role: 'L1', boundaries: { owns: ['l1/**'], consumes: [{ contract: 'contract:fed/L0@1', purpose: '消费L0' }], exposes: ['contract:fed/L1@1'] } },
      { id: 'project:l2', path: 'l2/project.bundle.json', name: 'L2 Leaf', role: 'L2', boundaries: { owns: ['l2/**'], consumes: [{ contract: 'contract:fed/L0@1', purpose: '跳层消费L0' }, { contract: 'contract:fed/L1@1', purpose: '消费L1' }], exposes: [] } },
    ],
  },
  contracts: [
    { id: 'contract:fed/L0@1', name: 'L0契约', explain: 'L0共享契约' },
    { id: 'contract:fed/L1@1', name: 'L1契约', explain: 'L1共享契约' },
  ],
  features: [],
  scenarios: [],
  outcomes: [],
};
for (const d of ['l0', 'l1', 'l2']) fs.mkdirSync(path.join(routeTmp, d), { recursive: true });
const routeCoordPath = path.join(routeTmp, 'project.bundle.json');
fs.writeFileSync(routeCoordPath, JSON.stringify(wrapBundle(routeCoord)));
fs.writeFileSync(path.join(routeTmp, 'l0/project.bundle.json'), JSON.stringify(wrapBundle(mkLayerBundle('project:l0', 'L0 Base', l0Interfaces, l0Stages, l0Outcomes))));
fs.writeFileSync(path.join(routeTmp, 'l1/project.bundle.json'), JSON.stringify(wrapBundle(l1Bundle)));
fs.writeFileSync(path.join(routeTmp, 'l2/project.bundle.json'), JSON.stringify(wrapBundle(l2Bundle)));

const routeRes = exportDrawio({ bundlePath: routeCoordPath, mode: 'recursive', detail: 'detailed', layout: 'deps-top' });
ok(routeRes.xmlCheck.valid, '三层跳层与多虚线场景 Draw.io XML 校验通过');

// Parse architecture page geometry to verify zero block-cuts and zero collinear segment overlaps
const archPageXml = routeRes.content.split('<diagram ')[1].split('</diagram>')[0];
const vertexMap = new Map();
const vertexRe = /<mxCell id="([^"]+)"[^>]*vertex="1" parent="([^"]+)">\s*<mxGeometry x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/g;
let vm;
while ((vm = vertexRe.exec(archPageXml))) {
  vertexMap.set(vm[1], { id: vm[1], parent: vm[2], x: Number(vm[3]), y: Number(vm[4]), w: Number(vm[5]), h: Number(vm[6]) });
}
const absOf = (id) => {
  const v = vertexMap.get(id);
  if (!v) return null;
  let x = v.x;
  let y = v.y;
  let p = v.parent;
  while (p && p !== '1' && vertexMap.has(p)) {
    const pv = vertexMap.get(p);
    x += pv.x;
    y += pv.y;
    p = pv.parent;
  }
  return { id, x, y, width: v.w, height: v.h, parent: v.parent };
};
const absVerts = new Map([...vertexMap.keys()].map((id) => [id, absOf(id)]));
const edgeBlocks = archPageXml.match(/<mxCell id="edge_[^"]+"[\s\S]*?<\/mxCell>/g) || [];
const segHitBox = (x1, y1, x2, y2, b) => {
  if (Math.abs(y1 - y2) < 0.5) {
    return y1 > b.y + 1 && y1 < b.y + b.height - 1 && Math.max(x1, x2) > b.x + 1 && Math.min(x1, x2) < b.x + b.width - 1;
  }
  if (Math.abs(x1 - x2) < 0.5) {
    return x1 > b.x + 1 && x1 < b.x + b.width - 1 && Math.max(y1, y2) > b.y + 1 && Math.min(y1, y2) < b.y + b.height - 1;
  }
  return false;
};
const allSegs = [];
let blockCuts = 0;
for (const eb of edgeBlocks) {
  const src = /source="([^"]+)"/.exec(eb)?.[1];
  const tgt = /target="([^"]+)"/.exec(eb)?.[1];
  const style = /style="([^"]+)"/.exec(eb)?.[1] || '';
  const ex = Number(/exitX=([0-9.]+)/.exec(style)?.[1] ?? 0.5);
  const ey = Number(/exitY=([0-9.]+)/.exec(style)?.[1] ?? 0.5);
  const nx = Number(/entryX=([0-9.]+)/.exec(style)?.[1] ?? 0.5);
  const ny = Number(/entryY=([0-9.]+)/.exec(style)?.[1] ?? 0.5);
  const sb = absVerts.get(src);
  const tb = absVerts.get(tgt);
  const pts = [{ x: sb.x + sb.width * ex, y: sb.y + sb.height * ey }];
  const ptBlock = /<Array as="points">([\s\S]*?)<\/Array>/.exec(eb)?.[1] || '';
  for (const pm of ptBlock.matchAll(/<mxPoint x="([^"]+)" y="([^"]+)"/g)) {
    pts.push({ x: Number(pm[1]), y: Number(pm[2]) });
  }
  pts.push({ x: tb.x + tb.width * nx, y: tb.y + tb.height * ny });
  const isCrossSg = src.startsWith('sg_') && tgt.startsWith('sg_');
  const checkBoxes = isCrossSg
    ? [...absVerts.values()].filter((b) => b.id.startsWith('sg_') && b.id !== src && b.id !== tgt)
    : [...absVerts.values()].filter((b) => b.id.startsWith('node_') && b.parent === sb.parent && b.id !== src && b.id !== tgt);
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    for (const box of checkBoxes) {
      if (segHitBox(a.x, a.y, b.x, b.y, box)) blockCuts++;
    }
    if (Math.hypot(a.x - b.x, a.y - b.y) >= 2) {
      allSegs.push({ edge: `${src}->${tgt}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
  }
}
let segOverlaps = 0;
for (let i = 0; i < allSegs.length; i++) {
  for (let j = i + 1; j < allSegs.length; j++) {
    const a = allSegs[i];
    const b = allSegs[j];
    if (a.edge === b.edge) continue;
    const aH = Math.abs(a.y1 - a.y2) < 0.5;
    const bH = Math.abs(b.y1 - b.y2) < 0.5;
    if (aH && bH && Math.abs(a.y1 - b.y1) < 2) {
      const ov = Math.min(Math.max(a.x1, a.x2), Math.max(b.x1, b.x2)) - Math.max(Math.min(a.x1, a.x2), Math.min(b.x1, b.x2));
      if (ov > 2) segOverlaps++;
    } else if (!aH && !bH && Math.abs(a.x1 - b.x1) < 2) {
      const ov = Math.min(Math.max(a.y1, a.y2), Math.max(b.y1, b.y2)) - Math.max(Math.min(a.y1, a.y2), Math.min(b.y1, b.y2));
      if (ov > 2) segOverlaps++;
    }
  }
}
ok(edgeBlocks.length >= 10 && blockCuts === 0, `Draw.io 走廊布线零横穿项目块/节点 (edges=${edgeBlocks.length}, blockCuts=${blockCuts})`);
ok(segOverlaps === 0, `Draw.io 全线段轨道去重零重合 (overlaps=${segOverlaps})`);
fs.rmSync(routeTmp, { recursive: true, force: true });

fs.rmSync(exportTmp, { recursive: true, force: true });

// Stage 4: Phase 1–3 upgrade regression suite (L0/L2 separation, runtime-call edges, edgeFilter, intra-layer order, singular stage, dual failures, validator policy/invariants/broken-refs/shallow-skeleton)
const p12Tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-p123-'));
try {
  for (const d of ['egress-protocol', 'modules/planner', 'modules/dispatcher', 'modules/unbounded']) {
    fs.mkdirSync(path.join(p12Tmp, d, 'src'), { recursive: true });
  }
  const protoL0 = {
    apiVersion: 'psil.dev/v0.5',
    project: { id: 'project:egress-protocol', name: 'Egress Protocol', purpose: 'L0 出口栈协议契约定义', parentBundle: '../project.bundle.json' },
    actors: [{ id: 'actor:caller', name: '调用方' }],
    channels: [{ id: 'channel:api', name: 'API' }],
    contracts: [
      { id: 'contract:egress/CachePlan@1', name: 'CachePlan', explain: 'KV 缓存规划契约' },
      { id: 'contract:egress/DispatchReq@1', name: 'DispatchReq', explain: '模型分发请求契约' },
    ],
    features: [{
      id: 'feature:egress-proto/spec', name: '协议规范', explain: '定义契约与错误码',
      actors: ['actor:caller'], channels: ['channel:api'], input: 'contract:egress/CachePlan@1',
      scenarios: ['scenario:egress-proto/s1'], outcomes: ['outcome:egress-proto/ok', 'outcome:egress-proto/bad'],
    }],
    scenarios: [{
      id: 'scenario:egress-proto/s1', name: '校验契约', feature: 'feature:egress-proto/spec',
      trigger: { type: 'api', operation: 'validate' }, context: {}, input: 'contract:egress/CachePlan@1',
      stages: [{ id: 'stage:egress-proto/check', name: '契约检查' }],
      outcome: 'outcome:egress-proto/ok',
    }],
    outcomes: [
      { id: 'outcome:egress-proto/ok', name: '合法', kind: 'success', externalOutput: {} },
      { id: 'outcome:egress-proto/bad', name: '拒绝', kind: 'rejected', externalOutput: {} },
    ],
    interfaces: [{
      id: 'if:egress-proto/Check@1', name: 'checkPlanSchema', language: 'typescript',
      links: [{ file: 'src/schema.ts', symbol: 'checkPlanSchema', kind: 'function', language: 'typescript' }],
      input: 'contract:egress/CachePlan@1', output: 'outcome:egress-proto/ok',
      stage: 'stage:egress-proto/check', // singular stage compatibility!
      failures: [{ code: 'SCHEMA_ERR', when: 'payload invalid', outcome: 'outcome:egress-proto/bad' }], // { code, when, outcome } compatibility!
      explain: '校验缓存规划契约结构',
    }],
  };

  const protoPlanner = {
    apiVersion: 'psil.dev/v0.5',
    project: { id: 'project:planner', name: 'KV Cache Planner', purpose: 'L2 缓存锚点规划实现', parentBundle: '../../project.bundle.json' },
    actors: [{ id: 'actor:disp', name: 'Dispatcher' }],
    channels: [{ id: 'channel:facet', name: 'Facet' }],
    contracts: [],
    features: [{
      id: 'feature:planner/plan', name: '规划锚点', explain: '规划前缀缓存锚点',
      actors: ['actor:disp'], channels: ['channel:facet'], input: 'contract:egress/CachePlan@1',
      scenarios: ['scenario:planner/s1'], outcomes: ['outcome:planner/ok'],
    }],
    scenarios: [{
      id: 'scenario:planner/s1', name: '执行规划', feature: 'feature:planner/plan',
      trigger: { type: 'api', operation: 'planAnchors' }, context: {}, input: 'contract:egress/CachePlan@1',
      stages: [{ id: 'stage:planner/plan', name: '锚点计算' }],
      outcome: 'outcome:planner/ok',
    }],
    outcomes: [{ id: 'outcome:planner/ok', name: '返回锚点', kind: 'success', externalOutput: {} }],
    runtimeModules: [{
      id: 'runtime:planner/Service', name: 'PlannerService',
      symbols: [{ file: 'src/planner.ts', symbol: 'InMemoryKvCachePlanner.planAnchors' }],
      provides: [{ capability: 'kv-cache-planner', contract: 'contract:egress/CachePlan@1', facet: 'cachePlanner', explain: '提供缓存锚点规划服务' }],
      explain: '内存态缓存锚点规划模块',
    }],
    interfaces: [
      {
        id: 'if:planner/planAnchors@1', name: 'planAnchors', language: 'typescript',
        links: [{ file: 'src/planner.ts', symbol: 'InMemoryKvCachePlanner.planAnchors', kind: 'method', language: 'typescript' }],
        stage: 'stage:planner/plan',
        calls: [{ from: 'if:planner/planAnchors@1', to: 'if:planner/evict@1', name: 'evictExpired' }],
        explain: '计算稳定前缀锚点并驱动淘汰',
      },
      {
        id: 'if:planner/evict@1', name: 'evictExpired', language: 'typescript',
        links: [{ file: 'src/planner.ts', symbol: 'InMemoryKvCachePlanner.evictExpired', kind: 'method', language: 'typescript' }],
        explain: '按 TTL 与容量上限淘汰旧锚点',
      },
    ],
  };

  const protoDispatcher = {
    apiVersion: 'psil.dev/v0.5',
    project: { id: 'project:dispatcher', name: 'LLM Dispatcher', purpose: 'L2 模型调度器', parentBundle: '../../project.bundle.json' },
    actors: [{ id: 'actor:tool', name: 'AHP Tool' }],
    channels: [{ id: 'channel:facet', name: 'Facet' }],
    contracts: [],
    features: [{
      id: 'feature:disp/run', name: '调度请求', explain: '结合缓存规划分发模型请求',
      actors: ['actor:tool'], channels: ['channel:facet'], input: 'contract:egress/DispatchReq@1',
      scenarios: ['scenario:disp/s1'], outcomes: ['outcome:disp/ok', 'outcome:disp/err'],
    }],
    scenarios: [{
      id: 'scenario:disp/s1', name: '主调度', feature: 'feature:disp/run',
      trigger: { type: 'api', operation: 'dispatch' }, context: {}, input: 'contract:egress/DispatchReq@1',
      stages: [{ id: 'stage:disp/exec', name: '执行调度' }],
      outcome: 'outcome:disp/ok',
    }],
    outcomes: [
      { id: 'outcome:disp/ok', name: '调度成功', kind: 'success', externalOutput: {} },
      { id: 'outcome:disp/err', name: '上游拒绝', kind: 'rejected', externalOutput: {} },
    ],
    runtimeModules: [{
      id: 'runtime:disp/Core', name: 'DispatcherCore',
      symbols: [{ file: 'src/dispatcher.ts', symbol: 'LlmDispatcher.dispatch' }],
      // Notice: NO targetProjectId! Auto-resolved via capabilityProviders / contractImplementers
      requires: [{ capability: 'kv-cache-planner', contract: 'contract:egress/CachePlan@1', purpose: '请求前注入缓存断点' }],
      explain: '核心模型分发运行时',
    }],
    interfaces: [{
      id: 'if:disp/dispatch@1', name: 'dispatch', language: 'typescript',
      links: [{ file: 'src/dispatcher.ts', symbol: 'LlmDispatcher.dispatch', kind: 'method', language: 'typescript' }],
      stage: 'stage:disp/exec',
      failures: [{ code: 'UPSTREAM_429', when: 'rate limited', outcome: 'outcome:disp/err' }],
      explain: '编排锚点规划与模型请求发送',
    }],
  };

  const protoCoordEgress = {
    apiVersion: 'psil.dev/v0.5',
    project: {
      id: 'project:egress-ws',
      name: 'Egress Workspace',
      purpose: '验证 L0/L2 分层与运行时流向可视化',
      architecture: [
        { name: 'L0 协议底座', role: '契约 SSOT', dirs: ['egress-protocol'] },
        { name: 'L2 运行时模组', role: '实现与编排', dirs: ['modules/planner', 'modules/dispatcher'] },
      ],
      // Put planner BEFORE dispatcher in declaration order to prove intra-layer topological sort reorders dispatcher -> planner!
      subBundles: [
        {
          id: 'project:egress-protocol', path: 'egress-protocol/project.bundle.json', name: 'Egress Protocol', role: 'L0',
          boundaries: { owns: ['egress-protocol/**'], exposes: ['contract:egress/CachePlan@1', 'contract:egress/DispatchReq@1'], consumes: [] },
        },
        {
          id: 'project:planner', path: 'modules/planner/project.bundle.json', name: 'KV Cache Planner', role: 'L2 规划器',
          boundaries: {
            owns: ['modules/planner/**'],
            consumes: [{ contract: 'contract:egress/CachePlan@1', purpose: '遵循规划类型' }],
            implements: [{ contract: 'contract:egress/CachePlan@1', capability: 'kv-cache-planner', explain: '提供内存态规划实现' }],
          },
        },
        {
          id: 'project:dispatcher', path: 'modules/dispatcher/project.bundle.json', name: 'LLM Dispatcher', role: 'L2 调度器',
          // Regression: listing a consumed contract in sub.contracts must NOT infer dispatcher as an implementer of CachePlan
          contracts: ['contract:egress/CachePlan@1', 'contract:egress/DispatchReq@1'],
          boundaries: {
            owns: ['modules/dispatcher/**'],
            consumes: [
              { contract: 'contract:egress/DispatchReq@1', purpose: '入参校验' },
              { contract: 'contract:egress/CachePlan@1', purpose: '调用缓存锚点规划' },
            ],
            implements: ['contract:egress/DispatchReq@1'],
          },
        },
      ],
    },
    contracts: [
      { id: 'contract:egress/CachePlan@1', name: 'CachePlan', explain: '缓存锚点规划契约' },
      { id: 'contract:egress/DispatchReq@1', name: 'DispatchReq', explain: '模型调度请求契约' },
    ],
    features: [], scenarios: [], outcomes: [],
  };

  const cPath = path.join(p12Tmp, 'project.bundle.json');
  const l0Path = path.join(p12Tmp, 'egress-protocol/project.bundle.json');
  const plPath = path.join(p12Tmp, 'modules/planner/project.bundle.json');
  const dpPath = path.join(p12Tmp, 'modules/dispatcher/project.bundle.json');
  fs.writeFileSync(cPath, JSON.stringify(wrapBundle(protoCoordEgress)));
  fs.writeFileSync(l0Path, JSON.stringify(wrapBundle(protoL0)));
  fs.writeFileSync(plPath, JSON.stringify(wrapBundle(protoPlanner)));
  fs.writeFileSync(dpPath, JSON.stringify(wrapBundle(protoDispatcher)));

  const l0Twin = compileBundle(l0Path);
  const plTwin = compileBundle(plPath);
  const dpTwin = compileBundle(dpPath);
  const cTwin = compileBundle(cPath);

  ok(!l0Twin.diagnostics.some((d) => d.code === 'BINDING_MISSING') && !dpTwin.diagnostics.some((d) => d.code === 'BINDING_MISSING'), '单数 interface.stage 在骨架编译中正常绑定且零 BINDING_MISSING');
  ok(!cTwin.diagnostics.some((d) => d.code === 'SIBLING_CONTRACT_AMBIGUITY'), '1 个 L0 exposes 与多个 L2 implements 共存不触发 SIBLING_CONTRACT_AMBIGUITY');
  ok(!dpTwin.diagnostics.some((d) => d.code === 'REFERENCE_MISSING'), '子包引用父级协调器共享契约通过联邦作用域校验');

  // Mermaid & Draw.io L2->L2 runtime-call + auto-resolved DI + intra-layer order + failure collector + flow mode calls + edgeFilter
  const mAll = exportMermaid({ bundlePath: cPath, mode: 'recursive', detail: 'detailed', layout: 'deps-top', edgeFilter: 'all' });
  ok(mAll.syntaxCheck.valid && mAll.stats.runtimeCallEdges === 1 && mAll.stats.runtimeDiEdges >= 1, '构图器仅按显式 implements/provides 生成单向 L2->L2 runtime-call 边（不把 sub.contracts 误判为实现方）并自动解析 runtime-di');
  ok(mAll.content.includes('==>|"调用:') && mAll.content.includes('SCHEMA_ERR') && mAll.content.includes('UPSTREAM_429'), 'Mermaid 突出渲染 runtime-call 粗箭头并保留 {code,when,outcome} 异常出口');
  const dispPos = mAll.content.indexOf('SG_sg_project_dispatcher');
  const planPos = mAll.content.indexOf('SG_sg_project_planner');
  ok(dispPos > 0 && planPos > dispPos, '同层兄弟包按运行时调用拓扑排序（调用方 dispatcher 排在实现方 planner 之前）');

  const mRuntimeOnly = exportMermaid({ bundlePath: cPath, mode: 'recursive', detail: 'overview', edgeFilter: 'runtime' });
  const mContractsOnly = exportMermaid({ bundlePath: cPath, mode: 'recursive', detail: 'overview', edgeFilter: 'contracts' });
  ok(mRuntimeOnly.stats.crossBundleEdges === 0 && mRuntimeOnly.stats.runtimeCallEdges >= 1, 'edgeFilter=runtime 仅保留运行时调用与 DI 边');
  ok(mContractsOnly.stats.runtimeCallEdges === 0 && mContractsOnly.stats.runtimeDiEdges === 0 && mContractsOnly.stats.crossBundleEdges >= 1, 'edgeFilter=contracts 仅保留 L0 静态契约边');

  const mFlow = exportMermaid({ bundlePath: plPath, mode: 'single', detail: 'flow' });
  ok(mFlow.syntaxCheck.valid && mFlow.content.includes('evictExpired'), 'detail=flow 模式下保留 inf.calls 模块内方法调用连线');

  const dAll = exportDrawio({ bundlePath: cPath, mode: 'recursive', detail: 'detailed', edgeFilter: 'all' });
  ok(dAll.xmlCheck.valid && dAll.content.includes('strokeColor=#059669') && dAll.content.includes('strokeColor=#93c5fd'), 'Draw.io 同时包含翠绿粗实线 L2 运行时边与浅蓝细虚线 L0 契约边');

  // Empty boundaries {} must still trigger SIBLING_BOUNDARY_UNDECLARED when child consumes undeclared sibling contract
  const protoUnboundedChild = {
    ...protoPlanner,
    project: { id: 'project:unbounded', name: 'Unbounded', parentBundle: '../../project.bundle.json' },
    runtimeModules: [{
      id: 'runtime:unbounded/M', name: 'M',
      symbols: [{ file: 'src/m.ts', symbol: 'run' }],
      requires: [{ capability: 'x', targetProjectId: 'project:planner' }],
    }],
  };
  const ubPath = path.join(p12Tmp, 'modules/unbounded/project.bundle.json');
  fs.writeFileSync(ubPath, JSON.stringify(wrapBundle(protoUnboundedChild)));
  const coordWithEmptyBoundary = structuredClone(protoCoordEgress);
  coordWithEmptyBoundary.project.subBundles.push({
    id: 'project:unbounded', path: 'modules/unbounded/project.bundle.json', boundaries: {},
  });
  const cEmptyPath = path.join(p12Tmp, 'coord-empty.bundle.json');
  fs.writeFileSync(cEmptyPath, JSON.stringify(wrapBundle(coordWithEmptyBoundary)));
  const cEmptyTwin = compileBundle(cEmptyPath);
  ok(cEmptyTwin.diagnostics.some((d) => d.code === 'SIBLING_BOUNDARY_UNDECLARED'), '空 boundaries: {} 无法绕过 SIBLING_BOUNDARY_UNDECLARED 检查');

  // Validator: SHALLOW_SKELETON_INTERFACE, broken refs, dependencyPolicy, invariants
  const policyDir = path.join(p12Tmp, 'policy-pkg');
  fs.mkdirSync(path.join(policyDir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(policyDir, 'package.json'), JSON.stringify({
    name: '@demo/policy-pkg',
    dependencies: { lodash: '^4.17.21', '@demo/forbidden-pkg': 'workspace:*', '@demo/unlisted-pkg': 'workspace:*' },
  }));
  fs.writeFileSync(path.join(policyDir, 'src/index.ts'), [
    "import { x } from 'node:fs';",
    "export { y } from '@demo/internal-secret';",
    "export const kind = 'HARDCODED_BAD_KIND';",
  ].join('\n'));
  const policyProto = {
    apiVersion: 'psil.dev/v0.5',
    project: {
      id: 'project:policy-pkg',
      name: 'Policy Pkg',
      purpose: '测试策略与断链门禁',
      dependencyPolicy: {
        zeroRuntimeDeps: true,
        allowedWorkspaceDeps: ['@demo/allowed-pkg'],
        forbiddenWorkspaceDeps: ['@demo/forbidden-pkg'],
      },
      invariants: {
        forbidImportPatterns: ['node:fs'],
        forbidExportFrom: ['@demo/internal-*'],
        requireNoHardcodedKinds: ['HARDCODED_BAD_KIND'],
      },
    },
    contracts: [{ id: 'contract:p/In@1', name: 'In', explain: '输入' }],
    actors: [{ id: 'actor:u', name: 'U' }],
    channels: [{ id: 'channel:c', name: 'C' }],
    features: [{
      id: 'feature:p/f', name: 'F', explain: '测试功能',
      actors: ['actor:u'], channels: ['channel:c'], input: 'contract:p/In@1',
      scenarios: ['scenario:p/s'], outcomes: ['outcome:p/ok'],
    }],
    scenarios: [{
      id: 'scenario:p/s', name: 'S', feature: 'feature:p/f',
      trigger: { type: 'api', operation: 'go' }, context: {}, input: 'contract:p/In@1',
      stages: [{ id: 'stage:p/s1', name: 'S1' }], outcome: 'outcome:p/ok',
    }],
    outcomes: [{ id: 'outcome:p/ok', name: 'OK', kind: 'success', externalOutput: {} }],
    runtimeModules: [{
      id: 'runtime:p/Mod', name: 'Mod', symbols: [{ file: 'src/index.ts', symbol: 'BigService' }],
      requires: [{ capability: 'cap', contract: 'contract:p/MissingReq@1', targetProjectId: 'project:ghost' }],
      inputs: [{ source: 'api', contract: 'contract:p/MissingInp@1' }],
    }],
    interfaces: [{
      id: 'if:p/Shallow@1', name: 'BigService', language: 'typescript',
      links: [{ file: 'src/index.ts', symbol: 'BigService', kind: 'class', language: 'typescript' }],
      input: 'contract:p/MissingIn@1',
      output: 'outcome:p/MissingOut',
      stages: ['stage:p/s1', 'stage:p/MissingStage'],
      modules: ['runtime:p/MissingMod'],
      explain: '类级浅接口示例',
    }],
  };
  const policyBundlePath = path.join(policyDir, 'project.bundle.json');
  fs.writeFileSync(policyBundlePath, JSON.stringify(wrapBundle(policyProto)));
  const policyTwin = compileBundle(policyBundlePath);
  const pCodes = new Set(policyTwin.diagnostics.map((d) => d.code));
  ok(pCodes.has('SHALLOW_SKELETON_INTERFACE'), '非协议包空行为类级接口触发 SHALLOW_SKELETON_INTERFACE');
  ok(pCodes.has('DEPENDENCY_POLICY_VIOLATION'), 'project.dependencyPolicy 违规触发 DEPENDENCY_POLICY_VIOLATION');
  ok(pCodes.has('INVARIANT_VIOLATION') && policyTwin.diagnostics.filter((d) => d.code === 'INVARIANT_VIOLATION').length === 3, 'project.invariants 三类规则均准确触发 INVARIANT_VIOLATION');
  ok(policyTwin.diagnostics.filter((d) => d.code === 'REFERENCE_MISSING').length >= 6, 'interfaces 与 runtimeModules 断链全面触发 REFERENCE_MISSING');
} finally {
  fs.rmSync(p12Tmp, { recursive: true, force: true });
}

// Release gate, security risks, external contracts, cross-package invariants, scripts territory, narrative thresholds & CLI --strict --dry-run
const gateTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-gate-'));
try {
  const pkgDir = path.join(gateTmp, 'svc');
  fs.mkdirSync(path.join(pkgDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(pkgDir, 'scripts'), { recursive: true });
  // Create >20 unmapped files in src/ plus a script in scripts/ to verify TERRITORY_UNCOVERED_SCRIPTS is not hidden by unmappedTop(20)
  for (let i = 0; i < 25; i++) {
    fs.writeFileSync(path.join(pkgDir, 'src', `file-${String(i).padStart(2, '0')}.ts`), `export const v${i} = ${i};\n`);
  }
  fs.writeFileSync(path.join(pkgDir, 'scripts', 'release-check.mjs'), 'export function run() { return true; }\n');

  const baseProto = {
    apiVersion: 'psil.dev/v0.5',
    kind: 'ProjectProtocol',
    project: {
      id: 'project:gate-svc',
      name: 'Gate Svc',
      purpose: '测试发布门禁与安全风险校验',
      gatePolicy: { strict: true },
      nonGoals: ['暂不支持防止任意命令注入与 SSRF 攻击'],
      knownSecurityRisks: [
        { id: 'risk:valid-today', severity: 'high', owner: 'sec-team', expiresAt: '2026-12-14', summary: '到期当日未过期' },
        { id: 'risk:expired-yesterday', severity: 'critical', owner: 'sec-team', expiresAt: '2026-12-13', summary: '昨日已过期' },
        { id: 'risk:invalid-feb30', severity: 'medium', owner: 'sec-team', expiresAt: '2026-02-30', summary: '非法日历日期' },
      ],
      architecture: [
        { name: 'ExternalGateway', dirs: [], external: true },
        { name: 'ContractedExt', dirs: [], external: true, externalContracts: [{ id: 'ext:ok', system: 'ContractedExt', explain: '已声明外部契约' }] },
      ],
      externalContracts: [{ id: 'ext:proj', system: 'OtherSys', explain: '项目级外部契约' }],
      invariants: {
        crossPackage: [
          { id: 'inv:unverified', rule: '跨包保持幂等', participants: ['project:gate-svc', 'project:ghost-peer'] },
          { id: 'inv:verified', rule: '本包单调递增', participants: ['project:gate-svc'], verification: 'tests/monotonic.test.ts' },
        ],
      },
      territory: [{ dir: 'src/file-00.ts', role: 'entrypoint' }],
    },
    contracts: [{ id: 'contract:g/In@1', name: 'In', explain: '输入契约' }],
    actors: [{ id: 'actor:u', name: 'U' }],
    channels: [{ id: 'channel:c', name: 'C' }],
    features: [{
      id: 'feature:g/f', name: 'F', explain: '核心功能',
      actors: ['actor:u'], channels: ['channel:c'], input: 'contract:g/In@1',
      scenarios: ['scenario:g/s'], outcomes: ['outcome:g/ok'],
    }],
    scenarios: [{
      id: 'scenario:g/s', name: 'S', feature: 'feature:g/f',
      trigger: { type: 'api', operation: 'run' }, context: {}, input: 'contract:g/In@1',
      stages: [{ id: 'stage:g/s1', name: 'S1' }], outcome: 'outcome:g/ok',
    }],
    outcomes: [{ id: 'outcome:g/ok', name: 'OK', kind: 'success', externalOutput: {} }],
    interfaces: [{
      id: 'if:g/run@1', name: 'run', language: 'typescript',
      links: [{ file: 'src/file-00.ts', symbol: 'v0', kind: 'const', language: 'typescript' }],
      stages: ['stage:g/s1'],
      explain: '运行入口',
      branches: [{ id: 'b1', condition: 'x > 0', source: 'drafted' }],
    }],
  };

  // Schema check passes for valid definitions (no unresolved $ref)
  const validSchemaProto = structuredClone(baseProto);
  validSchemaProto.project.knownSecurityRisks = [validSchemaProto.project.knownSecurityRisks[0]];
  const schemaErrors = checkProtocol(validSchemaProto);
  ok(schemaErrors.length === 0, 'protocol-0.5.schema.json 的 securityRisk/externalContract/crossPackageInvariant 定义可正常解析并通过校验');

  const gateBundlePath = path.join(pkgDir, 'project.bundle.json');
  fs.writeFileSync(gateBundlePath, JSON.stringify({
    kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0',
    project: baseProto.project, compilerConfig: {}, protocol: baseProto,
  }));

  const gateTwin = compileBundle(gateBundlePath, { now: '2026-12-14' });
  ok(checkTwin(gateTwin).length === 0, '含 releaseGate 与 knownSecurityRisks 的 Twin 通过 twin-0.5.schema.json 校验');
  ok(gateTwin.releaseGate?.strict === true && gateTwin.releaseGate?.passed === false, 'gatePolicy.strict=true（未设 mode）正确激活严格门禁并阻断发布');
  const byCode = (code) => gateTwin.diagnostics.filter((d) => d.code === code);
  ok(byCode('SECURITY_RISK_SCHEMA_INVALID').some((d) => d.riskId === 'risk:invalid-feb30' && d.severity === 'error'), '2026-02-30 非法日历日期触发 SECURITY_RISK_SCHEMA_INVALID');
  ok(byCode('SECURITY_RISK_EXPIRED').length === 1 && byCode('SECURITY_RISK_EXPIRED')[0].riskId === 'risk:expired-yesterday' && byCode('SECURITY_RISK_EXPIRED')[0].severity === 'error', 'SECURITY_RISK_EXPIRED 严格区分昨日过期与到期当日未过期');
  ok(byCode('SECURITY_RISK_IN_NON_GOALS').some((d) => d.severity === 'error'), 'nonGoals 含高危安全词在 strict 下触发 error 级 SECURITY_RISK_IN_NON_GOALS');
  ok(byCode('EXTERNAL_DEPENDENCY_UNCONTRACTED').length === 1 && byCode('EXTERNAL_DEPENDENCY_UNCONTRACTED')[0].target === 'ExternalGateway', '未签契约仓外依赖触发 EXTERNAL_DEPENDENCY_UNCONTRACTED，已签契约不误报');
  ok(byCode('INVARIANT_UNVERIFIED').length === 1 && byCode('INVARIANT_UNVERIFIED')[0].invariantId === 'inv:unverified', '缺验证依据的跨包不变量触发 INVARIANT_UNVERIFIED');
  ok(byCode('REFERENCE_MISSING').some((d) => d.participant === 'project:ghost-peer' && d.severity === 'error'), '跨包不变量未知 participant 触发 REFERENCE_MISSING');
  ok(byCode('TERRITORY_UNCOVERED_SCRIPTS').length === 1 && byCode('TERRITORY_UNCOVERED_SCRIPTS')[0].file === 'scripts/release-check.mjs', 'scripts/ 未覆盖源码不受 unmappedTop(20) 截断影响并触发 TERRITORY_UNCOVERED_SCRIPTS');
  ok(byCode('ALL_DRAFTED_INTERFACE').some((d) => d.severity === 'error'), '100% drafted 且无实质 explain 的接口在 gatePolicy.strict 下报 error 级 ALL_DRAFTED_INTERFACE');
  ok(byCode('NARRATIVE_COVERAGE_LOW').some((d) => d.severity === 'error'), '0% 分支叙事覆盖率在 gatePolicy.strict 下报 error 级 NARRATIVE_COVERAGE_LOW');
  ok(byCode('OUTCOME_EVIDENCE_ZERO').some((d) => d.severity === 'error'), 'outcomeEvidenceCoverage=0 在 strict 下报 error 级 OUTCOME_EVIDENCE_ZERO');
  ok(Array.isArray(gateTwin.knownSecurityRisks) && gateTwin.knownSecurityRisks.some((r) => r.id === 'risk:valid-today' && r.expired === false) && gateTwin.knownSecurityRisks.some((r) => r.id === 'risk:expired-yesterday' && r.expired === true), 'twin.knownSecurityRisks 规范化输出并标记 expired 状态');

  // Empty branches (ratio === null) does not false-positive NARRATIVE_COVERAGE_LOW; exemptScripts silences scripts/ warning; invalid minNarrativeCoverage triggers SCHEMA_INVALID
  const edgeProto = structuredClone(validSchemaProto);
  edgeProto.project.gatePolicy = { strict: true, minNarrativeCoverage: 0.8, exemptScripts: ['scripts/release-check.mjs'] };
  edgeProto.project.nonGoals = ['不做图形界面'];
  edgeProto.project.architecture = [edgeProto.project.architecture[1]];
  edgeProto.project.invariants = { crossPackage: [edgeProto.project.invariants.crossPackage[1]] };
  edgeProto.interfaces[0].branches = [];
  const edgeBundlePath = path.join(pkgDir, 'edge.bundle.json');
  fs.writeFileSync(edgeBundlePath, JSON.stringify({
    kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0',
    project: edgeProto.project, compilerConfig: {}, protocol: edgeProto,
  }));
  const edgeTwin = compileBundle(edgeBundlePath, { now: '2026-12-14' });
  ok(!edgeTwin.diagnostics.some((d) => d.code === 'NARRATIVE_COVERAGE_LOW'), '空分支集合（ratio=null）不误报 NARRATIVE_COVERAGE_LOW');
  ok(!edgeTwin.diagnostics.some((d) => d.code === 'TERRITORY_UNCOVERED_SCRIPTS'), 'gatePolicy.exemptScripts 可精确豁免脚本领地检查');

  const badMinProto = structuredClone(edgeProto);
  badMinProto.project.gatePolicy = { strict: true, minNarrativeCoverage: 1.5 };
  const badMinBundlePath = path.join(pkgDir, 'bad-min.bundle.json');
  fs.writeFileSync(badMinBundlePath, JSON.stringify({
    kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0',
    project: badMinProto.project, compilerConfig: {}, protocol: badMinProto,
  }));
  const badMinTwin = compileBundle(badMinBundlePath, { now: '2026-12-14' });
  ok(badMinTwin.diagnostics.some((d) => d.code === 'SCHEMA_INVALID' && d.message.includes('minNarrativeCoverage')), '超出 [0, 1] 的 minNarrativeCoverage 触发 SCHEMA_INVALID');

  // CLI --strict --dry-run must exit 1 and perform ZERO disk writes
  const beforeRaw = fs.readFileSync(gateBundlePath, 'utf8');
  const cliOutPath = path.join(gateTmp, 'should-not-exist.bundle.json');
  const cliRes = spawnSync(process.execPath, [
    path.join(root, 'bin/psil.mjs'), 'compile', gateBundlePath,
    '--strict', '--dry-run', '--now', '2026-12-14', '--out', cliOutPath,
  ], { encoding: 'utf8' });
  ok(cliRes.status === 1, 'CLI compile --strict 门禁未通过时返回退出码 1');
  ok(fs.readFileSync(gateBundlePath, 'utf8') === beforeRaw && !fs.existsSync(cliOutPath), 'CLI compile --dry-run 严格零写盘（不改原文件也不创建 --out）');
  const verifyCliRes = spawnSync(process.execPath, [
    path.join(root, 'bin/psil.mjs'), 'verify', gateBundlePath,
    '--strict', '--now', '2026-12-14',
  ], { encoding: 'utf8' });
  ok(verifyCliRes.status === 1, 'CLI verify --strict 门禁未通过时返回退出码 1');
} finally {
  fs.rmSync(gateTmp, { recursive: true, force: true });
}

// Release-hardening regressions: hostname redaction, default hierarchy view, KIND_CANONICAL dedupe, CLI/testing robustness, Go scaffold, quoted runner parsing
ok(!('hostname' in (twin.build?.runtime || {})), '编译产物 twin.build.runtime 不再包含 hostname');
const defaultViewsTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-default-views-'));
try {
  const noViewsProto = JSON.parse(fs.readFileSync(path.join(root, 'example/project.psil.json'), 'utf8'));
  delete noViewsProto.views;
  noViewsProto.project = { ...(noViewsProto.project || {}), root: path.join(root, 'example') };
  const noViewsPath = path.join(defaultViewsTmp, 'project.psil.json');
  fs.writeFileSync(noViewsPath, JSON.stringify(noViewsProto));
  const defaultViewsTwin = compile(noViewsPath);
  ok(
    Array.isArray(defaultViewsTwin.views)
    && defaultViewsTwin.views.length === 8
    && defaultViewsTwin.views.some((v) => v.id === 'view:hierarchy' && v.kind === 'hierarchy'),
    '默认 twin.views 包含 8 个视图且含 view:hierarchy',
  );
  ok(!('hostname' in (defaultViewsTwin.build?.runtime || {})), '无 views 协议编译产物同样不含 hostname');
} finally {
  fs.rmSync(defaultViewsTmp, { recursive: true, force: true });
}
const exampleTwinRaw = fs.readFileSync(path.join(root, 'example/project-twin.json'), 'utf8');
const exampleTwinJson = JSON.parse(exampleTwinRaw);
ok(!exampleTwinRaw.includes('"hostname"') && !exampleTwinRaw.includes(os.hostname()) && !('hostname' in (exampleTwinJson.build?.runtime || {})), '示例 project-twin.json 已清除本机 hostname 并保持合法 JSON');

ok(KIND_CANONICAL.FirstLiteralToken === 'NumericLiteral' && KIND_CANONICAL.FirstPunctuation === 'OpenBraceToken', 'ts5-adapter.mjs 导出完整 KIND_CANONICAL');
const astSessionSrc = fs.readFileSync(path.join(root, 'src/ast-session.mjs'), 'utf8');
ok(!astSessionSrc.includes('const KIND_CANONICAL') && astSessionSrc.includes("from './ts5-adapter.mjs'"), 'ast-session.mjs 复用 ts5-adapter.mjs 导出的 KIND_CANONICAL');

const psilBin = path.join(root, 'bin/psil.mjs');
const helpTopShort = spawnSync(process.execPath, [psilBin, '-h'], { encoding: 'utf8' });
const helpTopLong = spawnSync(process.execPath, [psilBin, '--help'], { encoding: 'utf8' });
ok(helpTopShort.status === 0 && helpTopLong.status === 0 && helpTopLong.stdout.includes('view:hierarchy') && helpTopLong.stdout.includes('[--json]'), 'CLI -h/--help 返回退出码 0 并包含 view:hierarchy 与 --json 说明');
for (const sub of ['compile', 'export-mermaid', 'export-drawio', 'map']) {
  const subHelp = spawnSync(process.execPath, [psilBin, sub, '--help'], { encoding: 'utf8' });
  ok(subHelp.status === 0 && subHelp.stdout.includes('PSIL v0.5.0'), `CLI 子命令 ${sub} --help 返回退出码 0`);
}
for (const args of [['compile'], ['compile', '--out', 'twin.json'], ['validate'], ['export-mermaid'], ['render']]) {
  const res = spawnSync(process.execPath, [psilBin, ...args], { encoding: 'utf8' });
  ok(res.status === 1 && res.stderr.includes('缺少必填') && !res.stderr.includes('at file://'), `CLI 缺参 (${args.join(' ')}) 返回退出码 1 且无未捕获堆栈`);
}
const unknownCmd = spawnSync(process.execPath, [psilBin, 'no-such-cmd'], { encoding: 'utf8' });
ok(unknownCmd.status === 1 && unknownCmd.stderr.includes('未知子命令') && !unknownCmd.stderr.includes('Error:'), 'CLI 未知子命令返回退出码 1 且输出友好提示');

const skelScript = path.join(root, 'scripts/build-skeleton-from-bundle.mjs');
const skelScriptSrc = fs.readFileSync(skelScript, 'utf8');
const legacyRefName = ['claude', 'code', 'cli'].join('-');
ok(!skelScriptSrc.includes(legacyRefName) && !skelScriptSrc.includes('../') && !skelScriptSrc.includes('stageIds'), 'build-skeleton-from-bundle.mjs 已移除硬编码外部参考路径与未使用 stageIds');
const skelHelp = spawnSync(process.execPath, [skelScript, '--help'], { encoding: 'utf8' });
const skelMissing = spawnSync(process.execPath, [skelScript], { encoding: 'utf8' });
ok(skelHelp.status === 0 && skelMissing.status === 1 && skelMissing.stderr.includes('缺少必填参数'), 'build-skeleton-from-bundle.mjs 支持 --help 与缺参友好退出');

const testingScriptsDir = path.resolve(root, '../testing/scripts');
for (const name of ['run.mjs', 'scaffold.mjs', 'list.mjs', 'link.mjs', 'coverage.mjs', 'bundle.mjs']) {
  const sp = path.join(testingScriptsDir, name);
  const h1 = spawnSync(process.execPath, [sp, '-h'], { encoding: 'utf8' });
  const h2 = spawnSync(process.execPath, [sp, '--help'], { encoding: 'utf8' });
  const miss = spawnSync(process.execPath, [sp], { encoding: 'utf8' });
  ok(h1.status === 0 && h2.status === 0 && h2.stdout.includes('用法:') && !h2.stderr.includes('不存在'), `testing/scripts/${name} 支持 -h/--help 且不将其误作文件路径`);
  ok(miss.status === 1 && !miss.stderr.includes('at file://') && !miss.stderr.includes('throw '), `testing/scripts/${name} 缺参返回退出码 1 且无未捕获堆栈`);
}

const buildDistSrc = fs.readFileSync(path.join(testingScriptsDir, 'build-dist.mjs'), 'utf8');
ok(buildDistSrc.includes("'package.json'") && !buildDistSrc.includes('HEALTH-CHECK.md') && !buildDistSrc.includes('templates'), 'testing/scripts/build-dist.mjs 包含 package.json 并排除 HEALTH-CHECK.md 与空 templates 目录');

ok(JSON.stringify(parseRunnerArgs('node')) === JSON.stringify(['node']), 'parseRunnerArgs 兼容单命令');
ok(JSON.stringify(parseRunnerArgs('go run')) === JSON.stringify(['go', 'run']), 'parseRunnerArgs 兼容空格分隔命令');
ok(JSON.stringify(parseRunnerArgs('"C:\\Program Files\\nodejs\\node.exe" --flag')) === JSON.stringify(['C:\\Program Files\\nodejs\\node.exe', '--flag']), 'parseRunnerArgs 支持双引号包裹带空格 Windows 路径');
ok(JSON.stringify(parseRunnerArgs("'/opt/my tools/go' run")) === JSON.stringify(['/opt/my tools/go', 'run']), 'parseRunnerArgs 支持单引号包裹带空格路径');
ok(JSON.stringify(parseRunnerArgs('/opt/my\\ tools/runner -v')) === JSON.stringify(['/opt/my tools/runner', '-v']), 'parseRunnerArgs 支持反斜杠转义空格');
let unclosedFailed = false;
try { parseRunnerArgs('"unclosed runner'); } catch { unclosedFailed = true; }
ok(unclosedFailed, 'parseRunnerArgs 对未闭合引号显式报错');

const goTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-go-scaffold-'));
try {
  const goOutDir = path.join(goTmp, 'psil-tests');
  const goBundlePath = path.join(goTmp, 'go.bundle.json');
  fs.writeFileSync(goBundlePath, JSON.stringify({
    kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0',
    project: { id: 'project:go-demo', root: '.' },
    protocol: {
      apiVersion: 'psil.dev/v0.5',
      project: { id: 'project:go-demo', root: '.' },
      interfaces: [
        { id: 'if:go/Ping@1', name: 'Ping', language: 'go', links: [{ file: 'ping.go', symbol: 'Ping', language: 'go' }] },
        { id: 'if:js/Ok@1', name: 'Ok', language: 'javascript', links: [{ file: 'ok.mjs', symbol: 'ok', language: 'javascript' }], testRef: 'psil-tests/ok.test.mjs' },
      ],
    },
  }));
  const scafGo = spawnSync(process.execPath, [path.join(testingScriptsDir, 'scaffold.mjs'), goBundlePath, 'if:go/Ping@1', '--out', goOutDir], { encoding: 'utf8' });
  ok(scafGo.status === 0, 'scaffold.mjs 成功为 Go 接口生成测试脚手架');
  const goCaseFile = path.join(goOutDir, 'go-Ping-1.go');
  const goCaseSrc = fs.readFileSync(goCaseFile, 'utf8');
  const goManifest = JSON.parse(fs.readFileSync(path.join(goOutDir, 'manifest.json'), 'utf8'));
  const goEntry = goManifest.cases.find((c) => c.id === 'if:go/Ping@1');
  ok(goCaseSrc.includes('package main') && goCaseSrc.includes('os.Stdin') && goCaseSrc.includes('json.Unmarshal') && goCaseSrc.includes('json.Marshal'), 'Go 脚手架模板读取 stdin JSON 并输出合法 JSON');
  ok(goEntry?.runner === 'go run', 'Go 脚手架 manifest 设置 runner 为 go run');

  // Verify runTests executes a quoted runner path without splitting spaces
  fs.writeFileSync(path.join(goOutDir, 'ok.test.mjs'), 'process.stdout.write(JSON.stringify({ ok: true, output: "ok" }) + "\\n");\n');
  goManifest.cases.push({ id: 'if:js/Ok@1', file: 'psil-tests/ok.test.mjs', runner: `"${process.execPath}"`, language: 'javascript' });
  fs.writeFileSync(path.join(goOutDir, 'manifest.json'), JSON.stringify(goManifest, null, 2));
  const quotedRun = runTests({ bundlePath: goBundlePath, projectRoot: goTmp, dryRun: true });
  ok(quotedRun.report.summary.passed === 1 && quotedRun.report.summary.failed === 0, 'runTests 可正确执行带引号包裹的 runner');

  // Verify runTests reports unclosed quote gracefully
  goManifest.cases[1].runner = `"${process.execPath}`;
  fs.writeFileSync(path.join(goOutDir, 'manifest.json'), JSON.stringify(goManifest, null, 2));
  const badQuoteRun = runTests({ bundlePath: goBundlePath, projectRoot: goTmp, dryRun: true });
  ok(badQuoteRun.report.summary.failed === 1 && badQuoteRun.report.results.some((r) => String(r.error || '').includes('引号未闭合')), 'runTests 对未闭合引号 runner 返回失败结果而不崩溃');
} finally {
  fs.rmSync(goTmp, { recursive: true, force: true });
}

console.log(`\nALL PASS · ${checks} checks · PSIL v0.5 Feature-first compiler`);
