# 项目健康检查记录（简约版工作流）

> 日期：2026-12-04
> 检查基线：dev @ f8d420a（含未提交改动）→ 本轮修复完成后形成新基线（待提交）
> 架构决策：采用**父 + 子 Bundle**——顶层协调 Bundle 通过 `protocol.project.subBundles` 索引各子目录 Bundle，子 Bundle 可用 `project.parentBundle` 回指；顶层不复制子级实现细节。
> 范围：protocol / compiler / frontend / mcp-service / testing / 根构建与文档
> 排除：claude-code-cli（外部参考，gitignore）、dist（构建产物）、根目录 docs（gitignore）

## 阶段 0-1：上下文与事实视图

- 检查起点工作区不干净：6 个修改文件 + 未跟踪的 `compiler/src/hierarchy.mjs`；未提交改动是本轮主要审计对象。
- 5 个子项目；入口：根 build、compiler CLI、MCP 服务、前端 dev/build、testing 工作流。
- 权威来源：父 Bundle 的 `project.subBundles` 负责全局索引与边界仲裁；子 Bundle 的 `protocol.interfaces` 与 `testReport` 负责各自契约与执行事实。

## 阶段 2：确定性检查（修复后）

| 检查 | 结果 |
|---|---|
| npm run build | PASS，protocol / compiler / frontend / mcp-service / testing + 发布 README 全部生成 |
| npm test | PASS · 124 checks（Feature-first）+ 40 checks（draft / verify-source） |
| npm run test:mcp | PASS · 83 checks |
| dist/mcp-service/tests/run.mjs | PASS · 83 checks（发布产物可独立运行） |
| frontend typecheck / vite build | PASS |
| node --check 改动文件 | PASS |
| Twin schema 校验 | PASS（父+子协调 Twin 通过 checkTwin） |
| 父+子端到端 fixture | PASS：CLI validate/compile、MCP compile_bundle、brief/hierarchy 查询、覆盖汇总、边界诊断 |

## 阶段 3-5：变更传播、语义、架构与残留

- 完成编译门对齐：`compile_bundle` 不再因 `features` 为空拒绝声明了 `subBundles` 的协调 Bundle；独立空协议仍返回 `needs-protocol`。
- 完成层级数据消费链：`bundleHierarchy` 写入 Twin → `brief` 内嵌摘要 → `query_bundle operation=hierarchy` → 前端 `hierarchy` 视图；`overview` /`coverage_map` 带出子 Bundle 汇总。
- 完成覆盖聚合：父级扫描排除子 Bundle 目录，再由子 Bundle territory 回填，避免把子目录误报为父级盲区或重复计数。
- 完成边界仲裁：新增 `SIBLING_OWNERSHIP_OVERLAP`、`SIBLING_CONTRACT_AMBIGUITY` 警告；CLI / 文档 / 测试同步。
- 清理历史残留：删除死变量 `coordinatorMode`；修复 `full_bundle` 的 `compiled.mode` 误读；删除过期的 `psil adapters` 文档；修正 MCP 工具清单与验收次数；新增 `protocol/PSIL-Bundle-Hierarchy-0.5.md` 并注册为 `get_guidance topic=hierarchy`。

## 阶段 6-8：根因、修复与独立复检

| id | 根因 | 处置 | 复检 |
|---|---|---|---|
| C1 | 层级模块未跟踪却被四个入口导入 | 保留 `hierarchy.mjs` 并纳入构建（提交时需 git add） | 根 build + dist 文件逐项一致 |
| C2 | CLI 与 MCP 对协调 Bundle 的合法性判定相反 | MCP 编译门复用 `isCoordinatorProtocol` | MCP fixture 测试 + 83 checks |
| C3 | 层级产物无消费者 | brief / hierarchy 查询 / 前端视图贯通 | 三处均有测试或类型检查 |
| C4 | 父级 territory 把子目录当盲区且会重复计数 | 父级排除子目录 + 子级回填 | 断言 files === 2（两个子文件） |
| C5 | 兄弟边界缺少归属/契约仲裁 | 新增两类诊断码并写入规范 | 编译器 fixture 断言 |
| H1/H2 | 上次记录声称已修复但实际未修 | 本次真正删除过期命令、补 `mode` 返回 | 文档核对 + 测试 |

## 发现项与处置

| id | category | status | severity | confidence | blocking | 处置 |
|---|---|---|---|---|---|---|
| C1-C5 | contract / architecture / coverage | fixed | high | high | false | 见上表 |
| H1/H2 | residue / contract | fixed | low~medium | high | false | 见上表 |
| B1 | coverage | accepted | low | high | false | twin.testReport 仍只保留 summary+generatedAt；逐接口测试结果经 MCP interfaces/interface 从 Bundle 读取 |
| B2 | coverage | accepted | low | medium | false | 嵌套多层、符号链接、Windows 路径大小写行为未做演练 |
| N1 | process | requires-action | high | high | true（提交前） | 三个新文件尚未 git add：`compiler/src/hierarchy.mjs`、`protocol/PSIL-Bundle-Hierarchy-0.5.md`、`frontend/src/components/HierarchyView.tsx` |

## 结论

七个健康维度均已覆盖；阻断项已修复，发布产物与源码一致，全部自动化检查通过。形成新基线的最后一步是提交时纳入 N1 列出的新文件；未提交前工作区状态即为本轮可复现基线。
