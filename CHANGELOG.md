# Changelog

本文档记录 Project Semantic Viewer（PSIL）面向开源用户的版本变更说明。

## [0.5.0] - 开源基线发布

`0.5.0` 为首个干净开源基线版本，围绕 Feature-first 语义协议、单文件 Bundle、多包分层建模、严格发布门禁与零依赖 MCP 服务构建完整闭环。

### 核心能力

- **Feature-first 协议与单文件 Bundle（`protocol/`）**
  - 定义 `protocol-0.5.schema.json` 与 `twin-0.5.schema.json` 双重 JSON Schema 契约。
  - 以 `Feature / Scenario / Stage / Outcome` 为根索引，将调用图下沉为 `implementationGraph`，并支持五层路径对照（声明 / 注解 / 静态切片 / 测试 / 运行时）与分层完整性哈希。
  - 支持接口骨架模式（`protocol.interfaces[]`）、行为分支与状态域声明（`branches[]` / `discriminants` / `Contract.states`）以及 `project.territory[]` 盲区声明。
  - 支持父 + 子 Bundle 分层建模（`subBundles` / `parentBundle`、L0 `exposes` vs L2 `implements` 与边界仲裁诊断）。

- **编译器 CLI 与双引擎 TypeScript 支持（`compiler/`）**
  - 提供 `compile`、`draft`、`verify`、`validate`、`migrate`、`export-drawio`、`export-mermaid`、`map`、`render`、遗留只读 `mcp` 及系列查询子命令。
  - 支持 **TypeScript 7 / TypeScript 5.x 双引擎回退**：优先探测 TS 7，回退加载目标项目祖先目录或全局 TS 5.x；两者均缺失时降级为词法解析并标注保证等级。
  - 支持 `--verify-source` 源码漂移核对、`--strict` 严格发布门禁（含 `twin.releaseGate`）、`--dry-run` 只读演练（不写回 Bundle 或测试报告）与 `--now YYYY-MM-DD` 过期基准日注入。
  - 提供反浅骨架诊断（`SHALLOW_SKELETON_INTERFACE`、`CLASS_LEVEL_LINK`、`EMPTY_BRANCHES_ON_LARGE_SYMBOL`）、叙事覆盖诊断与安全风险结构化门禁诊断。
  - Draw.io 与 Mermaid 导出支持 `mode` / `depth` / `detail` / `layout` / `edgeFilter`（`all` / `runtime` / `contracts`）/ `--no-contracts` / `--out` / `--json`。

- **交互式前端（`frontend/`）**
  - 基于 React + TypeScript + Vite，不扫描磁盘，仅解析用户显式导入或通过 `?twin=<url>` 加载的 JSON。
  - 提供 **8 个视图**：`features`、`feature-chain`、`stage`、`flow`、`types`、`evidence`、`runtime`、`hierarchy`。
  - 支持缩放平移、搜索高亮、双击下钻、面包屑与 `Alt+ArrowLeft` / `Alt+ArrowRight` 历史导航、`Esc` 返回、`/` 聚焦搜索。

- **零外部依赖主 MCP 服务（`mcp-service/`）**
  - 基于 stdio JSON-RPC（MCP `2024-11-05`），暴露 **14 个工具**（项目适配、测试验证、可视化导出、运行时挂载查询与显式卸载）。
  - 以 `get_guidance({ topic: "skill" })`（`GLOBAL-SKILL.md`）作为全周期 A/B/C/D 工作流的单一事实源，同时提供按需下钻的细分规范 topic。
  - `query_bundle` 提供 36 个查询操作，涵盖 `brief`、`hierarchy`、`coverage_map`（含 `depthScore` 建模深度评分）、`trace_flow`（跨包 L0→L2 流向追踪）、`locate`、`interfaces` / `interface`、`diagnostics` 分组过滤与 `mermaid` 预览。

- **独立测试工作流模块（`testing/`）**
  - 提供 `list.mjs`、`scaffold.mjs`、`link.mjs`、`run.mjs`、`coverage.mjs` 独立脚本，配合目标项目 `psil-tests/` 与 `testRef` 实现“骨架声明与测试执行解耦”。
  - `verify` 实跑案例产出 `testReport`，`compile` 消费报告并将通过接口升级为 `verified-by-test`。

### 开源基线整理

- 统一运行环境要求为 **`Node.js >= 20.11`**。
- 重构面向外部用户的文档，移除对私有示例文件与本机绝对路径的依赖，改用仓库自带 `compiler/example/project-twin.json` 与本地 HTTP 预览（避免浏览器 `file://` CORS 限制）。
- 泛化内部示例命名空间与特定客户端描述，修复协议文档死链与章节编号问题，明确主 `mcp-service`（14 工具）与遗留 `psil mcp`（23 工具）的职责差异。
- 声明 **MIT License**。
