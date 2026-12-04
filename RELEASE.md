# PSIL 项目行为地图 · 发布版

这是已经构建好的发布包。你不需要安装依赖、不需要执行编译，也不需要联网。

## 这个包里有什么

```text
frontend/     展示前端（静态页面，直接用浏览器打开）
compiler/     命令行编译器与示例项目
mcp-service/  MCP 服务与 Agent 引导文档
protocol/     协议 Schema 与规范文档
```

它解决的是“读懂一个陌生项目”的问题：把真实代码编译成一张以功能为索引的行为地图，回答“系统对外提供什么功能、每条路径怎么走、内部模块如何协作”。

## 立即查看效果

用浏览器打开 `frontend/index.html`，然后点击左侧的「导入 Twin / Bundle JSON」，选择你手头上的 `project.bundle.json` 或 `project-twin.json`。

如果发布包里附带了 `demo.bundle.json`（演示文件可能按需单独下载），直接选它即可看到完整效果：10 个功能、31 个场景、121 个阶段、25 个运行时模块。文件较大，首次解析需要几秒。

界面分三块：

- 左侧：导入文件、搜索、切换视图、浏览功能与运行时模块；
- 中间：分层画布，可滚轮缩放、拖拽平移、单击查看、双击下钻、边标签显示条件；
- 右侧：详情面板，展示链路、契约、方法内条件、类型、证据与诊断。

七个视图是：功能全景、功能链、阶段详情、实现流、类型模型、实现证据、运行时模块。

## 处理自己的项目

发布包需要 Node.js 18 或更高版本。编译器优先使用全局 TypeScript 7；如果找不到，会降级为词法解析并在产物中标明保证等级。

```bash
node compiler/bin/psil.mjs compile <你的 project.bundle.json>
node compiler/bin/psil.mjs features <bundle 或 twin>
node compiler/bin/psil.mjs map <bundle> view:features
```

新项目接入时，建议用 MCP 服务让 Agent 按引导文档梳理结构、设计 Feature / Scenario / Stage / Outcome、补充 `@psil.stage` / `@psil.module` 注释，再编译。若采用接口骨架（`protocol.interfaces`），编译默认不读源码；测试案例由 `testing/` 工作流引导写在目标项目 `psil-tests/`，接口用 `testRef` 链接，`verify` 执行案例、`compile` 消费报告。协议细节见 `protocol/README.md`。

## 接入 MCP 服务

把 `mcp-service/.mcp.json` 里的 `<项目根>` 替换为本机解压后的实际路径，再把内容复制到你的 MCP 客户端配置。

工具共 12 个，分三组：

- 项目适配与起草：`inspect_project`、`get_guidance`、`scaffold_bundle`、`draft_interfaces`、`compile_bundle`、`sync_project_bundle`；
- 测试验证：`verify_bundle`、`full_bundle`；
- 运行时查询：`mount_bundle`、`query_bundle`（先读 `brief` 获取全景与盲区）、`unmount_bundle`、`list_sessions`。

支持父 + 子 Bundle：顶层协调 Bundle 用 `project.subBundles` 索引子 Bundle，子 Bundle 用 `project.parentBundle` 回指。`compile_bundle` 返回 `bundleHierarchy` 摘要；挂载后可用 `query_bundle operation=hierarchy` 查看层级、边界与同级发现，`brief` 也带 hierarchy 摘要。规范见 `protocol/PSIL-Bundle-Hierarchy-0.5.md`。

挂载后的 Bundle 会常驻运行时，不再使用时必须显式调用 `unmount_bundle`。详细用法见 `mcp-service/README.md`。

## 边界

发布版保留 0.4 的完整证据层：符号、调用、引用、结构化 facts 与完整性哈希都在 Bundle 里。

图谱保证的是结构自洽与实现可审计：声明、绑定、调用、路径、证据之间是否对得上。它不单凭静态分析证明业务正确性、性能、安全或外部世界行为；没有测试与 Trace 的地方，诊断会如实标出缺口。
