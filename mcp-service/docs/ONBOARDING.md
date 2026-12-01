# PSIL semantic-viewer 项目适配引导（Agent 操作手册）

> 本文件由 MCP 工具 `get_guidance({topic:'onboarding'})` 返回给调用方。
> 目标：把一个尚未适配的目标项目，变成“协议声明 + 注释绑定 + 单文件 Bundle + 可查询孪生图景”。

## 0. 总流程（必须按顺序推进）

```text
inspect_project → 阅读引导与协议 → 识别对外功能入口 → 设计 Feature/Scenario/Stage/Outcome
→ 建立接口骨架（可选但推荐） → 添加 @psil.stage / @psil.module 注释
→ scaffold_bundle → 编辑 protocol → compile_bundle → 读诊断迭代
→ mount_bundle → query_bundle 验收 → unmount_bundle
```

适配完成的标准不是“能编译”，而是**一个只读 Bundle 的 agent 能还原项目全景**：先 `brief`，能答出项目是什么、有哪些功能、
未建模区域在哪、方法按什么条件分支、数据类型有哪些状态；见第 11 节。

关键原则：

1. **不编造功能。** 协议中的 Feature / Scenario 必须来自真实可观察入口或真实代码路径。
2. **不伪造证据。** 没有测试或 Trace 就不填 `testCase` / `traceId`；缺口由 `PATH_DIVERGENCE` 如实报告。
3. **单文件交付。** 目标项目只新增 `project.bundle.json`，编译配置也内联其中。
4. **显式生命周期。** 挂载的 Bundle 不会自动卸载，结束前必须调用 `unmount_bundle`。

## 1. 第一步：只读分析目标项目

调用：

```json
{ "tool": "inspect_project", "arguments": { "projectDir": "<目标项目绝对路径>" } }
```

它会返回：文件统计、入口候选、tsconfig 候选、已有 Bundle/协议文件、`@psil` 注释计数，以及本引导文档。

然后按需获取规范全文：

```json
{ "tool": "get_guidance", "arguments": { "topic": "protocol" } }
{ "tool": "get_guidance", "arguments": { "topic": "stage-annotations" } }
{ "tool": "get_guidance", "arguments": { "topic": "runtime-modules" } }
{ "tool": "get_guidance", "arguments": { "topic": "diagnostics" } }
```

## 2. 第二步：识别对外可观察的功能入口

按以下顺序寻找，每个入口都要能回答“谁、通过什么通道、在什么条件下触发”：

1. **命令行**：`package.json` 的 `bin` / `scripts`；`src/index.*`、`src/main.*`、`src/cli.*`、`src/entrypoints/*`；子命令注册表。
2. **HTTP / RPC**：路由与 handler 注册（`app.get/post`、`router`、`tools/list`、`tools/call`）。
3. **消息 / 事件**：事件订阅、cron、hook、webhook、队列消费者。
4. **UI**：按钮 / 菜单 / 快捷键 handler。
5. **失败入口**：由某个 Stage 的失败条件触发的补偿 / 拒绝路径。

把结果整理成候选清单：`名称 | actor | channel | trigger 字面量 | 实现文件:符号`。

## 3. 第三步：设计 Feature / Scenario / Stage / Outcome

### Feature（功能）

一个对外可观察的能力，例如“启动 CLI”“运行对话”“分发工具”“管理记忆”。
ID 格式：`feature:<域>/<功能名>`，例如 `feature:claude-code/start-cli`。

每个 Feature 必须声明：`actors`、`channels`、`input`（契约 ID）、`scenarios`、`outcomes`。
**同时写 `explain`（这个功能是什么、为什么存在）与 `requirements[]`（承担的需求）**：没有它们，只读 Bundle 的 agent 无法回答需求类问题。
项目级写 `project.purpose`（一句话目的）、`architecture[]`（分层与目录）、`glossary[]`、`nonGoals[]`。

### Scenario（场景）

一个可独立触发与结束的路径，例如“版本快路径”“支付超时”“权限被拒绝”。
ID 格式：`scenario:<域>/<功能名>/<场景名>`。

必须声明：

- `trigger`：至少 `type`（cli/http/message/cron/ui/failure/file）。**强烈建议写 `trigger.entry: {file, symbol}`**，
  编译器会用它做显式入口发现，避免仅靠字面量搜索误匹配。
