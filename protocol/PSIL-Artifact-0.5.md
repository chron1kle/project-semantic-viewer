# PSIL Feature Twin 0.5（产物契约）

机器可读定义见 `spec/twin-0.5.schema.json`。产物为单文件 JSON，格式 `psil-feature-twin`，版本 `0.5.0`。

## 1. 顶层顺序

```text
format, formatVersion, build, project,
features, scenarios, stages, outcomes,
actors, channels, contracts, resources, effects, entrypoints,
paths, diagnostics, coverage, integrity,
implementationGraph{symbols,calls,references,facts,decisions,types},
bindings, evidence, claims, files, hierarchy, bundleHierarchy, views
```

Twin 顶层字段 `bundleHierarchy` 记录父 + 子 Bundle 索引：`role`（`coordinator` / `child` / `hybrid` / `standalone`）、`root`、`parentBundle`、`subBundleCount`、`totalDescendants`、`subBundles[]`、`flatSubBundles[]`、`boundaryVerification`、`discovery`；与目录归属树 `hierarchy` 是两个不同字段。层级诊断码见 `PSIL-Bundle-Hierarchy-0.5.md`。

`features/scenarios/stages/outcomes` 是默认查询入口；`implementationGraph` 与 `files/hierarchy`
仍然保留，但只在第四层「实现证据」中访问。`decisions` 与 `types` 构成实现细节层：
每个 Stage 的 `implementation` 用符号 ID 链接到方法内分支与对象类型；详见
`PSIL-Implementation-Details-0.5.md`。

## 2. paths

每个 Scenario 一个路径对象：

```json
{
  "declared": ["stage:..."],
  "staticAnnotated": ["stage:..."],
  "staticSliced": ["stage:..."],
  "tested": ["stage:..."],
  "runtime": ["stage:..."],
  "testedEvidenceIds": ["tested:<testCase>:<stageIds>"],
  "runtimeEvidenceIds": ["runtime:<traceId>:<stageIds>"],
  "comparison": {
    "status": "aligned | diverged",
    "layers": {
      "staticSliced": { "stages": [], "missing": [], "extra": [], "orderChanged": [], "status": "aligned | diverged" },
      "tested": { "...": "..." },
      "runtime": { "...": "..." }
    },
    "issues": []
  },
  "guarantees": { "staticAnnotated": "symbol-resolved", "staticSliced": "static-call-present", "tested": "test-case-bound", "runtime": "trace-observed" }
}
```

`declared` 由 `after` DAG 拓扑排序得到；环或未知 `after` 会落入确定性兜底顺序并产生诊断。

## 3. integrity

- `protocolHash`：根协议文件字节 Hash；
- `featureModelHash`：Feature 模型规范化 Hash（新增）；
- `hierarchyRootHash`：层级 Merkle 聚合（0.4 保留）；
- `semanticHashes`：逐文件注释 / 符号签名 / 调用规范化 Hash（0.4 保留）；
- `artifactHash`：除自身外整个 Twin 的规范化 Hash。

## 4. coverage

```text
featureCoverage          有 Actor + Channel + Input + Outcome 的 Feature / 全部 Feature
scenarioCoverage         有 Trigger + Outcome + Stage 链的 Scenario / 全部 Scenario
stageBindingCoverage     有 resolved 绑定的 Stage / 全部 Stage
outcomeEvidenceCoverage  有 tested 或 runtime 证据的 Outcome / 全部 Outcome
branchCoverage           绑定符号含静态 Decision 的 Stage / 有 resolved 绑定的 Stage
typeLinkCoverage         绑定符号含可解析类型引用的 Stage / 有 resolved 绑定的 Stage
semanticCompressionRate  切片实现节点数 / Stage 数
evidenceScale            trackedFiles / symbols / calls / facts / decisions / types（仅证据层规模，不是主 KPI）
typeStateCoverage        已声明状态值中至少被一个分支判别 / 写入的比例（骨架模式）
narrativeCoverage        Feature / Stage 的 explain 覆盖与缺失清单
territory                源文件树的建模覆盖：files / loc / mappedFiles / fileCoverage / locCoverage / byDir[] / unmappedTop[] / declared[]
                         （仅文件列表扫描，不含 AST；编译时项目根不可访问则为 null；project.territory[] 中 out-of-scope 的目录不计入 effectiveFileCoverage）
```

Twin 另有可选顶层字段：`typeStateIndex`（数据类型状态值的判别 / 写入索引）与 `sourceCheck`（`--verify-source` 的核对摘要）。

## 5. claims 与 evidence

Stage 的 `implementedBy` 生成 Claim：`status` 取 `verified/unknown`，`guarantee` 取绑定保证等级，
`evidenceIds` 指向 `evidence` 数组中的 `static-symbol` / `static-slice` 记录。
证据不可从 `staticAnnotated` 自动升级为 `staticSliced`、`tested` 或 `runtime`。
