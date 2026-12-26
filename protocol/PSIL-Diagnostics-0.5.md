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
| `PATH_DIVERGENCE` | warning | 五层路径不一致，逐层给出 `missing/extra/orderChanged` |

## 2. 附加诊断

- `REFERENCE_MISSING`：Feature / Scenario / Interface（`input`、`output`、`stage`/`stages`、`modules`、`failures[].mapsTo`/`outcome`、`calls[].from`/`to`、`branches[].arms[].mapsTo`）/ RuntimeModule（`requires[].contract`、`requires[].targetProjectId`、`inputs[].contract`）引用的目标实体不存在（多包模式下自动合并父级协调器与兄弟子包共享契约作用域）。
- `SCHEMA_INVALID`：协议或编译产物 Twin 不满足 `protocol-0.5.schema.json` / Twin Schema。
- `MIGRATION_REVIEW_REQUIRED`：发现旧 `@psil.begin` 注释，仍需迁移确认。
- `SHALLOW_SKELETON_INTERFACE` (warning)：纯骨架模式下，非协议包（非 `*-protocol`）的接口直接绑定类级符号且 `branches`、`calls`、`failures` 均为空，提示按职责拆分为方法级接口。
- `CLASS_LEVEL_LINK` (warning，`--verify-source`)：接口直接链接到含 ≥2 个非平凡方法的 `ClassDeclaration`，并在诊断字段 `methods` 中给出建议拆分的 `ClassName.methodName` 清单。
- `EMPTY_BRANCHES_ON_LARGE_SYMBOL` (warning，`--verify-source`)：接口链接的可执行符号包含 ≥3 个显著分支，或源码跨度 ≥50 LOC 且含 ≥1 个显著分支，但接口 `branches` 为空。
- `DEPENDENCY_POLICY_VIOLATION` (warning)：`package.json` 依赖或源码导入违反 `project.dependencyPolicy`（`zeroRuntimeDeps`、`allowedWorkspaceDeps`、`forbiddenWorkspaceDeps`）。
- `INVARIANT_VIOLATION` (warning)：源码导入、重导出或硬编码字面量违反 `project.invariants`（`forbidImportPatterns`、`forbidExportFrom`、`requireNoHardcodedKinds`）。
- `INTERFACE_EXPLAIN_MISSING` / `BRANCH_EXPLAIN_MISSING` / `CONTRACT_EXPLAIN_MISSING` (info)：骨架接口、业务分支或 Contract 缺少实质业务 `explain` 说明（不可仅重复名称或代码条件），会影响可读性与流程图可视化导出质量。
- `ALL_DRAFTED_INTERFACE` (warning，`strict` 下升格为 error)：接口存在分支且 100% 标记为 `source: "drafted"` 且没有任何分支具备实质业务 `explain`（除非显式声明 `gatePolicy.allowAllDraftedInterfaces: true`）。
- `NARRATIVE_COVERAGE_LOW` (info/warning，`strict` 下升格为 error)：当存在分支或接口（`total > 0` 且 `ratio !== null`）时，叙事覆盖率低于 `gatePolicy.minNarrativeCoverage`（合法区间 `[0, 1]`，超界报 `SCHEMA_INVALID`）；未配置显式阈值时，分支存在但有效叙事为 0 即触发。
- `OUTCOME_EVIDENCE_ZERO` (warning，`strict` 下升格为 error)：非协调器包存在 `outcomes` 但 `outcomeEvidenceCoverage === 0`（或低于 `gatePolicy.minOutcomeEvidenceCoverage`）。
- `SECURITY_RISK_SCHEMA_INVALID` (error)：`project.knownSecurityRisks[]` 缺少必填字段（`id`、`severity`、`owner`、`expiresAt`、`summary`）或 `expiresAt` 不是合法的 `YYYY-MM-DD` 日历日期（拒绝 `2026-02-30` 等自动进位日期）。
- `SECURITY_RISK_EXPIRED` (warning，`strict` 下升格为 error)：`project.knownSecurityRisks[]` 中条目未关闭且按 UTC 日期严格过期（`expiresAt < today`，支持 CLI `--now YYYY-MM-DD` / API `now` 注入基准日；到期当日 `expiresAt === today` 仍视为未过期）。
- `SECURITY_RISK_IN_NON_GOALS` (warning，`strict` 下升格为 error)：`project.nonGoals` 文本命中高危安全风险关键词（如 RCE、沙箱逃逸、鉴权缺失、SSRF、命令注入、路径穿越等），要求迁移到结构化的 `project.knownSecurityRisks`。
- `EXTERNAL_DEPENDENCY_UNCONTRACTED` (warning，`strict` 下升格为 error)：`project.architecture` 或 `subBundles` 中标记为仓外依赖（`external: true` 或 `dirs: []`）但未声明对应 `externalContracts` / `wireContracts`。
- `INVARIANT_UNVERIFIED` (warning，`strict` 下升格为 error)：`project.invariants.rules` 或 `invariants.crossPackage` 中的跨包不变量缺少 `verification` / `verificationRef` / `testRef` 验证依据；其 `participants` 若不在联邦作用域或当前接口集合内，同时触发 `REFERENCE_MISSING`。
- `TERRITORY_UNCOVERED_SCRIPTS` (warning，`strict` 下升格为 error)：项目 `scripts/` 目录下存在未被 `territory` 覆盖且未在 `gatePolicy.exemptScripts` 豁免的脚本源码文件（基于完整未映射列表统计，不受 `unmappedTop` 前 20 条截断影响）。
- 骨架模式下（`mode === "skeleton"`）未接入静态切片与运行时 trace 的空数据源层导致的 `PATH_DIVERGENCE` 降级为 `info`；同时单数 `interface.stage` 与双形态 `interface.failures[]`（`{ condition, mapsTo }` 或 `{ code, when, outcome }`）自动归一化，不产生假性 `BINDING_MISSING`。

