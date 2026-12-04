# PSIL 接口骨架（Interface Skeleton）0.5

> 骨架模式让编译**只依赖接口声明**，不读取、不修改目标项目源码。
> 这是多语言支持的基础：链接指向哪个文件、哪个符号、用什么语言，都由接口自己声明。

## 1. 启用方式

在协议的 `protocol` 顶层加入 `interfaces` 数组即可。编译器检测到非空 `interfaces`，或检测到 `protocol.project.subBundles` 非空（父 + 子 Bundle 的顶层协调 Bundle）时，**默认走骨架模式**：

- 不扫描源码，不建 AST，不生成 12 万条 facts；
- 符号、绑定、证据、路径全部来自接口声明；
- `build.mode = 'skeleton'`，`build.extractor = 'interface-skeleton@0.5'`；
- 绑定保证为 `declared-interface`，证据类型为 `interface-declaration`，不伪造 `symbol-resolved`。

需要校验接口链接是否仍与源码一致时，显式运行：

```bash
node bin/psil.mjs compile project.bundle.json --verify-source
```

## 2. 接口结构

```json
{
  "id": "if:demo/Validator@1",
  "name": "校验器接口",
  "language": "python",
  "links": [{
    "file": "app/validators.py",
    "symbol": "validate_request",
    "kind": "function",
    "language": "python",
    "selector": "module.function"
  }],
  "input": "contract:demo/Request@1",
  "output": "contract:demo/Result@1",
  "reads": ["resource:demo/State"],
  "writes": [], "effects": [],
  "failures": [{ "condition": "Invalid", "mapsTo": "outcome:demo/rejected" }],
  "stages": ["stage:demo/submit/validate"],
  "modules": [],
  "calls": [{ "from": "if:demo/Dispatcher@1", "to": "if:demo/Validator@1", "name": "validate_request" }],
  "explain": "校验请求并维护状态边界。"
}
```

## 3. 多语言适配

`links[]` 用四个字段描述任意语言的实现位置：

| 字段 | 含义 |
|---|---|
| `language` | 语言标识，如 `typescript` / `javascript` / `python` / `go` / `rust` / `java` |
| `file` | 相对目标项目根的路径 |
| `symbol` | 符号名，可含限定名，如 `Class.method`、`Dispatcher.Send` |
| `selector` | 可选，说明符号解析规则，如 `module.function` / `type.method` |

符号 ID 形如 `python:app/validators.py#validate_request`，语言前缀避免不同语言同名符号冲突。
编译器**不解析这些源码**，只把它们作为声明性引用写入 Twin；真实存在性由 `--verify-source` 或外部审计负责。

## 4. 与 AST 模式的关系

| 模式 | 触发条件 | 证据来源 | 保证等级 |
|---|---|---|---|
| 骨架（默认） | `interfaces` 非空 | 接口声明 | `declared-interface` |
| 协调 Bundle（骨架） | `interfaces` 为空但 `project.subBundles` 非空；`features / scenarios / outcomes` 保持空数组 | 父子层级与边界声明 | Twin 带 `bundleHierarchy` 摘要，不产生功能级证据 |
| AST | 无 `interfaces` 且无 `project.subBundles` | TypeScript 7 AST 事实 | `symbol-resolved` / `name-resolved` |
| 骨架 + 校验 | `--verify-source` | 接口 + 源码核对 | 校验后可升级 |

骨架模式适合表达“我们对系统的理解”；AST 模式适合自动发现“代码实际做了什么”。两者不混用保证等级。协调 Bundle 的层级字段与诊断码见 `PSIL-Bundle-Hierarchy-0.5.md`。

## 5. 示例

`compiler/example/skeleton-project.psil.json` 是一个无源码目录的多语言骨架示例，包含 TypeScript、Python、Go 三种链接。直接运行：

```bash
cd compiler
node bin/psil.mjs compile example/skeleton-project.psil.json
```

## 6. 行为声明（可选字段）

骨架接口除链接与边界外，还可声明方法**事实上实现的逻辑**：`signature` / `params` / `returns`、`branches[]`（行为不同的分支与判别式）、
`links[].line / endLine / signatureHash`；Contract 增加 `typeRef` / 带类型的 `fields` / `states`。
编译只读这些声明（保证等级 `declared-interface`），生成 `decisions / types / typeStateIndex`，使骨架模式也能回答
“方法按什么条件分支、数据类型有哪些状态、谁处理了某个状态”。完整规范见 `PSIL-Behavior-Declaration-0.5.md`，
示例见 `compiler/example/behavior-project.psil.json`。`--verify-source` 用 AST 核对这些声明是否仍与源码一致。
