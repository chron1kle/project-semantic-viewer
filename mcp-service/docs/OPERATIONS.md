# PSIL MCP 服务使用说明

> 由 `get_guidance({topic:'operations'})` 返回。服务为 stdio JSON-RPC（MCP 协议），零外部依赖，需要 **Node.js `>= 20.11`**。

## 1. 配置

运行 `dist/mcp-service/src/server.mjs` 前，需先在仓库根目录执行 `npm run build`（或使用已预构建的 Release 发布包）。仓库 `mcp-service/.mcp.json` 提供配置模板，可直接复制到 MCP 客户端配置中（将 `<PSIL_ROOT>` 替换为仓库根目录或解压目录的绝对路径）：

```json
{
  "mcpServers": {
    "psil-semantic-viewer": {
      "command": "node",
      "args": ["<PSIL_ROOT>/dist/mcp-service/src/server.mjs", "--stdio"]
    }
  }
}
```

源码调试时把路径改成 `<PSIL_ROOT>/mcp-service/src/server.mjs`。
Windows 路径可用正斜杠 `/`；不要用反斜杠结尾。

> **主服务 vs 遗留服务**：本文档描述的主服务 `mcp-service` 提供 **14 个工具**（覆盖适配、起草、编译、测试验证、导出与挂载查询）。编译器自带的 `psil mcp <twin.json>` 为遗留只读服务，仅提供 **23 个**单文件查询工具，不支持适配、编译、门禁与导出。

## 2. 工具分组（共 14 个）

### 项目适配（生成 / 更新 Bundle）

| 工具 | 作用 |
|---|---|
| `inspect_project` | 只读分析项目目录，返回结构摘要与引导文档 |
| `get_guidance` | 按 topic 返回全局 Skill（首次使用优先传 `topic: "skill"`）及协议规范 / 引导文档全文 |
| `scaffold_bundle` | 在目标目录生成 project.bundle.json 骨架 |
| `compile_bundle` | 编译 Bundle 并把 Twin 写回同一文件，返回 `releaseGate`、`bundleHierarchy` 与诊断摘要。支持参数：`verifySource`（代码改动后防漂移校对，一致接口升级 `verified-source`，日常或非 TS/JS 不开启）、`strict`（开启严格发布门禁，阻断项升格为 `error`）、`dryRun`（不写回 Bundle，但仍会在目标目录短时写删临时 tsconfig/protocol）、`now`（可选 `YYYY-MM-DD`，覆盖安全风险过期判定的 UTC 基准日） |
| `draft_interfaces` | 为 TS/JS 骨架“打机械草稿”：提取行号、分支、判别式、状态写入与全仓候选方法（即使 `apply: false` 也会短时写删临时 tsconfig；适用冷启动与查漏补缺，不替代业务语义；`apply: true` 非破坏性合入） |
| `sync_project_bundle` | 主入口：生成或更新，返回 bundlePath |

### 测试验证（执行测试案例，见 `get_guidance({topic:'testing'})`）

| 工具 | 作用 |
|---|---|
| `verify_bundle` | 执行目标项目 `psil-tests/` 案例，把 `testReport` 写回 Bundle。支持参数：`strict`（追加严格发布门禁评估，此时默认开启 `verifySource` 并会触发临时 tsconfig/protocol 写删）、`verifySource`（在 `strict` 评估时控制是否核对源码）、`dryRun`（不写回 Bundle / `testReport`）、`now`（可选 `YYYY-MM-DD`，过期判定基准日） |
| `full_bundle` | 先 `verify_bundle` 再 `compile_bundle`；失败用例不阻断常规编译，通过的接口升级为 `verified-by-test`。支持参数：`verifySource`（默认 `false`，如需保留 `sourceCheck` 与 `verified-source` 需显式传 `true`）、`strict`（严格发布门禁）、`dryRun`（不写回 Bundle，但编译阶段仍短时写删临时 tsconfig/protocol）、`now`（可选 `YYYY-MM-DD`） |

### 可视化导出（Draw.io / Mermaid，只读不改 Bundle）

| 工具 | 作用 |
|---|---|
| `export_drawio` | 导出无字符上限的双标签页 Draw.io（`.drawio`）架构与分支流程图（支持 `mode`、`depth`、`detail`、`layout`、`edgeFilter: 'all' \| 'runtime' \| 'contracts'`、`outPath`）；L2 运行时调用与 DI 接线用粗实线主色突出，L0 静态契约依赖降级为浅色细虚线，同层子包按运行时流向自动排序 |
| `export_mermaid` | 导出 Mermaid（`.md` / `.mmd`）骨架流程图与核心数据结构附表（同样支持 `edgeFilter` 等参数；适用于单包或 `overview` 概览） |

### 运行时查询（挂载 / 查询 / 卸载）

