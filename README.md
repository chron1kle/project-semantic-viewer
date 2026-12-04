# PSIL 项目行为地图

> 把代码库编译成一张“功能行为孪生图景”：不是只看函数怎么调用，而是看系统对外做什么、每条路径怎么走完、内部模块如何协作。

## 为什么做这个项目

读一个陌生项目时，人最想知道的通常不是“哪个函数调用了哪个函数”，而是：

- 这个系统对外提供哪些功能？
- 一个请求从入口进来，经过哪些业务步骤，最后产生什么结果？
- 失败、超时、权限拒绝时走的是哪条路径？
- 那些被反复复用的内部模块，谁在什么条件下调用它们，输入从哪来、输出到哪去、和哪些状态联动？

传统调用图回答不了这些问题。PSIL 的做法是：用一套轻量的协议与注释把“功能边界”声明出来，再用编译器把真实代码的证据绑定上去，生成一份可查询的 JSON 孪生文件。人和 AI Agent 都可以基于这份图景理解、审计和修改项目。

## 它有什么特色

1. **功能优先**：图谱以 Feature / Scenario / Stage / Outcome 为根目录，调用图退到 `implementationGraph` 里，只在需要下钻时出现。
2. **证据有纪律**：每条路径分五层对照——声明、注解、静态切片、测试、运行时。没有测试或 Trace 就如实标为缺口，不把静态推断冒充“已验证”。
3. **运行时模块是一等公民**：回调、注册表、传输层、文件存储、后台任务等都能回答“谁调用、条件是什么、输入从哪来、输出去哪、与什么状态联动”。
4. **可下钻到方法内部，且看行为不看体量**：Stage 绑定到真实符号后，可声明方法在链路上实现的行为不同的分支（`interface.branches[]`），以及条件判别了哪个已声明数据类型的哪个状态（判别式 `discriminants`、Contract 的 `states` 状态域）；编译生成 Decision、类型记录与 `typeStateIndex`（每个状态值被谁判别 / 写入、哪些状态无人处理）。AST 模式另可自动抽取方法内 `if / switch / try / loop / ternary`；`draft` 用 AST 起草声明建议稿，`--verify-source` 核对声明是否过期。
5. **盲区可见**：`coverage.territory` 按目录统计有多少源文件被建模，`project.territory[]` 显式声明未建模目录；`brief` / `locate` 在无命中时提示可能落在未建模区域，不把“图景里没有”冒充“项目里没有”。
6. **父 + 子 Bundle 分层建模**：每个 Bundle 仍是单文件；顶层协调 Bundle 用 `project.subBundles` 索引子 Bundle 的路径、职责与边界，子 Bundle 用 `project.parentBundle` 回指。协调 Bundle 的 `features / scenarios / outcomes` 保持空数组，不复制子 Bundle 的实现细节，规范见 `protocol/PSIL-Bundle-Hierarchy-0.5.md`。
7. **给 Agent 用的 MCP 服务**：可以让 Agent 直接分析项目、生成 Bundle、挂载查询这张图谱；`brief` 一次给出全景，`locate` / `coverage_map` 反查与看盲区，深粒度查询提供 `flow / symbol / branches / types / type / granularity`。
8. **可交互的前端**：不是静态图片，而是能缩放、拖拽、搜索、历史导航、双击下钻的画布，右侧面板展示链路、契约、条件分支、类型、证据与诊断。
9. **三层解耦**：Bundle、接口骨架、源码彼此独立。骨架（接口注释）是唯一真相源，编译只读骨架；AST 只做起草与核对，不产生独立数据段；独立的 `testing/` 模块引导编写测试案例，案例放在目标项目 `psil-tests/` 并由接口 `testRef` 链接，`psil verify` 执行案例、`psil compile` 只消费报告。

## 五分钟看效果

发布包可附带一份演示文件 `demo.bundle.json`（约 100MB，来自一个真实大型项目的完整孪生图景）；源码仓库默认不包含该大文件。

```bash
cd frontend
npm install
npm run dev
```

浏览器打开 `http://localhost:5173`，点击左侧的「导入 Twin / Bundle JSON」，选择根目录的 `demo.bundle.json`。

你会看到：

- 10 个 Feature、31 个 Scenario、121 个 Stage、31 个 Outcome；
- 25 个运行时模块，覆盖 CLI 引导、查询循环、工具执行、MCP、Bridge、记忆、会话、Swarm、AutoDream 等；
- 每个节点都能点开看详情，包括绑定符号、证据、失败映射与五层路径差异。

前端不扫描磁盘，页面只读取你选中的那个 JSON。演示文件较大，首次解析可能需要几秒。

## 界面怎么用

- **左侧**：导入文件、搜索功能/场景/阶段/条件/类型/模块、切换七个视图、浏览功能目录、类型模型与运行时模块清单。
- **中间**：分层画布，滚轮缩放、拖拽平移，点击节点继续下钻。
- **右侧**：Inspector。点功能看全貌，点场景看 Stage 链与五层路径，点阶段看绑定与证据，点运行时模块看触发条件、输入来源、格式契约、输出消费者和状态联动。

