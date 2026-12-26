# PSIL 行为声明 0.5（方法分支与数据类型状态）

> 由 `get_guidance({topic:'behavior'})` 返回。回答一个问题：**一个方法在链路上事实上实现了什么逻辑？**
> 唯一真相源是接口骨架里的规范化注释（`protocol.interfaces[]` / `protocol.contracts[]`）；
> 编译只读这些声明，不读源码。AST 只用于起草建议稿（`draft`）与核对过期（`--verify-source`），不产生独立数据段。

## 1. 原则：看行为，不看体量

是否值得声明，取决于方法**事实上做了什么**，而不是函数有多大：

1. 方法在链路上对多个分支做选择，且**各分支行为不同**（调用目标 / return-throw 形态 / 状态写入 / 通往的 Outcome 不同）→ 声明；
2. 某个条件**判别了已声明数据类型的特定状态**（如 `payment.status === 'declined'`）→ 声明，并写清数据类型与取值；
3. 纯守卫、纯日志、各分支行为相同的判断 → 不声明（可用 `draft` 的折叠统计确认）。

一个 1000 行但只有一条直线的函数可以零声明；一个 20 行却在 `Payment.status` 上三路分流的函数必须声明。

## 2. 接口 `branches[]`

```json
{
  "id": "declined",
  "condition": "payment.status === 'declined'",
  "kind": "if",
  "line": 55,
  "parent": "…", "parentArm": "else",
  "source": "authored",
  "explain": "网关拒绝时对外必须区别于超时",
  "discriminants": [{ "type": "contract:pay/Payment@1", "member": "status", "op": "eq", "values": ["declined"] }],
  "arms": [{
    "arm": "then",
    "explain": "支付被网关明确拒绝时取消订单并映射为拒绝结果",
    "calls": ["mapPaymentDeclined"],
    "exits": [{ "kind": "return", "text": "mapPaymentDeclined(payment)" }],
    "writes": [{ "type": "contract:pay/Order@1", "member": "status", "value": "cancelled" }],
    "mapsTo": "outcome:pay/declined"
  }]
}
```

| 字段 | 说明 |
|---|---|
| `id` | 接口内局部 ID，供 `parent` 引用；省略则按序编号 |
| `condition` | 代码条件表达式原文（switch 写被判别的表达式） |
| `kind` | `if` / `switch` / `ternary` / `try` / `loop`，默认 `if` |
| `parent` + `parentArm` | `else if` 链或嵌套分支的父子关系；编译算出 `depth` |
| `source` | `authored`（人/agent 写）或 `drafted`（`draft` 起草，待审阅） |
| `explain` | 该分支的业务判断意图（面向人类与可视化，不可仅重复 `condition` 代码） |
| `arms[]` | 每个分支臂：`arm` 名称、`explain`（分支臂业务含义，尤其是 `then/else/body/catch`）、`values`（switch 臂处理的取值）、`calls`、`exits`、`writes`、`mapsTo`（Outcome / Stage / Contract） |
| `line` / `endLine` | 可选；有则 `flow` 能直接指向源码行 |

接口还可声明 `signature`、`params`、`returns`，编译进符号的实现摘要。

一个符号被多个 Stage 共用时（如 12 个 Stage 都落在 `main`），**把各自相关的分支分别写在各 Stage 的接口上**：
`flow` 对 Stage 查询时只返回属于该 Stage 的分支，对符号查询时返回全部。

## 3. 判别式 `discriminants[]`

| `op` | 对应源码形态 | `values` |
|---|---|---|
| `eq` / `neq` | `x.m === 'a'`、`!==`、`==` | 比较的取值 |
| `switch` | `switch (x.m) { case … }` | 各 case 取值；`arms[].values` 同样可写 |
| `instanceof` | `x instanceof Foo` | 无（type 即 Foo） |
| `typeof` | `typeof x === 'string'` | `["string"]` |
| `in` | `'k' in x` | `["k"]` |
| `nullish` | `x == null`、`x?.y === undefined` | 无 |
| `present` | `if (x)`、`if (x.opt)`、`x != null` | 无 |

`type` 填 Contract ID 或名称；`member` 是被判别的成员；`domain` 可省略（取自 Contract 的 `states`）。
`switch` 在已知取值域时，编译自动算出 `covers` 与 `uncovered`（未覆盖状态）。

## 4. 已声明的数据类型：Contract

沿用 `protocol.contracts[]`（不新增概念），扩充可选字段：

```json
{
  "id": "contract:pay/Payment@1", "name": "Payment", "typeRef": "src/payment.ts#Payment",
  "explain": "网关返回的支付结果",
  "fields": [{ "name": "status", "type": "PaymentStatus" }, "providerRef"],
  "states": { "status": { "domain": ["authorized", "declined", "timedOut"], "meaning": { "timedOut": "网关超时，结果未知，可重试" } } }
}
```