- `context`：触发时的环境条件。
- `input`：契约 ID。
- `stages`：Stage 数组，用 `after` 串成主链；失败分支可用 `failures[].mapsTo`。
- `outcome`：最终 Outcome ID。

### Stage（阶段）

业务步骤，不是任意函数调用。ID 格式：`stage:<域>/<功能>/<场景>/<步骤>`。

推荐填写：`name`、`after`、`inputs`、`outputs`、`reads`、`writes`、`effects`、
`failures`、`stateTransition`、`binding` 所需注释。边界越完整，`boundaryLevel` 越高，
后续核对越有意义（见 `artifact` 的诚实边界）。

### Outcome（结果）

对外可观察结果，例如“已输出版本”“订单被拒绝”“支付待重试”。
`kind` 建议：`success | rejected | failed | timed-out | partial | deferred`。
填 `externalOutput` 描述形状。

## 4. 第四步：建立接口骨架（推荐）

如果目标项目是 TypeScript，建议为每个契约写 interface，并把 Stage 绑定到真实符号：

```ts
export interface ArgsV1 { argv: string[]; env?: Record<string, string>; cwd: string; }
export interface VersionOutputV1 { version: string; }
```

骨架是“签名与边界的投影”，不是重新实现业务逻辑。
目标语言不是 TS 时，把接口写进协议 `contracts` 的 `schema` 字段（JSON Schema 子集），
再通过适配器对接真实实现；测试案例不由工具自动生成，写法见 `get_guidance({topic:'testing'})`；骨架同时服务于审计、Agent 核对与测试案例链接（`testRef`）。

## 5. 第五步：添加注释并绑定真实符号

在真实源码函数 / 方法紧邻的 JSDoc 中添加：

```ts
/**
 * @psil.stage stage:demo/order/submit/authorize
 * @psil.scenario scenario:demo/order/submit/success
 * @psil.implements feature:demo/payment
 * @psil.symbol authorizePayment
 * @psil.input contract:demo/PaymentRequest@1
 * @psil.output contract:demo/PaymentAuthorization@1
 * @psil.reads resource:db/orders
 * @psil.effect external-call resource:payment-provider
 * @psil.failure PaymentDeclined -> outcome:demo/order/payment-declined
 * @psil.explain 用订单 ID 作为幂等键请求外部支付。
 */
export async function authorizePayment(order, payments) { ... }
```

跨功能复用的执行单元用 `@psil.module`：

```ts
/**
 * @psil.module runtime:demo/ToolExecutor
 * @psil.symbol runToolUse
 * @psil.when tool_use block received and permission granted
 * @psil.from QueryEngineLoop
 * @psil.contract contract:demo/ToolUse@1
 * @psil.to channel:stdio
 * @psil.consumer feature:demo/dispatch-tool
 * @psil.state resource:tools/Registry read
 */
```

注意：`@psil.symbol` 必须是 AST 能解析到的真实符号名；`file` 相对目标项目根目录。
详细语法见 `get_guidance({topic:'annotations'})`。

## 6. 第六步：生成 Bundle 并编辑协议

调用 `scaffold_bundle` 或 `sync_project_bundle` 在目标目录生成 `project.bundle.json`：

```json
{ "tool": "sync_project_bundle", "arguments": { "projectDir": "<目标项目绝对路径>" } }
```

未适配时它会返回 `status:'needs-adaptation'`、`bundlePath` 与本引导文档。
然后编辑 Bundle 的 `protocol` 字段，填入第 3 步设计的 Feature / Scenario / Stage / Outcome / Contract / RuntimeModule。

## 7. 第七步：编译并读诊断迭代

```json
{ "tool": "compile_bundle", "arguments": { "bundlePath": "<bundle 绝对路径>" } }
```

按诊断修正：

