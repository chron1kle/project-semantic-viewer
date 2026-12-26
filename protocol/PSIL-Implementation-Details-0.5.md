# PSIL 实现细节层 0.5（方法内分支与类型）

Feature / Scenario / Stage 回答“系统对外做什么、按什么业务顺序做”；
实现细节层回答“这个 Stage 绑定的方法内部，在什么条件下走向哪条分支、调用了谁、用了哪些对象类型”。

实现细节层是 0.5 的**增量可选字段**，不改变既有 Feature-first 入口。所有字段都带保证等级：
`static-observed` 表示由 AST 静态事实直接推出；`declared-only` 表示只来自协议 / 注释，尚无代码证据。

## 1. 数据位置

Twin 顶层：

```text
implementationGraph {
  symbols, calls, references, facts,
  decisions: Decision[],
  types: TypeRecord[]
}
stage.implementation: ImplementationSummary | null
runtimeModules[id].callers[].condition / decisionId
runtimeModules[id].callees[].condition / decisionId
runtimeModules[id].branches / decisionIds / typeIds
```

`Stage` 仍是功能入口；`decisions` / `types` 只在阶段详情、实现流、类型视图和 MCP 下钻时访问。

## 2. Decision：方法内分支

```json
{
  "id": "decision:ts:src/http.ts#submitOrderHandler#L21C3S0",
  "symbol": "ts:src/http.ts#submitOrderHandler",
  "kind": "if | switch | ternary | try | loop",
  "condition": "payment.declined",
  "file": "src/http.ts",
  "line": 21,
  "endLine": 21,
  "parent": null,
  "parentArm": null,
  "depth": 0,
  "arms": [
    {
      "arm": "then",
      "line": 21,
      "endLine": 21,
      "calls": [
        { "callee": "mapPaymentDeclined", "targetSymbol": "ts:src/order.ts#mapPaymentDeclined", "line": 21 }
      ],
      "exits": [
        { "kind": "return", "text": "mapPaymentDeclined(payment.error)", "line": 21, "errorType": null }
      ]
    }
  ],
  "guarantee": "static-observed"
}
```

- `kind=if`：`arms` 至少包含 `then`，有 else 时再包含 `else`；`else if` 作为子 Decision，`parent` 指向外层，`parentArm="else"`。
- `kind=switch`：每个 `case ...` / `default` 是一条 arm。
- `kind=ternary`：`then` / `else`。
- `kind=try`：`body` / `catch:ErrorType` / `finally`。
- `kind=loop`：`body`；`condition` 是循环条件或迭代表达式。
- `calls[].conditionPath` 与 `calls[].branchId` 记录调用发生在哪条条件路径上；Runtime Module 的 caller / callee 复用同一字段。
- `exits` 记录该分支内的 `return` / `throw`，`errorType` 仅在 `throw new X()` 时给出。

Decision 只描述**结构**，不证明业务正确性。没有运行时 Trace 时，不把“分支被走到”写成已验证。

## 3. TypeRecord：对象类型

```json
{
  "id": "ts:src/module-protocol/types.ts#ModuleConfigEntry",
  "name": "ModuleConfigEntry",
  "kind": "interface | type | class | enum",
  "file": "src/module-protocol/types.ts",
  "line": 78,
  "endLine": 96,
  "doc": "配置文件中单个模组的声明项",
  "typeText": null,
  "extends": [],
  "implements": [],
  "members": [
    { "name": "use", "kind": "property", "type": "string | ModuleDefinition<any>", "optional": false, "readonly": true, "doc": "内置模组名或自定义定义" }
  ],
  "usedBy": [
    { "symbol": "ts:src/module-protocol/assembler.ts#assembleModuleGraph", "role": "param", "typeText": "AssembleGraphOptions", "line": 471 }
  ],
  "guarantee": "static-observed"
}
```

- `doc` 来自类型声明紧邻 JSDoc 的描述文本（已过滤 `@psil.*` / `@param` 等标签），用于回答“这个类型是做什么的”。
- `members` 是字段 / 方法签名的静态投影；`type` 保留源码类型文本，不做类型系统重写。
- `usedBy` 只收录能解析到本产物内类型声明的引用；跨包 / 外部类型解析不到时不会伪造。
- 函数 / 方法的 `params[]`、`returnType`、`typeRefs[]` 与类型记录互相链接；`stage.implementation.typeRefs` 可直接下钻。

