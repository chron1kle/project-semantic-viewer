import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { compile } from '../src/compiler.mjs';
import { draftInterfaces, applyDraft, draftBundleFile } from '../src/draft.mjs';
import { verifySource } from '../src/verify-source.mjs';
import { isTsAvailableFor } from '../src/ast-session.mjs';
import { read } from '../src/util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
const ok = (cond, msg) => {
  checks++;
  if (!cond) throw new Error(`FAIL ${messageOf(msg)}`);
  console.log(`PASS ${msg}`);
};
function messageOf(m) { return m; }

if (!isTsAvailableFor(path.join(root, 'example'))) {
  console.log('SKIP draft/verify-source AST checks: TypeScript runtime unavailable');
  process.exit(0);
}

// 1. Draft over behavior-verify.psil.json (includes repo-wide candidates scan)
const verifyProtoPath = path.join(root, 'example/behavior-verify.psil.json');
const verifyProto = read(verifyProtoPath);
const draft = draftInterfaces({ protocolOrBundle: verifyProto, filePath: verifyProtoPath });
ok(draft.version === 'psil-draft/0.1' && draft.astAvailable === true, 'draftInterfaces 返回 psil-draft/0.1 且 AST 可用');
const authDraft = draft.interfaces.find((i) => i.id === 'if:bv/Authorizer@1');
ok(authDraft.links[0].line === 30 && authDraft.links[0].endLine === 44 && /^[0-9a-f]{8}$/.test(authDraft.links[0].signatureHash), 'draft 提取准确的起止行与 8 位 signatureHash');
ok(authDraft.signature.includes('authorizePayment(order: Order, gateway: Gateway)'), 'draft 生成方法签名');
ok(authDraft.branches.length === 3, 'draft 提取 authorizePayment 的 3 条分支');
ok(authDraft.branches[0].discriminants[0].type === 'contract:bv/Payment@1' && authDraft.branches[0].discriminants[0].values[0] === 'declined', 'else-if 链与枚举成员常量解析为 Contract + 取值');
ok(authDraft.branches[1].parent === authDraft.branches[0].id && authDraft.branches[2].parent === authDraft.branches[1].id, 'draft 还原 else-if 父子链');
ok(authDraft.branches[2].arms[0].writes.some((w) => w.type === 'contract:bv/Order@1' && w.member === 'status' && w.value === 'paid'), 'draft 采集状态写入 order.status = paid');
ok(draft.candidates.some((c) => c.symbol === 'Reporter.report' && c.matchingContracts.includes('contract:bv/Order@1')), 'candidates 发现未声明但判别了已声明类型的 Reporter.report');

// 2. All discriminant forms + significance keep/fold + closure rollup + writes + budget over forms.ts
const formSymbols = [
  'eqForms', 'switchForms', 'shapeArea', 'guardForms', 'nullishForms', 'composite',
  'aliasForms', 'opaque', 'sameBehavior', 'logOnly', 'guardOnly', 'loopTrivial',
  'differs', 'closureRollup', 'writes', 'bigSwitch',
];
const formsProto = {
  ...verifyProto,
  interfaces: formSymbols.map((sym) => ({
    id: `if:forms/${sym}@1`, name: sym, language: 'typescript',
    links: [{ file: 'src/forms.ts', symbol: sym, kind: 'function', language: 'typescript' }],
    stages: [],
  })),
};
const formsDraft = draftInterfaces({ protocolOrBundle: formsProto, filePath: verifyProtoPath, options: { candidates: false } });
const bySym = (sym) => formsDraft.interfaces.find((i) => i.id === `if:forms/${sym}@1`);

const eqB = bySym('eqForms').branches;
ok(eqB.length === 5 && eqB[0].discriminants[0].op === 'eq' && eqB[1].discriminants[0].op === 'neq' && eqB[3].discriminants[0].values[0] === 'submitted', '识别 === / !== / == / 反向字面量');
ok(eqB[4].discriminants[0].type === 'contract:bv/Payment@1' && eqB[4].discriminants[0].values[0] === 'declined', '识别枚举成员字面量');

