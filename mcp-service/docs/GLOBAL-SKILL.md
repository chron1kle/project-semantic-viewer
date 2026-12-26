# Project Semantic Viewer — PSIL v0.5 全周期工作流全局规范

> **单一事实源（SSOT）**：本文档由 `psil-semantic-viewer` MCP 的 `get_guidance({ topic: "skill" })` 返回，承载客户端中立的 PSIL v0.5 全周期工作流规范与工具规程。
> **客户端中立工具命名口径**：本文档统一使用裸工具名（如 `get_guidance`、`mount_bundle`、`query_bundle`、`unmount_bundle`）。不同 MCP 客户端在挂载本服务时，可能为工具名添加各自的客户端前缀（例如 `<server>/<tool>` 或 `mcp__<server>__<tool>`），调用时请以当前会话实际注册的工具名为准；严禁依赖特定客户端的专有命令语法或外部记忆引用。
> **本地 CLI / 脚本兜底路径**（`<PSIL_ROOT>` 为本仓库根目录或 Release 解压目录的绝对路径，Windows 建议使用正斜杠 `/`）：
> - 编译器 CLI：`<PSIL_ROOT>/dist/compiler/bin/psil.mjs`
> - AST 转骨架脚本：`<PSIL_ROOT>/dist/compiler/scripts/build-skeleton-from-bundle.mjs`
> - 测试工作流脚本：`<PSIL_ROOT>/dist/testing/scripts/`（`list.mjs`、`scaffold.mjs`、`link.mjs`、`run.mjs`、`coverage.mjs`）

---

## 目录导航与按需读取提示