## 4. ImplementationSummary：Stage 到方法的桥

```json
{
  "symbol": "ts:src/http.ts#submitOrderHandler",
  "symbolName": "submitOrderHandler",
  "kind": "function",
  "file": "src/http.ts",
  "line": 17,
  "signature": "submitOrderHandler(request: any, deps: any)",
  "doc": "HTTP POST /api/orders",
  "params": [],
  "returnType": null,
  "exits": [],
  "decisionIds": [],
  "decisionCount": 2,
  "branchCount": 2,
  "typeRefs": [],
  "typeCount": 0,
  "callCount": 8,
  "guarantee": "static-observed"
}
```

查询顺序：`Stage.binding.symbol` → `implementationGraph.symbols[id]` → `decisions` / `calls` / `types`。
`decisionCount` / `branchCount` / `typeCount` 用于前端和 MCP 快速判断“这个阶段是否值得继续下钻”。

## 5. 声明分支：`@psil.branch`

代码分支是静态事实；协议还需要表达业务语义“这个条件应该映射到哪个结果”。在 Stage 注释中增加：

```ts
/**
 * @psil.stage stage:ordering/submit-order/authorize-payment
 * @psil.branch payment.declined -> outcome:ordering/payment-declined
 * @psil.branch payment.timedOut -> outcome:ordering/payment-pending
 * @psil.explain 支付拒绝与支付超时是两条外部可区分的结果。
 */
export async function authorizePayment(order, payments) { ... }
```

`@psil.branch <condition> [-> <mapsTo>] [compensation=<stage-id>]`：

- `condition` 建议直接写代码表达式（如 `payment.declined`），便于与 AST 条件匹配；
- `mapsTo` 可以是 Outcome / Stage / Contract；
- 编译器在 `stage.branchAlignment` 中输出每条声明分支是否匹配到静态 Decision；
- 声明了但静态代码里找不到对应条件时，产生 `BRANCH_DECLARED_ONLY` 警告，不静默通过。

## 6. 保证与诊断

| 字段 / 诊断 | 含义 |
|---|---|
| `guarantee: static-observed` | AST 直接观察到的结构事实 |
| `guarantee: declared-only` | 只有协议 / 注释，无代码证据 |
| `BRANCH_DECLARED_ONLY` | 声明分支未匹配到静态分支条件 |
| `RUNTIME_MODULE_UNRESOLVED` | 运行时模块符号无法解析（沿用） |

`decision` / `type` 不提升五层路径的保证等级。它们回答“实现长什么样”，不回答“运行时真的走到过”。

## 6.5 骨架模式：由声明生成的 Decision / TypeRecord

骨架模式不读源码，`decisions` 与 `types` 来自接口注释：

- `interface.branches[]` → `implementationGraph.decisions`：`guarantee: 'declared-interface'`，并带 `discriminants`（判别的类型 / 成员 / op / 取值 / 取值域 / 已覆盖 / 未覆盖）、
  `interface`、`stages`（Stage 级精确归属）、`source`（`authored` / `drafted`）；arm 额外带 `writes` 与 `values`；
- `contracts[]` → `types`：`kind:'contract'`，带 `members`、`states`（状态域与含义）、`usedBy`（接口入参 / 出参 / 判别 / 写入）；
- `typeStateIndex[typeId].members[member].values[value]` → `{ reads, writes }`：每个状态值被哪些分支判别、被哪些分支臂写入，
  `referenced / unreferenced` 标出无人处理的状态；
- 保证等级与 AST 模式严格区分：声明事实不冒充 `static-observed`；`--verify-source` 核对一致后才升级。

规范与写法见 `PSIL-Behavior-Declaration-0.5.md`。

## 7. 查询入口

编译器 CLI / MCP：

```text
psil symbol <twin.json> <symbol-id>          # 符号 + 调用 + 分支 + 类型
psil flow <twin.json> <stage-id>             # Stage 绑定方法的实现流
psil branches <twin.json> [symbol-id]        # 分支列表
psil types <twin.json> [query]               # 类型目录
psil type <twin.json> <type-id|name>         # 类型定义与使用点
```

MCP `query_bundle` 对应 operation：`symbol` / `flow` / `branches` / `types` / `type`。
前端对应视图：阶段详情中的“实现摘要”，`实现流`（方法内条件与调用），`类型模型`（类型成员与使用点）。
