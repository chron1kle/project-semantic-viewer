# Project Semantic Viewer (PSIL v0.5)

> 把代码库编译成一张以“功能行为”为索引的孪生图景：不只看函数怎么调用，而是看系统对外做什么、每条路径怎么走完、内部模块如何协作，以及哪些地方尚未覆盖或验证。

---

## 核心价值

阅读陌生代码库时，传统调用图回答不了“系统对外提供哪些能力、失败/拒绝/超时走哪条路、哪些状态无人处理”。PSIL 用轻量协议与接口骨架声明**功能边界**，再由编译器结合源码证据或测试报告生成可移植的 JSON 孪生文件（Twin / Bundle）：

- **功能优先**：以 `Feature / Scenario / Stage / Outcome` 为主索引，调用图下沉到 `implementationGraph`，只在需要下钻时出现。
- **证据有纪律**：每条路径按声明、注解、静态切片、测试、运行时五层对照；没有实跑测试或 Trace 就如实标为缺口，不把静态推断冒充“已验证”。
- **三层解耦与多包分层**：Bundle、接口骨架、源码彼此独立；多包项目支持父协调 Bundle + 子 Bundle 分层建模。
- **面向人与 AI Agent**：提供 8 个交互视图的前端画布、Draw.io / Mermaid 流程图导出，以及零外部依赖的 MCP 服务（`psil-semantic-viewer`）。

---

## 核心概念速查

| 概念 | 一句话说明 |
|---|---|
| **Twin**（`psil-feature-twin`） | 编译器产出的只读 JSON 行为地图，包含功能模型、实现图（`symbols / calls / decisions / types`）、五层路径、覆盖率、诊断与哈希。 |
| **Bundle**（`project.bundle.json`） | 单文件项目容器，逻辑分离输入（`protocol` 与 `compilerConfig`）和输出（`twin`、`testReport`、`integrity`），避免互相覆盖。 |
| **Skeleton vs AST** | **骨架模式（默认推荐）**以 `protocol.interfaces[]`（声明的接口、分支、失败与 `links`）为唯一真相源，编译默认不读源码，需防漂移校对时再显式开启 `--verify-source`；**AST 模式（Legacy）**依赖源码 JSDoc 中的 `@psil.stage` / `@psil.module` / `@psil.branch` 注解并全量解析 TS/JS AST。 |
| **L0–L2 分层** | 多包协调器用 `subBundles[].boundaries` 区分职责：**L0**（`exposes`）为共享契约定义方，**L2**（`implements` / `runtimeModules[].provides`）为运行时服务实现方，**L2/L3**（`consumes` / `runtimeModules[].requires`）为消费调用方，使运行时调用链不被静态契约扇出淹没。 |
| **Release Gate** | 严格发布门禁（`--strict` / `strict: true` / `project.gatePolicy`）。开启后，阻断级诊断（如 `LINK_STALE`、`REFERENCE_MISSING`、`EMPTY_BRANCHES_ON_LARGE_SYMBOL`、`OUTCOME_EVIDENCE_ZERO`、`ALL_DRAFTED_INTERFACE`、安全风险过期等）统一升格为 `error`，令 `twin.releaseGate.passed === false` 且 CLI 退出码为 `1`。 |

---

## 30 秒本地体验

仓库自带一份编译好的示例 Twin：`compiler/example/project-twin.json`（含 3 个功能：提交订单、重置密码、导入账单；7 个场景、22 个阶段、7 个结果、3 个运行时模块与 5 个方法内决策节点）。

> [!NOTE]
> 请勿直接双击打开 HTML 文件（`file://` 协议会触发浏览器 CORS 限制，影响 URL 导入与模块加载）。始终通过本地静态 HTTP 服务访问前端。

```bash
# 1. 在仓库根目录构建全部子包（含 dist/frontend/）
npm run build

# 2. 启动前端预览服务（默认 http://localhost:4173）
npm --prefix frontend install
npm --prefix frontend run preview
```

打开 `http://localhost:4173`，点击「选择 Twin / Bundle JSON」，选中仓库里的 `compiler/example/project-twin.json`（也可直接拖拽文件到页面，或通过 `?twin=<url>` 自动加载）。

如需前端开发热更新，改用：

```bash
npm --prefix frontend run dev   # http://localhost:5173
```

前端提供 **8 个视图**：

- `features`（功能全景）
- `feature-chain`（功能链）
- `stage`（阶段详情）
- `flow`（实现流：方法内条件与分支）
- `types`（类型模型：成员与使用点）
- `evidence`（实现证据）
- `runtime`（运行时模块）
- `hierarchy`（Bundle 层级）

交互快捷键：滚轮缩放、拖拽平移、双击下钻、`Alt+ArrowLeft` / `Alt+ArrowRight` 前进后退、`Esc` 返回、`/` 聚焦搜索。

---

## 环境要求与安装构建

### 环境要求

