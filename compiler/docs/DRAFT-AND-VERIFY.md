# PSIL 行为起草（`draft`）与源码核对（`--verify-source`）

> 由 `get_guidance({topic:'draft'})` 返回。唯一真相源始终是 `protocol.interfaces[]` 与 `protocol.contracts[]`；编译器不持久化任何自动派生的 AST digest 段。
> `draft` 负责“用机械精度自动打草稿”，`--verify-source` 负责“代码变动后给这份定稿做自动校对”。

## 0. 适用场景与克制边界

| 场景 | 该怎么做 | 起到什么作用 |
|---|---|---|
| **存量项目冷启动** | 先绑定好接口链接，跑 `draft_interfaces`（或 `psil draft`） | 几秒内从源码自动抽出行号、签名、行为不同的分支与领域状态类型，免去从零翻大函数，在此基础上审阅并补业务语义 |
| **排查状态处理漏网点** | 声明核心 Contract 后，看 `draft` 的 `candidates` 清单 | 找出“尚未建立接口、却判别了已声明数据类型状态”的方法，避免漏掉关键旁路 |
| **代码迭代 / 重构后校准** | 跑 `compile_bundle(verifySource=true)`（或 `psil compile --verify-source`） | 抓出失效符号、过期行号、漏写分支或新增未声明状态；全通过的接口升级为 `verified-source`，给后续只读消费的 Agent 背书 |
| **日常只读查询 / 写单测 / 非 TS-JS 项目** | **不要调用**，走常规 `compile` / `query_bundle` | 保持零源码扫描成本与跨语言轻量特性 |

**核心分工**：`draft` 只提取机械事实（代码客观长什么样），**必须**由人或 Agent 补全业务语义（为什么这么写、状态含义 `meaning`、结果映射 `mapsTo`）。

## 1. `psil draft` / `draft_interfaces`

从真实 TS/JS 源码（通过 TypeScript 7 引擎，或自动回退至 TypeScript 5.x 兼容适配层）为已有接口起草建议稿：

```bash
psil draft project.bundle.json [--root dir] [--out draft.json] [--apply] [--no-candidates]
```

### 识别的判别式形态

| 源码形态 | `op` | 提取字段 |
|---|---|---|
| `x.m === 'a'` / `!==` / `==` / `!=`（含枚举成员、反向写法 `'a' === x.m`） | `eq` / `neq` | `type` / `member` / `values` / `domain` |
| `switch (x.m) { case ... }` | `switch` | `type` / `member` / `values` / `domain` / 各臂 `values` |
| `x instanceof Foo` | `instanceof` | `type` / `values: ["Foo"]` / 联合类型域 |
| `typeof x === 'string'` | `typeof` | `type` / `member` / `values: ["string"]` |
| `'k' in x` | `in` | `type` / `member: "k"` |
| `x == null` / `x != null` / `x?.y` / `if (x)` / `if (x.opt)` / `!x` | `nullish` / `present` | `type` / `member` |
| `&&` / `||` / `!` | — | 拆成原子判别式，支持条件取反 |
| `const s = x.m` / `const { m } = x` | — | 一层 const 别名与解构追踪 |

无法识别的条件（例如 `order.total > 100`）如实输出 `discriminants: []`，绝不编造。

### 显著性保留与折叠规则

判断一条分支是否值得写入接口声明，只看方法**事实上实现了什么逻辑**，不看函数体量：

- **保留**：
  1. 判别了已声明数据类型（或具名类型）的状态；
  2. 各分支臂的可观测行为不同（非日志调用目标、`return`/`throw` 形态、或对类型成员的状态写入不同）。
- **折叠**（计入 `stats.foldedByReason`）：
  - `same-behavior`：各臂可观测行为一致；
  - `log-only`：分支内仅包含日志 / 埋点调用且无退出或写入；
  - `guard-only`：单臂纯判空守卫只抛出通用 `Error`；
  - `loop-trivial`：无判别式且无调用/退出/写入的循环；
  - `no-observable-effect`：单臂无调用/退出/写入且无判别式。

其他规则：匿名闭包归并到最近具名外层符号并标 `via: 'closure'`；每个方法独立限制决策预算（默认 200），不再因全仓上限漏掉后面文件的函数。

### draft 产出什么 vs 仍需人工 / Agent 补充什么