| 工具 | 作用 |
|---|---|
| `mount_bundle` | 加载 Bundle 到运行时会话，返回 overview |
| `query_bundle` | 按 operation 查询孪生图景，输出受预算限制 |
| `unmount_bundle` | 显式解除挂载（单个会话或 all=true） |
| `list_sessions` | 列出仍在运行时中的会话 |

## 3. 生命周期（重要）

`mount_bundle` 会把文件常驻运行时，**不会自动卸载**。
调用方不再使用时必须主动调用：

```json
{ "tool": "unmount_bundle", "arguments": { "sessionId": "default" } }
{ "tool": "unmount_bundle", "arguments": { "all": true } }
```

这条要求已经写进 `mount_bundle` / `unmount_bundle` 的 schema description，
MCP 客户端在工具列表中即可看到。`list_sessions` 用于确认哪些会话仍占用运行时。

同一 `sessionId` 重复挂载会替换旧会话；不同 `sessionId` 可同时挂载多个 Bundle。
`query_bundle` 未指定 `sessionId` 时使用 `default`。

## 4. query_bundle 的 operation

`overview`（全景计数与覆盖率）、`brief`（**一次调用的项目全景**）、`hierarchy`（父+子 Bundle 协调树与边界状态）、`coverage_map`（按目录/文件/子包的建模覆盖与深度评分）、`trace_flow`（**跨包 L0 契约定义 → L2 实现方 → L2 消费/调用方链路追踪**）、`locate`（反查）、`granularity`（深粒度覆盖率 / 热点 / 缺口）、`features`、`feature`、`scenarios`、`scenario`、`stages`、`stage`、
`flow`（Stage 方法内分支/调用/出口）、`symbol`、`branches`、`types`、`type`、
`interfaces`（接口骨架列表）、`interface`（单个接口详情）、
`outcomes`、`outcome`、`runtime_modules`、`runtime_module`、`trace_module`、
`module_contract`、`contracts`、`contract`、`diagnostics`、`paths`、`evidence`、
`slice`、`search`、`mermaid`（内联 Mermaid 预览）、`raw`、`sessions`。

约定：

- 需要具体对象时用 `args.id` 传完整 ID；`flow` 也可用 `args.stageId`，`symbol` / `branches` 用 `args.symbol`，`type` 用 `args.typeId`；
- `interfaces` 返回接口骨架（`protocol.interfaces` 的投影）：除 `id` / `name` / `kind` / `language` / `signature` / `explain` / `input` / `output` / `reads` / `writes` / `effects` / `failures` / `stages` / `modules` / `links`（`文件#符号`）/ `callsTo` / `testRef` / `test` / `guarantee` 外，每行固定带建模深度计数 `linkCount`、`branchCount`、`callCount`、`failureCount`，一眼即可识别 `branchCount: 0` 的浅层外壳接口。支持 `args.q`、`args.limit`（默认 100，上限 500）、`args.offset`；
- `interface` 用 `args.id` 取单个接口（可省略 `if:` 前缀），返回完整声明、`inputContract` / `outputContract`、`calledBy`、`bindings`、`testResult`；未命中返回 `found: false` 与提示；
- `runtime_modules` / `runtime_module` / `trace_module` 额外返回 `explain`、`provides`（对外提供的能力/分面/契约）、`requires`（依赖注入需求）与关联内部 `branches` 摘要；
- `trace_flow` 在多包协调器或子包会话下，支持 `args.contract`、`args.capability`、`args.fromBundle`、`args.toBundle`、`args.q` 过滤，一次返回 `contractFlows`（`definedByL0` → `implementedByL2` → `consumedBy` → `participatingInterfaces`）、`capabilityFlows`（`providers` ↔ `requesters`）与跨包 `runtimeEdges`；
- `testReport` 的完整结果只在 ProjectBundle 文件里；挂载纯 Twin 文件时只有汇总，`test` 字段为空；
- `diagnostics` 支持 `args.severity`、`args.code`（如 `SHALLOW_SKELETON_INTERFACE` / `CLASS_LEVEL_LINK`）、`args.layer`（如 `staticSliced`）、`args.feature` 与 `args.limit`；返回 `groups`（按 code+layer 分组计数，先看分组再看明细）与 `rows`；
- `brief`：项目目的 / 架构 / 术语 → 层级协调摘要 `hierarchy` → Feature 目录 → 运行时模块地图 → 数据模型（含状态域）→ 方法内分支深度 → **盲区**（未建模目录与声明）→ 叙事缺口 → 新鲜度 → 测试状态 → 诊断分组；
- `coverage_map`：`twin.coverage.territory` 明细，支持 `args.q` / `args.dir` 过滤；除文件与目录覆盖率外，还在 `summary.modelingDepth`、`byDir`、`byFile`、`subBundles` 上输出建模深度（`interfaceCount`、`branchCount`、`callCount`、`classLevelLinks`、`depthScore: 'deep' | 'shallow' | 'unmodeled'`），防止“1 类 1 接口”浅外壳虚报 100% 覆盖；
- `locate`：`args.file`（源码文件，子串匹配）→ 所属 Stage / 接口 / 模块 / 分支，未映射则明说没有信息并给出邻近目录；
  `args.symbol` → Stage / 模块 / 分支条件 / 类型；`args.q` → 跨 Feature / 场景 / Stage / 接口 / 模块 / 类型状态 / 分支条件的关键词排序命中（含 explain 与状态值），
  无命中时提示可能落在未建模目录或未映射文件（**无命中不等于项目没有该能力**）；