## 3. 保证等级纪律

```text
declared < lexical-presence < symbol-resolved < static-call-present
         < test-case-bound < trace-observed
```

- `staticAnnotated` 只能带 `symbol-resolved` / `lexical-presence`；
- `staticSliced` 需要入口切片命中，使用 `static-call-present`；
- `tested` 必须有 `testCase`，`runtime` 必须有 `traceId`；
- `PATH_DIVERGENCE` 不修改任何一层的事实，只报告差异位置。

## 4. 严格发布门禁（`--strict` / `twin.releaseGate`）

- 可通过 CLI `psil compile <bundle> --verify-source --strict [--dry-run] [--now YYYY-MM-DD]`、`psil verify <bundle> --strict [--now YYYY-MM-DD]`、MCP `compile_bundle` / `verify_bundle` / `full_bundle` 参数 `strict` / `dryRun` / `now`，或协议字段 `project.gatePolicy`（`{ mode: "strict" }` 或 `{ strict: true }`）启用严格门禁。
- 严格模式下，`STRICT_BLOCKER_CODES`（`LINK_STALE`、`REFERENCE_MISSING`、`EMPTY_BRANCHES_ON_LARGE_SYMBOL`、`OUTCOME_EVIDENCE_ZERO`、`ALL_DRAFTED_INTERFACE`、`NARRATIVE_COVERAGE_LOW`、`SECURITY_RISK_SCHEMA_INVALID`、`SECURITY_RISK_EXPIRED`、`SECURITY_RISK_IN_NON_GOALS`、`EXTERNAL_DEPENDENCY_UNCONTRACTED`、`INVARIANT_UNVERIFIED`、`TERRITORY_UNCOVERED_SCRIPTS`）中未被豁免的诊断统一升格为 `error` 并令 `twin.releaseGate.passed === false` 及 CLI 退出码为 `1`；其中 `EMPTY_BRANCHES_ON_LARGE_SYMBOL` 可通过 `gatePolicy.exemptLargeSymbols` 显式豁免。
- `--dry-run` / `dryRun: true` 保证不写回 Bundle、`--out` 或测试报告（仅编译阶段仍会在目标目录短时写删临时 `.psil-bundle-*` 配置文件）。