| 诊断 | 含义 | 修复方向 |
|---|---|---|
| `BINDING_MISSING` | Stage 没有解析到实现符号 | 补 `@psil.symbol` 或 `annotationIndex`，检查 file 相对路径 |
| `PATH_DIVERGENCE` | 声明路径与静态切片不一致 | 检查 `trigger.entry`、Stage `after` 链、注释是否覆盖真实调用 |
| `RUNTIME_MODULE_UNRESOLVED` | 模块符号不存在 | 修正 `runtimeModules[].symbols` 的 file + symbol |
| `RUNTIME_INPUT_UNRESOLVED` | 引用了未声明契约 | 在 `protocol.contracts` 补契约 ID |
| `CONTRACT_UNDECLARED` | Stage/Feature 引用了未声明契约 | 同上；不要只写字符串字面量 |

每次修正后重新编译，直到没有 `severity:'error'` 的诊断。warning 可保留，但必须理解原因。

## 8. 第八步：挂载查询验收

```json
{ "tool": "mount_bundle", "arguments": { "bundlePath": "<bundle 绝对路径>" } }
{ "tool": "query_bundle", "arguments": { "operation": "overview" } }
{ "tool": "query_bundle", "arguments": { "operation": "features" } }
{ "tool": "query_bundle", "arguments": { "operation": "scenario", "args": { "id": "scenario:..." } } }
{ "tool": "query_bundle", "arguments": { "operation": "runtime_modules" } }
{ "tool": "unmount_bundle", "arguments": {} }
```

验收问题：每个 Feature 是否有入口、每条 Scenario 是否有 Stage 链与 Outcome、
每个 RuntimeModule 是否能回答“谁在什么条件下调用、输入来自哪里、输出去哪里、与什么状态联动”。

## 9. 微观一致性核对与测试案例

编译只读声明，不执行测试，也不自动生成测试逻辑。核对分两层。

**静态核对**：孪生结构使每个方法在微观维度可审计，围绕“实现是否与接口及注释对得上”：

1. `bindings[].status / guarantee / source` 与源码注释逐条核对；
2. `contracts` 字段与函数签名核对；
3. Stage 的 reads/writes/effects/stateTransition/failures 与真实调用核对；
4. `runtimeModules` 的 callers/callees/inputSources/outputConsumers/stateLinks 与 AST 事实核对；
5. `paths` 五层对照中的偏差逐条确认为“未声明缺口”还是“真实缺陷”；
6. `integrity` hash 确认核对的是同一版本产物。

结论只写 `declared-only / static-sliced`，没有 Trace 不写 `tested / runtime`。

**测试案例**（接口骨架模式）：`testing/scripts/scaffold.mjs` 只产出带 TODO 的草稿，断言与调用方式由人或 Agent 按接口契约编写，
放在目标项目 `psil-tests/`，接口用 `testRef` 链接；`verify_bundle` 执行案例并写 `testReport`，`compile_bundle` 只消费报告。
案例全部通过的接口才升级为 `verified-by-test`；未链接或失败的保持 `declared-interface`。完整步骤见 `get_guidance({topic:'testing'})`。

## 10. 深粒度：从 Stage 下钻到方法内部

Stage 是业务步骤，不是方法清单。完成第一轮功能地图后，再按下面的规则补“实现细节层”：

1. **只声明业务上可区分的分支。** 方法里可能有十几个 `if`，但只有会改变外部结果或后续步骤的条件值得写 `@psil.branch`：

   ```ts
   /**
    * @psil.stage stage:demo/order/submit/authorize
    * @psil.branch payment.declined -> outcome:demo/order/payment-declined
    * @psil.branch payment.timedOut -> outcome:demo/order/payment-pending
    */
   ```

   `condition` 尽量直接写代码表达式（与 AST 抽取的 `Decision.condition` 对齐）；`mapsTo` 写 Outcome / Stage / Contract。

2. **不要为每个分支新建 Stage。** 当分支只是同一业务步骤的内部判定时，保留一个 Stage，用 `@psil.branch` 表达语义；当分支会走完一整套不同的业务步骤时，才拆成不同 Scenario / Stage。

3. **类型用途写在声明处，不写进协议。** 编译器从 `interface / type / class / enum` 的 JSDoc 抽取 `doc`，并抽取字段、方法签名、`extends / implements`、使用点。给重要类型补一句中文说明即可：

   ```ts
   /** 配置文件中单个模组的声明项：use 指定内置模组或自定义定义。 */
   export interface ModuleConfigEntry { ... }
   ```

