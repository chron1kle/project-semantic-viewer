# PSIL semantic-viewer 项目适配引导（Skeleton + Hierarchy 优先手册）

> 本文件由 MCP 工具 `get_guidance({topic:'onboarding'})` 返回给调用方。
> 目标：在不侵入业务源码的前提下，把单包或多包（Monorepo）项目适配为**方法级接口骨架（Interface Skeleton）+ 父子层级协调（Bundle Hierarchy）+ 可查询/可绘图的语义孪生图景**。

## 0. 总流程（Skeleton + Hierarchy 优先）

```text
inspect_project → 阅读引导与协议（interfaces / behavior / hierarchy / runtime-modules）
→ 判断单包 vs 多包（Monorepo 先建顶层 Coordinator subBundles，区分 L0 exposes 与 L2 implements）
→ 识别功能入口，设计 Feature / Scenario / Stage / Outcome / Contract
→ scaffold_bundle 生成空模板 → 按“方法级粒度”建立 protocol.interfaces[] 与 runtimeModules[]
→（TS/JS 推荐）draft_interfaces 起草行号、签名、显著分支、suggestedSplit 与同包 calls → 人工补业务语义（explain / mapsTo / states.meaning）
→ compile_bundle(verifySource=true) 消除 error 与浅骨架告警 → mount_bundle + query_bundle 验收 → unmount_bundle
```

适配完成的标准不是“能编译”，而是**一个只读 Bundle 的 Agent 无需翻源码即可还原模块内部架构与跨包运行时数据流**：
- `brief` 与 `coverage_map` 中核心业务模块达到 `depthScore: 'deep'`（而非 1 类 1 接口的 `'shallow'` 空壳）；
- 多包项目通过 `trace_flow` 与 `export_drawio` 能清晰看到 **L2 调用方 → L2 实现方** 的运行时主链路，不被 L0 协议包的静态扇出淹没。

四大铁律：
1. **不编造功能与证据**：Feature / Scenario 必须来自真实入口；未经 `verify_bundle` 实跑严禁手写 `verified-by-test`。
2. **禁止“1 类 1 接口”浅骨架**：核心有状态类、调度器、规划器、适配器必须按职责拆分为方法级接口（`ClassName.methodName`），写出 `branches`、`calls`、`failures` 与 `input`/`output` 契约。
3. **区分 L0 契约定义与 L2 运行时实现**：协议包用 `boundaries.exposes` 声明契约 SSOT；实现该契约的运行时服务包用父级 `boundaries.implements` 和/或子包 `runtimeModules[].provides` 声明，使跨包流向图自动连通。
4. **显式会话生命周期**：每次 `mount_bundle` 后，结束前必须调用 `unmount_bundle({ all: true })`。

---

## 1. 第一步：只读摸底与多包分层判定

调用 `inspect_project` 获取目标目录概况：

```json
{ "tool": "inspect_project", "arguments": { "projectDir": "<目标项目绝对路径>" } }
```

按需读取专项规范：
- `get_guidance({ topic: "interfaces" })`：接口骨架与反浅骨架拆解规范
- `get_guidance({ topic: "behavior" })`：方法内 `branches[]`、判别式 `discriminants` 与契约 `states`
- `get_guidance({ topic: "hierarchy" })`：多包 `subBundles` 与 L0/L2 边界声明
- `get_guidance({ topic: "runtime-modules" })`：`runtimeModules` 的 `provides` / `requires` 接线

**多包仓库（Monorepo）先建顶层协调器**：
- 顶层 `project.bundle.json` 的 `features / scenarios / outcomes` 保持空数组 `[]`，在 `project.subBundles[]` 中登记所有子包，并在顶层 `protocol.contracts[]` 中登记跨包共享契约。
- 在 `subBundles[].boundaries` 中严格区分三种角色：
  - **L0 协议包（只定义类型/Schema，不干活）**：填 `exposes: ["contract:..."]`；
  - **L2 服务提供方（实现端口/能力）**：填 `consumes`（引用 L0 协议）+ `implements: [{ "contract": "contract:...", "capability": "..." }]`，并在子包自身 `runtimeModules[].provides` 中声明提供的 `capability` / `contract` / `facet`；
  - **L2/L3 消费调用方**：填 `consumes: [{ "contract": "contract:...", "purpose": "调用意图" }]`，并在子包 `runtimeModules[].requires` 中声明所需 `capability` / `contract`（无需手写硬编码 `targetProjectId`，PSV 会自动解析到实现方）。

---

## 2. 第二步：识别入口并设计 Feature / Scenario / Stage / Outcome

按 CLI / HTTP / RPC / 消息事件 / UI / 模块导出 Facet 识别真实入口，建立功能模型：

- **Feature（`feature:<域>/<功能>`）**：必填 `actors`、`channels`、`input`、`scenarios`、`outcomes`，以及业务叙事 `explain` 与 `requirements[]`。项目级必填 `project.purpose`、`architecture[]`、`territory[]`（对不建模的目录显式标 `out-of-scope` 或 `planned`）。
- **Scenario（`scenario:<域>/<功能>/<场景>`）**：必填 `trigger`、`context`、`input`、`stages`（用 `after` 串联步骤）、`outcome`。
- **Stage（`stage:<域>/<场景>/<步骤>`）**：代表业务阶段（支持接口侧通过 `stages: [...]` 或兼容单数 `stage` 绑定）。
- **Outcome（`outcome:<域>/<结果>`）**：区分 `success | rejected | failed | timed-out | partial | deferred`，填写 `externalOutput`。

