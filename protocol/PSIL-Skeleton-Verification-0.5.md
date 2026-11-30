# PSIL 骨架验证与 Probe Adapter 0.5

> 三层结构：Bundle（交付物）— 接口骨架（唯一真相源）— 源码（实现）。
> 编译只消费骨架；验证只验证“链接是否真实、能否履职”；两者互不干扰。

## 1. 两个命令

```bash
psil verify <project.bundle.json> [--root <projectDir>] [--out <bundle>]   # 阶段一：验证骨架链接
psil compile <project.bundle.json>                                        # 阶段二：编译骨架为 Twin
psil adapters                                                             # 查看支持语言
```

`verify` 只把报告写入 Bundle 的 `verification` 字段，不改协议、不改源码。
`compile` 只读 `verification`，不读源码；通过的证据升级为 `verified-adapter`，失败保留 `declared-interface`。

## 2. Adapter 声明支持哪些语言

编译器不内置任何语言解析器。每种语言由 adapter 插件支持，插件用同名 JSON 清单声明：

```json
{
  "id": "builtin.python",
  "languages": ["python", "py"],
  "runtime": "python",
  "entry": "python.py",
  "protocol": "psil-probe/0.1",
  "capabilities": ["locate", "invoke"]
}
```

`psil adapters` 返回当前注册清单。未声明的语言会被标为 `no-adapter-for-language`，而不是静默通过。

内置：TypeScript / JavaScript（Node 动态 import）、Python 3（importlib）。
其他语言：新增一个 `*.json` 清单和一个实现 `psil-probe/0.1` 的可执行文件即可。

## 3. 接口夹具：形式化“能否履职”

```json
{
  "id": "if:v/Add@1",
  "links": [{ "file": "src/add.ts", "symbol": "add", "language": "typescript" }],
  "stages": ["stage:v/add"],
  "verification": {
    "match": "deep",
    "fixtures": [
      { "name": "2+3", "input": { "a": 2, "b": 3 }, "expect": { "sum": 5 } }
    ]
  }
}
```

这把“接口方法里写测试案例”标准化为语言无关的数据：输入、上下文、预期输出、匹配方式（deep / subset / contains）。
Adapter 负责在目标语言里找到函数、调用它、把结果以 JSON 返回。

## 4. Probe 协议（psil-probe/0.1）

请求（一行 JSON）：

```json
{ "protocol": "psil-probe/0.1", "op": "invoke", "interface": "if:v/Add@1",
  "link": { "file": "src/add.ts", "symbol": "add", "language": "typescript" },
  "input": { "a": 2, "b": 3 }, "context": {} }
```

响应（一行 JSON）：

```json
{ "ok": true, "output": { "sum": 5 } }
```

## 5. 保证等级

| 情况 | guarantee | 含义 |
|---|---|---|
| 只有骨架声明 | `declared-interface` | 我们声称如此，未验证 |
| Adapter 验证通过 | `verified-adapter` | 真实函数按夹具履职 |
| Adapter 验证失败 | `declared-interface` + 失败报告 | 链接存在但行为不符预期 |

源码注释不再承载架构逻辑，只解释算法技巧；架构与业务取舍全部在接口骨架中声明。
