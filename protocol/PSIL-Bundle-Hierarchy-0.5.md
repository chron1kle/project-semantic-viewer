# PSIL Bundle 层级 0.5（父 + 子 Bundle）

> 多个子项目各自维护 Bundle 时，用**顶层协调 Bundle** 统一索引，避免同级 Bundle 互不相属、重复建模。
> 协调 Bundle 只持有索引与边界声明，不复制子 Bundle 的 Feature / Scenario / Stage 实现细节。

## 1. 字段

字段写在 Bundle 的 `protocol.project` 上（编译器以它为准）；外层 `project` 可镜像同一字段，供目录发现使用，两处应保持一致。

| 字段 | 位置 | 含义 |
|---|---|---|
| `subBundles[]` | 父 Bundle 的 `project` | 子 Bundle 索引：`id`、`path` 必填；可选 `name`、`role`、`responsibilities[]`、`boundaries`、`contracts[]`、`nonGoals[]` |
| `coordinates[]` | 父 Bundle 的 `project` | `subBundles` 的别名，两者合并后按 `id|path` 去重；新项目统一用 `subBundles` |
| `parentBundle` | 子 Bundle 的 `project` | 回指父 Bundle：相对路径字符串，或 `{ id, path, role }` |
| `features / scenarios / outcomes` | 协调 Bundle 的 `protocol` | **必须保留空数组**（Schema 必填），不把子 Bundle 的功能抄进父 Bundle |

`path` 相对父 Bundle 所在目录解析；若指向目录，自动追加 `project.bundle.json`。子 Bundle 的 `id` 应与自己 `project.id` 一致，否则产生 `SUB_BUNDLE_ID_MISMATCH` 警告。

`boundaries` 有两种写法：非空字符串数组，或对象 `{ owns, consumes, exposes, implements, forbidden }`（空对象 `{}` 视为未声明有效边界，跨包引用时仍会触发 `SIBLING_BOUNDARY_UNDECLARED`）：

- **`owns`**：该子包拥有的目录/文件 glob；
- **`exposes`（L0 契约 SSOT 定义方）**：仅用于**定义并导出该共享契约规范本身**的协议包（如 `egress-protocol`）；多个子包同时 `exposes` 同一未仲裁契约会触发 `SIBLING_CONTRACT_AMBIGUITY`；
- **`implements`（L2 运行时服务实现方）**：用于**在运行时实现该共享契约或提供对应服务能力**的子包（如 `kv-cache-planner`、`http-transport`），支持契约 ID 字符串或 `{ contract, capability?, role?, explain? }` 对象；允许 `1 个 L0 exposes + 多个 L2 implements` 合法共存，编译器会自动将父级 `boundaries.implements` 与子包自身 `runtimeModules[].provides` 双向合并；
- **`consumes`（消费/调用方）**：支持契约 ID 字符串或 `{ contract, purpose }` 对象（推荐写清 `purpose`）；
- **`forbidden`**：子 Bundle 禁止触碰的源码路径通配（`**`、`*`）。

### 1.1 L0 静态契约与 L2 运行时流向分层可视化

当三方角色按 `exposes`（L0） / `implements`+`provides`（L2 提供方） / `consumes`+`requires`（L2 调用方）声明后：

1. **Draw.io / Mermaid 全景图自动分层**：
   - **L2 → L2 运行时调用边（`runtime-call`）** 与 **能力注入边（`runtime-di`）**：以粗实线主色（Draw.io 翠绿 `#059669` / 靛紫 `#7c3aed`，Mermaid `==>` / `-->`）突出绘制，且同层兄弟包按运行时调用拓扑从上游调用方到下游实现方自动排序；
   - **L0 静态契约依赖边（`contract-dependency`）**：自动降级为浅蓝色细虚线（Draw.io `#93c5fd` `dashed=1`，Mermaid `-.->`），既保留协议归属又不淹没运行时主数据流；
   - 支持 `--edge-filter all|runtime|contracts`（MCP `edgeFilter`）一键只看运行时链路或只看静态契约依赖。
2. **跨包链路查询**：`query_bundle({ operation: "trace_flow", args: { contract, capability, fromBundle, toBundle } })` 可直接输出“L0 定义方 → L2 实现方 → L2 消费/调用方 → 参与接口”的端到端链路。

## 2. 编译与校验

```bash
# 校验：协议 Schema + 层级（路径、环、ID、父指针、兄弟边界）
node compiler/bin/psil.mjs validate project.bundle.json

# 编译：结果写回同一 Bundle，输出含 bundleHierarchy 摘要与 hierarchyDiagnostics
node compiler/bin/psil.mjs compile project.bundle.json
```

协调 Bundle 即使 `interfaces` 为空也按骨架模式编译（`build.mode = 'skeleton'`），产出空的 `features / scenarios / stages / outcomes` 与层级索引；`validate` 在出现 error 级层级诊断时返回非零退出码。

MCP 工具：

- `compile_bundle`：父、子 Bundle 均可编译；返回 `bundleHierarchy` 摘要（`role / subBundleCount / totalDescendants / boundaryStatus`）。未声明 `subBundles` 且 `features` 为空时返回 `needs-protocol`，不编造结果。
- `query_bundle` 的 `operation=hierarchy`：读取已挂载 Twin 的 `bundleHierarchy`（角色、根、父指针、子 Bundle 树、扁平清单、边界校验、同级发现），输出受 `budget` 限制。
- `query_bundle` 的 `operation=brief`：在全景摘要中给出 `hierarchy` 字段（角色、子 Bundle 数、后代总数、边界状态与子 Bundle 角色 / 职责），与功能目录、盲区并列；子 Bundle 无功能数据时按空图谱呈现，不当作“项目没有功能”。
- `get_guidance topic=hierarchy`：返回本规范全文。

