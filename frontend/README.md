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

点击左侧「导入 Twin / Bundle JSON」或在初始页面选择文件：

- 可直接选择编译器输出的 `project-twin*.json`；
- 也可选择目标项目的单文件 `project.bundle.json`，前端会自动读取其中的 `twin` 字段；
- 文件只在浏览器本地解析，前端不会访问文件系统其他位置。

## 交互

- 左侧：搜索、五层视图导航、功能目录、运行时模块列表。
- 中央：SVG 分层布局，滚轮缩放、拖拽平移、适配/放大/缩小，点击节点下钻。
- 右侧：功能全貌、场景 Stage Chain、五层路径差异、阶段绑定与证据、运行时模块契约。
- 视图：`features`、`feature-chain`、`stage`、`evidence`、`runtime`。

滚轮事件使用原生 `passive:false` 监听，避免在节点文本上拖动时触发 React 被动监听器错误。

## 目录

- `src/views.ts`：从 Twin JSON 投影各视图的节点与边。
- `src/layout.ts`：分层 DAG 布局与边路径。
- `src/components/GraphCanvas.tsx`：交互画布。
- `src/components/Inspector.tsx`：上下文详情面板。
- `vite.config.ts`：Vite 构建与 `dist/frontend` 输出配置。
