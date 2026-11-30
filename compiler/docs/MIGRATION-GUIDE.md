# 从 0.4 证据层迁移到 0.5 功能地图

## 1. 原则

1. **不要给 22000 个符号批量写功能注释。** 先选 10–30 个对外功能，每个 2–10 个 Scenario、100–500 个 Stage、50–200 个 Outcome。
2. 旧 `project.psil.json` 不废弃：它保留为 evidence model；新协议作为 `project.bundle.json` 的 `protocol` 字段。
3. 旧 `project-twin.json` 保留为证据层产物；新 Twin 写入同一个 Bundle 的 `twin` 字段，调用图进入 `implementationGraph`。
4. 迁移器只输出草案，Scenario / Outcome 必须人工确认。

## 2. 步骤

```bash
cd compiler

# 1. 生成旧协议迁移草案（只读，不改原文件）
node bin/psil.mjs migrate example/legacy-project.psil.json --out example/migration-draft.json

# 2. 人工确认草案中的 Scenario.trigger / context、Outcome.kind / externalOutput、
#    Feature.actors / channels / input，并把 apiVersion 改为 psil.dev/v0.5
#    （草案保持 psil.dev/v0.5-draft，编译器不会把草案当成正式协议）

# 3. 给选中的 Stage 添加 @psil.stage 注释；旧 @psil.begin 继续有效但只产生迁移信息诊断

# 4. 编译示例并跑验收
npm run compile
npm test

# 5. 在浏览器中导入 project.bundle.json 进行展示
cd ../frontend && npm run dev
```

## 3. 映射表

| 0.4 | 0.5 | 处置 |
|---|---|---|
| `usecase:*` / `capability:*` Entity | `feature:*` / `stage:*` 草案 | 迁移器生成候选，人工确认语义 |
| `@psil.begin` + `@psil.bind` | `@psil.stage` + `@psil.symbol` | 双语法兼容，旧注释保留 |
| `formal: requires / reads / writes / emits / calls` | Stage 的 `preconditions/reads/writes/effects` | 草案迁移，Claim 下沉为 Stage 证据 |
| `hierarchy/files/entities/relations/facts` | `files/hierarchy` + `implementationGraph` | 从中心降为证据 |
| `project_overview` | `list_features` | 默认入口替换 |
| `get_call_chain` | `get_internal_call_slice(stageId)` | 仅作阶段下钻 |
| Claim 四态验证 | Stage binding + 五层路径 + Claim/Guarantee | 保证纪律不退化 |

## 4. 验收清单

- [ ] 每个 Feature 可以从 Actor / Trigger 解释到 Outcome / External Output；
- [ ] 每个 Feature 至少有成功 + 业务拒绝 + 技术失败中的两类；
- [ ] Scenario 的 Stage 链包含 `after` / 失败映射，地图可直接阅读；
- [ ] 未绑定 Stage 产生 `BINDING_MISSING`，不静默通过；
- [ ] `paths` 至少区分五层，比较结果说明差异层与位置；
- [ ] `list_features` 是默认 Agent 入口，`get_call_chain` 不在工具列表；
- [ ] 主 KPI 不再以文件 / 符号 / 调用数作为核心指标；
- [ ] 完整性 Hash 与查询信封不退化。

## 5. 尚未自动化的部分

- 跨文件数据流、异步事件生产消费链接、CFG / 支配关系；
- 测试名称到 Scenario / Outcome 的自动聚类（当前需要显式 `testEvidence`）；
- OpenTelemetry Trace 采集（当前接受显式 `runtimeEvidence`）；
- 大型项目 10–30 个 Feature 的逐项人工确认。
