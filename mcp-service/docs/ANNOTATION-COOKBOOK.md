# PSIL 注释速查与范例

> 由 `get_guidance({topic:'annotations'})` 返回。完整规范另见 `stage-annotations` 与 `runtime-modules`。

## 1. Stage 注释（绑定到业务步骤）

```ts
/**
 * @psil.stage stage:ordering/submit-order/authorize-payment
 * @psil.scenario scenario:ordering/submit-order/success
 * @psil.implements feature:payment/authorize
 * @psil.symbol authorizePayment
 * @psil.input contract:ordering/PaymentRequest@1
 * @psil.output contract:ordering/PaymentAuthorization@1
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

| 标签 | 含义 | 可生成核对项 |
|---|---|---|
| `@psil.stage <id>` | 必需，绑定 Stage ID | 绑定是否存在 |
| `@psil.scenario <id>` | 所属场景 | 场景归属 |
| `@psil.implements <feature-id>` | 支撑的功能 | 功能反向关联 |
| `@psil.symbol <name>` | AST 符号名 | `symbol-resolved` 保证 |
| `@psil.input` / `@psil.output` | 契约 ID | 签名与契约核对 |
| `@psil.reads` / `@psil.writes` | 资源 | 资源访问核对 |
| `@psil.effect <kind> <resource>` | 外部副作用 | 副作用核对 |
| `@psil.failure <Err> -> <outcome>` | 失败映射 | 失败路径核对 |
| `@psil.branch <cond> -> <target>` | 方法内业务分支 | `stage.branchAlignment` / `BRANCH_DECLARED_ONLY` |
| `@psil.precondition` / `@psil.postcondition` | 前后条件 | L1 边界 |
| `@psil.explain` | 业务说明 | 文档 |

`@psil.branch` 与 `@psil.failure` 的区别：failure 表达“出错后去哪”，branch 表达“条件成立后走向哪条正常 / 可区分路径”。
`condition` 建议直接写源码表达式（如 `payment.declined`），否则编译器无法与静态 Decision 对齐。
类型用途不需要写进协议：给 `interface / type / class / enum` 的 JSDoc 写一句说明即可，编译器生成 `implementationGraph.types`。

## 2. RuntimeModule 注释（绑定到复用执行单元）

用于回调、闭包、注册表、传输层、文件存储、状态容器、后台任务、错误映射器等。

```ts
/**
 * @psil.module runtime:demo/SessionTranscriptStore
 * @psil.symbol recordTranscript
 * @psil.when a persisted conversation turn completes
 * @psil.from QueryEngine.submitMessage
 * @psil.contract contract:demo/StreamMessage@1
 * @psil.to resource:session/Transcript
 * @psil.consumer feature:demo/run-conversation
 * @psil.state resource:session/Transcript write
 * @psil.explain 把消息前缀写入 JSONL 并维护父链。
 */
export async function recordTranscript(...) { ... }
```

| 标签 | 含义 |
|---|---|
| `@psil.module <id>` | 必需，ID 以 `runtime:` 开头 |
| `@psil.symbol <name>` | 可重复，绑定实现符号 |
| `@psil.when <text>` | 谁在什么条件下调用 |
| `@psil.from <source>` | 输入来源 |
| `@psil.contract <id>` | 输入输出格式标准 |
| `@psil.to <destination>` | 输出去向 |
| `@psil.consumer <id>` | 下游消费者 |
| `@psil.state <resource> read|write|read-write|effect` | 状态联动 |
| `@psil.implements <feature-id>` | 支撑的功能 |
| `@psil.explain <text>` | 说明 |

## 2.5 接口行为声明（骨架模式：分支与数据类型状态）

骨架模式没有源码注释，声明写在 `protocol.interfaces[]` / `protocol.contracts[]`。完整规范见 `get_guidance({topic:'behavior'})`。

判据：**看行为，不看体量**。只声明各臂行为不同的分支、以及判别了已声明数据类型状态的条件。

```json
{
  "id": "if:pay/Authorizer@1", "name": "支付授权器", "stages": ["stage:pay/submit-payment/authorize"],
  "links": [{ "file": "src/payment.ts", "symbol": "authorizePayment", "line": 40, "endLine": 96 }],
  "input": "contract:pay/Order@1", "output": "contract:pay/Payment@1",
  "branches": [{
    "id": "declined", "condition": "payment.status === 'declined'", "line": 55,
    "discriminants": [{ "type": "contract:pay/Payment@1", "member": "status", "op": "eq", "values": ["declined"] }],
    "arms": [{ "arm": "then", "calls": ["mapPaymentDeclined"], "exits": [{ "kind": "return" }], "mapsTo": "outcome:pay/declined" }]
  }, {
    "id": "paid", "condition": "payment.status === 'authorized'", "parent": "declined", "parentArm": "else",
    "discriminants": [{ "type": "contract:pay/Payment@1", "member": "status", "op": "eq", "values": ["authorized"] }],
    "arms": [{ "arm": "then", "writes": [{ "type": "contract:pay/Order@1", "member": "status", "value": "paid" }] }]
  }]
}
```

数据类型写成 Contract，并声明状态域与含义：

```json
{ "id": "contract:pay/Payment@1", "name": "Payment", "typeRef": "src/payment.ts#Payment",
  "fields": [{ "name": "status", "type": "PaymentStatus" }],
  "states": { "status": { "domain": ["authorized", "declined", "timedOut"], "meaning": { "timedOut": "网关超时，结果未知，可重试" } } } }
```

| 现象 | 处理 |
|---|---|
| `BRANCH_TYPE_UNRESOLVED` | 判别式的 `type` 不是已声明 Contract：先补 Contract |
| `BRANCH_VALUE_OUT_OF_DOMAIN` | 取值不在 `states` 域内：修正取值，或补充状态域 |
| `typeStateIndex` 里出现 `unreferenced` | 有状态值没有任何分支处理：确认是遗漏，还是该状态由别处处理 |
| 想快速起草 | `draft_interfaces` 产出建议稿（`source:'drafted'`），审阅后合入；`compile --verify-source` 复核 |

## 3. 旧语法兼容（仅用于迁移）

```ts
/**
 * @psil.begin usecase:order/Submit kind=usecase category=behavioral
 * @psil.bind submitOrder
 * @psil.formal input Order; output Receipt
 */
```

旧注释会被解析，但编译器只产生 `MIGRATION_REVIEW_REQUIRED` 信息诊断，
不会把它直接升级为功能入口。需要人工确认 Scenario 的 trigger/context 与 Outcome 的 kind/externalOutput。

## 4. 绑定失败排查

| 现象 | 检查 |
|---|---|
| `BINDING_MISSING` | `@psil.symbol` 是否与 AST 符号名完全一致；file 是否相对目标项目根 |
| `guarantee: name-resolved` | 符号名存在但文件不匹配；补 `@psil.symbol` 并在 `annotationIndex` 写 file |
| `guarantee: lexical-presence` | AST 不可用；确认 tsconfig include 覆盖了该文件 |
| `RUNTIME_MODULE_UNRESOLVED` | 模块 symbols 的 file + symbol 是否都能解析 |
| `PATH_DIVERGENCE` | `trigger.entry` 是否正确，Stage `after` 链是否覆盖真实调用 |

## 5. 保证等级不要手动升级

- `symbol-resolved` > `name-resolved` > `static-call-present` > `declared-only`
- 没有 Test / Trace 证据，不要写 `testCase` / `traceId`；
- `staticAnnotated` 不能被注释本身升级为 `staticSliced`、`tested` 或 `runtime`。
