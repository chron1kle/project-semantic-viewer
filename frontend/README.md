# PSIL 功能地图前端

独立于编译器 HTML 的前端项目：React + TypeScript + Vite。它不扫描磁盘、不读取固定路径，只展示用户显式导入的 JSON。

## 启动

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
npm run build    # 产物输出到 ../dist/frontend/
```

## 数据导入

点击左侧「导入 Twin / Bundle JSON」、拖拽文件到页面，或在初始页面粘贴 / 输入 URL：

- 可直接选择编译器输出的 `project-twin*.json`；
- 也可选择目标项目的单文件 `project.bundle.json`，前端会自动读取其中的 `twin` 字段；
- 支持 `?twin=<url>` 自动加载，便于分享同一份图景；
- 文件只在浏览器本地解析，前端不会访问文件系统其他位置。

## 交互

- 左侧：跨功能 / 阶段 / 条件 / 类型 / 符号搜索、七个视图导航、功能目录、类型模型、运行时模块列表。
- 中央：SVG 分层布局，滚轮缩放、拖拽平移、适配画布、居中选中、100% 复位；边标签显示条件 / 失败 / 调用关系。
- 单击节点查看详情，双击下钻；顶部有 ← / → 历史导航与面包屑，`Esc` 返回，`/` 聚焦搜索。
- 右侧：功能全貌、场景 Stage Chain 与五层路径差异、阶段实现摘要、方法内条件与分支、类型成员与使用点、运行时模块契约。
- 视图：`features`、`feature-chain`、`stage`、`flow`（实现流）、`types`（类型模型）、`evidence`、`runtime`。

## 目录

- `src/data.ts`：Twin 索引、实体解析与导航目标。
- `src/views.ts`：从 Twin JSON 投影各视图的节点、边与条件标签。
- `src/layout.ts`：分层 DAG 布局、节点尺寸与边几何。
- `src/components/GraphCanvas.tsx`：交互画布（缩放 / 平移 / 悬停高亮 / 历史定位）。
- `src/components/Sidebar.tsx`：导入、搜索、导航与目录。
- `src/components/Inspector.tsx`：功能 / 阶段 / 条件 / 类型 / 符号 / 模块详情。
- `vite.config.ts`：Vite 构建与 `dist/frontend` 输出配置。
