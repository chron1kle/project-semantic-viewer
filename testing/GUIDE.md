# PSIL 测试案例编写引导（面向 Agent / 人）

> 目标：为接口骨架中的每个 Interface 编写一个独立测试案例，并把案例链接回骨架。
> 原则：骨架只声明“测什么”，案例自己决定“怎么测”。测试案例写在**目标项目**的 `psil-tests/` 目录。

## 顺序

1. `node testing/scripts/list.mjs <bundle>` 列出所有缺 `testRef` 的接口；
2. `node testing/scripts/scaffold.mjs <bundle> <interface-id> --out <项目>/psil-tests/` 生成案例草稿；
3. 编辑草稿：按接口的 `links` 找到真实源码，按项目语言选择最合适的调用方式（直接 import / 编译后调用 / 子进程 / HTTP 等）；
4. `node testing/scripts/link.mjs <bundle> <interface-id> psil-tests/xxx` 把 `testRef` 写回骨架；
5. `psil verify <bundle> --root <项目>` 执行案例，产出 `testReport`；
6. `node testing/scripts/coverage.mjs <bundle>` 检查覆盖率。

## 案例的语言适配

测试模块不规定统一格式。案例自己声明如何运行：

- JS/TS 项目：`.test.mjs`，runner=`node` 或 `npx vitest run`，可直接 import 源码；
- Python：`.py`，runner=`python`，用 importlib 加载模块；
- 编译型语言：写 shell 脚本调 `go test` / `cargo test` / `mvn test`，或调用编译产物；
- 外部服务：用 HTTP/JSON-RPC 调用，案例里写请求与断言。

关键是“按项目具体情况选最有效的方式”，而不是让工具强行解析任意语言源码。

## 断言来源

案例的断言应覆盖接口声明的契约：

- 输入契约 `input` 与输出契约 `output`；
- `reads/writes/effects` 对应的状态与副作用；
- `failures` 对应的失败路径与 Outcome 映射；
- `stages/modules` 对应的链路关系。

## 与编译解耦

- `verify` 只执行案例、写 `testReport`，不改骨架语义；
- `compile` 只读 `testReport`，通过的证据升级为 `verified-by-test`，其余保持 `declared-interface`；
- MCP 提供 `compile_bundle` / `verify_bundle` / `full_bundle` 三种模式。
