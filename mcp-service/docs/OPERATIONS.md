# PSIL MCP 服务使用说明

> 由 `get_guidance({topic:'operations'})` 返回。服务为 stdio JSON-RPC（MCP 协议），零外部依赖。

## 1. 配置

项目根目录提供 `.mcp.json`，可直接复制到 MCP 客户端配置中。典型内容：

```json
{
  "mcpServers": {
    "psil-semantic-viewer": {
      "command": "node",
      "args": ["<绝对路径>/dist/mcp-service/src/server.mjs", "--stdio"]
    }
  }
}
```

源码调试时把路径改成 `<项目根>/mcp-service/src/server.mjs`。
Windows 路径可用正斜杠；不要用反斜杠结尾。

## 2. 工具分组

### 项目适配（生成 / 更新 Bundle）

| 工具 | 作用 |
|---|---|
| `inspect_project` | 只读分析项目目录，返回结构摘要与引导文档 |
| `get_guidance` | 按 topic 返回协议规范 / 引导文档全文 |
| `scaffold_bundle` | 在目标目录生成 project.bundle.json 骨架 |
| `compile_bundle` | 编译 Bundle 并把 Twin 写回同一文件；代码改动后需防漂移校对时传 `verifySource: true`（一致接口升级 `verified-source`，日常或非 TS/JS 不开启） |
| `draft_interfaces` | 为 TS/JS 骨架“打机械草稿”：提取行号、分支、判别式、状态写入与全仓候选方法（适用冷启动与查漏补缺，不替代业务语义；`apply: true` 非破坏性合入） |
| `sync_project_bundle` | 主入口：生成或更新，返回 bundlePath |

### 测试验证（执行测试案例，见 `get_guidance({topic:'testing'})`）

| 工具 | 作用 |
|---|---|
| `verify_bundle` | 只执行目标项目 `psil-tests/` 案例，把 `testReport` 写回 Bundle，不编译 |
| `full_bundle` | 先 `verify_bundle` 再 `compile_bundle`；失败用例不阻断编译，通过的接口升级为 `verified-by-test` |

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

`overview`（全景计数与覆盖率）、`brief`（**一次调用的项目全景**）、`coverage_map`（按目录的建模覆盖）、`locate`（反查）、`granularity`（深粒度覆盖率 / 热点 / 缺口）、`features`、`feature`、`scenarios`、`scenario`、`stages`、`stage`、
`flow`（Stage 方法内分支/调用/出口）、`symbol`、`branches`、`types`、`type`、
`interfaces`（接口骨架列表）、`interface`（单个接口详情）、
`outcomes`、`outcome`、`runtime_modules`、`runtime_module`、`trace_module`、
`module_contract`、`contracts`、`contract`、`diagnostics`、`paths`、`evidence`、
`slice`、`search`、`raw`、`sessions`。

约定：

- 需要具体对象时用 `args.id` 传完整 ID；`flow` 也可用 `args.stageId`，`symbol` / `branches` 用 `args.symbol`，`type` 用 `args.typeId`；
- `interfaces` 返回接口骨架（`protocol.interfaces` 的投影）：`id` / `name` / `kind` / `language` / `explain` / `input` / `output` / `reads` / `writes` / `effects` / `failures` / `stages` / `modules` / `links`（`文件#符号`）/ `callsTo` / `testRef`，
  以及 `test`（来自 Bundle 的 `testReport`）与 `guarantee`（来自绑定）；顶层带 `mode`、`total`、`testSummary`。
  支持 `args.q`（匹配 id / name / explain / links / stages）、`args.limit`（默认 100，上限 500）、`args.offset`；有后续页时返回 `nextOffset`。
  空字段会被省略。非骨架模式（`protocol.interfaces` 为空，即 AST 模式）返回 `total: 0` 与说明，不报错；
- `interface` 用 `args.id` 取单个接口（可省略 `if:` 前缀），返回完整声明、`inputContract` / `outputContract`、`calledBy`、`bindings`、`testResult`；未命中返回 `found: false` 与提示；
- `testReport` 的完整结果只在 ProjectBundle 文件里；挂载纯 Twin 文件时只有汇总，`test` 字段为空；
- `diagnostics` 支持 `args.severity` 与 `args.limit`；返回 `groups`（按 code+layer 分组计数，先看分组再看明细）与 `rows`；
- `brief`：项目目的 / 架构 / 术语 → Feature 目录（explain、requirements、actors/channels、场景→结果、关键文件、模块）→ 运行时模块地图 → 数据模型（含状态域）→
  方法内分支深度 → **盲区**（未建模目录与声明）→ 叙事缺口 → 新鲜度 → 测试状态 → 诊断分组。读完它应能回答“项目是什么 / 能做什么 / 哪里没覆盖”；
- `coverage_map`：`twin.coverage.territory` 明细，`args.q` 按目录过滤；只有编译时项目根可访问才有数据，否则 `available:false`；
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
- **编译很慢**：真实大项目 AST 解析约 19 秒，Twin 构造约 10 秒，属正常范围。
- **中文路径**：使用绝对路径；服务内部用 path.resolve，支持正斜杠。
