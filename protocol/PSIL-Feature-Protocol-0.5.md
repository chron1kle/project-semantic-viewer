# PSIL Feature Protocol 0.5（实现契约）

机器可读定义见 `spec/protocol-0.5.schema.json`；编译器在 `validateModel` 中强制校验。

## 1. 中心模型

```text
F : (Input, Context, State₀) → (Output, State₁, Effects)
Result = success | rejected | failed | timed-out | partial | deferred
```

Feature 的第一等字段：`id/name/actors/channels/input/scenarios/outcomes`。
`actors`、`channels`、`input`、`scenarios`、`outcomes` 都是必填且非空；`input` 必须指向已声明的 contract。

## 2. Scenario

必填：`id/name/feature/trigger/context/input/stages/outcome`。

- `trigger.type`：`http | cli | message | cron | ui | failure | file | rpc | event | unknown`；`operation` 是入口字面量（如 `POST /api/orders`、`billing.statement.uploaded`）。
- `trigger.entry`：可选但强烈推荐，形如 `{ "file": "src/entrypoints/cli.tsx", "symbol": "main" }`。编译器优先使用显式入口做切片，并用 AST 校验符号存在；未声明时才按 `operation` 字面量做边界发现。大型项目中字面量可能出现在多个文件，显式入口可避免误匹配。
- `stages[].after` 必须引用同一 Scenario 中已存在的 Stage；跨 Scenario 只允许出现在 `failure.compensation`。
- `stages[]` 可声明 `inputs/outputs/reads/writes/effects/stateTransition/failures/preconditions/postconditions`。
- `failures[]`：`{condition, mapsTo, compensation?, retryPolicy?, requiresCompensation?}`。`requiresCompensation: true` 时必须有补偿 Stage，否则 `COMPENSATION_MISSING`。

## 3. Stage ID 与注释引用

Stage ID 全局唯一，形如 `stage:<namespace>/<feature>/<step>`。
`@psil.stage scenario:ordering/submit-order/success#authorize-payment` 会在该 Scenario 内解析到对应 Stage；
也接受完整 Stage ID 或唯一的短名后缀。

## 4. Outcome

必填：`id/name/kind/externalOutput`。`kind` 取 `success/rejected/failed/timed-out/partial/deferred`。
`externalOutput` 至少包含一个可观察字段（`httpStatus`、`errorCode`、`contract`、`event`、`file`、`ui`、`note`）。
声明但没有任何 Scenario 到达的 Outcome 产生 `OUTCOME_UNREACHABLE`。

## 5. 行为关系族

```text
ACTOR --initiates--> FEATURE        TRIGGER --starts--> SCENARIO
FEATURE --hasScenario--> SCENARIO   SCENARIO --startsAt--> STAGE
STAGE --then--> STAGE               STAGE --mayFailWith--> FAILURE
FAILURE --mapsTo--> OUTCOME         FAILURE --compensatedBy--> STAGE
STAGE --implementedBy--> SYMBOL     OUTCOME --testedBy--> TEST
SCENARIO --observedIn--> TRACE
```

`CALLS` 仅出现在 `implementationGraph`，用于解释 `implementedBy` 之后的内部细节。

## 6. 测试与运行证据

```json
"testEvidence": [{ "testCase": "...", "stageIds": ["stage:..."], "file": "...", "line": 42 }],
"runtimeEvidence": [{ "traceId": "...", "sampled": true, "stageIds": ["stage:..."] }]
```

缺少 `testCase` / `traceId` 的条目不会进入对应路径层，也不会提升 Outcome 的证据覆盖率。

## 7. 视图声明

默认视图：`view:features`、`view:feature-chain`、`view:stage`、`view:flow`、`view:types`、`view:evidence`、`view:runtime`；可在协议 `views` 中覆盖。
