import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compile, compileBundle } from '../src/compiler.mjs';
import { validateBundleHierarchy } from '../src/hierarchy.mjs';
import { migrateProtocol } from '../src/migrator.mjs';
import { parseAnnotations } from '../src/annotations.mjs';
import { checkTwin } from '../src/schema.mjs';
import { comparePath, declaredOrder, detectStageCycles } from '../src/paths.mjs';
import { validateModel } from '../src/validator.mjs';
import { query, TOOLS } from '../src/queries.mjs';
import { buildView, mermaid, renderFeature, renderHtml } from '../src/maps.mjs';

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
ok(twin.build.provider.startsWith('ts-ast@'), `复用 TS 7 AST Provider（${twin.build.provider}）`);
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

const testingBundlePath = path.join(root, 'example/testing-case.bundle.json');
const testingBundle = JSON.parse(fs.readFileSync(testingBundlePath, 'utf8'));
delete testingBundle.testReport;
delete testingBundle.twin;
fs.writeFileSync(testingBundlePath, JSON.stringify(testingBundle, null, 2) + String.fromCharCode(10));
const verifyCli = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'verify', testingBundlePath], { encoding: 'utf8' });
ok(!verifyCli.status && verifyCli.stdout.includes('"passed": 1'), 'verify 执行独立测试案例');
const testedBundle = JSON.parse(fs.readFileSync(testingBundlePath, 'utf8'));
ok(testedBundle.testReport.summary.passed === 1 && testedBundle.testReport.summary.failed === 0, 'testReport 写入 Bundle 且无失败');
ok(!testedBundle.verification, '旧 verification 机制已彻底移除');
const testedTwin = compile(testingBundlePath);
ok(testedTwin.evidence.every((e) => e.guarantee === 'verified-by-test'), '编译消费 testReport 并升级证据为 verified-by-test');
ok(testedTwin.bindings.every((b) => b.guarantee === 'verified-by-test'), '骨架绑定等级由测试案例决定');

console.log(`\nALL PASS · ${checks} checks · PSIL v0.5 Feature-first compiler`);