- **Node.js `>= 20.11`**（构建脚本与运行时使用了 `import.meta.dirname` 等 API）。
- **TypeScript（可选）**：仅在 AST 编译、`draft` 起草与 `--verify-source` 源码核对时需要。编译器按以下顺序自动探测：
  1. 优先加载 TypeScript 7（`typescript/dist/api/sync/api.js` 与 `typescript/dist/ast/index.js`）；
  2. 回退加载 TypeScript 5.x（`typescript/lib/typescript.js`，会向上遍历目标项目及父目录 `node_modules` 与全局目录）；
  3. 两者均未找到时，AST 编译退化为词法解析并在产物中标明保证等级；纯骨架编译不依赖 TypeScript。

### 获取与构建

当前项目通过 **GitHub 源码仓库 / Release 发布包**分发，**尚未发布到 npm**。从源码使用时，必须先在仓库根目录执行构建：

```bash
git clone <仓库地址>
cd <仓库目录>

# 构建全部 5 个子包到 dist/ 并生成 dist/README.md
npm run build
```

> 使用 GitHub Release 预构建压缩包时，包内已包含 `dist/` 对应内容，解压后即可直接通过 `node` 运行 CLI 与 MCP 服务，无需重新构建。

### 验证命令

```bash
# 运行编译器与 draft/verify-source 回归测试
npm test

# 运行 MCP 服务端到端 JSON-RPC 测试
npm run test:mcp
```

具体用例数与结果以命令实际输出为准。

---

## MCP 客户端配置

本仓库提供两个 MCP 服务入口，请按需求区分：

| 服务 | 入口脚本 | 工具数 | 用途 |
|---|---|---|---|
| **主服务 `psil-semantic-viewer`（推荐）** | `<PSIL_ROOT>/dist/mcp-service/src/server.mjs --stdio` | **14** | 完整全周期：项目探测、`get_guidance` 规范下发、骨架起草、编译/门禁、测试执行、Draw.io/Mermaid 导出、挂载查询与卸载（零外部依赖）。 |
| **遗留只读服务 `psil mcp`** | `<PSIL_ROOT>/dist/compiler/bin/psil.mjs mcp <twin.json>` | **23** | 仅针对单个静态 Twin/Bundle JSON 的旧版只读查询工具集，不含项目适配、编译、测试验证与流程图导出能力。 |

以下示例中，将 `<PSIL_ROOT>` 替换为本仓库根目录（或 Release 解压目录）的绝对路径。**Windows 路径建议使用正斜杠 `/`**，不要以反斜杠结尾；源码调试时可把 `dist/mcp-service/src/server.mjs` 替换为 `mcp-service/src/server.mjs`。

### 通用 stdio 客户端配置（如 `.mcp.json`）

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

### Claude Desktop

编辑 `claude_desktop_config.json`（macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`，Windows: `%APPDATA%/Claude/claude_desktop_config.json`），在 `mcpServers` 中加入上述 JSON 片段并重启 Claude Desktop。

### Claude Code

在项目或用户目录下执行：

```bash
claude mcp add psil-semantic-viewer -- node "<PSIL_ROOT>/dist/mcp-service/src/server.mjs" --stdio
```

也可直接将仓库 `mcp-service/.mcp.json` 中的占位路径替换后放入目标项目根目录 `.mcp.json`。

### Cursor

在 Cursor 设置中打开 **MCP**（或编辑 `~/.cursor/mcp.json` / 项目 `.cursor/mcp.json`），填入相同的 `mcpServers` 配置并刷新连接。

> [!IMPORTANT]
> 挂载 Bundle 会将其常驻在 MCP 进程内存中，**不会自动卸载**。使用完毕后请务必让 Agent 调用 `unmount_bundle({ all: true })`（或指定 `sessionId`）释放内存；首次接入时建议让 Agent 先调用 `get_guidance({ topic: "skill" })` 获取完整工作流规范。

---

## 核心工作流 A / B / C / D 速览

完整规程见 `mcp-service/docs/GLOBAL-SKILL.md`（或通过 MCP `get_guidance({ topic: "skill" })` 获取）：

| 工作流 | 定位 | 骨架地位 | 核心操作 |
|---|---|---|---|
| **A 快速上手** | 只读了解已有 Bundle 的项目全貌 | 只读信息源 | `mount_bundle` → `query_bundle(brief / coverage_map / trace_flow / locate / interfaces)` → `unmount_bundle`（默认不读源码） |
| **B 合规检查** | 以现有骨架为信任源审计代码与测试 | **信任源（禁改骨架）** | `compile_bundle(verifySource: true)` 体检 → 审计并补全 `psil-tests/` → `full_bundle` 实跑合入证据 |
| **C 从头建立** | 骨架缺失、过期或浅层外壳时重建 | 仅作线索 | `inspect_project` → 设计多包层级与方法级接口骨架 → `draft_interfaces` 打机械草稿并补全业务语义 → 建测试 → `full_bundle(verifySource: true)` |
| **D 导出流程图** | 只读导出架构依赖与业务分支图 | 只读信息源 | `export_drawio`（默认，无文本上限）或 `export_mermaid`，默认在被指定骨架同目录 1:1 落盘 |

---

## 严格发布门禁与流程图导出

### 编译、测试与严格门禁

```bash
# 骨架模式编译（默认不读源码）
node dist/compiler/bin/psil.mjs compile <project.bundle.json>