const swB = bySym('switchForms').branches[0];
ok(swB.kind === 'switch' && swB.discriminants[0].op === 'switch' && swB.discriminants[0].values.length === 2 && swB.discriminants[0].domain.length === 3, 'switch 提取覆盖值与完整域');

const shapeB = bySym('shapeArea').branches[0];
ok(shapeB.discriminants[0].member === 'kind' && shapeB.discriminants[0].values[0] === 'circle' && shapeB.discriminants[0].domain.join() === 'circle,square', '判别联合解析出声明类型与完整 kind 域');

const guardB = bySym('guardForms').branches;
ok(guardB[0].discriminants[0].op === 'instanceof' && guardB[0].discriminants[0].values[0] === 'AlreadyPaidError', '识别 instanceof');
ok(guardB[1].discriminants[0].op === 'typeof' && guardB[1].discriminants[0].values[0] === 'string', '识别 typeof');
ok(guardB[2].discriminants[0].op === 'in' && guardB[2].discriminants[0].member === 'legacy', '识别 in 操作符');

const nullB = bySym('nullishForms').branches;
ok(nullB[0].discriminants[0].op === 'nullish' && nullB[1].discriminants[0].op === 'present' && nullB[1].discriminants[0].member === 'note', '识别 == null / != null');
ok(nullB[2].discriminants[0].op === 'present' && nullB[3].discriminants[0].op === 'nullish' && nullB[4].discriminants.some((d) => d.type === 'contract:bv/Order@1' && d.op === 'present'), '识别 truthiness / ! / 可选链 ?.');

const compB = bySym('composite').branches;
ok(compB[0].discriminants.length === 2 && compB[1].discriminants[0].op === 'neq', '&& / || / ! 拆分成原子并取反');

const aliasB = bySym('aliasForms').branches;
ok(aliasB[0].discriminants[0].type === 'contract:bv/Order@1' && aliasB[0].discriminants[0].member === 'status' && aliasB[1].discriminants[0].type === 'contract:bv/Payment@1', '识别一层 const 别名与解构别名');

const opaqueB = bySym('opaque').branches;
ok(opaqueB.length === 2 && opaqueB.every((b) => b.discriminants.length === 0), '未识别条件不编造 discriminants，仍按 arm 差异保留');

ok(bySym('sameBehavior').branches.length === 0 && bySym('sameBehavior').foldedCount === 1, '两臂行为相同 -> 折叠');
ok(bySym('logOnly').branches.length === 0 && bySym('logOnly').foldedCount === 1, '仅日志调用 -> 折叠');
ok(bySym('guardOnly').branches.length === 0 && bySym('guardOnly').foldedCount === 1, '纯判空守卫 throw -> 折叠');
ok(bySym('loopTrivial').branches.length === 0 && bySym('loopTrivial').foldedCount === 1, '无分支意义循环 -> 折叠');
ok(formsDraft.stats.foldedByReason['same-behavior'] >= 1 && formsDraft.stats.foldedByReason['log-only'] >= 1 && formsDraft.stats.foldedByReason['guard-only'] >= 1 && formsDraft.stats.foldedByReason['loop-trivial'] >= 1, 'stats.foldedByReason 分原因汇总');
ok(bySym('differs').branches.length === 1 && bySym('differs').branches[0].significance.includes('arms-differ'), 'arm 行为不同但无判别式仍保留');

const closB = bySym('closureRollup').branches;
ok(closB.length === 1 && closB[0].via === 'closure' && closB[0].discriminants[0].values[0] === 'paid', '匿名谓词闭包归并到外层符号并标 via:closure');

const writeB = bySym('writes').branches[0];
ok(writeB.arms[0].writes.some((w) => w.member === 'status' && w.value === 'paid') && writeB.arms[1].writes.some((w) => w.member === 'note' && w.value === 'declined'), '同时记录分支内状态写入');