- `branches` 额外支持 `args.type`（数据类型）与 `args.value`（状态值），回答“哪些分支判别了 Payment 的 declined”；
- `type` 返回类型成员与 `stateUsage`：每个状态值被哪些分支判别 / 写入，以及无人引用的状态；`flow` 对 Stage 查询只返回属于该 Stage 的分支；
- `search` 用 `args.q` 跨功能 / 场景 / 阶段 / 模块 / 契约 / 符号 / 类型 / 条件搜索；
- `types` 支持 `args.q` 过滤；`type` 支持完整 ID 或类型名；
- `raw` 用 `args.tool` 直接调用编译器原有查询工具；
- `budget` 默认 20000 字符，上限 200000；超限返回 `truncated:true` 与预览，提示收窄查询。

### 4.1 只读上手：已有 Bundle 时如何快速了解项目

不读源码、不跑编译与测试，只用查询即可回答“项目有哪些功能与接口、质量与测试状况如何”：

```text
mount_bundle → brief（先读它：全景 + 盲区 + 缺口）→ （按需）feature / scenario / stage / contract / runtime_modules
→ locate（关键词 / 文件 / 符号反查）→ flow / branches / type（方法内分支与数据类型状态）
→ interfaces（接口骨架，q / limit / offset 收窄）→（按需）interface
→ diagnostics（先看 groups）→ paths（声明与静态切片的偏差）
→ unmount_bundle
```

### 4.2 判断 Bundle 是否过期

`overview.build` 里与新鲜度相关的字段：

| 字段 | 含义 |
|---|---|
| `generatedAt` | 编译时间 |
| `mode` | `skeleton`（接口骨架）或 AST |
| `sourceRevision` | AST 模式：`protocol.project.sourceRevision`，缺省取编译时 `git rev-parse HEAD`（`git:<sha>`），非 Git 目录为 `working-tree`；**骨架模式：`protocol.project.sourceRevision`，缺省固定为 `working-tree`，不会自动取 Git 提交** |

因此骨架模式下 `sourceRevision` 通常无法直接比对 Git；可用 `generatedAt` 之后 `interfaces[].links[].file` 指向的文件是否有提交来粗判。
代码迭代或重构后，精确核对链接、分支与数据类型状态是否仍与源码一致，需显式运行 `compile_bundle(verifySource=true)` 或 `psil compile <bundle> --verify-source`（日常只读或非 TS/JS 骨架不用开启；完整场景分工见 `get_guidance({topic:'draft'})`）。

## 5. 典型调用序列

```json
{"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"demo","version":"1"}},"id":1,"jsonrpc":"2.0"}
{"method":"tools/list","id":2,"jsonrpc":"2.0"}
{"method":"tools/call","params":{"name":"mount_bundle","arguments":{"bundlePath":"<bundle 绝对路径>"}},"id":3,"jsonrpc":"2.0"}
{"method":"tools/call","params":{"name":"query_bundle","arguments":{"operation":"overview"}},"id":4,"jsonrpc":"2.0"}
{"method":"tools/call","params":{"name":"query_bundle","arguments":{"operation":"runtime_modules"}},"id":5,"jsonrpc":"2.0"}
{"method":"tools/call","params":{"name":"unmount_bundle","arguments":{"all":true}},"id":6,"jsonrpc":"2.0"}
```

## 6. 常见问题

- **工具调用报错 “未挂载的会话”**：先 `mount_bundle`，或传对 `sessionId`。
- **输出被截断**：用更具体的 operation / id，或增大 `budget`。
- **编译返回 needs-protocol**：`protocol.features` 为空，先按 `ONBOARDING.md` 填写协议。
- **Node 版本过低或 `dist/` 过期**：需 `Node.js >= 20.11`；更新源码后请在仓库根目录重新执行 `npm run build` 并重启 MCP 客户端。
- **`dryRun: true` 行为说明**：`dryRun: true` 保证不写回 Bundle 与 `testReport`；但 `compile_bundle` / `verify_bundle(strict=true)` / `full_bundle` 仍会在目标目录短暂创建并删除临时 `.psil-bundle-*` 文件，请勿在并发写同目录时运行。
- **编译很慢**：大型仓库 AST 解析与 Twin 构造可能耗费数十秒，属正常范围。
- **中文路径**：使用绝对路径；服务内部用 path.resolve，支持正斜杠 `/`。