七个视图分别是：`features`（功能全景）、`feature-chain`（功能链）、`stage`（阶段详情）、`flow`（实现流：方法内条件与分支）、`types`（类型模型：成员与使用点）、`evidence`（实现证据）、`runtime`（运行时模块）。

## 给自己的项目生成一份图谱

最简单的方式是通过 MCP 服务让 Agent 来做：先把 `mcp-service/.mcp.json` 中的 `<项目根>` 替换为本机实际路径，复制进 MCP 客户端配置。Agent 拿到这些工具后：

1. 调用 `sync_project_bundle` 传入项目目录，它会先分析结构；
2. 项目尚未适配时，工具会返回 `needs-adaptation` 和引导文档，指导梳理对外功能、设计 Feature/Scenario/Stage/Outcome、给真实函数补 `@psil.stage` / `@psil.module` 注释；
3. 完善后再次调用 `compile_bundle`，编译结果写回同一个 Bundle；
4. 调用 `mount_bundle` 挂载后，**先用 `query_bundle` 读 `brief`**：一次拿到项目目的、功能目录、运行时模块、数据模型（含状态域）、盲区与叙事缺口；再用 `locate` 从关键词 / 文件 / 符号反查，`coverage_map` 看按目录的建模覆盖，`flow` / `branches` / `type` 看方法内分支与数据类型状态；`interfaces` / `interface` 读取接口骨架；
5. 不用了必须显式 `unmount_bundle`。

也可以手动做：按 `protocol/` 下的规范编辑 Bundle 的 `protocol` 字段，在源码里加注释，然后在 `compiler/` 目录运行 `npm run compile` 编译示例，或用 CLI 编译自己的 Bundle。

编译器自带的示例项目在 `compiler/example/`，运行 `npm test` 与 `npm run test:mcp` 查看验收结果。当前基线：compiler 117+40、MCP 78（以实际 `npm test` / `npm run test:mcp` 输出为准）。

## 它是怎么实现的

整条链路分五层：

1. **声明层**：`protocol/` 定义 JSON Schema 与规范。Feature 描述对外能力，Scenario 描述触发与路径，Stage 描述业务步骤，Outcome 描述外部结果，Contract / Resource / Effect 描述边界。源码注释用 `@psil.stage`、`@psil.branch` 和 `@psil.module` 把声明绑到真实符号与业务分支。
2. **证据层**：`compiler/` 用 TypeScript 7 的 AST API 抽取符号、调用、引用、方法内 Decision、对象类型与 facts。每个绑定都带 `guarantee`，如 `symbol-resolved`、`name-resolved`、`static-call-present`、`static-observed`，不静默升级。
3. **细节层**：Stage 的实现摘要链接到 `implementationGraph.decisions`（条件 / 分支 / 调用 / return / throw）与 `types`（成员 / 文档 / 使用点）；`@psil.branch` 声明与静态条件对齐，未匹配时产生 `BRANCH_DECLARED_ONLY`。
4. **编译层**：入口发现 → Stage 绑定 → 从入口切片 → 语义折叠 → 出口解析 → 五层路径对照 → 诊断 → 分层哈希。几百个实现节点折叠成几十个 Stage，图谱因此可读。
5. **消费层**：前端把 Twin 投影成七个视图；MCP 服务把同一份 Twin 暴露成可查询的工具，包括方法流与类型下钻。两者都不修改产物。

产物是可移植的 JSON：协议、编译配置、功能模型、实现图、证据、路径和诊断都在里面，换机器也能直接用。

## 目录结构

```text
protocol/      协议 Schema 与规范，编译器的输入契约
compiler/      编译器、CLI、查询工具、验收示例
frontend/      React + Vite 展示前端
mcp-service/   MCP 服务与 Agent 引导文档
demo.bundle.json  根目录演示数据
```

根目录下 `npm run build` 会把五个子项目分别构建到 `dist/protocol/`、`dist/compiler/`、`dist/frontend/`、`dist/mcp-service/`、`dist/testing/`，每个目录都带 README。

## 需要知道的边界

- 这份图谱保证的是**结构自洽与实现可审计**：声明、绑定、调用、路径、证据之间是否对得上。
- 它不能单凭静态分析证明业务正确性、性能、安全或外部世界真实行为；没有测试与 Trace 的地方，诊断会如实标出缺口。
- 项目不自动生成测试逻辑：`testing/` 模块只产出带 TODO 的案例草稿，断言与调用方式由人或 Agent 按接口契约编写；案例放在目标项目 `psil-tests/`，由 `verify` 实跑、`compile` 消费报告。没有通过的测试案例，接口保证等级只停留在 `declared-interface`。

演示用的 `demo.bundle.json` 只是展示形态，不代表本仓库源码依赖该项目；发起新项目时请生成自己的 Bundle。
