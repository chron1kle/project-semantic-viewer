# PSIL Testing 工作流模块

> 职责：引导人类或 Agent，按接口骨架的声明，为目标项目逐个编写**独立的测试案例**，并把案例链接回接口。
> 本模块不生成测试逻辑，不解析源码，不参与编译。测试案例放在**目标项目**的 `psil-tests/` 目录。要求 **Node.js `>= 20.11`**。

## 三层关系

```text
接口骨架（Bundle.protocol.interfaces）  声明“系统应该是什么”
        │  testRef 链接
        ▼
目标项目/psil-tests/                     独立测试案例（真正的测试代码）
        │  自行耦合源码
        ▼
源码实现                                 只负责履职，不关心架构
```

骨架只持有 `testRef`（指向案例文件），完全不关心案例如何运行、如何调用源码。
案例文件自己负责环境、依赖、调用方式。

## 工作流

对每一个还没有测试案例的接口，按下面顺序推进：

1. **列出待办**：`node scripts/list.mjs <bundle>` → 输出所有缺 `testRef` 的接口；
2. **生成案例草稿**：`node scripts/scaffold.mjs <bundle> <interface-id> --out <项目>/psil-tests/` → 在目标项目生成带 TODO 的案例文件和 manifest 条目；
3. **编写案例**：人/Agent 编辑案例文件，按接口契约写断言、按项目语言决定怎么调用真实实现；
4. **建立链接**：`node scripts/link.mjs <bundle> <interface-id> <case-path>` → 把 `testRef` 写回骨架；
5. **执行检查**：`node scripts/run.mjs <bundle> --root <项目目录> [--dry-run]` → 执行所有案例，写 `testReport` 到 Bundle（`--dry-run` 不写回）；
6. **查看覆盖**：`node scripts/coverage.mjs <bundle>` → 显示已链接/总数，覆盖不足则明确报告。

### 多语言脚手架行为（JS / Python / Go）

`scaffold.mjs` 会按接口 `language`（或首个 `links[].language`，不区分大小写）生成对应语言的模板与默认 `runner`：

- **JavaScript / TypeScript**（默认）：生成 `.test.mjs` 模板，读取 `PSIL_CASE_INPUT` 环境变量，manifest 默认 `runner: "node"`；
- **Python**（`language: "python"`）：生成 `.py` 模板，读取 `PSIL_CASE_INPUT` 环境变量，manifest 默认 `runner: "python"`；
- **Go**（`language: "go"`）：生成 `.go`（`package main`）模板，优先从 stdin 读取 JSON、为空时回退读取 `PSIL_CASE_INPUT`，manifest 默认 `runner: "go run"`。

`run.mjs` 在 manifest 未显式指定 `runner` 时按同样规则推断（`.py` → `python`、`.go` → `go run`、其他 → `node`），并通过 `parseRunnerArgs` 支持带引号的复合命令参数。

## 案例格式

每个案例是一个自包含的可执行文件，配一条 manifest 记录：

```json
{
  "cases": [
    { "id": "if:demo/Add@1", "file": "psil-tests/add.test.mjs", "runner": "node", "language": "javascript" }
  ]
}
```

`runner` 是启动命令（`node` / `npx vitest run` / `pytest` / `go test` 等）。案例的退出码与 stdout 决定通过与否。
具体语言如何耦合源码，完全由案例作者决定——这正是本设计的目的。

## 与编译的关系

- `psil verify` 调用本模块的 `run.mjs`，只执行测试案例，产出 `testReport`；
- `psil compile` 只读 `testReport`，把通过的证据升级为 `verified-by-test`；
- MCP 提供三个工具：`compile_bundle`（编译）、`verify_bundle`（只验证）、`full_bundle`（先验证再编译）。

## 目录

```text
testing/
  README.md          本说明
  GUIDE.md           面向 Agent 的逐步引导文档
  scripts/           list / scaffold / link / run / coverage / bundle（内置 JS/Python/Go 模板）
```

本模块随根 `npm run build` 一并构建到 `dist/testing/`（含 `README.md`、`GUIDE.md`、`package.json`、`scripts/`）；它是开发期工作流工具，运行期由编译器与 MCP 调用 `scripts/run.mjs`。
