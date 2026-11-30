# 项目健康检查记录（简约版工作流）

> 日期：2026-11-30
> 基线 commit：87eafe8 → 本修复提交后为新基线
> 范围：protocol / compiler / frontend / mcp-service / testing / 根构建与文档
> 排除：claude-code-cli（外部测试参考，gitignore）、dist（构建产物）、docs（按要求不追踪）

## 阶段 0-1：上下文与事实视图

- 仓库：project-semantic-viewer；分支 dev；检查前 HEAD 87eafe8；工作区干净。
- 90 个追踪文件；5 个子项目（protocol/compiler/frontend/mcp-service/testing）。
- 入口：根 build、compiler CLI（compile/verify/validate/migrate/查询）、MCP 服务、前端 dev/build、testing 工作流脚本。
- 权威来源：接口骨架（Bundle.protocol.interfaces）声明契约与 testRef；源码只负责履职；testReport 是测试执行事实。

## 阶段 2：确定性检查

| 检查 | 结果 |
|---|---|
| npm run build | PASS，四个发布子项目 + testing 产物生成 |
| npm test | PASS · 86 checks |
| npm run test:mcp | PASS · 40 checks |
| dist MCP test | PASS · 40 checks |
| frontend typecheck | PASS |
| node --check 全部 mjs | PASS |
| protocol/twin schema validate | PASS |
| claude-code-cli 端到端 | 骨架编译 170 接口、零 error；verify 1 个真实案例通过并升级为 verified-by-test |

## 阶段 3-5：传播、语义、架构与残留

- 追查 verification → testRef/testReport 重构：生产端 testing/scripts/run.mjs，消费端 compiler.mjs 与 mcp-service/bundle-tools.mjs 已同步；测试与文档同步。
- 架构边界：compiler CLI 直接调用 testing/scripts/run.mjs 的 verify 能力，dist 中路径保持有效（dist/compiler/bin → dist/testing/scripts）。
- 历史残留问题两项：
  - H1（已修复）：compiler/README.md 仍列出已删除的 `psil adapters` 命令；
  - H2（已修复）：mcp-service 的 full_bundle 读取不存在的 compiled.mode，导致返回中 mode 永远为 skeleton。
- 前端不展示 testReport / verified-by-test：属于本轮覆盖盲区，非阻断；当前前端只消费 Twin 视图，测试证据通过 CLI/MCP/JSON 查看。

## 阶段 6-8：根因、修复与独立复检

- H1 根因：命令移除后文档未同步传播；修复：删除过期行。
- H2 根因：compileBundleTool 返回值缺少 mode 字段；修复：返回 twin.build.mode。
- 独立复检：修复后重新 build + 三套测试全部通过；dist MCP 40 checks 通过。
- 新基线：本次提交 commit（见 git log -1）。

## 发现项摘要

| id | category | status | severity | confidence | blocking | 处置 |
|---|---|---|---|---|---|---|
| H1 | knowledge/residue | fixed | low | high | false | 删除过期 README 命令 |
| H2 | contract | fixed | medium | high | false | full_bundle 返回真实 mode |
| B1 | coverage | accepted blind spot | low | high | false | 前端暂不展示 testReport，通过 JSON/CLI/MCP 查看 |

## 结论

七个健康维度均已覆盖；阻断项为零；新基线可复现。未决盲区 B1 已明确接受，不阻塞发布。