const bigBudget = draftInterfaces({
  protocolOrBundle: { ...verifyProto, interfaces: [formsProto.interfaces.at(-1)] },
  filePath: verifyProtoPath,
  options: { candidates: false, methodBudget: 2 },
});
ok(bigBudget.interfaces[0].branches.length === 2 && bigBudget.interfaces[0].notes.some((n) => n.includes('budget')), '每方法预算独立生效并标注截断');

// 3. applyDraft is strictly non-destructive
const customProto = structuredClone(verifyProto);
customProto.interfaces[0].branches = [{ condition: 'order.status', kind: 'switch', source: 'authored', explain: 'KEEP ME', arms: [{ arm: 'case submitted', values: ['submitted'] }] }];
customProto.contracts[0].states.status.meaning = { paid: '已收款' };
const { result: applied, changes } = applyDraft(customProto, draft);
ok(changes.interfacesSkippedAuthored === 1 && applied.interfaces[0].branches[0].explain === 'KEEP ME', 'applyDraft 绝不覆盖已有 authored 分支');
ok(changes.interfacesPopulated === 1 && applied.interfaces[1].branches.length === 3 && applied.interfaces[1].branches.every((b) => b.source === 'drafted'), 'applyDraft 仅填充无 branches 的接口并标 drafted');
ok(applied.contracts[0].states.status.meaning.paid === '已收款', 'applyDraft 保留已有 Contract meaning');