## 3. Twin 字段与产物含义

Twin 顶层新增 `bundleHierarchy`；它和既有的 `hierarchy`（目录归属树）是不同字段。主要子字段：

```text
bundleHierarchy:
  role                 coordinator | child | hybrid | standalone
  root                 { id, name, path }
  parentBundle         { id, path, role, resolvedPath, exists } | null
  subBundleCount       直接子 Bundle 数
  totalDescendants     全部后代节点数
  subBundles[]         子树：id / path / role / responsibilities / boundaries / contracts / nonGoals / status / features / contracts / subBundles
  flatSubBundles[]     同一棵树的扁平摘要（含 childCount）
  boundaryVerification { status, checkedLinks, sharedContracts, issues }
  discovery            同级顶层 Bundle 扫描结果（status / topLevelCount / recommendation 等）| null
```

`status` 取 `compiled`（子 Bundle 已有 Twin）或 `uncompiled`。

## 4. 边界声明与诊断码

| 诊断码 | 级别 | 触发条件 |
|---|---|---|
| `MULTIPLE_TOP_LEVEL_BUNDLES` | warning | 发现多个同级顶层 Bundle 且无共同父 Bundle；建议 `ESTABLISH_PARENT_BUNDLE` |
| `SUB_BUNDLE_MISSING` | error | `subBundles[].path` 指向的文件不存在 |
| `SUB_BUNDLE_CYCLE` | error | 父子回指形成环 |
| `SUB_BUNDLE_INVALID` | error | 子 Bundle 不是合法 JSON 对象 |
| `SUB_BUNDLE_ID_MISMATCH` | warning | 声明的 `id` 与子 Bundle `project.id` 不一致 |
| `PARENT_BUNDLE_MISSING` | warning | 子 Bundle 声明的 `parentBundle` 文件不存在 |
| `PARENT_BUNDLE_MISMATCH` | warning | 子 Bundle 的 `parentBundle` 未解析到实际父 Bundle |
| `SIBLING_BOUNDARY_UNDECLARED` | warning | 跨子 Bundle 引用契约或直接引用兄弟 Bundle，但未在父契约或 `subBundles[].boundaries / contracts` 中声明 |
| `SIBLING_BOUNDARY_VIOLATION` | error | 子 Bundle 触碰自己 `boundaries.forbidden` 声明的源码路径 |
| `SIBLING_OWNERSHIP_OVERLAP` | warning | 两个子 Bundle 的 `boundaries.owns` 路径重复或相互包含，父级需要仲裁归属 |
| `SIBLING_CONTRACT_AMBIGUITY` | warning | 两个子 Bundle 同时 `exposes` 同一契约，且父级 `protocol.contracts` 未声明该共享契约 |

边界只做声明级仲裁，不证明业务正确性；warning 如实保留，不自动升级为通过。

## 5. 最小示例

父 Bundle（`project.bundle.json`，`protocol.project` 与外层 `project` 均声明 `subBundles`）：

```json
{
  "kind": "ProjectBundle",
  "apiVersion": "psil.dev/v0.5",
  "bundleVersion": "0.5.0",
  "project": {
    "id": "project:shop",
    "name": "Shop 平台",
    "root": ".",
    "subBundles": [
      {
        "id": "project:checkout",
        "path": "checkout/project.bundle.json",
        "role": "结算",
        "responsibilities": ["订单结算编排", "支付结果落库"],
        "boundaries": {
          "owns": ["checkout/**"],
          "consumes": ["contract:shop/Order@1"],
          "exposes": ["contract:shop/Checkout@1"],
          "forbidden": ["src/payment/**"]
        },
        "contracts": ["contract:shop/Checkout@1"],
        "nonGoals": ["支付渠道内部实现"]
      }
    ]
  },
  "protocol": {
    "apiVersion": "psil.dev/v0.5",
    "kind": "ProjectProtocol",
    "project": {
      "id": "project:shop",
      "name": "Shop 平台",
      "root": ".",
      "subBundles": [
        {
          "id": "project:checkout",
          "path": "checkout/project.bundle.json",
          "role": "结算",
          "responsibilities": ["订单结算编排", "支付结果落库"],
          "boundaries": {
            "owns": ["checkout/**"],
            "consumes": ["contract:shop/Order@1"],
            "exposes": ["contract:shop/Checkout@1"],
            "forbidden": ["src/payment/**"]
          },
          "contracts": ["contract:shop/Checkout@1"],
          "nonGoals": ["支付渠道内部实现"]
        }
      ]
    },
    "contracts": [
      { "id": "contract:shop/Order@1", "name": "订单" },
      { "id": "contract:shop/Checkout@1", "name": "结算结果" }
    ],
    "features": [],
    "scenarios": [],
    "outcomes": []
  },
  "twin": null
}
```

子 Bundle（`checkout/project.bundle.json`，回指父 Bundle）：

```json
{
  "kind": "ProjectBundle",
  "apiVersion": "psil.dev/v0.5",
  "bundleVersion": "0.5.0",
  "project": {
    "id": "project:checkout",
    "name": "结算",
    "root": ".",
    "parentBundle": "../project.bundle.json"
  },
  "protocol": {
    "apiVersion": "psil.dev/v0.5",
    "kind": "ProjectProtocol",
    "project": {
      "id": "project:checkout",
      "name": "结算",
      "root": ".",
      "parentBundle": { "id": "project:shop", "path": "../project.bundle.json", "role": "coordinator" }
    },
    "features": [],
    "scenarios": [],
    "outcomes": []
  },
  "twin": null
}
```

子 Bundle 自己的 `features / scenarios / outcomes` 按正常协议填写（示例中留空只为展示最小结构）；只有顶层协调 Bundle 必须保持三者为空。
