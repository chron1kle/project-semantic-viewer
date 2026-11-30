# PSIL 接口测试案例规范 0.5

> 测试从骨架中彻底独立。骨架只声明 `testRef` 链接；测试案例自己决定如何与源码耦合。

## 1. 三层边界

```text
接口骨架（Bundle.protocol.interfaces）  只声明契约 + testRef
测试案例（目标项目/psil-tests/）        独立代码，自己决定如何调用源码
源码实现                                只负责履职，不关心测试
```

## 2. testRef

每个接口可声明：

```json
{ "id": "if:demo/Add@1", "testRef": "psil-tests/add.test.mjs" }
```

`testRef` 指向目标项目根目录相对路径。没有 `testRef` 的接口会在覆盖报告中列为待办。
`verification` 与 `fixtures` 已彻底废弃，不再支持。

## 3. manifest

目标项目 `psil-tests/manifest.json`：

```json
{
  "cases": [
    { "id": "if:demo/Add@1", "file": "psil-tests/add.test.mjs", "runner": "node", "language": "javascript", "input": { "a": 2, "b": 3 } }
  ]
}
```

`runner` 是启动命令。案例通过环境变量接收 `PSIL_CASE_INPUT` / `PSIL_CASE_ID` / `PSIL_PROJECT_ROOT`，
通过 stdout 最后一行 JSON 返回 `{ "ok": true, "output": ... }`。

## 4. 多语言适配原则

测试模块不规定统一测试格式。按项目情况选最有效的方式：

- JS/TS 运行时项目：直接 import 或 vitest；
- Python：pytest / importlib；
- 编译型语言：调 `go test` / `cargo test` 或编译产物；
- 外部服务：HTTP / JSON-RPC 调用。

案例如何耦合源码完全由案例作者决定，骨架不关心。

## 5. 保证等级

| 情况 | guarantee |
|---|---|
| 未链接测试案例 | `declared-interface` |
| 案例执行通过 | `verified-by-test` |
| 案例执行失败 | `declared-interface` + `testReport` 中的失败记录 |

编译只读 `testReport`，不执行测试。