// 4. --verify-source diagnostics & guarantee upgrades
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'psil-verify-'));
try {
  // Copy behavior-src into tmp so we can test everything locally
  fs.cpSync(path.join(root, 'example/behavior-src'), path.join(tmp, 'behavior-src'), { recursive: true });
  const vBundlePath = path.join(tmp, 'clean.bundle.json');
  const cleanProto = structuredClone(verifyProto);
  // Populate Authorizer accurately via applyDraft, and match all 3 Guard branches + no undeclared significant branches
  const dClean = draftInterfaces({ protocolOrBundle: cleanProto, filePath: path.join(tmp, 'clean.bundle.json'), options: { candidates: false } });
  const { result: merged } = applyDraft(cleanProto, dClean);
  // Note Guard had line 14-23 + 1 switch branch (all 3 cases matched -> only Authorizer upgraded or both!)
  // Guard has an unannotated? Guard's only significant decision is the switch on order.status, which IS declared -> both upgrade!
  fs.writeFileSync(vBundlePath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: merged.project, compilerConfig: {}, protocol: merged }));
  const cleanTwin = compile(vBundlePath, { verifySource: true });
  ok(cleanTwin.sourceCheck?.checked === true && cleanTwin.sourceCheck.linkStale === 0 && cleanTwin.sourceCheck.linkBroken === 0, 'verifySource 核对一致且 linkStale=0 / linkBroken=0');
  ok(cleanTwin.sourceCheck.verifiedInterfaces === 2 && cleanTwin.bindings.every((b) => b.guarantee === 'verified-source'), '全部一致的接口绑定与证据升级为 verified-source');

  // Corrupt link hash/line, add declared-only branch, remove a branch -> LINK_STALE, BRANCH_DECLARED_ONLY, BRANCH_UNDECLARED, TYPE_STATE_UNDECLARED
  const brokenProto = structuredClone(merged);
  brokenProto.interfaces[0].links[0].line = 999;
  brokenProto.interfaces[0].links[0].signatureHash = 'deadbeef';
  brokenProto.interfaces[0].branches.push({ condition: 'order.nonexistent === true', arms: [{ arm: 'then' }] });
  brokenProto.interfaces[1].branches.pop(); // leave `payment.status === Authorized` undeclared
  brokenProto.contracts[1].states.status.domain = ['declined', 'timedOut']; // omit 'authorized' -> TYPE_STATE_UNDECLARED
  const bPath = path.join(tmp, 'broken.bundle.json');
  fs.writeFileSync(bPath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: brokenProto.project, compilerConfig: {}, protocol: brokenProto }));
  const brokenTwin = compile(bPath, { verifySource: true });
  const codes = new Set(brokenTwin.diagnostics.map((d) => d.code));
  ok(codes.has('LINK_STALE') && codes.has('BRANCH_DECLARED_ONLY') && codes.has('BRANCH_UNDECLARED') && codes.has('TYPE_STATE_UNDECLARED'), 'verifySource 产出 LINK_STALE / BRANCH_DECLARED_ONLY / BRANCH_UNDECLARED / TYPE_STATE_UNDECLARED');

  // Missing symbol -> LINK_BROKEN error
  const missProto = structuredClone(merged);
  missProto.interfaces[0].links[0].symbol = 'doesNotExist';
  const mPath = path.join(tmp, 'missing.bundle.json');
  fs.writeFileSync(mPath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: missProto.project, compilerConfig: {}, protocol: missProto }));
  const missTwin = compile(mPath, { verifySource: true });
  ok(missTwin.diagnostics.some((d) => d.code === 'LINK_BROKEN' && d.severity === 'error'), '符号不存在产生 LINK_BROKEN error');

  // Non-TS skeleton (Python/Go only) gracefully skips AST verification
  const nonTsTwin = compile(path.join(root, 'example/skeleton-project.psil.json'), { verifySource: true });
  // skeleton-project has one TS link (`src/cli.ts#main` missing on disk) -> LINK_BROKEN warning, doesn't crash; pure Python/Go returns checked:false
  ok(nonTsTwin.sourceCheck?.checked === true && nonTsTwin.diagnostics.some((d) => d.code === 'LINK_BROKEN' && d.severity === 'warning'), '缺失源码文件报 LINK_BROKEN warning 而不崩溃');
  const pyOnly = verifySource({
    protocol: { interfaces: [{ id: 'if:py/A@1', name: 'A', language: 'python', links: [{ file: 'a.py', symbol: 'run', language: 'python' }] }] },
    twin: {},
    base: tmp,
  });
  ok(pyOnly.summary.checked === false && pyOnly.summary.reason === 'no-script-links', '纯非 TS/JS 骨架优雅跳过验证');

  // 5. CLI `psil draft` + `psil compile --verify-source`
  const cliDraft = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'draft', vBundlePath, '--no-candidates'], { encoding: 'utf8' });
  ok(!cliDraft.status && cliDraft.stdout.includes('"version": "psil-draft/0.1"'), 'CLI psil draft 可运行');
  const cliVerify = spawnSync(process.execPath, [path.join(root, 'bin/psil.mjs'), 'compile', vBundlePath, '--verify-source'], { encoding: 'utf8' });
  ok(!cliVerify.status && cliVerify.stdout.includes('"errors": 0'), 'CLI psil compile --verify-source 可运行且零错误');

  // 6. Phase 3 AST pipeline: ClassDeclaration subUnits, suggestedSplit, sibling inf.calls auto-draft, object-literal verifySource, CLASS_LEVEL_LINK & EMPTY_BRANCHES_ON_LARGE_SYMBOL
  const p3Dir = path.join(tmp, 'p3-src');
  fs.mkdirSync(path.join(p3Dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(p3Dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true },
    include: ['src/**/*.ts'],
  }));
  fs.writeFileSync(path.join(p3Dir, 'src/planner.ts'), [
    "export interface PlanReq { mode: 'fast' | 'deep' | 'bypass'; tokens: number; }",
    'export class CachePlanner {',
    '  plan(req: PlanReq): string {',
    "    if (req.mode === 'bypass') {",
    "      return 'none';",
    "    } else if (req.mode === 'fast') {",
    '      return this.evict(req.tokens);',
    '    }',
    '    if (req.tokens > 4096) {',
    '      return this.evict(req.tokens * 2);',
    '    }',
    "    return 'deep-anchor';",
    '  }',
    '  evict(limit: number): string {',
    '    if (limit <= 0) {',
    "      throw new Error('invalid limit');",
    '    }',
    "    return 'evicted:' + limit;",
    '  }',
    '}',
    'export const adapterFactory = {',
    '  toWire(req: PlanReq) {',
    "    if (req.mode === 'fast') return { fast: true };",
    '    return { fast: false };',
    '  },',
    '};',
    'export const declarativeModule = {',
    ...Array.from({ length: 50 }, (_, i) => `  field_${i}: 'value_${i}',`),
    '  setup() { return { ok: true }; },',
    '};',
  ].join('\n'));

  const makeP3Proto = (interfaces) => ({
    apiVersion: 'psil.dev/v0.5',
    project: { id: 'project:p3', name: 'P3', purpose: '测试类拆分与调用起草' },
    actors: [{ id: 'actor:u', name: 'U' }],
    channels: [{ id: 'channel:c', name: 'C' }],
    contracts: [{ id: 'contract:p3/PlanReq@1', name: 'PlanReq', explain: '请求', states: { mode: { domain: ['fast', 'deep', 'bypass'] } } }],
    features: [{
      id: 'feature:p3/f', name: 'F', explain: 'F',
      actors: ['actor:u'], channels: ['channel:c'], input: 'contract:p3/PlanReq@1',
      scenarios: ['scenario:p3/s'], outcomes: ['outcome:p3/ok'],
    }],
    scenarios: [{
      id: 'scenario:p3/s', name: 'S', feature: 'feature:p3/f',
      trigger: { type: 'api', operation: 'plan' }, context: {}, input: 'contract:p3/PlanReq@1',
      stages: [{ id: 'stage:p3/s1', name: 'S1' }], outcome: 'outcome:p3/ok',
    }],
    outcomes: [{ id: 'outcome:p3/ok', name: 'OK', kind: 'success', externalOutput: {} }],
    interfaces,
  });

  // 6a: Class-level link triggers suggestedSplit in draft and CLASS_LEVEL_LINK + EMPTY_BRANCHES_ON_LARGE_SYMBOL in verifySource
  const shallowClassPath = path.join(p3Dir, 'shallow.bundle.json');
  const shallowClassProto = makeP3Proto([{
    id: 'if:p3/PlannerClass@1', name: 'CachePlanner', language: 'typescript',
    links: [{ file: 'src/planner.ts', symbol: 'CachePlanner', kind: 'class', language: 'typescript' }],
    stages: ['stage:p3/s1'], explain: '浅层类绑定',
  }]);
  fs.writeFileSync(shallowClassPath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: shallowClassProto.project, compilerConfig: {}, protocol: shallowClassProto }));
  const shallowDraft = draftInterfaces({ protocolOrBundle: shallowClassProto, filePath: shallowClassPath, options: { candidates: false } });
  ok(Array.isArray(shallowDraft.interfaces[0].suggestedSplit) && shallowDraft.interfaces[0].suggestedSplit.length === 2 && shallowDraft.interfaces[0].suggestedSplit[0].symbol === 'CachePlanner.plan', '类级链接在 draftInterfaces 中产出方法级 suggestedSplit 候选');
  ok(typeof shallowDraft.specFirstGuidance === 'string' && shallowDraft.specFirstGuidance.includes('--strict') && shallowDraft.specFirstGuidance.includes('ALL_DRAFTED_INTERFACE'), 'draftInterfaces 输出与严格门禁一致的 specFirstGuidance 提示');
  const shallowVerified = compile(shallowClassPath, { verifySource: true });
  const shallowCodes = new Set(shallowVerified.diagnostics.map((d) => d.code));
  ok(shallowCodes.has('CLASS_LEVEL_LINK') && shallowCodes.has('EMPTY_BRANCHES_ON_LARGE_SYMBOL'), 'verifySource 对空分支多方法类报出 CLASS_LEVEL_LINK 与 EMPTY_BRANCHES_ON_LARGE_SYMBOL');
  const shallowStrict = compile(shallowClassPath, { verifySource: true, strict: true });
  ok(shallowStrict.releaseGate?.passed === false && shallowStrict.diagnostics.some((d) => d.code === 'EMPTY_BRANCHES_ON_LARGE_SYMBOL' && d.severity === 'error'), 'verifySource + strict 将 EMPTY_BRANCHES_ON_LARGE_SYMBOL 升格为 error 并阻断 releaseGate');
  const exemptClassProto = structuredClone(shallowClassProto);
  exemptClassProto.project.gatePolicy = { strict: true, exemptLargeSymbols: ['if:p3/PlannerClass@1'] };
  const exemptClassPath = path.join(p3Dir, 'exempt.bundle.json');
  fs.writeFileSync(exemptClassPath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: exemptClassProto.project, compilerConfig: {}, protocol: exemptClassProto }));
  const exemptVerified = compile(exemptClassPath, { verifySource: true, strict: true });
  ok(exemptVerified.diagnostics.some((d) => d.code === 'EMPTY_BRANCHES_ON_LARGE_SYMBOL' && d.exempted === true && d.severity === 'info'), 'gatePolicy.exemptLargeSymbols 可豁免指定大符号空分支告警');

  // 6b: Method-level split + object-literal subUnits + auto-drafted inf.calls
  const deepPath = path.join(p3Dir, 'deep.bundle.json');
  const deepProto = makeP3Proto([
    {
      id: 'if:p3/plan@1', name: 'plan', language: 'typescript',
      links: [{ file: 'src/planner.ts', symbol: 'CachePlanner.plan', kind: 'method', language: 'typescript' }],
      stages: ['stage:p3/s1'], explain: '主规划入口',
    },
    {
      id: 'if:p3/evict@1', name: 'evict', language: 'typescript',
      links: [{ file: 'src/planner.ts', symbol: 'CachePlanner.evict', kind: 'method', language: 'typescript' }],
      explain: '容量淘汰方法',
    },
    {
      id: 'if:p3/adapter@1', name: 'adapterFactory', language: 'typescript',
      links: [{ file: 'src/planner.ts', symbol: 'adapterFactory', language: 'typescript' }],
      explain: '对象字面量适配器',
    },
    {
      id: 'if:p3/declMod@1', name: 'declarativeModule', language: 'typescript',
      links: [{ file: 'src/planner.ts', symbol: 'declarativeModule', language: 'typescript' }],
      explain: '超过 50 行但零显著分支的纯声明式模块对象',
    },
  ]);
  const deepDraft = draftInterfaces({ protocolOrBundle: deepProto, filePath: deepPath, options: { candidates: false } });
  const planDraftEntry = deepDraft.interfaces.find((i) => i.id === 'if:p3/plan@1');
  ok(planDraftEntry.calls?.some((c) => c.from === 'if:p3/plan@1' && c.to === 'if:p3/evict@1' && c.name === 'evict'), 'draftInterfaces 自动识别 this.evict() 并起草同包兄弟接口 calls');
  const { result: deepMerged, changes: deepChanges } = applyDraft(deepProto, deepDraft);
  ok(deepChanges.callsPopulated === 1 && deepMerged.interfaces[0].calls.length === 1, 'applyDraft 非破坏性合入起草的 inf.calls');
  fs.writeFileSync(deepPath, JSON.stringify({ kind: 'ProjectBundle', apiVersion: 'psil.dev/v0.5', bundleVersion: '0.5.0', project: deepMerged.project, compilerConfig: {}, protocol: deepMerged }));
  const deepVerified = compile(deepPath, { verifySource: true });
  ok(!deepVerified.diagnostics.some((d) => d.code === 'BRANCH_DECLARED_ONLY' || d.code === 'CLASS_LEVEL_LINK' || d.code === 'EMPTY_BRANCHES_ON_LARGE_SYMBOL') && deepVerified.sourceCheck.verifiedInterfaces === 4, '对象字面量 subUnits、超 50 行零分支声明模块与方法级接口在 verifySource 中零误报并通过验证');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\nALL PASS · ${checks} checks · PSIL draft + verify-source`);
