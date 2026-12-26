# PSIL 功能地图前端

独立于编译器 HTML 的前端项目：React + TypeScript + Vite（要求 **Node.js `>= 20.11`**）。它不扫描磁盘、不读取固定路径，只展示用户显式导入的 JSON。

## 启动与访问

> [!NOTE]
> 请勿直接双击打开构建产物 `dist/frontend/index.html`：浏览器在 `file://` 协议下会触发 CORS 限制，影响模块脚本与 `?twin=<url>` 加载。请始终通过本地静态 HTTP 服务访问。

```bash
cd frontend
npm install
npm run dev      # 开发服务：http://localhost:5173
npm run build    # 构建产物输出到 ../dist/frontend/
npm run preview  # 本地 HTTP 预览 dist/frontend/：http://localhost:4173
```

使用已预构建的发布包时，也可用任意本地静态 HTTP 服务（如 `python -m http.server 4173 --directory frontend` 或 `npx serve frontend -l 4173`）托管。

## 数据导入

点击左侧「导入 Twin / Bundle JSON」、拖拽文件到页面，或在初始页面粘贴 / 输入 URL：

- 可直接选择编译器输出的 `project-twin*.json`；
- 也可选择目标项目的单文件 `project.bundle.json`，前端会自动读取其中的 `twin` 字段；
- 支持 `?twin=<url>` 自动加载，便于分享同一份图景；
- 文件只在浏览器本地解析，前端不会访问文件系统其他位置。

## 交互

- 左侧：跨功能 / 阶段 / 条件 / 类型 / 符号搜索、**八个视图**导航、功能目录、类型模型、运行时模块列表。
- 中央：SVG 分层布局，滚轮缩放、拖拽平移、适配画布、居中选中、100% 复位；边标签显示条件 / 失败 / 调用关系；切换到 `hierarchy` 视图时展示父 + 子 Bundle 协调层级。
- 单击节点查看详情，双击下钻；顶部有 `←` / `→` 历史导航与面包屑；快捷键支持 `Alt+ArrowLeft` / `Alt+ArrowRight` 后退与前进、`Esc` 取消选中或返回、`/` 聚焦搜索框。
- 右侧：功能全貌、场景 Stage Chain 与五层路径差异、阶段实现摘要、方法内条件与分支、类型成员与使用点、运行时模块契约。
- **8 个视图**：`features`（功能全景）、`feature-chain`（功能链）、`stage`（阶段详情）、`flow`（实现流）、`types`（类型模型）、`evidence`（实现证据）、`runtime`（运行时模块）、`hierarchy`（Bundle 层级）。

## 目录

- `src/data.ts`：Twin 索引、实体解析与导航目标。
- `src/views.ts`：从 Twin JSON 投影各视图的节点、边与条件标签。
- `src/layout.ts`：分层 DAG 布局、节点尺寸与边几何。
- `src/components/GraphCanvas.tsx`：交互画布（缩放 / 平移 / 悬停高亮 / 历史定位）。
- `src/components/Sidebar.tsx`：导入、搜索、导航与目录。
- `src/components/Inspector.tsx`：功能 / 阶段 / 条件 / 类型 / 符号 / 模块详情。
- `src/components/HierarchyView.tsx`：父 + 子 Bundle 协调层级视图。
- `vite.config.ts`：Vite 构建与 `dist/frontend` 输出配置。
