# PSIL 协议 0.5

本协议目录定义 PSIL v0.5 的机器可读 Schema 与人类可读规范，是编译器的输入契约。

## 文件

- `protocol-0.5.schema.json`：协议 JSON Schema，编译器强校验。
- `twin-0.5.schema.json`：Twin 产物 JSON Schema，编译后自检。
- `PSIL-Feature-Protocol-0.5.md`：Feature / Scenario / Stage / Outcome 协议。
- `PSIL-Stage-Annotations-0.5.md`：`@psil.stage` 与旧 `@psil.begin` 兼容语法。
- `PSIL-Runtime-Modules-0.5.md`：运行时模块协议与 `@psil.module` 语法。
- `PSIL-Interface-Skeleton-0.5.md`：接口骨架协议，多语言支持与不读源码编译。
- `PSIL-Bundle-Hierarchy-0.5.md`：父 + 子 Bundle 分层建模、L0 `exposes` vs L2 `implements` 与边界诊断码。
- `PSIL-Behavior-Declaration-0.5.md`：接口行为声明（分支、判别式、数据类型 `states`、叙事与盲区 `territory`）。
- `PSIL-Test-Cases-0.5.md`：接口测试案例规范（`testRef` 链接到目标项目的 `psil-tests/`）。
- `PSIL-Diagnostics-0.5.md`：行为与运行时诊断码。
- `PSIL-Implementation-Details-0.5.md`：方法内分支（Decision）、对象类型（TypeRecord）与 Stage 实现摘要。
- `PSIL-Artifact-0.5.md`：Twin 产物结构、五层路径、完整性与 KPI。

## 构建

```bash
npm run build   # 复制到 ../dist/protocol/
```

协议本身不依赖编译器或前端；编译器按 Schema 校验输入，前端只消费编译器输出的 Twin / Bundle JSON。
