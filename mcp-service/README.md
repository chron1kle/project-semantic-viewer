# PSIL MCP Service

MCP 服务：把 semantic-viewer 的编译能力与孪生图景查询暴露给 Agent / IDE 客户端。
零外部依赖，stdio JSON-RPC，协议版本 `2024-11-05`，要求 **Node.js `>= 20.11`**。

> **与遗留 `psil mcp` 的区别**：本包提供主 MCP 服务（**14 个工具**，涵盖项目适配、起草、编译、严格门禁、测试执行、Draw.io/Mermaid 导出与挂载查询）；编译器 CLI 保留的 `psil mcp <twin.json>` 为遗留只读服务（**23 个工具**），仅支持查询单个静态 Twin/Bundle 文件。

## 1. 能力（共 14 个工具，分四组）

| 分组 | 工具 | 说明 |
|---|---|---|
| 项目适配 | `inspect_project` | 只读分析目标项目，返回入口候选与引导文档 |
| 项目适配 | `get_guidance` | 返回全局工作流 Skill（`topic="skill"`）及协议规范 / 引导文档全文 |
| 项目适配 | `scaffold_bundle` | 生成 `project.bundle.json` 骨架 |
| 项目适配 | `draft_interfaces` | 用 AST 起草接口的行号 / 分支 / 类型状态判别式建议稿，`apply=true` 时非破坏性合入 Bundle |
| 项目适配 | `compile_bundle` | 编译并把 Twin 写回同一个 Bundle；父 / 子 Bundle 均支持，返回 `bundleHierarchy` 与 `releaseGate` 摘要（支持 `verifySource` / `strict` / `dryRun` / `now`） |
| 项目适配 | `sync_project_bundle` | 主入口：生成或更新，最终返回 bundlePath |
| 测试验证 | `verify_bundle` | 执行目标项目 `psil-tests/` 案例，把 `testReport` 写回 Bundle（支持 `strict` / `verifySource` / `dryRun` / `now`；`strict=true` 时默认核对源码并返回 `releaseGate`） |
| 测试验证 | `full_bundle` | 先 `verify_bundle` 再 `compile_bundle`，通过的接口升级为 `verified-by-test`（支持 `strict` / `verifySource` / `dryRun` / `now`；注意 `verifySource` 默认 `false`） |
| 可视化导出 | `export_drawio` | 导出无字符上限的双标签页 Draw.io（`.drawio`）架构与业务分支图（支持 `mode` / `depth` / `detail` / `layout` / `edgeFilter` / `outPath`） |
| 可视化导出 | `export_mermaid` | 导出 Mermaid（`.md` / `.mmd`）骨架图与核心数据结构附表（支持 `edgeFilter` / `outPath`） |
| 运行时 | `mount_bundle` | 加载 Bundle 到运行时会话 |
| 运行时 | `query_bundle` | brief（一次调用的项目全景，含 hierarchy 摘要）/ overview / hierarchy（父子 Bundle 层级、边界与同级发现）/ coverage_map（盲区与深度评分）/ trace_flow（跨包 L0→L2 流向）/ locate（反查）/ 功能 / 场景 / 阶段 / 接口骨架 / 实现流 / 符号 / 分支 / 类型状态 / 模块 / 路径 / 诊断 / mermaid 等查询 |
| 运行时 | `unmount_bundle` | 显式解除挂载 |
| 运行时 | `list_sessions` | 列出仍常驻的会话 |

**生命周期要求**：`mount_bundle` 后文件会常驻运行时，直到调用方主动 `unmount_bundle`。
这一要求写在工具 schema 的 description 中， MCP 客户端的工具列表即可看到。

## 2. 配置

当前尚未发布到 npm。从源码使用时，**需先在仓库根目录执行 `npm run build`** 以生成 `dist/` 产物（Release 发布包已预构建）。

仓库 `mcp-service/.mcp.json` 提供配置模板，把其中的 `<项目根>` 替换为仓库根目录（或 Release 解压目录）的实际绝对路径：

```text
<项目根>/dist/mcp-service/src/server.mjs
```

源码调试时改为：

```text
<项目根>/mcp-service/src/server.mjs
```

Windows 路径建议使用正斜杠 `/`。

## 3. 构建与测试

```bash
# 推荐：在仓库根目录先执行完整构建
npm run build

# 运行 mcp-service 端到端 JSON-RPC 验收与单包构建
cd mcp-service
npm test          # 端到端 JSON-RPC 验收
npm run build     # 复制到 ../dist/mcp-service/
```

根目录执行 `npm run build` 会依次构建 `protocol`、`compiler`、`frontend`、`mcp-service`、`testing`，并运行 `scripts/copy-release-readme.mjs` 生成 `dist/README.md`。

## 4. 目录

```text
mcp-service/
  .mcp.json              可直接复制的客户端配置
  README.md              本说明
  package.json           零依赖包定义
  src/server.mjs         JSON-RPC 框架与工具注册
  src/bundle-tools.mjs   项目检查、骨架生成、编译
  src/runtime-tools.mjs  挂载会话、查询、卸载
  src/docs.mjs           引导文档索引
  docs/                  适配引导与规范文档
  scripts/build-dist.mjs dist 构建脚本
  tests/run.mjs          端到端测试
```

## 5. 引导文档

`docs/GLOBAL-SKILL.md`（`get_guidance({ topic: "skill" })`）是 PSIL 全周期工作流（A/B/C/D）、14 个工具副作用分类、CLI 兜底与并发边界的**单一事实源**；`docs/THIN-SKILL-TEMPLATE.md` 提供跨客户端薄 Skill 模板参考。

`docs/ONBOARDING.md` 是 Agent 适配未接入项目的完整操作手册，
覆盖：识别入口 → 设计 Feature/Scenario/Stage/Outcome → 加注释 → 生成 Bundle → 编译迭代 → 挂载验收。

`docs/BUNDLE-GUIDE.md` 说明单文件 Bundle 的字段职责与最小协议骨架。
`docs/ANNOTATION-COOKBOOK.md` 是 `@psil.stage` / `@psil.module` 的速查范例。
`docs/OPERATIONS.md` 说明工具调用序列、生命周期与常见问题。`protocol/PSIL-Bundle-Hierarchy-0.5.md` 说明父 + 子 Bundle 的字段、诊断码与 `query_bundle operation=hierarchy` 查询（`get_guidance topic=hierarchy` 可取全文）。

## 6. 路径约定

服务从自身位置向上两级推导项目根：

- 源码运行时：项目根 = 仓库根目录，编译器在 `compiler/`，协议在 `protocol/`，测试脚本在 `testing/`；
- 发布运行时：项目根 = `dist/`，编译器在 `dist/compiler/`，协议在 `dist/protocol/`。

因此源码与发布产物使用相同的相对引用逻辑，不需要环境变量配置。
