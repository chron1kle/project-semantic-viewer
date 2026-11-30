# PSIL Diagnostics 0.5（实现契约）

每条诊断包含 `code/severity/message/phase/condition/certainty/guarantee/evidenceIds/responsibility`，
并尽可能附加 `feature/scenario/stage/outcome/layer/stages` 定位字段。

## 1. 规范要求的行为诊断

| Code | Severity | 触发条件 |
|---|---|---|
| `FEATURE_INCOMPLETE` | error | Feature 缺 Actor / Channel / Input / Scenario / Outcome |
| `SCENARIO_INCOMPLETE` | error | Scenario 缺 Trigger / Context / Input / Stage / Outcome |
| `STAGE_UNREACHABLE` | error / warning | `after` 引用未知 Stage，或 Scenario 没有入口点 |
| `STAGE_CYCLE` | error | 未声明的 `after` 环，指出参与 Stage |
| `STAGE_DUPLICATE` | error | Stage ID 全局重复 |
| `BINDING_MISSING` | warning | Stage 没有 resolved 实现绑定；不得静默通过 |
| `BINDING_BROKEN` | error | `@psil.symbol` / annotationIndex 指向的符号不存在 |
| `COMPENSATION_MISSING` | error | `requiresCompensation` 的失败没有补偿 Stage |
| `EFFECT_UNEVIDENCED` | warning | 声明 Effect 但 Stage 没有实现 / 测试 / 运行证据 |
| `OUTCOME_UNREACHABLE` | warning | Outcome 没有任何 Scenario 到达，或缺少 externalOutput |
| `PATH_DIVERGENCE` | warning | 四层路径不一致，逐层给出 `missing/extra/orderChanged` |

## 2. 附加诊断

- `REFERENCE_MISSING`：Actor / Channel / Contract / Effect / Outcome / Scenario 引用不存在。
- `SCHEMA_INVALID`：协议或产物不满足 JSON Schema。
- `MIGRATION_REVIEW_REQUIRED`：发现旧 `@psil.begin` 注释，仍需迁移确认。

## 3. 保证等级纪律

```text
declared < lexical-presence < symbol-resolved < static-call-present
         < test-case-bound < trace-observed
```

- `staticAnnotated` 只能带 `symbol-resolved` / `lexical-presence`；
- `staticSliced` 需要入口切片命中，使用 `static-call-present`；
- `tested` 必须有 `testCase`，`runtime` 必须有 `traceId`；
- `PATH_DIVERGENCE` 不修改任何一层的事实，只报告差异位置。
