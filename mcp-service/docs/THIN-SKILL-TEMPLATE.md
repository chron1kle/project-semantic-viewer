# 薄 Skill 模板参考（通用 MCP / Coding Agent 客户端）

> 用途：各 MCP / Coding Agent 客户端的本地 Skill 只需保留**薄概述 + 核心禁读红线 + 引导调用 MCP `get_guidance({ topic: "skill" })`**，避免各客户端各自复制维护数百行完整规范产生漂移。
> 接入某具体客户端时，按该客户端要求补齐 YAML frontmatter（如 `name` / `description` / `argument-hint`），正文可直接复用下方模板。

---

```markdown
---
name: project-semantic-viewer
description: 通过 psil-semantic-viewer MCP 与 PSIL v0.5 工具链跟进项目开发周期，支持四条工作流：(A) 已有 Bundle 只读快速上手；(B) 以现有骨架为信任源的合规检查；(C) 骨架过期/缺失时从头建立骨架与测试；(D) 只读导出 Draw.io / Mermaid 流程图。
---

# Project Semantic Viewer

> **单一事实源（SSOT）**：完整全局工作流规范（Step 0 路由、A/B/C/D 规程、14 个 MCP 工具读写副作用分类、CLI 兜底路径、多进程并发安全边界与细分 topic 索引）统一由 `psil-semantic-viewer` MCP 承载。
> **进入任一工作流前，必须先调用 MCP 工具 `get_guidance({ topic: "skill" })` 获取最新完整规范**（注：不同客户端可能为工具名加上客户端前缀，调用时匹配当前会话已注册的工具名即可）。

## 四条工作流速览

| 工作流 | 定位 | 骨架地位 | 读源码 | 改文件 |
|---|---|---|---|---|
| **A 快速上手** | 读 Bundle 了解现状 | 只读信息源 | ❌（仅点名符号/流程图模块审计时定向读） | ❌ |
| **B 合规检查** | 以骨架为准核对测试与代码 | **信任源** | ✅ 定向 | 代码、测试（严禁改骨架） |
| **C 从头建立** | 骨架过期/缺失，重新归纳 | 不信任，仅作线索 | ✅ 全面 | 骨架、测试、明显源码错误 |
| **D 导出流程图** | 导出 Draw.io / Mermaid | 只读信息源 | ❌ | 仅输出同目录 1:1 流程图 |

## 核心红线（未加载完整规范前亦不可违反）

1. **严禁整文件读取 `*.bundle.json`**：必须通过 `mount_bundle` → `query_bundle` 分片查询；结束或异常退出前**必须**调用 `unmount_bundle({ all: true })`。
2. **A 只读 / B 禁改骨架 / D 同目录 1:1**：A 不得因担心过期而读码核实；B 严禁修改 `protocol` 或调用 `draft_interfaces({ apply: true })`；D 默认在被指定骨架同目录生成 1 份图（Draw.io 优先）。
3. **严禁编造证据与空壳测试**：未实跑不得写 `verified-by-test`；编译存在 `error`（或 `strict` 门禁未通过）不得视为完成。
```
