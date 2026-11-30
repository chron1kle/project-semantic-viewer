# PSIL Bundle 结构与填写指南

> 由 `get_guidance({topic:'bundle'})` 返回。目标项目只新增一个文件：`project.bundle.json`。

## 1. 顶层结构

```json
{
  "kind": "ProjectBundle",
  "apiVersion": "psil.dev/v0.5",
  "bundleVersion": "0.5.0",
  "project": { "id": "project:<name>", "name": "...", "root": "." },
  "compilerConfig": {
    "compilerVersion": "0.5.0",
    "tsconfig": { "compilerOptions": {}, "include": [], "exclude": [] },
    "trackedGlobs": [],
    "excludedGlobs": [],
    "sourceTsconfig": "tsconfig.psil.json 或 null"
  },
  "protocol": { "...": "Feature-first 声明" },
  "twin": { "...": "编译后产物" },
  "integrity": { "...": "哈希集合" }
}
```

## 2. 字段职责

| 字段 | 角色 | 谁修改 |
|---|---|---|
| `project` | 目标项目身份与根路径（相对 Bundle 所在目录） | Agent / 用户 |
| `compilerConfig` | 内联的 TS 编译配置，替代独立 tsconfig.psil.json | scaffold 生成，可调整 |
| `protocol` | **输入**：Feature / Scenario / Stage / Outcome / Contract / RuntimeModule 声明 | Agent 按引导填写 |
| `twin` | **输出**：编译后的功能地图，含 implementationGraph、证据、路径、诊断 | 编译器写回 |
| `integrity` | 产物哈希，确认同一版本 | 编译器写回 |

`protocol` 与 `twin` 是**依赖关系**：前者是声明，后者是编译结果。
放在同一文件只是为了交付与管理方便，逻辑边界不能混淆。

## 3. 编译配置说明

- `compilerConfig.tsconfig` 完全内联，原 `tsconfig.psil.json` 不再需要独立存在。
- `include` / `exclude` 支持 `**` 通配；编译器在目标目录创建短生命周期临时文件读取它们，结束即删除。
- `trackedGlobs` / `excludedGlobs` 与 tsconfig 的 include/exclude 保持一致；如需只分析部分源码，在这里收窄。

## 4. protocol 最小可用骨架

```json
{
  "apiVersion": "psil.dev/v0.5",
  "kind": "ProjectProtocol",
  "project": { "id": "project:demo", "root": ".", "tsconfig": "tsconfig.psil.json", "trackedGlobs": ["src/**/*.ts"] },
  "actors": [{ "id": "actor:user", "name": "用户" }],
  "channels": [{ "id": "channel:cli", "name": "命令行" }],
  "contracts": [{ "id": "contract:demo/Args@1", "name": "参数", "kind": "input", "fields": ["argv"] }],
  "resources": [], "effects": [],
  "features": [{
    "id": "feature:demo/start", "name": "启动",
    "actors": ["actor:user"], "channels": ["channel:cli"],
    "input": "contract:demo/Args@1",
    "scenarios": ["scenario:demo/start/version"],
    "outcomes": ["outcome:demo/start/version"]
  }],
  "scenarios": [{
    "id": "scenario:demo/start/version", "name": "版本快路径",
    "feature": "feature:demo/start",
    "trigger": { "type": "cli", "operation": "--version", "entry": { "file": "src/index.ts", "symbol": "main" } },
    "context": {}, "input": "contract:demo/Args@1",
    "stages": [
      { "id": "stage:demo/start/version/parse", "name": "解析参数" },
      { "id": "stage:demo/start/version/print", "name": "输出版本", "after": "stage:demo/start/version/parse" }
    ],
    "outcome": "outcome:demo/start/version"
  }],
  "outcomes": [{ "id": "outcome:demo/start/version", "name": "已输出版本", "kind": "success", "externalOutput": { "stdout": "version" } }],
  "annotationIndex": [{ "id": "stage:demo/start/version/parse", "file": "src/index.ts", "symbol": "main" }],
  "runtimeModules": [], "views": []
}
```

## 5. 常见错误

- `features` 为空：`compile_bundle` 会返回 `needs-protocol`，不会生成空壳 Twin。
- 契约只写字符串字段：只能做字段存在性核对；如需完整边界，在 `contracts[].schema` 写 JSON Schema 子集。
- 入口不写 `trigger.entry`：编译器只能靠字面量搜索，容易误匹配。
- 手动删除 `twin`：下次编译会重建；`protocol` 才是必须保留的人工资产。
