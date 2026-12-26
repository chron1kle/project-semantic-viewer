# PSIL 测试案例编写引导（面向 Agent / 人）

> 目标：为接口骨架中的每个 Interface 编写一个独立测试案例，并把案例链接回骨架。
> 原则：骨架只声明“测什么”，案例自己决定“怎么测”。测试案例写在**目标项目**的 `psil-tests/` 目录。运行脚本要求 **Node.js `>= 20.11`**。

## 顺序

1. `node testing/scripts/list.mjs <bundle>` 列出所有缺 `testRef` 的接口；
2. `node testing/scripts/scaffold.mjs <bundle> <interface-id> --out <项目>/psil-tests/` 生成案例草稿；
3. 编辑草稿：按接口的 `links` 找到真实源码，按项目语言选择最合适的调用方式（直接 import / 编译后调用 / 子进程 / HTTP 等）；
4. `node testing/scripts/link.mjs <bundle> <interface-id> psil-tests/xxx` 把 `testRef` 写回骨架；
5. `psil verify <bundle> --root <项目>` 执行案例，产出 `testReport`；
6. `node testing/scripts/coverage.mjs <bundle>` 检查覆盖率。

## 案例的语言适配（JS / Python / Go）

测试模块不规定统一格式。案例自己声明如何运行，并可通过环境变量接收上下文：

- 运行时注入的环境变量：`PSIL_PROJECT_ROOT`、`PSIL_CASE_INPUT`（JSON 字符串）、`PSIL_CASE_ID`；
- 判定方式：进程退出码为 `0`，且 stdout 最后一行非空 JSON 若可解析需满足 `ok === true`。

`scaffold.mjs` 的内置生成行为（不区分 `language` 大小写）：

- **JS/TS（默认）**：生成 `.test.mjs` 模板（读取 `PSIL_CASE_INPUT`），manifest 默认 `runner: "node"`（也可改为 `npx vitest run`），可直接 import 源码；
- **Python**：生成 `.py` 模板（读取 `PSIL_CASE_INPUT`），manifest 默认 `runner: "python"`，用 `importlib` 加载模块；
- **Go**：生成 `.go`（`package main`）模板（优先从 stdin 读取 JSON、为空时回退读取 `PSIL_CASE_INPUT`），manifest 默认 `runner: "go run"`；如需使用 `go test` 或预编译二进制，可调整 manifest 中的 `runner`（`run.mjs` 支持带引号的复合命令参数）；
- 其他编译型语言或外部服务：可使用 shell 脚本调 `cargo test` / `mvn test`，或通过 HTTP / JSON-RPC 调用真实实现。

关键是“按项目具体情况选最有效的方式”，而不是让工具强行解析任意语言源码。

## 断言来源

案例的断言应覆盖接口声明的契约：

- 输入契约 `input` 与输出契约 `output`；
- `reads/writes/effects` 对应的状态与副作用；
- `failures` 对应的失败路径与 Outcome 映射；
- `stages/modules` 对应的链路关系。

## 与编译解耦

- `verify` 只执行案例、写 `testReport`（传 `--dry-run` 不写回），不改骨架语义；传 `--strict` 时追加严格门禁评估；
- `compile` 只读 `testReport`，通过的证据升级为 `verified-by-test`，其余保持 `declared-interface`；
- MCP 提供 `compile_bundle` / `verify_bundle` / `full_bundle` 三种模式（均支持 `strict` / `dryRun` / `now`）。
