# PSIL 运行时模块 0.5（实现契约）

> 功能地图回答“系统对外做什么”；运行时模块回答“内部这些被复用的执行单元到底如何运转”。
>
> 运行时模块不是第 50 个 Feature，而是跨 Feature / Scenario / Stage 复用的执行单元：
> 回调、闭包、注册表、传输层、文件存储、状态容器、后台任务、错误映射器等。

## 1. 协议结构

```json
"runtimeModules": [
  {
    "id": "runtime:sample-cli/ToolExecutor",
    "name": "工具执行器",
    "kind": "execution",
    "symbols": [{ "file": "src/services/tools/toolExecution.ts", "symbol": "runToolUse" }],
    "conditions": ["tool resolved and permission granted"],
    "inputs": [{ "source": "QueryEngineLoop", "contract": "contract:tool/ToolUse@1" }],
    "outputs": [{ "destination": "runtime:sample-cli/SessionTranscriptStore", "consumer": "feature:sample-cli/dispatch-tool" }],
    "consumers": ["feature:sample-cli/dispatch-tool"],
    "contracts": ["contract:tool/ToolResult@1"],
    "provides": [{ "capability": "tool-executor", "contract": "contract:tool/ToolResult@1", "facet": "toolExecutor", "explain": "对外提供工具分发与执行能力分面" }],
    "requires": [{ "capability": "http-transport", "contract": "contract:federation/HttpWire@1", "purpose": "发送底层 HTTP 请求并执行重试拦截" }],
    "state": [{ "resource": "resource:tools/Registry", "mode": "read" }],
    "features": ["feature:sample-cli/dispatch-tool"],
    "explain": "解析工具名、回退别名、执行并产生工具结果消息。"
  }
]
```

`id` 必须以 `runtime:` 开头，`symbols` 至少一项。

### 1.1 `provides[]` 与 `requires[]` 跨包能力自动配对

在多包分层架构（如微内核 + L0 协议包 + L2 功能模组）中，运行时模块通过对称的 `provides` 与 `requires` 建立跨包依赖注入与调用拓扑：

- **`provides[]`**：声明当前模块向宿主或其他模块暴露的能力槽位，字段为 `{ capability, contract?, facet?, explain? }`。编译器在联邦构图时会自动将其与父级协调器 `subBundles[].boundaries.implements` 双向合并到 `capabilityProviders` 与 `contractImplementers`。
- **`requires[]`**：声明当前模块依赖的外部运行时能力，字段为 `{ capability, contract?, targetProjectId?, purpose?, optional? }`。当未显式填写 `targetProjectId` 时，构图器与 `trace_flow` 会自动按 `capabilityProviders.get(req.capability)` → `contractImplementers.get(req.contract)` 解析目标 L2 提供方子包。

## 2. 注释语法

```ts
/**
 * @psil.module runtime:sample-cli/SessionTranscriptStore
 * @psil.symbol recordTranscript
 * @psil.when a persisted conversation turn completes
 * @psil.from QueryEngine.submitMessage
 * @psil.contract contract:conversation/StreamMessage@1
 * @psil.to resource:session/Transcript
 * @psil.consumer feature:sample-cli/run-conversation
 * @psil.state resource:session/Transcript write
 * @psil.explain 将消息前缀写入 JSONL，并维护继续对话所需的父链。
 */
```

| 标签 | 含义 |
|---|---|
| `@psil.module <id>` | 开始一个运行时模块块 |
| `@psil.symbol <name>` | 绑定实现符号（可重复） |
| `@psil.when <text>` | 触发条件（谁在什么情况下调用） |
| `@psil.from <source>` | 输入来源（调用者、通道、文件或模块） |
| `@psil.contract <contract-id>` | 输入 / 输出格式标准引用 |
| `@psil.to <destination>` | 输出去向 |
| `@psil.consumer <id>` | 下游消费者（Feature / Outcome / 模块） |
| `@psil.state <resource> read|write|read-write|effect` | 运行时状态联动 |
| `@psil.implements <feature-id>` | 该模块支撑的功能 |
| `@psil.explain <text>` | 业务 / 系统意义说明 |

注释块可与 `@psil.stage` 共存；编译器会分别产出 Stage 绑定与 Runtime Module 绑定。

## 3. 编译器聚合

对每个模块，编译器从 0.4 AST 事实层自动补齐：

- `callers`：调用该模块符号的调用点，含 caller、file、line、condition、decisionId、guarantee；
  `condition` 是调用点所在分支的完整条件路径（如 `payment.declined → then`），不是声明字段；
- `callees`：模块内部发出的调用，含 callee、targetSymbol、location、condition、decisionId；
- `branches` / `decisionIds` / `typeIds`：模块符号内部的条件分支与对象类型链接，供深粒度视图下钻；
- `inputSources`：协议声明的输入 + 调用者所在 Stage + 调用点文件；
- `outputConsumers`：协议声明的输出 / 消费者 + 调用者 Stage 对应的 Feature；
- `stateLinks`：声明的状态 + 绑定 Stage 的 reads / writes / effects；
- `features` / `stages`：通过实现绑定反向关联到功能模型；
- `evidenceIds` / `guarantee`：继承 Stage 证据与保证等级，不伪造升级；
- `symbolIds` / `unresolvedSymbols`：符号解析结果。

## 4. 诊断

| Code | Severity | 触发条件 |
|---|---|---|
| `RUNTIME_MODULE_UNRESOLVED` | error | 声明的 `file + symbol` 在 AST 中不存在 |
| `RUNTIME_INPUT_UNRESOLVED` | warning | `contracts` 引用了未声明的 Contract |
| `RUNTIME_OUTPUT_UNCONSUMED` | warning | 声明输出但没有消费者或调用者 Stage |
| `RUNTIME_STATE_UNEVIDENCED` | warning | 声明状态联动但既无证据也无调用 / 被调用关系 |

## 5. 查询与地图

- `list_runtime_modules`：模块目录（条件、输入、输出、状态、保证等级）；
- `explain_runtime_module`：模块详情 + 证据 + 关联 Stage / Feature；
- `trace_runtime_module`：调用者 → 模块 → 被调用者 + 输入 / 输出 / 状态；
- `get_runtime_module_contract`：输入格式标准、输出消费者、状态契约、必须维持的兼容面；
- `view:runtime`：默认展示调用者 / 条件 → 输入 → 模块 → 输出消费者 → 状态联动。

调用图仍然只通过 `get_internal_call_slice` 下钻；运行时模块视图提供的是带语义边界的子图，而不是全仓调用毛线团。