- **`draft` 自动起草**：链接的 `line / endLine / signatureHash / exported`、`signature / params / returns`、显著 `branches[]`（标 `source: 'drafted'`）、arm 的 `calls / exits / writes`、Contract 候选 `typeRef / fields / states` 取值域，以及全仓 `candidates[]`（判别了已声明 Contract 但尚无接口声明的方法，可用 `--no-candidates` 跳过）。
- **必须由人 / Agent 补充**：Contract `states.<member>.meaning`（各状态的业务语义）、arm 的 `mapsTo`（对应哪个 Outcome / Stage）、分支与 Stage 的 `explain`（为什么存在），以及决定是否把 `candidates[]` 纳入协议。
- `--apply`（或 `apply: true`）**严格非破坏性**：绝不覆盖已有的 `branches[]`、行号或已有 `states.meaning`。

## 2. `--verify-source` 源码核对与严格门禁

```bash
psil compile project.bundle.json --verify-source [--strict] [--dry-run] [--now YYYY-MM-DD]
psil verify project.bundle.json [--root <projectDir>] [--strict] [--verify-source] [--dry-run] [--now YYYY-MM-DD]
```

仅对 TS/JS 接口链接运行 AST 核对（优先 TypeScript 7，回退 TypeScript 5.x），汇总写入 `twin.sourceCheck`；纯非 TS/JS 骨架优雅跳过（`checked: false`）。

- **`--strict`**：启用严格发布门禁（评估结果写入 `twin.releaseGate`），将 `LINK_STALE`、`REFERENCE_MISSING`、`EMPTY_BRANCHES_ON_LARGE_SYMBOL`、`OUTCOME_EVIDENCE_ZERO`、`ALL_DRAFTED_INTERFACE`、`NARRATIVE_COVERAGE_LOW`、`SECURITY_RISK_*`、`EXTERNAL_DEPENDENCY_UNCONTRACTED`、`INVARIANT_UNVERIFIED`、`TERRITORY_UNCOVERED_SCRIPTS` 等未豁免诊断升格为 `error` 并以退出码 `1` 结束。在 `psil verify --strict` 中会自动触发源码核对（除非显式配置/传参控制）。
- **`--dry-run`**：不写回 Bundle、`--out` 或测试报告（仅编译阶段仍会在目标目录短时写删临时 tsconfig / protocol 文件）。
- **`--now YYYY-MM-DD`**：注入 UTC 基准日期，用于 `project.knownSecurityRisks[].expiresAt` 的过期判定。

| 诊断代码 | 严重度 | 触发条件 |
|---|---|---|
| `LINK_BROKEN` | `warning`（文件缺失）/ `error`（文件存在但符号找不到） | 目标仓库可能仅含部分源码，文件缺失不阻断编译 |
| `LINK_STALE` | `warning` | 声明的 `line / endLine` 或 `signatureHash` 与当前源码不一致 |
| `BRANCH_DECLARED_ONLY` | `warning` | 声明了分支，但在当前源码方法内找不到匹配条件 |
| `BRANCH_UNDECLARED` | `info` | 源码中存在显著分支，但接口尚未声明 |
| `TYPE_STATE_UNDECLARED` | `warning` / `info` | 源码测试了未在 Contract `states` 中声明的取值，或接口已声明 `branches` 却遗漏了源码已处理的某状态值 |

**保证等级升级**：当一个接口的所有链接都通过且无 `LINK_STALE / BRANCH_DECLARED_ONLY / BRANCH_UNDECLARED` 时，其 `declared-interface` 绑定与证据自动升级为 `verified-source`（已有 `verified-by-test` 不被降级）。

## 3. 配套 CLI 命令速查

- `psil validate <bundle|protocol>`：校验协议 JSON Schema 与父+子 Bundle 层级规则，出错时退出码 `1`。
- `psil migrate <0.4-project.psil.json> [--out migration-draft.json]`：将旧 0.4 协议转换为待人工复核的 0.5 草稿。
- `psil export-mermaid <bundle> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--format markdown|mermaid] [--direction TB|LR] [--no-contracts] [--out <path.md>] [--json]`：导出 Mermaid 流程图与契约附表（传 `--out` 或 `--json` 输出统计摘要）。
- `psil export-drawio <bundle> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--no-contracts] [--out <path.drawio>] [--json]`：导出双标签页 Draw.io 图（传 `--out` 或 `--json` 输出统计摘要）。

## 4. 已知边界

- 运行环境需 `Node.js >= 20.11`；TypeScript 7 与 5.x 皆未找到时无法进行 AST 核对与起草。
- 仅解析一层 `const` 别名与对象解构；跨函数变量传递或动态键访问不追踪。
- 全仓 `candidates` 扫描默认上限 1500 文件 / 12 秒，超时截断并标 `stats.candidatesTruncated: true`。
- 非 TS/JS 语言（Python / Go 等）暂不进行条件提取与源码核对，保持 `declared-interface`。
