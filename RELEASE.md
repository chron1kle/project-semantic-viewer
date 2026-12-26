# PSIL 项目行为地图 · 发布版

这是已经构建好的发布包。你不需要安装依赖、不需要执行编译，也不需要联网。

## 这个包里有什么

```text
frontend/     展示前端（静态构建产物，通过本地 HTTP 服务访问）
compiler/     命令行编译器、流程图导出、示例项目与验收脚本
mcp-service/  零依赖 MCP 服务（14 工具）与 Agent 引导文档
protocol/     协议 Schema 与规范文档
testing/      独立测试案例脚手架与执行脚本（list/scaffold/link/run/coverage）
```

它解决的是“读懂并审计一个陌生项目”的问题：把真实代码与接口契约编译成一张以功能为索引的行为地图，回答“系统对外提供什么功能、每条路径怎么走、内部模块如何协作、哪些契约与风险尚未验证”。

## 环境要求

- **Node.js `>= 20.11`**（CLI、MCP 与 `testing/` 脚本均依赖现代 Node API，如 `import.meta.dirname`）。
- **TypeScript（可选）**：AST 编译、`draft` 起草与 `--verify-source` 源码核对优先探测 TypeScript 7，找不到时自动回退到 TypeScript 5.x（搜索项目祖先目录及全局 `node_modules`）；两者皆缺失时，AST 编译降级为词法解析并在产物中如实标明保证等级。

## 立即查看效果

> 请勿直接双击打开 `frontend/index.html`：浏览器在 `file://` 协议下存在 CORS 限制，会导致模块或 URL 导入失败。请使用任意本地静态 HTTP 服务访问 `frontend/`。

例如在发布包目录执行：

```bash
# 方式一：使用 Python 内置静态服务
python -m http.server 4173 --directory frontend

# 方式二：使用 Node 静态服务工具（需本地已有或可获取 serve）
npx serve frontend -l 4173
```

（若在源码仓库中，也可以在仓库根目录执行 `npm run build` 后运行 `npm --prefix frontend run preview`，默认地址 `http://localhost:4173`。）

浏览器打开 `http://localhost:4173`，点击左侧的「选择 Twin / Bundle JSON」，选择你手头的 `project.bundle.json` / `project-twin.json`，或直接选择发布包自带示例 `compiler/example/project-twin.json`（含 3 个功能、7 个场景、22 个阶段、7 个结果、3 个运行时模块、5 个决策节点）。

界面分三块：

- 左侧：导入文件、搜索、切换视图、浏览功能、类型与运行时模块；
- 中间：分层画布，支持滚轮缩放、拖拽平移、单击查看、双击下钻，边标签显示条件；顶部支持 `← / →` 导航，快捷键 `Alt+ArrowLeft` / `Alt+ArrowRight` 前进后退、`Esc` 返回、`/` 聚焦搜索；
- 右侧：详情面板，展示链路、契约、方法内条件、类型、证据与诊断。

**8 个视图**分别是：功能全景（`features`）、功能链（`feature-chain`）、阶段详情（`stage`）、实现流（`flow`）、类型模型（`types`）、实现证据（`evidence`）、运行时模块（`runtime`）、Bundle 层级（`hierarchy`）。

## 处理自己的项目

```bash
# 编译（骨架模式默认不读源码；可叠加 --verify-source / --strict / --dry-run / --now）
node compiler/bin/psil.mjs compile <你的 project.bundle.json>
node compiler/bin/psil.mjs compile <你的 project.bundle.json> --verify-source --strict --dry-run

# 校验协议与多包层级 / 执行独立测试案例
node compiler/bin/psil.mjs validate <你的 project.bundle.json>
node compiler/bin/psil.mjs verify <你的 project.bundle.json> --root <项目目录>

# 导出架构与业务分支流程图（Draw.io 优先 / Mermaid）
node compiler/bin/psil.mjs export-drawio <你的 project.bundle.json> --out <输出.drawio> --json
node compiler/bin/psil.mjs export-mermaid <你的 project.bundle.json> --out <输出.md> --json

# 只读查询示例
node compiler/bin/psil.mjs features <bundle 或 twin>
node compiler/bin/psil.mjs map <bundle> view:features
```

新项目接入时，建议通过 MCP 服务让 Agent 按引导文档梳理结构、设计 Feature / Scenario / Stage / Outcome 与方法级接口骨架，再执行 `draft` / `compile` / `verify`。若采用接口骨架（`protocol.interfaces`），编译默认不读源码；测试案例由 `testing/` 工作流引导写在目标项目 `psil-tests/`，接口用 `testRef` 链接，`verify` 执行案例、`compile` 消费报告。协议细节见 `protocol/README.md`，测试工作流见 `testing/README.md`。

## 接入 MCP 服务

把 `mcp-service/.mcp.json` 里的 `<项目根>` 替换为本机解压后的实际路径（Windows 推荐使用正斜杠 `/`），再把内容复制到你的 MCP 客户端配置：

- **主服务（14 工具，推荐）**：`node <解压目录>/mcp-service/src/server.mjs --stdio`
- **遗留只读服务（23 工具，仅单文件查询）**：`node <解压目录>/compiler/bin/psil.mjs mcp <twin.json>`

主服务 14 个工具分四组：

- 项目适配与起草：`inspect_project`、`get_guidance`（首次使用优先传 `topic: "skill"` 获取完整全局工作流规范）、`scaffold_bundle`、`draft_interfaces`、`compile_bundle`、`sync_project_bundle`；
- 测试验证：`verify_bundle`、`full_bundle`；
- 可视化导出：`export_drawio`、`export_mermaid`；
- 运行时查询：`mount_bundle`、`query_bundle`（先读 `brief` 获取全景与盲区）、`unmount_bundle`、`list_sessions`。

支持父 + 子 Bundle：顶层协调 Bundle 用 `project.subBundles` 索引子 Bundle，子 Bundle 用 `project.parentBundle` 回指。`compile_bundle` 返回 `bundleHierarchy` 摘要；挂载后可用 `query_bundle operation=hierarchy` 查看层级、边界与同级发现，`brief` 也带 hierarchy 摘要。规范见 `protocol/PSIL-Bundle-Hierarchy-0.5.md`。

挂载后的 Bundle 会常驻运行时，不再使用时必须显式调用 `unmount_bundle`。详细用法见 `mcp-service/README.md`。

## 边界

发布版保留 0.4 的完整证据层：符号、调用、引用、结构化 facts 与完整性哈希都在 Bundle 里。

图谱保证的是结构自洽与实现可审计：声明、绑定、调用、路径、证据之间是否对得上。它不单凭静态分析证明业务正确性、性能、安全或外部世界行为；没有测试与 Trace 的地方，诊断会如实标出缺口。

## License

本发布包遵循 **MIT License** 许可协议，详见根目录 `LICENSE` 文件。
