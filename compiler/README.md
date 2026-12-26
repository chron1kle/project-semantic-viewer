# PSIL 编译器 0.5

Feature-first 项目行为地图编译器：用 0.5 功能模型接管 0.4 证据能力。
输入协议来自 `../protocol/`，输出可写入目标项目的单文件 Bundle。要求 **Node.js `>= 20.11`**。

## TypeScript 探测与双引擎回退

AST 编译、`draft` 起草与 `--verify-source` 源码核对按以下顺序自动探测 TypeScript：

1. 优先加载 **TypeScript 7**（`typescript/dist/api/sync/api.js` 与 `typescript/dist/ast/index.js`）；
2. 自动回退加载 **TypeScript 5.x**（`typescript/lib/typescript.js`，检索包内、目标项目祖先目录与全局 `node_modules`）；
3. 两者均未找到时，AST 编译降级为词法解析并在产物中标注保证等级；纯骨架模式（不开启 `--verify-source`）不依赖 TypeScript。

## 目录职责

- `src/`：编译器、注释解析、AST 事实聚合、路径对照、诊断、查询、MCP、地图。
- `bin/psil.mjs`：CLI。
- `scripts/`：构建脚本。
- `tests/`：示例项目验收。
- `example/`：三个 Feature 的回归样例，以及多语言骨架样例 `skeleton-project.psil.json`。

## 常用命令

```bash
cd compiler
npm test
npm run compile
node bin/psil.mjs compile example/skeleton-project.psil.json   # 骨架模式（默认不读源码）
node bin/psil.mjs draft example/behavior-verify.psil.json [--apply] [--no-candidates]  # AST 起草 branches / discriminants / states（详见 docs/DRAFT-AND-VERIFY.md）
node bin/psil.mjs compile example/behavior-verify.psil.json --verify-source [--strict] [--dry-run] [--now YYYY-MM-DD]  # 核对源码、严格门禁与只读演练
node bin/psil.mjs verify example/testing-case.bundle.json [--root <projectDir>] [--strict] [--verify-source] [--dry-run] [--now YYYY-MM-DD]  # 执行独立测试案例
node bin/psil.mjs validate example/project.psil.json          # 校验协议 Schema 与多包层级规则
node bin/psil.mjs migrate example/legacy-project.psil.json [--out migration-draft.json]  # 0.4 协议迁移草稿
node bin/psil.mjs export-mermaid <project.bundle.json> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--format markdown|mermaid] [--direction TB|LR] [--no-contracts] [--out <path.md>] [--json]
node bin/psil.mjs export-drawio <project.bundle.json> [--mode auto|single|recursive] [--depth -1] [--detail overview|interfaces|detailed|flow] [--layout deps-top|ui-top] [--edge-filter all|runtime|contracts] [--no-contracts] [--out <path.drawio>] [--json]
node bin/psil.mjs flow example/project-twin.json stage:ordering/submit-order/validate-cart
node bin/psil.mjs symbol example/project-twin.json "ts:src/order.ts#validateCart"
node bin/psil.mjs types example/project-twin.json
node bin/psil.mjs mcp example/project-twin.json               # 遗留只读 MCP 服务（23 工具；完整 14 工具主服务见 ../mcp-service/）
npm run build           # 复制到 ../dist/compiler/
```

## 单文件 Bundle

目标项目只需要一个新增 JSON：

```text
<目标项目>/project.bundle.json
  ├─ kind/project/bundleVersion
  ├─ compilerConfig.tsconfig   # 内联的 TS 编译配置
  ├─ protocol                  # Feature / Scenario / Stage / RuntimeModule 声明
  └─ twin                      # 编译后 Twin（含 implementationGraph、证据、路径、诊断）
```

多 Bundle 项目改用父 + 子结构：顶层协调 Bundle 的 `protocol.project.subBundles` 索引各子 Bundle，子 Bundle 用 `project.parentBundle` 回指；协调 Bundle 的 `features / scenarios / outcomes` 保持空数组。每个 Bundle 仍是单文件，规范见 `../protocol/PSIL-Bundle-Hierarchy-0.5.md`。

`project.psil.json` 是声明（输入），`project-twin.json` 是编译结果（输出）；二者是依赖关系。
Bundle 把它们放在同一物理文件里，但逻辑上仍保持输入 / 输出分离，避免互相覆盖时丢失声明。

编译时，编译器在目标目录创建短生命周期临时 tsconfig 与协议文件，编译完成后删除；
目标项目目录不会产生额外残留文件。使用 `--dry-run` 时不会写回 Bundle / `--out` 或测试报告，但仍会短暂写删上述临时配置文件。

> **导出说明**：`export-mermaid` 与 `export-drawio` 传入 `--out <path>` 或 `--json` 时输出结构化统计摘要而非完整图表正文；`--edge-filter` 支持 `all` / `runtime` / `contracts`。
> **门禁说明**：`--strict` 将未豁免的阻断级诊断升格为 `error` 并令 `twin.releaseGate.passed === false`、退出码为 `1`；`--now YYYY-MM-DD` 用于注入安全风险过期的 UTC 基准日期。

## 设计原则

- 根索引：`features/scenarios/stages/outcomes`，调用图降级为 `implementationGraph`。
- 证据：AST 事实、Claim/Guarantee、五层路径与完整性 Hash 不退化。
- 运行时模块：条件、输入来源、格式标准、输出消费者、状态联动均可追溯。
- 实现细节层：`Decision` 记录方法内条件 / 分支 / 调用 / 出口，`types` 记录对象类型成员、用途与使用点；声明分支用 `@psil.branch` 对齐。
- 不伪造测试 / Trace 证据；缺口通过 `PATH_DIVERGENCE` 显式报告。

规范见 `../protocol/README.md`。前端项目见 `../frontend/README.md`。