- `typeRef`：真实类型位置 `file#TypeName`；
- `fields`：字段名，或 `{name, type, optional, doc, domain}`；
- `states`：成员的离散状态域，可写数组或 `{domain, meaning}`。**状态值的业务含义写在 `meaning`**，这是 AST 无法替代的部分。

编译把每个 Contract 投影为一条 `kind:'contract'` 的类型记录，并生成 `typeStateIndex`：
每个状态值被哪些分支判别（reads）、被哪些分支臂写入（writes）、哪些状态值**没有任何分支引用**（`unreferenced`）。

## 5. 叙事字段（回答“是什么 / 为什么”）

骨架同时面向人类阅读与自动化可视化导出，所有对外接口、业务分支与数据结构均应写清业务语义，不要只重复名称或代码表达式：

| 位置 | 字段 | 用途 |
|---|---|---|
| `project` | `purpose` / `architecture[]` / `glossary[]` / `nonGoals[]` | 项目目的、分层、术语、非目标 |
| `feature` | `explain` / `requirements[]` | 功能是什么、承担哪些需求 |
| `stage` 或其 `interface` | `explain` | 该步骤/接口的功能与职责（不要只重复符号名） |
| `branch` 与 `branch.arms[]` | `explain` | 判断条件的业务意义与各分支臂的意图 |
| `contract` | `explain` / `fields[].doc` / `states.<m>.meaning` | 数据结构用途、字段说明与状态枚举业务含义 |
| `project.territory[]` | `{dir, role, status: modeled\|planned\|out-of-scope, note}` | 显式声明盲区：未建模的目录是什么、是否计划建模 |

`coverage.narrativeCoverage` 统计 Feature / Stage / Interface / Branch / Contract 的说明覆盖；`brief` 会列出叙事缺口。

## 6. 编译产物与保证等级

- `implementationGraph.decisions`：由 `branches[]` 生成，`guarantee: 'declared-interface'`——**声明的事实，不冒充 `static-observed`**；
- `implementationGraph.types` / `typeStateIndex`：由 Contract 生成；
- `stage.implementation`：`decisionCount / branchCount / typeCount`；`branchAlignment`：Stage 声明的 `@psil.branch` 与接口分支对齐；
- `coverage.branchCoverage / typeLinkCoverage / typeStateCoverage / narrativeCoverage / territory`。

## 7. 诊断

| Code | 触发 |
|---|---|
| `BRANCH_TYPE_UNRESOLVED` | 判别式 / 写入引用了未声明的 Contract |
| `BRANCH_MEMBER_UNDECLARED` | 引用的成员既不在 `fields` 也不在 `states` |
| `BRANCH_VALUE_OUT_OF_DOMAIN` | 判别取值不在已声明状态域内 |
| `BRANCH_PARENT_UNRESOLVED` | `parent` 指向不存在的分支 |
| `INTERFACE_EXPLAIN_MISSING` | `info`：接口缺少实质业务 `explain`（空或仅重复名称） |
| `BRANCH_EXPLAIN_MISSING` | `info`：业务分支缺少 `explain`（空或仅重复 `condition`） |
| `CONTRACT_EXPLAIN_MISSING` | `info`：Contract 缺少 `explain` 说明 |

`--verify-source` 追加的诊断（`LINK_STALE` / `LINK_BROKEN` / `CLASS_LEVEL_LINK` / `EMPTY_BRANCHES_ON_LARGE_SYMBOL` / `BRANCH_DECLARED_ONLY` / `BRANCH_UNDECLARED` / `TYPE_STATE_UNDECLARED`）见 `compiler/docs/DRAFT-AND-VERIFY.md` 与 `PSIL-Diagnostics-0.5.md`。此外，接口阶段字段同时兼容 `stages: string[]` 与单数 `stage: string`，`failures[]` 同时兼容 `{ condition, mapsTo }` 与 `{ code, when, outcome }` 两种声明写法。

## 8. 逐方法三问（撰写流程）

对每个已绑定的方法：

1. **它在链路上选择了哪些行为不同的分支？** → `branches[]`，每个臂写 `calls / exits / mapsTo`；
2. **哪些条件判别了已声明数据类型的哪个状态？** → `discriminants[]`；类型不在 Contract 里就先补 Contract 与 `states`；
3. **分支里改写了哪些已声明类型的状态？** → `arms[].writes[]`。

捷径：`draft_interfaces`（CLI `psil draft`）用 AST 起草建议稿并列出“判别了已声明类型状态但尚无声明”的候选方法，
agent 只需审阅并补业务含义（`meaning`、`mapsTo`、`explain`）；声明后用 `compile --verify-source` 复核是否与源码一致。

## 9. 完整示例

`compiler/example/behavior-project.psil.json`：Order / Payment 两个 Contract（含 `states`）、守卫接口的 `switch` 分支（算出未覆盖的 `cancelled`）、
授权接口的 `else-if` 链（含对 `Order.status` 的写入）、以及故意写错的分支（演示越域取值与未声明类型诊断）。
