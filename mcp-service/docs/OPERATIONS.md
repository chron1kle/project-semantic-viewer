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
| `compile_bundle` | 编译 Bundle 并把 Twin 写回同一文件 |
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

`overview`（全景）、`granularity`（深粒度覆盖率 / 热点 / 缺口）、`features`、`feature`、`scenarios`、`scenario`、`stages`、`stage`、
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
- `diagnostics` 支持 `args.severity` 与 `args.limit`；
- `search` 用 `args.q` 跨功能 / 场景 / 阶段 / 模块 / 契约 / 符号 / 类型 / 条件搜索；
- `types` 支持 `args.q` 过滤；`type` 支持完整 ID 或类型名；
- `raw` 用 `args.tool` 直接调用编译器原有查询工具；
- `budget` 默认 20000 字符，上限 200000；超限返回 `truncated:true` 与预览，提示收窄查询。

### 4.1 只读上手：已有 Bundle 时如何快速了解项目

不读源码、不跑编译与测试，只用查询即可回答“项目有哪些功能与接口、质量与测试状况如何”：

```text
mount_bundle → overview（数量、coverage、diagnostics 分布、build）
→ features →（按需）scenario / stage / contract / runtime_modules
→ interfaces（接口骨架，q / limit / offset 收窄）→（按需）interface
→ diagnostics（severity=error/warning）→ paths（声明与静态切片的偏差）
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
精确核对链接是否仍与源码一致，需显式运行 `psil compile <bundle> --verify-source`。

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