4. **用 MCP 下钻核对：**

   ```text
   query_bundle { operation: "granularity" }
   query_bundle { operation: "flow", args: { id: "<stage-id>" } }
   query_bundle { operation: "symbol", args: { id: "<symbol-id>" } }
   query_bundle { operation: "branches", args: { symbol: "<symbol-id>" } }
   query_bundle { operation: "types", args: { q: "Module" } }
   query_bundle { operation: "type", args: { id: "<type-id>" } }
   ```

   `flow` 返回方法内的 Decision 树（条件、then/else/case/loop/catch、调用、return/throw、类型）；`symbol` 返回某个符号的上下游调用、分支、类型和所属 Stage / Feature。

5. **看三个信号：**
   - `coverage.branchCoverage`：有静态分支的已绑定 Stage 占比。偏低说明 Stage 绑到了薄函数，或该项目确实没有业务分支。
   - `coverage.typeLinkCoverage`：绑定的方法签名能解析到产物内类型声明的占比。偏低说明类型声明不在 `trackedGlobs` 内，或函数签名缺失类型。
   - 单个 Stage 的 `implementation.decisionCount`：过高（例如 >20）通常意味着 Stage 粒度过粗，应考虑按业务结果拆 Scenario，或只对关键分支写 `@psil.branch`。

6. **`BRANCH_DECLARED_ONLY` 不是错误。** 它表示声明了业务分支，但静态代码没有匹配到同名条件。先确认条件文本是否与源码一致；若分支由外部框架 / 动态调度决定，保留 warning 并在 `@psil.explain` 说明，不要伪造 “已验证”。

## 11. 行为声明与全景验收（骨架模式，必读）

骨架模式不读源码，**接口注释是唯一真相源**。要让 Bundle 还原“方法事实上实现了什么逻辑”，对每个已绑定方法回答三问（详见 `get_guidance({topic:'behavior'})`）：

1. 它在链路上选择了哪些**行为不同的分支**？→ 接口 `branches[]`（各臂写 `calls / exits / mapsTo`）；
2. 哪些条件**判别了已声明数据类型的哪个状态**？→ `discriminants[]`；数据类型写成 Contract，并用 `states` 声明状态域与含义；
3. 分支里**改写了哪些已声明类型的状态**？→ `arms[].writes[]`。

判据看**行为**不看体量：各臂行为相同的判断、纯守卫、纯日志不声明。一个函数再长，只有一条直线就不用写。

撰写流程（`draft` 负责机械精度自动打草稿，`--verify-source` 负责定稿后自动校对，详见 `get_guidance({topic:'draft'})`）：

```text
draft_interfaces（冷启动打草稿：自动抽取行号/签名/行为不同分支/状态写入 + candidates 查找遗漏方法）
→ 审阅并补业务语义（states.meaning / mapsTo / explain；--apply 绝不覆盖已有手写内容）→ 合入 protocol
→ compile_bundle(verifySource=true)（迭代或重构后校准防漂移：全通过接口升级为 verified-source）
```

**何时不用**：日常只读了解项目、只跑测试、或目标代码为 Python/Go 等非 TS/JS 语言时，走常规 `compile_bundle` 即可，无需开启 AST 起草与核对。

`inspect_project` 在已适配项目上返回 `toDeclare` 待声明清单（缺 explain 的 Feature、无分支声明的接口、未映射目录）。
**盲区必须显式处理**：未映射的目录要么建模，要么写进 `project.territory[]`（`out-of-scope` / `planned` + 说明），
否则只读 Bundle 的 agent 会把“图景里没有”误判为“项目里没有”。

全景验收（挂载后依次检查）：

```text
query_bundle { operation: "brief" }          # 项目目的 / 功能目录 / 模块 / 数据模型 / 盲区 / 叙事缺口
query_bundle { operation: "coverage_map" }   # 按目录的建模覆盖与未映射文件
query_bundle { operation: "locate", args: { q: "<关键词>" } }   # 关键词 → 功能 / 阶段 / 类型状态 / 分支
query_bundle { operation: "type", args: { id: "<数据类型>" } }  # 状态值被谁判别 / 写入，哪些状态无人处理
```

`brief.narrativeGaps` 与 `coverage.narrativeCoverage / typeStateCoverage / territory` 为空缺时，说明声明还不足以支撑全景理解。
