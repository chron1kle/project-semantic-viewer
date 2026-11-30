# PSIL Stage Annotation 0.5（实现契约）

## 1. 新语法

```text
/**
 * @psil.stage stage:ordering/submit-order/authorize-payment
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:payment/authorize
 * @psil.symbol authorizePayment
 * @psil.input PaymentRequest
 * @psil.output PaymentAuthorization
 * @psil.reads resource:db/orders
 * @psil.writes resource:db/outbox
 * @psil.effect external-call resource:payment-provider
 * @psil.failure PaymentDeclined -> outcome:ordering/payment-declined
 * @psil.failure Timeout -> retry:payment-standard
 * @psil.branch payment.declined -> outcome:ordering/payment-declined
 * @psil.branch payment.timedOut -> outcome:ordering/payment-pending
 * @psil.precondition 订单 ID 已生成
 * @psil.postcondition 未捕获资金
 * @psil.explain 使用订单 ID 作为幂等键。
 */
export async function authorizePayment(order, payments) { ... }
```

`@psil.branch <condition> [-> <mapsTo>] [compensation=<id>]` 把业务分支条件映射到 Outcome / Stage / 契约。
编译器会用 `condition` 与 AST 抽取出的 `Decision.condition` 对齐；对齐结果显示在 `stage.branchAlignment`，
未匹配时产生 `BRANCH_DECLARED_ONLY`。详见 `PSIL-Implementation-Details-0.5.md`。

`@psil.stage` 必需；其他标签可选。`@psil.stage` 支持三种引用：

1. 完整 Stage ID；
2. `scenario:<id>#<local-id>`，在该 Scenario 内解析；
3. 唯一短名后缀。

符号解析优先使用 `@psil.symbol`，否则使用紧邻 JSDoc 的下一个函数 / 方法 / 箭头函数。
AST 可用时绑定保证为 `symbol-resolved`；降级词法解析时为 `lexical-presence`，绝不混用。

## 2. 旧语法兼容

`@psil.begin <entity-id> kind=<kind> category=<category>`、`@psil.bind`、`@psil.formal`、`@psil.explain <key>` 仍然解析，
但只作为迁移输入：编译器产生 `MIGRATION_REVIEW_REQUIRED` 信息诊断，不再把整个用例绑定当作功能入口。

## 3. 迁移器

```bash
node bin/psil.mjs migrate example/legacy-project.psil.json --out migration-draft.json
```

输出 `apiVersion: psil.dev/v0.5-draft`，`migration.status: needs-human-review`，`neverAutoApply: true`。
草案包含：旧 usecase/capability → Feature / Stage 候选；`annotationIndex` / `@psil.bind` → Stage 绑定候选；
旧 relations → reads / writes / effects / preconditions。Scenario 的 Trigger / Context 和 Outcome 的 kind /
externalOutput 由 `requiresHumanReview` 明确列出，必须人工确认后才能进入正式协议。