- **核心约束**：[一、核心铁律](#一核心铁律零妥协边界) · [二、四条工作流总览](#二四条工作流与信任关系总览) · [三、Step 0 路由](#三step-0廉价路由与新鲜度判定先于一切)
- **工作流规程**：[四、A 快速上手](#四工作流-a已有信息快速上手只读) · [五、B 合规检查](#五工作流-b以骨架为信任源检查测试与代码合规) · [六、C 从头建立](#六工作流-c三类证据从头建立骨架与测试) · [七、D 导出流程图](#七工作流-d骨架流程图导出只读)
- **参考与边界**：[八、14 个 MCP 工具](#八全部-14-个-mcp-工具清单与读写副作用分类) · [九、多进程并发安全](#九多进程并发安全边界必读) · [十、CLI 兜底参考](#十独立-cli-与-testing-脚本兜底参考) · [十一、细分 topic 索引](#十一get_guidance-细分-topic-按需下钻索引)

> **节省上下文提示**：完成本文档的全局路由后，进入具体阶段时再按需调用 `get_guidance` 拉取对应细分 topic（例如 `onboarding` / `operations` / `annotations` / `testing` / `draft` / `interfaces` / `hierarchy` / `diagnostics`），避免一次性加载全部规范文档。

## 一、核心铁律（零妥协边界）

1. **严禁整文件读取 `*.bundle.json`（及大型 `*-twin.json`）**：
   - Bundle 内含编译产物 `twin`（`implementationGraph`、facts、paths、diagnostics 等），体积通常从数千行到上百 MB。
   - **禁止**使用文件读取工具或 shell 命令（如 `cat`、`type`、`Get-Content`）整文件读取 `*.bundle.json`。
   - **必须**采用结构化查询链路：`mount_bundle` → `query_bundle`（按 `operation` 与 `budget` 分片读取）→ **结束或异常退出前必须显式调用 `unmount_bundle({ all: true })`**（或指定 `sessionId`）。
2. **显式卸载铁律**：
   - `mount_bundle` 会将 Bundle 常驻在 MCP 进程内存中，**不会自动卸载**。
   - 只要调用过 `mount_bundle`，任务完成、出错中止或切换项目前**必须**调用 `unmount_bundle({ all: true })` 或 `unmount_bundle({ sessionId })` 释放会话（可用 `list_sessions` 确认残留会话）。
3. **事实与证据纪律**：
   - 每条结论必须注明 Bundle 字段出处或实际源码路径；Bundle 中未记录的写“未记录”，**严禁用推断补成事实**。
   - 未实现的功能严禁标为已实现（文档规划但代码未实现时标 `declared-only` 并记入缺口）。
   - 无真实测试或 Trace 证据时，严禁手写 `testCase`、`traceId` 或 `verified-by-test`（必须由 `verify_bundle` / `run.mjs` 实跑产出并经编译消费）。
   - 严禁编写虚假空壳测试（如未调用真实实现或未断言契约边界、直接输出 `{ ok: true, output: null }`）；严禁为让测试通过而削弱断言或改动骨架迎合代码。
4. **阻断门禁纪律**：
   - `compile_bundle` 存在 `severity: "error"` 诊断时，**不得**视作完成。
   - 开启严格发布门禁（`strict: true` / `--strict` / `project.gatePolicy`）且 `releaseGate.passed === false` 时，**不得**视作通过发布门禁。
5. **权威事实优先级**：
   - 本文档编排工作流、路由、纪律与边界；协议字段、诊断码细节、测试脚本格式等具体规范以 `get_guidance` 对应细分 topic 为准。若发现文档与工具行为存在冲突，以最新源码/协议为准并向用户报告差异。

---

## 二、四条工作流与信任关系总览

| 工作流 | 一句话定位 | 对骨架（Bundle）的态度 | 读源码 | 跑编译/测试/导出脚本 | 改文件 |
|---|---|---|---|---|---|
| **A 快速上手** | 读 Bundle 了解项目现状 | 当作只读信息源，标明新鲜度 | ❌（仅用户点名符号或基于流程图追问/审计特定模块时定向读取） | ❌（仅 `mount`/`query`/`unmount` 与只读 `git` 查询） | ❌（审计触发修改时经确认转 B/C） |
| **B 合规检查** | 以骨架为准，核对测试与代码 | **信任源**：不一致时改代码或测试，**严禁改骨架** | ✅ 定向（骨架 `links` 指向处） | ✅ | 代码、测试（`psil-tests/`） |
| **C 从头建立** | 骨架过期/缺失，重新归纳 | 不信任，仅作线索 | ✅ 全面 | ✅ | 骨架、`psil-tests/`、（明显错误的）源码 |
| **D 导出流程图** | 从指定骨架导出 Draw.io / Mermaid | 当作只读信息源 | ❌ | ✅（仅 `export_drawio` / `export_mermaid`） | 仅输出流程图文件 |

> **设计意图**：工作流 A 的核心价值在于“不必反复读源码即可掌握项目全貌”。因此 A 严禁以“担心 Bundle 过期”为由读源码核实；新鲜度异常只报告并建议 C，核实交由 B，重建交由 C。

---

## 三、Step 0：廉价路由与新鲜度判定（先于一切）

路由阶段必须**廉价**：仅允许探测 `project.bundle.json` 路径、读取轻量挂载元数据与执行只读 `git` 查询（`rev-parse` / `log` / `status`）。
**路由阶段严禁调用 `inspect_project`（仅 C 使用），严禁读源码内容，严禁整文件读取 `*.bundle.json`。**

### 1. 定位 Bundle
- 若用户传入 `project.bundle.json` 文件路径，取其所在目录为 `projectDir`；
- 若用户传入项目目录，检查 `<projectDir>/project.bundle.json` 是否存在。

### 2. 判断用户意图
| 意图类别 | 典型措辞 | 初步方向 |
|---|---|---|
| 了解 / 接手 | “了解一下”“快速上手”“现状如何”“有哪些接口/功能”“概览” | **A** |
| 核对 / 合规 | “检查测试”“测试是否真实”“代码是否符合骨架”“合规审计”“进度偏差” | **B** |
| 重建 / 适配 | “重建”“适配”“过期了”“从头建立”“归纳骨架”“深化到方法级” | **C** |
| 导出流程图 | “导出流程图”“画架构图”“生成骨架图”“导出 drawio / mermaid”“可视化” | **D** |

### 3. 廉价新鲜度检查（仅当 Bundle 存在且需进入 A/B 或意图不明时）
> 若无 Bundle 或已明确进入 **C**（重建）或 **D**（仅导出流程图），可直接路由进入 C/D，无需额外挂载检查新鲜度；若通过 `mount_bundle` 检查后最终决定转 C/D，务必先调用 `unmount_bundle({ all: true })`。
1. **通过 MCP 轻量读取元数据（不整文件读 Bundle）**：
   - 调用 `mount_bundle({ bundlePath })` 读取 `overview.build`（`mode`、`generatedAt`、`sourceRevision`）与 `overview.counts`（`features`、`interfaces`、`hierarchy`）；
   - 若需要检查链接文件变更，再调 `query_bundle({ operation: "interfaces" })` 获取 `links[].file`（注意若后续切入 C/D 或不进入 A/B，务必及时 `unmount_bundle({ all: true })`）。
   - 若 `mount_bundle` 报错说明 Bundle 尚无有效 `twin`（未编译或为空协议骨架），直接判定需进入 **C**，不得强行整文件读取大 JSON。
2. **AST 模式新鲜度**（`sourceRevision` 形如 `git:<sha>`）：
   - 运行 `git -C <projectDir> rev-parse HEAD` 比对；
   - 若不一致，运行 `git -C <projectDir> log <sha>..HEAD --oneline`（只看提交数量与变更概况，**不读 diff 与源码**）；
   - 若 `sourceRevision` 为 `working-tree`，按下面骨架模式规则检查。
3. **骨架模式与 `working-tree` 新鲜度**：
   - 骨架模式下 `sourceRevision` 缺省固定为 `working-tree`，不包含 Git 提交号；
   - 将 `interfaces[].links[].file` 去重，执行：
     - `git -C <projectDir> log --since=<generatedAt> --name-only --oneline -- <这些文件>`
     - `git -C <projectDir> status --short -- <这些文件>`
   - 有输出即表明链接文件在编译后被改动或存在未提交变更。
4. **新鲜度结论**：
   - `新鲜`：无上述变更；
   - `疑似过期`：存在上述变更；
   - `未知`：非 Git 目录或关键 build 字段缺失。
   - **任何情况下都不得为了判定新鲜度而读取源码内容。**

### 4. 路由决策表

| 条件 | 路由 |
|---|---|
| 无 Bundle，或非协调器（无 `subBundles`）且 `features` 与 `interfaces` 均为空 | **C** |
| 有 Bundle，意图“重建 / 适配” | **C** |
| 有 Bundle，意图“导出流程图 / 架构图 / drawio / mermaid” | **D** |
| 有 Bundle，意图“了解 / 接手” | **A**（若疑似过期，照常执行 A 并在报告中显著标注且建议 C） |
| 有 Bundle，意图“核对 / 合规”，且新鲜度为 `新鲜` | **B** |
| 有 Bundle，意图“核对 / 合规”，且新鲜度为 `疑似过期` | 先向用户说明“B 的信任前提不成立”，建议先 C；仅当用户明确要求“仍以现骨架为准”才进 B |
| 有 Bundle，意图不明 | **A**（最轻只读路径），结尾给出 B/C 下一步建议 |
| 先建后验 | **C 完成后**可衔接 **B**（C 已包含新建测试与验证，B 用于后续迭代复核） |

---

## 四、工作流 A：已有信息快速上手（只读）

> **目标**：以最小成本回答“项目是什么、有哪些功能与接口、模块如何协作、质量与建模深度如何、测试覆盖与骨架可信度如何”。信息来源**仅限 Bundle**。

### 硬性边界
- ❌ 不调用 `inspect_project`。
- ❌ 默认不读源码（仅在 Step A4 用户点名符号或基于流程图追问/审计特定模块时定向读取对应函数本体）；不读 `docs/` 与设计文档（仅当 Bundle 内无项目描述时可查看 README 前 50 行）。
- ❌ 不运行 `compile_bundle`、`verify_bundle`、`full_bundle`、`draft_interfaces`、`psil.mjs`、`testing/scripts/*`；仅允许 `mount_bundle` / `query_bundle` / `unmount_bundle` / `list_sessions` 与只读 `git` 查询。
- ❌ 不修改任何文件；不得为核实新鲜度而读源码；不得整文件读取 Bundle。

### Step A1：定位 Bundle 与新鲜度
按 Step 0 步骤 1、3 完成定位与新鲜度判定。

### Step A2：结构化查询序列
1. `mount_bundle({ bundlePath })` 后按“先全景、再深度、后下钻”查询：
   - **首跳简报**：`query_bundle({ operation: "brief" })`（一次获取项目目的/架构/术语、层级协调摘要、Feature 目录、运行时模块、带状态域的数据模型、盲区 `blindSpots`、叙事缺口、新鲜度、测试状态、releaseGate 与诊断分组；被截断时可提高 `budget`，最高 `200000`）。
   - **盲区、建模深度与跨包流向**：
     - `query_bundle({ operation: "coverage_map" })`：不仅看文件/目录覆盖率，**必须检查 `summary.modelingDepth`、`byDir`、`byFile`、`subBundles` 的 `depthScore`（`'deep' | 'shallow' | 'unmodeled'`）**，及时识别“1 类 1 接口”浅骨架；
     - `query_bundle({ operation: "trace_flow" })`（多包项目必查）：支持 `args.contract` / `capability` / `fromBundle` / `toBundle` / `q` 过滤，一次串联 **L0 契约定义 → L2 实现方 → L2 消费/调用方 → 参与接口与 `runtimeEdges`**；
     - `query_bundle({ operation: "locate", args: { q | file | symbol } })`：按关键词、文件或符号反查；**未映射目录或无命中不等于项目没有该能力，必须诚实汇报为盲区**。
   - **按需下钻**：
     - `features` / `feature`、`scenarios` / `scenario`、`stages` / `stage`、`hierarchy`；
     - `runtime_modules` / `runtime_module` / `trace_module`（关注 `explain`、`provides`、`requires` 与 `branches` 摘要）；
     - `diagnostics`（先看 `groups`，支持 `args.severity` / `code` / `layer` / `feature` 过滤）、`paths`（查看声明与静态切片/测试层的偏差）；
     - `flow` / `branches`（支持 `args.type` + `args.value` 过滤）/ `type`（查看 `stateUsage` 与无人引用的 `unreferenced` 状态）。
2. **接口骨架查询**：
   - `query_bundle({ operation: "interfaces", args: { q, limit, offset } })`：返回 `signature`、`explain`、`input`/`output`、`failures`、`links`（`文件#符号`）、深度计数（`linkCount`/`branchCount`/`callCount`/`failureCount`）、`testRef`、`test`、`guarantee`；
   - 单个接口详情：`query_bundle({ operation: "interface", args: { id } })`（可省略 `if:` 前缀）；
   - **浅骨架识别**：若核心业务模块接口普遍 `branchCount === 0` 且存在 `SHALLOW_SKELETON_INTERFACE` / `CLASS_LEVEL_LINK` 告警，应在上手报告中明确提示“当前为浅层外壳骨架，建议转 C 深化至方法级”；
   - 若返回 `total: 0` 且附说明：说明是 AST 模式（无接口骨架），改用 `stages` / `features` / `symbol` / `flow` 汇报，不要读源码补；
   - 若当前 MCP 会话的 `query_bundle` 枚举缺少 `interfaces` / `brief` / `trace_flow` 等操作（说明挂载了旧版构建进程），应告知用户重启 MCP 服务加载最新 `dist/`，**绝不**退回整文件读 Bundle 或读源码。
3. **禁止事项提醒**：A 中绝不调用 `draft_interfaces` 或 `compile_bundle(verifySource=true)`。

### Step A3：输出上手报告
每条结论须注明来源字段；Bundle 中未记录的内容写“Bundle 未记录”，严禁推测补全。

| 板块 | 核心内容 |
|---|---|
| 项目定位 | 项目名、目的、架构层级与协调关系（`brief.project`、`brief.hierarchy`） |
| 功能清单 | `features` → `scenarios` → `outcomes` |
| 接口骨架 | 关键接口表：`id`、`explain`、`input → output`、`failures`、`links`、`branchCount`/`callCount` |
| 运行时模块与跨包流向 | `runtimeModules`（`provides`/`requires`）及 `trace_flow` 运行时链路 |
| 质量与建模深度 | `coverage_map` 盲区与 `depthScore`、`diagnostics` 分组、`PATH_DIVERGENCE`、叙事缺口 |
| 测试状态 | `testReport.summary`（passed/failed/skipped）与保证等级分布 |
| 新鲜度 | `新鲜` / `疑似过期` / `未知` + 判断依据 |
| 建议下一步 | 核对代码与测试 → B；骨架过期/浅壳缺口大 → C；导出架构图 → D |

### Step A4：用户点名下钻与基于流程图的设计审计（可选）
1. **点名接口 / 符号下钻**：当用户明确点名某接口或符号时，按其 `links[].file` + `symbol` **定向读取该函数本体**（不向无关调用链扩散），并在回答中标明“此部分来自源码，非骨架”。
2. **基于流程图的模块追问与设计审计**：当用户结合工作流 D 导出的流程图或上手报告，针对特定模块、依赖关系、契约或分支追问/要求设计审计时：
   - 聚焦被提问到的模块（多包场景按需挂载对应子 Bundle，不无故全仓扩散）；
   - 结合该模块的**骨架设计**（`brief` / `interfaces` / `branches` / `contracts` / `hierarchy`）与**对应代码实现**（按 `links[].file` + `symbol` 定向读码）给出审计结论；
   - 在回复中清晰区分“骨架声明”与“源码现状”，指出分歧或设计缺陷。
3. **平滑过渡准备**：A 阶段自身保持只读、不直接改文件，但应梳理出清晰的问题清单、影响范围与修改方案，待用户确认后切入：
   - 骨架合理、代码/测试偏差 → 转 **工作流 B**；
   - 骨架设计需调整或骨架与代码联动重构 → 转 **工作流 C**；
   - 变更并重新编译通过后 → 按需衔接 **工作流 D** 重导流程图。

### Step A5：卸载
**必须调用 `unmount_bundle({ all: true })`**。

---

## 五、工作流 B：以骨架为信任源，检查测试与代码合规

> **目标**：把 `project.bundle.json` 作为**唯一真相基准**，核对 `psil-tests/` 与源码实现是否符合骨架声明；审计并补齐真实测试；用实跑证据报告偏差。
> **进入前提**：新鲜度为 `新鲜`，或用户明确要求“仍以现骨架为准”。

### 方向规则（B 的核心红线）

| 不一致情形 | 处置动作 |
|---|---|
| 代码违背骨架声明 | 修代码 |
| 测试违背骨架声明，或测试为空壳/失真 | 修测试 |
| 代码看似合理演进、骨架落后（**骨架疑点**） | **严禁在 B 中修改 `protocol` 或调用 `draft_interfaces({ apply: true })`**：记入“骨架疑点清单”报告用户，经用户确认后转 C 做局部更新 |
| 骨架声明了能力但代码为 stub / TODO / 缺失 | 记入“未实现 Backlog”，保持失败/未验证事实，严禁伪造通过 |

### Step B1：基准盘点与信任源体检
1. **结构化读取基准**：`mount_bundle` 后通过 `query_bundle`（`interfaces`、`contracts`、`scenarios`、`outcomes`、`coverage_map`、`diagnostics`、`paths`）读取基准，沿用“禁整文件读 Bundle”原则。
2. **测试覆盖摸底**：
   - `node <PSIL_ROOT>/dist/testing/scripts/list.mjs <bundlePath>`
   - `node <PSIL_ROOT>/dist/testing/scripts/coverage.mjs <bundlePath>`
3. **信任源体检（TS/JS 骨架历经代码迭代或怀疑漂移时）**：
   - 调用 `compile_bundle({ bundlePath, verifySource: true })`（或 CLI `node <PSIL_ROOT>/dist/compiler/bin/psil.mjs compile <bundlePath> --verify-source`）。该动作**只把新 `twin` 与 `sourceCheck` 写回 Bundle，绝不修改 `protocol`**；非 TS/JS 骨架会自动优雅跳过（`checked: false`）。如项目启用严格门禁，可加传 `strict: true`（或用 `dryRun: true` 先做评估）。
   - **重点核对诊断**：
     - `LINK_BROKEN` / `LINK_STALE`（符号缺失、行号或签名漂移）
     - `CLASS_LEVEL_LINK` / `SHALLOW_SKELETON_INTERFACE` / `EMPTY_BRANCHES_ON_LARGE_SYMBOL`（浅骨架告警：接口直接绑在多方法类或大符号上，却缺少方法级拆分与分支声明）
     - `REFERENCE_MISSING`、`DEPENDENCY_POLICY_VIOLATION`、`INVARIANT_VIOLATION`
     - `BRANCH_DECLARED_ONLY`、`BRANCH_UNDECLARED`、`TYPE_STATE_UNDECLARED`
     - 全部核对通过的接口升级为 `verified-source`（不会降级已有 `verified-by-test`）。
   - **停 B 转 C 红线**：若出现 `LINK_BROKEN` error、大量 `BRANCH_DECLARED_ONLY`，或核心模块触发 `CLASS_LEVEL_LINK` / `EMPTY_BRANCHES_ON_LARGE_SYMBOL`（说明现有骨架只是无法防漂移的浅层外壳），**立即停止 B，向用户报告并建议先转 C 将骨架深化到方法级**；遇到 `BRANCH_UNDECLARED` / `TYPE_STATE_UNDECLARED` 按方向规则区分是代码越界还是骨架疑点。**B 中严禁调用 `draft_interfaces({ apply: true })` 改写骨架。**

### Step B2：审计既有测试（反“假阳性”）
对照**骨架契约**与**真实源码**，逐项审计所有已有 `testRef` 的用例及项目既有测试：
1. **占位空壳**：是否为 `scaffold.mjs` 生成后未填入真实调用的壳（如直接打印 `{ ok: true, output: null }`）？
2. **脱离真实实现**：是否通过真实 import / 子进程 / HTTP / RPC 调用当前源码，而非靠过度 Mock 掩盖契约破损？
3. **契约覆盖**：断言是否真正验证了 `input` / `output`（字段、类型、结构）、`reads` / `writes` / `effects` 状态副作用、`failures[]` 异常路径与 `mapsTo` Outcome、以及 `stages` / `modules` 串联关系？
4. **时效性**：测试是否仍停留在旧契约或旧参数结构？

凡判定为空壳、失真或脱节的用例，全部纳入重写清单。

### Step B3：生成与补全真实测试
1. 生成草稿与 manifest 条目：
   `node <PSIL_ROOT>/dist/testing/scripts/scaffold.mjs <bundlePath> <interface-id> --out <projectDir>/psil-tests`
2. 按项目语言编写调用**真实实现**的用例。用例格式、`manifest.json` 字段、环境变量（`PSIL_PROJECT_ROOT`、`PSIL_CASE_INPUT`、`PSIL_CASE_ID`）与 stdout JSON（末行 `{ ok: true, ... }`）约定，一律以 `get_guidance({ topic: "testing" })` 为准。
3. 链接案例并核对 manifest：
   `node <PSIL_ROOT>/dist/testing/scripts/link.mjs <bundlePath> <interface-id> psil-tests/<case-file>`
   核对 `<projectDir>/psil-tests/manifest.json` 与接口契约一致。

### Step B4：执行验证并合入证据
调用 `full_bundle({ bundlePath, projectRoot })`（如需在编译中同步保留 `sourceCheck` 或检查严格门禁，可传 `verifySource: true` / `strict: true`）：
- 全通过的接口自动升级为 `verified-by-test`；
- 失败用例不阻断常规编译，保持 `declared-interface`，`testReport` 如实记录；
- 复跑 `coverage.mjs` 确认 `passed / failed / skipped` 反映真实状态。

### Step B5：偏差归因与纠偏
按方向规则处置：
- 测试环境或前置依赖问题（环境变量、工作目录、桩配置）：修正 `psil-tests/` 用例与 `manifest.json` 的 `runner` / `input` 后重跑 `verify_bundle`；
- 代码违背骨架：局部清晰缺陷直接最小改动修复并验证；跨模块复杂缺陷先沿调用链定位根因，再最小改动修复；面对批量测试失败时，按错误类型与模块依赖顺序分组修复后复跑 `full_bundle` 直至闭环。

### Step B6：验收、卸载与交付报告
1. `mount_bundle` → `query_bundle` 核对 `overview`、`diagnostics`、`interfaces` 后，**必须调用 `unmount_bundle({ all: true })`**。
2. 报告内容：可信验证基线（接口总数、`verified-by-test` 通过/失败/未链接数）、已纠正偏差（源码与测试改动及验证输出）、骨架疑点清单（供用户确认是否转 C 更新）、未实现 Backlog。

---

## 六、工作流 C：三类证据从头建立骨架与测试

> **目标**：当 Bundle 缺失、过期或为浅层外壳时，从**代码、文档、开发历史**三类证据归纳事实，从头建立方法级接口骨架（及多包层级）与真实测试案例，编译产出零 `error` 的可信 Twin。
> **进入条件**：无 Bundle / `protocol` 为空 / 用户要求重建 / B 体检发现浅壳或严重断链 / 用户裁决骨架疑点需更新。

### 事实归纳原则
1. **每条骨架条目必须有证据出处**（`file#symbol`、提交 hash 或文档章节），写入 `explain` 或交付报告证据表。
2. **冲突优先级**：**代码现状 > 最新设计文档 > 开发历史**。发现冲突不得静默消解，须如实记录并标注。
3. **严禁伪造已实现**：文档有规划但代码未实现的能力标 `declared-only` 并入缺口清单。
4. **推导 ≠ 用户确认**：C 归纳的骨架属于推导结果，须在交付报告中单列“仅由代码推导、无文档/历史佐证”的条目，待用户审核后方可作为 B 的信任源。

### Step C1：三类证据采集

| 证据类型 | 采集内容 | 采集手段 |
|---|---|---|
| **代码** | 入口、符号、签名、分支、测试现状 | 调用 `inspect_project({ projectDir })`（获取 `entryCandidates`、`tsconfigs`、`annotationScan`、`toDeclare`），并按入口定向读码（大型陌生仓库可先梳理目录与核心模块，但不可替代 `inspect_project`） |
| **文档** | 设计意图、架构边界、对外契约 | 读 `README`、`docs/`、包清单（`package.json` / `pyproject.toml` / `go.mod` 等） |
| **开发历史** | 意图演变、重命名/废弃、半成品 | `git log --oneline`、`CHANGELOG`、历史设计文档、旧 Bundle 的 `protocol` 与 `twin.diagnostics`（仅作线索，不作真相依据） |

按需读取 `get_guidance` 细分规范（`onboarding` / `interfaces` / `behavior` / `hierarchy` / `runtime-modules` / `draft` / `bundle` / `diagnostics`）。

### Step C2：识别入口并建模
- 入口识别与 `Feature` / `Scenario` / `Stage` / `Outcome` / `Contract` / `RuntimeModule` 设计规范，以 `get_guidance({ topic: "onboarding" })`（§2–§3）及 `protocol` / `bundle` 为准。
- **多包仓库（Monorepo）先建顶层协调器**：顶层 `project.bundle.json` 的 `features`、`scenarios`、`outcomes` 保持空数组 `[]`，在 `project.subBundles[]` 登记所有子包，在顶层 `protocol.contracts[]` 声明跨包共享契约。
- 每个建模对象均需明确证据出处。

### Step C3：归纳接口骨架、反浅骨架拆解与 L0/L2 分层
1. **反“1 类 1 接口”浅骨架硬门槛（C 验收必查）**：
   - 含 ≥2 个非平凡职责方法的类，**严禁**只建一个绑定到 `ClassDeclaration`（`kind: "class"`）的空壳接口；**必须**拆解为 `ClassName.methodName`（`kind: "method"`）方法级接口；
   - 补齐同包方法间协同调用 `calls[]`、方法内行为不同的 `branches[]` 与失败出口 `failures[]`（支持 `{ condition, mapsTo }` 与 `{ code, when, outcome }`）；
   - 验收必须确保 `compile_bundle({ bundlePath, verifySource: true })` **零 `CLASS_LEVEL_LINK` / `SHALLOW_SKELETON_INTERFACE` / `EMPTY_BRANCHES_ON_LARGE_SYMBOL`**，且 `coverage_map` 中核心业务模块 `depthScore === 'deep'`。
2. **多包 L0 `boundaries.exposes` vs L2 `boundaries.implements` / `runtimeModules[].provides` 分层硬门槛**：
   - 在协调器 `subBundles[].boundaries` 中：
     - **L0 协议定义包**（只定义共享契约/Schema）：填 `boundaries.exposes: ["contract:..."]`；
     - **L2 运行时实现包**：填 `boundaries.consumes` + `boundaries.implements: [{ contract, capability, role?, explain? }]`，并在子包自身 `runtimeModules[].provides` 对称声明提供的 `capability` / `contract` / `facet`；
     - **L2/L3 消费调用方**：填 `boundaries.consumes: [{ contract, purpose }]`，并在子包自身 `runtimeModules[].requires` 声明所需的 `capability` / `contract`；
   - 确保 `query_bundle({ operation: "trace_flow" })` 与流程图导出能够清晰串联 **L2 调用方 → L2 实现方** 运行时流向，不被 L0 静态契约扇出淹没。
3. **`draft_interfaces`（CLI `psil draft`）适用边界与机械/语义分工**：
   - **适用场景**：仅用于 TS/JS 存量项目冷启动提取精确行号/签名/分支/`suggestedSplit`/同包 `calls`，利用 `candidates` 排查判别了已声明 Contract 状态却漏建接口的方法，或代码大改后增量更新骨架（细节见 `get_guidance({ topic: "draft" })`）。
   - **不适用场景**：非 TS/JS 语言（Python/Go 等）、日常只读查询（走 A）、只跑测试合规（走 B）。
   - **必须由人 / Agent 补全业务语义**：`draft` 仅提取机械事实（标记 `source: "drafted"`）；**`Contract.states.<member>.meaning`（状态业务含义）、分支臂 `mapsTo`（Outcome/Stage 归属）、接口/分支/分支臂/Contract 的实质中文业务 `explain`，以及 `project.territory[]` 对未建模目录的显式声明（`modeled` / `planned` / `out-of-scope`）必须由人或 Agent 审阅补全**。严禁交付未经业务补全的纯 `drafted` 骨架（严格模式下会触发 `ALL_DRAFTED_INTERFACE` / `NARRATIVE_COVERAGE_LOW` 阻断）。
4. **迁移与 AST 模式补充**：
   - 已有旧 AST Twin 时，可用 `node <PSIL_ROOT>/dist/compiler/scripts/build-skeleton-from-bundle.mjs <in> <out>` 生成骨架草稿再精修；
   - 若明确采用源码注解驱动的 AST 模式（无 `interfaces` 且无 `subBundles`），按 `get_guidance({ topic: "annotations" })` 在 JSDoc 中补充 `@psil.*`。

### Step C4：对齐中发现的明显错误
- **协议 / 绑定错误**（`BINDING_BROKEN`、`REFERENCE_MISSING`、`STAGE_CYCLE`、`RUNTIME_MODULE_UNRESOLVED`、`SCHEMA_INVALID`）：直接修正 `project.bundle.json` 或 `@psil.*` 注解；
- **明显源码实现错误**（失效 import/导出、签名不符、死路由、空值崩溃、失败分支未处理）：最小改动修复并执行最小验证；跨模块复杂缺陷按调用链排查修复；**所有源码改动必须单独列入交付报告**；
- **设计-实现分歧**：如实标注缺口并向用户确认，严禁伪造。

### Step C5：写入、编译与核验
1. 无 Bundle 时调用 `scaffold_bundle({ projectDir })`（覆盖已有须用户确认后传 `force: true`），填入 `protocol` 与 `compilerConfig`。
2. 调用 `compile_bundle({ bundlePath })` 消除全部 `severity: "error"` 诊断。
3. 骨架模式在编译后须运行 `compile_bundle({ bundlePath, verifySource: true })`（或 CLI `psil.mjs compile <bundlePath> --verify-source`），核对 `sourceCheck`、消除浅骨架与断链告警；若项目要求发布门禁，可加传 `strict: true`（同时关注 `knownSecurityRisks`、`TERRITORY_UNCOVERED_SCRIPTS`、`EXTERNAL_DEPENDENCY_UNCONTRACTED` 等门禁项），理解并记录保留的 `warning`。

### Step C6：从头建立测试案例
对每个骨架接口执行 B3 流程（`scaffold.mjs` → 编写调用真实实现的测试 → `link.mjs` → 核对 `psil-tests/manifest.json`）。测试依据“骨架契约 + 代码真实行为”编写；若测试失败，判定是代码缺陷（按 C4 修）还是 C3 推导错误（回改骨架），**严禁削弱断言或编造骨架凑通过**。

### Step C7：执行、源码核对保留与验收
1. 执行 `full_bundle({ bundlePath, projectRoot })` 将 `testReport` 合入编译产物（通过接口升级 `verified-by-test`）。
   - **重要行为提醒**：`full_bundle` 默认 `verifySource=false`（除非显式传入 `verifySource: true` 或 `strict: true`）。因此，**若你在 C5 跑过 `verifySource=true` 且希望最终 Bundle 仍保留 `twin.sourceCheck` 与未测接口的 `verified-source` 校验状态，必须在调用 `full_bundle` 时传入 `verifySource: true`，或在 `full_bundle` 之后再补跑一次 `compile_bundle({ bundlePath, verifySource: true })`**（它会读取已落盘的 `bundle.testReport` 并保留 `verified-by-test`）。
2. `mount_bundle` → `query_bundle` 依次验收 `brief`、`coverage_map`（确认核心模块 `depthScore === 'deep'`）、`trace_flow`（多包链路连通）、`interfaces`、`diagnostics`、`paths`、`runtime_modules`、`granularity`。
3. **必须调用 `unmount_bundle({ all: true })`**。

### Step C8：交付报告
包含：骨架概况（features/interfaces 数量、`verified-by-test` 比例、诊断分布与 `depthScore`）、证据表（骨架条目 → 代码/文档/历史出处）、待用户审核清单（仅代码推导、无文档/历史佐证的条目）、缺口与分歧（`declared-only` / 设计-实现偏差）、顺带修复的源码错误、以及“用户审核通过后即可作为 B 的信任源”的下一步建议。

---

## 七、工作流 D：骨架流程图导出（只读）

> **目标**：从用户指定的一个或多个 `project.bundle.json` 直接导出高可读性架构依赖与业务分支流程图。**严禁读源码，严禁修改任何骨架或源码文件。**

### 输出位置与份数硬规则
1. **默认落盘位置**：与被指定的 `project.bundle.json` 放在**同一个目录**：
   - Draw.io 默认：`<bundleDir>/project.skeleton.drawio`
   - Mermaid 默认：`<bundleDir>/project.skeleton.md`
   - 仅当用户显式指定其他输出路径时，才写入用户指定路径。
2. **导出份数严格 1:1 原则**：
   - 指定 **1 个骨架**（无论 `mode=single`、`mode=recursive` + `depth=N` 还是全量 `depth=-1`）时，**只在该被指定骨架所在目录生成 1 份流程图**，严禁为递归加载的下游/上游子包各自额外生成文件；
   - 显式指定 **N 个骨架**时，分别在各自同目录下各生成 1 份流程图（共 N 份）。

### Step D1：确定格式、参数与视觉分层

| 维度 | 默认值 | 可选值与适用说明 |
|---|---|---|
| **格式** | **Draw.io (`.drawio`)** | `export_drawio`（无 50KB 文本上限、原生可折叠包容器、第二标签页附带核心数据结构与契约，单包与全仓均适用）；仅当用户明确要求 Mermaid 时用 `export_mermaid`（单包或 `overview` 适用，超 50,000 字符易受 Mermaid 渲染上限约束） |
| **遍历模式 `mode`** | `auto` | `auto`（顶层协调器自动全量递归、子包默认单包）/ `single`（仅当前包 + 上游 Stub）/ `recursive`（按依赖递归展开） |
| **展开深度 `depth`** | `-1`（`single` 为 `0`） | `-1` 全量递归；`0` 仅当前包；正整数 `N` 展开 `N` 层 |
| **细节粒度 `detail`** | `detailed` | `overview`（包级依赖）/ `interfaces`（接口与说明）/ `detailed`（含业务分支摘要与异常出口）/ `flow`（展开决策菱形、内部 `calls` 与 Outcome） |
| **布局方向 `layout`** | `deps-top` | `deps-top`（上游依赖置顶，自上而下展开，默认）/ `ui-top`（消费端置顶） |
| **跨包边过滤 `edgeFilter`** | `all` | `all`（同画布视觉分层：L2→L2 运行时调用为翠绿粗实线 `#059669` / Mermaid `==>`，DI 接线为靛紫实线 `#7c3aed` / `-->`，L0 静态契约依赖降级为浅蓝细虚线 `#93c5fd` / `-.->`，同层子包按运行时流向排序）/ `runtime`（仅渲染运行时调用与 DI 链路）/ `contracts`（仅渲染静态契约依赖） |
| **数据结构附录** | `true` | `includeContracts: true`（Draw.io 生成第二标签页；Mermaid 生成文末 Markdown 附表） |

### Step D2：执行导出
优先调用 MCP 工具 `export_drawio`（或 `export_mermaid`），传入 `outPath`（与可选 `edgeFilter`）直接落盘，避免未传 `outPath` 时超过 40,000 字符被内联截断；若 MCP 服务未就绪，回退使用 CLI：
```bash
# Draw.io（默认）
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs export-drawio <bundlePath> --mode <mode> --depth <depth> --detail <detail> --layout deps-top --edge-filter <all|runtime|contracts> --out <bundleDir>/project.skeleton.drawio

# Mermaid（仅用户明确要求时）
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs export-mermaid <bundlePath> --mode <mode> --depth <depth> --detail <detail> --layout deps-top --edge-filter <all|runtime|contracts> --out <bundleDir>/project.skeleton.md
```

### Step D3：校验与汇报
1. 检查返回值中 `xmlCheck.valid === true`（Draw.io）或 `syntaxCheck.valid === true`（Mermaid），并核实目标文件存在且非空；
2. 汇报输出文件路径、导出参数、覆盖规模（包/接口/分支/契约/节点/边/标签页数）及任何告警（如 Mermaid 超体积提示）。

---

## 八、全部 14 个 MCP 工具清单与读写副作用分类

| # | 分组 | 工具名 | 核心用途 | 适用工作流 | 磁盘与内存副作用分类 |
|---|---|---|---|---|---|
| 1 | 项目适配 | `inspect_project` | 只读扫描目录、入口候选、tsconfig、`@psil.*` 计数与 backlog | **仅 C** | **纯只读**（零磁盘写入、零会话变更） |
| 2 | 项目适配 | `get_guidance` | 读取 `skill`（全局工作流 SSOT）及各细分规范/Schema 文档 | **全部** | **纯只读**（零磁盘写入、零会话变更） |
| 3 | 项目适配 | `scaffold_bundle` | 生成 `project.bundle.json` 空骨架模板（含内联 tsconfig） | **仅 C** | **写目标文件**（创建/传 `force: true` 覆盖 `project.bundle.json`） |
| 4 | 项目适配 | `draft_interfaces` | 用 TS AST 为 TS/JS 接口打机械草稿（行号/签名/分支/`suggestedSplit`/同包 `calls`/`candidates`） | **仅 C**（**B 严禁 `apply: true`**） | **写删临时 tsconfig**（即使 `apply: false` 也在目标项目目录或 `os.tmpdir()` 创建并删除 `.psil-draft-*.tsconfig.json`）；`apply: true` 时非破坏性写回 `bundlePath` |
| 5 | 项目适配 | `compile_bundle` | 校验协议并编译写回 `twin` + `integrity`；支持 `verifySource`、`strict`、`dryRun`、`now` | **B**（`verifySource` 体检/`dryRun`）、**C** | **写删临时 tsconfig/protocol**（即使 `dryRun: true` 仍在目标目录创建并删除 `.psil-bundle-*.tsconfig.json` 与 `.psil-bundle-*.protocol.json`）；`dryRun: false` 时写回 `bundlePath` |
| 6 | 项目适配 | `sync_project_bundle` | 集成入口（`phase`: `auto` / `inspect` / `scaffold` / `compile`） | **仅 C** | **按 `phase` 写入**（调用 `inspect` / `scaffold` / `compile`，含上述临时文件与写回副作用） |
| 7 | 测试验证 | `verify_bundle` | 执行目标项目 `psil-tests/` 测试案例；支持 `strict`、`verifySource`、`dryRun`、`now` | **B、C** | **执行测试子进程 + 条件写回/临时文件**（`dryRun: false` 写回 `testReport` 到 `bundlePath`；传 `strict: true` 时即使 `dryRun: true` 也会触发编译从而写删临时 tsconfig/protocol 文件） |
| 8 | 测试验证 | `full_bundle` | 先 `verify_bundle` 再 `compile_bundle`（注意 `verifySource` 默认 `false`） | **B、C** | **执行测试 + 写删临时 tsconfig/protocol**（即使 `dryRun: true` 也触发临时文件写删；`dryRun: false` 时写回 `testReport`、`twin` 与 `integrity`） |
| 9 | 可视化导出 | `export_drawio` | 导出无文本上限的双标签页 `.drawio` 架构与分支图（支持 `edgeFilter`） | **D**（A/C 按需） | **只读分析 Bundle/不读源码**；未传 `outPath` 零写盘（超 40,000 字符截断），传 `outPath` 仅写目标 `.drawio` 文件 |
| 10 | 可视化导出 | `export_mermaid` | 导出 Mermaid（`.md` / `.mmd`）架构图与数据结构附表（支持 `edgeFilter`） | **D**（A/C 按需） | **只读分析 Bundle/不读源码**；未传 `outPath` 零写盘（超 40,000 字符截断），传 `outPath` 仅写目标图表文件 |
| 11 | 运行时查询 | `mount_bundle` | 加载 Bundle/Twin 到运行时内存会话，返回 `overview` 与卸载警告 | **A、B、C**（及 Step 0） | **零磁盘写入 / 变更进程内存**（写入当前 MCP 进程 `sessions` Map，必须显式卸载） |
| 12 | 运行时查询 | `query_bundle` | 按 36 种 `operation` 与 `budget` 查询已挂载 Twin（`trace_flow`/`coverage_map`/`mermaid` 只读扩展子包） | **A、B、C** | **纯只读**（读取内存会话及按需只读磁盘子 Bundle，零写入） |
| 13 | 运行时查询 | `list_sessions` | 列出当前 MCP 进程内仍挂载的会话列表 | **全部** | **纯只读**（零磁盘写入、零会话变更） |
| 14 | 运行时查询 | `unmount_bundle` | 解除挂载（`sessionId` 或 `all: true`） | **全部** | **零磁盘写入 / 释放进程内存**（从 `sessions` Map 移除会话） |

### `query_bundle` 的 36 个 `operation` 速查
`overview` / `brief` / `hierarchy` / `coverage_map` / `trace_flow` / `locate` / `granularity` / `features` / `feature` / `scenarios` / `scenario` / `stages` / `stage` / `flow` / `symbol` / `branches` / `types` / `type` / `interfaces` / `interface` / `outcomes` / `outcome` / `runtime_modules` / `runtime_module` / `trace_module` / `module_contract` / `contracts` / `contract` / `diagnostics` / `paths` / `evidence` / `slice` / `search` / `mermaid` / `raw` / `sessions`（参数与预算细节见 `get_guidance({ topic: "operations" })`）。

---

## 九、多进程并发安全边界（必读）

1. **多进程并发只读安全**：
   - 每个 MCP 服务进程维护各自独立的内存 `sessions` Map。多个 Agent / 子进程可以安全地并发执行只读工作流（`get_guidance`、`inspect_project`、`mount_bundle`、`query_bundle`、`list_sessions`、`unmount_bundle`），或分别将 `export_drawio` / `export_mermaid` 写入互不冲突的 `outPath`，不会发生内存或磁盘竞争。
2. **严禁并发写同一 Bundle / 同一项目目录**：
   - **严禁**两个或多个进程同时对同一个 `project.bundle.json`（或互有父子关联的协调器与子 Bundle 集合）执行写盘操作（包括 `scaffold_bundle`、`sync_project_bundle`、`draft_interfaces(apply=true)`、`compile_bundle(dryRun=false)`、`verify_bundle(dryRun=false)`、`full_bundle(dryRun=false)` 以及 CLI 的 `compile`、`verify`、`draft --apply`、`link.mjs`、`run.mjs`），否则会导致文件覆写竞态、`protocol` / `testReport` / `twin` 互相覆盖丢失或 JSON 损坏。
   - 即使带 `dryRun: true` 的 `compile_bundle` / `verify_bundle(strict=true)` / `full_bundle` 或 `apply: false` 的 `draft_interfaces`，也会在目标源码根短暂写删临时 `.psil-bundle-*` / `.psil-draft-*` 配置文件，**不要**在同目录正发生并发改写源码或 Bundle 时运行它们。
3. **并发编排推荐模式**：
   - 对同一项目严格采用 **“单写者（串行化修改骨架、测试与编译写回）+ 多读者（各自只读挂载与查询）”**，或将并行写任务隔离至互不重叠的独立子项目目录 / Git worktree；写操作完成后，通知只读会话重新 `mount_bundle` 以刷新内存快照。

---

## 十、独立 CLI 与 Testing 脚本兜底参考

当 MCP 进程不可用、需要批处理，或运行 `testing/scripts/` 独立测试工具链时，可直接调用 `dist/` 产物：

```bash
# 1. 编译器 CLI（B、C）
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs draft <bundle> [--apply] [--no-candidates]
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs compile <bundle> [--verify-source] [--strict] [--dry-run] [--now YYYY-MM-DD]
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs verify <bundle> [--root <projectDir>] [--strict] [--verify-source] [--dry-run] [--now YYYY-MM-DD]
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs validate <bundle>
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs map <twin-or-bundle> view:features [--format mermaid]
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs render <twin-or-bundle> --out feature-map.html

# 2. 流程图导出 CLI（D）
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs export-drawio <bundle> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--out <bundleDir>/project.skeleton.drawio]
node <PSIL_ROOT>/dist/compiler/bin/psil.mjs export-mermaid <bundle> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--format markdown|mermaid] [--out <bundleDir>/project.skeleton.md]

# 3. AST Twin 转 Interface Skeleton 草稿（C）
node <PSIL_ROOT>/dist/compiler/scripts/build-skeleton-from-bundle.mjs <in-bundle> <out-bundle>

# 4. Testing 工作流脚本（B、C）
node <PSIL_ROOT>/dist/testing/scripts/list.mjs <bundle>
node <PSIL_ROOT>/dist/testing/scripts/scaffold.mjs <bundle> <interface-id> --out <projectDir>/psil-tests
node <PSIL_ROOT>/dist/testing/scripts/link.mjs <bundle> <interface-id> psil-tests/<case-file>
node <PSIL_ROOT>/dist/testing/scripts/run.mjs <bundle> --root <projectDir> [--dry-run]
node <PSIL_ROOT>/dist/testing/scripts/coverage.mjs <bundle>
```

---

## 十一、`get_guidance` 细分 topic 按需下钻索引

首次进入或需全局工作流规范时先读 `topic: "skill"`；各领域的字段定义、诊断码与语法细节按需调用下列细分 topic（权威来源均在项目自身文档中）：

| `topic` | 权威源文件 | 适用场景与核心内容 |
|---|---|---|
| `skill` | `mcp-service/docs/GLOBAL-SKILL.md` | **本文档**：客户端中立的全局 Skill 与 A/B/C/D 完整工作流规程（SSOT） |
| `onboarding` | `mcp-service/docs/ONBOARDING.md` | 未适配项目全流程：入口识别、Feature/Scenario/Stage/Outcome 建模、反浅骨架拆解与多包冷启动 |
| `operations` | `mcp-service/docs/OPERATIONS.md` | MCP 14 工具详情、`query_bundle` 36 种 `operation` 与参数、只读序列（§4.1）、过期判断（§4.2） |
| `interfaces` | `protocol/PSIL-Interface-Skeleton-0.5.md` | 接口骨架模式（`interfaces[]`）、多语言 `links[]`、反浅骨架粒度和与 AST 模式关系 |
| `behavior` | `protocol/PSIL-Behavior-Declaration-0.5.md` | 方法内 `branches[]`、判别式 `discriminants`、Contract `states` 状态域与 `territory` 盲区 |
| `draft` | `compiler/docs/DRAFT-AND-VERIFY.md` | `draft_interfaces`（`psil draft`）与 `verifySource=true`（`--verify-source`）适用边界、机械/语义分工与诊断 |
| `testing` | `testing/GUIDE.md` | 独立测试编写指南：`psil-tests/` 目录、案例写法、`testRef`、`manifest.json`、环境变量与 stdout 约定 |
| `bundle` | `mcp-service/docs/BUNDLE-GUIDE.md` | `project.bundle.json` 顶层字段职责、内联 `compilerConfig.tsconfig`、最小可用骨架 |
| `annotations` | `mcp-service/docs/ANNOTATION-COOKBOOK.md` | Legacy AST 模式 `@psil.stage` / `@psil.module` / `@psil.branch` 注释速查与范例 |
| `diagnostics` | `protocol/PSIL-Diagnostics-0.5.md` | 全部诊断码严重度与触发条件、严格发布门禁（`--strict` / `releaseGate`）与保证等级纪律 |
| `hierarchy` | `protocol/PSIL-Bundle-Hierarchy-0.5.md` | 多包协调 Bundle：`subBundles` / `parentBundle`、L0 `exposes` vs L2 `implements` 分层、边界诊断码 |
| `runtime-modules` | `protocol/PSIL-Runtime-Modules-0.5.md` | 运行时模块协议、`provides` / `requires` 能力接线与 `@psil.module` 语法 |
| `granularity` | `protocol/PSIL-Implementation-Details-0.5.md` | 实现细节层：`Decision`、`TypeRecord`、`typeStateIndex` 与方法内分支/热点查询 |
| `protocol` | `protocol/PSIL-Feature-Protocol-0.5.md` | Feature / Scenario / Stage / Outcome / Contract / Resource / Effect 核心协议规范 |
| `stage-annotations` | `protocol/PSIL-Stage-Annotations-0.5.md` | Stage 源码注解完整语法与旧 `@psil.begin` 迁移说明 |
| `artifact` | `protocol/PSIL-Artifact-0.5.md` | Twin 编译产物结构、五层路径对照（声明/注解/静态切片/测试/运行时）、完整性与 KPI |
| `schema` | `protocol/protocol-0.5.schema.json` | 协议输入 JSON Schema（编译器强校验契约） |
| `twin-schema` | `protocol/twin-0.5.schema.json` | Twin 编译产物 JSON Schema（编译自检契约） |
| `all` | （动态索引） | 列出上述全部 18 个文档 topic 的路径、存在性与字节数 |