# 源码漂移核对 + 严格发布门禁 + 只读演练（不写回 Bundle）
node dist/compiler/bin/psil.mjs compile <project.bundle.json> --verify-source --strict --dry-run --now 2026-12-26

# 执行独立测试案例并评估严格门禁
node dist/compiler/bin/psil.mjs verify <project.bundle.json> --root <projectDir> --strict --now 2026-12-26

# 仅校验协议 Schema 与多包层级规则
node dist/compiler/bin/psil.mjs validate <project.bundle.json>
```

严格门禁会把 `LINK_STALE`、`REFERENCE_MISSING`、`EMPTY_BRANCHES_ON_LARGE_SYMBOL`、`OUTCOME_EVIDENCE_ZERO`、`ALL_DRAFTED_INTERFACE`、`NARRATIVE_COVERAGE_LOW`、`SECURITY_RISK_SCHEMA_INVALID`、`SECURITY_RISK_EXPIRED`、`SECURITY_RISK_IN_NON_GOALS`、`EXTERNAL_DEPENDENCY_UNCONTRACTED`、`INVARIANT_UNVERIFIED`、`TERRITORY_UNCOVERED_SCRIPTS` 等未豁免诊断升格为 `error`。详见 `protocol/PSIL-Diagnostics-0.5.md`。

### Draw.io / Mermaid 导出

```bash
# 导出双标签页 Draw.io（推荐，支持可折叠包容器与契约附页）
node dist/compiler/bin/psil.mjs export-drawio <project.bundle.json> \
  --mode auto --depth -1 --detail detailed --layout deps-top --edge-filter all \
  --out <bundleDir>/project.skeleton.drawio --json

# 导出 Mermaid（适合单包或 overview 概览）
node dist/compiler/bin/psil.mjs export-mermaid <project.bundle.json> \
  --mode auto --depth -1 --detail detailed --layout deps-top --edge-filter all \
  --format markdown --out <bundleDir>/project.skeleton.md --json
```

`--edge-filter` 支持 `all`（同画布分层：L2 运行时调用实线突出，L0 静态契约浅色虚线）、`runtime`（仅运行时与 DI 边）、`contracts`（仅静态契约依赖）；传入 `--json` 或 `--out` 时输出结构化统计摘要而非正文。

---

## 常见问题与排障

- **Node 版本过低（如报错 `import.meta.dirname` 为 `undefined`）**：请升级至 `Node.js >= 20.11`。
- **浏览器 `file://` 打开页面报错或无法加载 URL**：请勿双击 `index.html`，改用 `npm --prefix frontend run preview` 或本地静态 HTTP 服务访问。
- **`dist/` 产物过期（MCP 缺少新工具或新 `query_bundle` 操作）**：在仓库根目录重新执行 `npm run build`，并重启 MCP 客户端以重新加载 `dist/mcp-service/src/server.mjs`。
- **Windows 路径报错或转义异常**：在 JSON 配置与 CLI 参数中优先使用正斜杠 `/` 的绝对路径（如 `C:/path/to/repo/dist/mcp-service/src/server.mjs`），不要以反斜杠 `\` 结尾。
- **TS 5.x / TS 7 探测与降级**：编译器优先探测 TS 7，找不到时自动回退到目标项目祖先目录或全局安装的 TS 5.x；两者都不存在时，AST 解析会降级为词法解析（保证等级会如实标注）。若希望完整 AST / `--verify-source` 能力，请确认运行环境或目标项目依赖中已安装 TypeScript。
- **输出被截断或会话报错“未挂载”**：`query_bundle` 默认字符预算 `20000`（上限 `200000`），可通过收窄查询或增大 `budget` 解决；查询前请先 `mount_bundle`。

---

## 仓库目录概览

```text
protocol/       协议 JSON Schema 与人类可读规范（输入与 Twin 产物契约）
compiler/       编译器、CLI（psil.mjs）、draft/verify-source、流程图导出、示例与验收测试
frontend/       React + TypeScript + Vite 交互式 8 视图前端
mcp-service/    零依赖主 MCP 服务（14 工具）与 Agent 工作流引导文档
testing/        独立测试案例脚手架与运行模块（list/scaffold/link/run/coverage）
scripts/        根构建辅助脚本（copy-release-readme.mjs）
```

在仓库根目录执行 `npm run build` 后，会在 `dist/` 生成对应的 `protocol/`、`compiler/`、`frontend/`、`mcp-service/`、`testing/` 构建产物及 `dist/README.md`（来自 `RELEASE.md`）。

---

## 边界说明

- PSIL 保证的是**结构自洽与实现可审计**：声明、绑定、调用、路径、证据之间是否一致。
- 它不能单凭静态分析证明业务正确性、性能、安全或外部世界真实行为；没有真实测试与 Trace 的位置，诊断会如实标出缺口。
- `testing/` 模块仅产出带 TODO 的测试案例草稿，不自动编造测试逻辑；案例保存在目标项目 `psil-tests/` 中，由 `verify` 实跑、`compile` 消费报告。

---

## License

本项目采用 **MIT License** 许可协议，详见仓库根目录 `LICENSE` 文件。