---

## 3. 第三步：建立方法级接口骨架（拒绝浅层空壳）

调用 `scaffold_bundle` 生成模板后，在 `protocol.interfaces[]` 中用**接口组合还原模块内部架构**：

1. **拆分粒度**：
   - 若一个类承载 ≥2 个非平凡职责方法（例如 `Planner.planAnchors`、`Planner.recordFeedback`、`Planner.evictExpired`），**必须**拆分为多个方法级接口，`links[].symbol` 写 `ClassName.methodName`、`kind` 写 `"method"`。
   - 若把整个类绑成单个接口，编译器与 `--verify-source` 会报出 `SHALLOW_SKELETON_INTERFACE` / `CLASS_LEVEL_LINK`，`draft_interfaces` 也会在 `suggestedSplit` 中给出拆分候选列表。
2. **模块内调用与异常出口**：
   - 方法间存在协同调用时，填写 `calls: [{ "from": "if:...", "to": "if:...", "name": "..." }]`（TS/JS 下 `draft_interfaces` 会自动识别同包兄弟接口调用并起草 `calls`）；
   - 异常与拒绝分支填写 `failures[]`（支持 `{ "condition", "mapsTo" }` 或 `{ "code", "when", "outcome" }` 两种写法）。
3. **方法内业务分支（`branches[]`）**：
   - 对改变外部结果、切换调用目标或判别/改写契约状态的分支，使用 `draft_interfaces` 自动抽取行号、签名与 `branches[]` 初稿：
     ```json
     { "tool": "draft_interfaces", "arguments": { "bundlePath": "<bundle 绝对路径>", "apply": true } }
     ```
   - **人工补全业务语义**：为每条契约补 `explain` 与 `states.<member>.meaning`，为每个接口、分支与分支臂补实质中文 `explain` 及 `mapsTo`（不可把未经审阅的纯机械草稿直接当终稿）。

---

## 4. 第四步：编译、源码防漂移核对与全景验收

1. **编译与源码核对**：
   ```json
   { "tool": "compile_bundle", "arguments": { "bundlePath": "<bundle 绝对路径>", "verifySource": true } }
   ```
   确认 `diagnostics.errors === 0`，并检查是否存在：
   - `CLASS_LEVEL_LINK` / `SHALLOW_SKELETON_INTERFACE` / `EMPTY_BRANCHES_ON_LARGE_SYMBOL`（浅骨架告警 → 继续拆分方法并补齐分支）；
   - `LINK_BROKEN` / `LINK_STALE` / `REFERENCE_MISSING`（断链或行号签名漂移 → 修正链接或引用 ID）；
   - `DEPENDENCY_POLICY_VIOLATION` / `INVARIANT_VIOLATION`（违反 `project.dependencyPolicy` 或 `project.invariants`）。

2. **挂载与多维验收**：
   ```json
   { "tool": "mount_bundle", "arguments": { "bundlePath": "<bundle 绝对路径>" } }
   { "tool": "query_bundle", "arguments": { "operation": "brief" } }
   { "tool": "query_bundle", "arguments": { "operation": "coverage_map" } }
   { "tool": "query_bundle", "arguments": { "operation": "interfaces" } }
   { "tool": "query_bundle", "arguments": { "operation": "trace_flow" } }
   { "tool": "unmount_bundle", "arguments": { "all": true } }
   ```
   - 检查 `coverage_map`：核心模块 `depthScore` 应为 `'deep'`，盲区目录均已在 `territory` 显式声明；
   - 检查 `interfaces`：关键业务方法具备非零 `branchCount` / `callCount` / `failureCount`；
   - 多包项目运行 `trace_flow` 与 `export_drawio`，确认跨包运行时调用链连续且层次清晰。

3. **独立测试验证（按需）**：按 `get_guidance({ topic: "testing" })` 在目标项目 `psil-tests/` 编写调用真实实现的测试案例，`full_bundle` 通过后接口保证等级升级为 `verified-by-test`。

---

## 附录：传统 AST 源码注释模式（Legacy `@psil.*`）

> 仅在明确不维护 `protocol.interfaces[]`、且希望在 TypeScript 源码 JSDoc 内直接书写绑定注解时使用。新项目与多语言项目一律优先采用上文 **Skeleton + Hierarchy 模式**。

在函数紧邻 JSDoc 中标注 `@psil.stage` / `@psil.branch` / `@psil.module`（详细语法见 `get_guidance({ topic: "annotations" })`）：

```ts
/**
 * @psil.stage stage:demo/order/submit/authorize
 * @psil.scenario scenario:demo/order/submit/success
 * @psil.implements feature:demo/payment
 * @psil.symbol authorizePayment
 * @psil.branch payment.declined -> outcome:demo/order/payment-declined
 * @psil.explain 用订单 ID 作为幂等键请求外部支付。
 */
export async function authorizePayment(order, payments) { ... }
```

当 `protocol.interfaces` 为空且非协调器 Bundle 时，编译器自动回退至 AST 抽取模式生成 `staticAnnotated` / `staticSliced` 路径。