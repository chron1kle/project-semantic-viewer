#!/usr/bin/env node
import { readDoc, listDocs } from './docs.mjs';
import { inspectProject, scaffoldBundle, compileBundleTool, syncProjectBundle, verifyBundleTool, fullBundleTool, draftInterfacesTool } from './bundle-tools.mjs';
import { mountBundle, queryBundle, unmountBundle, listSessions, OPERATIONS } from './runtime-tools.mjs';

const MOUNT_WARNING = 'IMPORTANT: 挂载后 Bundle 会一直常驻运行时，直到调用方显式调用 unmount_bundle。不再使用时必须主动解除挂载（可传 all=true 卸载全部），不要依赖自动清理。';

const tools = [
  {
    name: 'inspect_project',
    description: '只读分析目标项目目录：文件统计、入口候选、tsconfig、已有 Bundle、@psil 注释数量，并返回适配引导文档。不修改任何文件。',
    inputSchema: {
      type: 'object',
      required: ['projectDir'],
      properties: {
        projectDir: { type: 'string', description: '目标项目目录的绝对路径' },
        maxScan: { type: 'number', description: '最多扫描的源码文件数，默认 300' },
      },
    },
    handler: async (a) => await inspectProject(a),
  },
  {
    name: 'get_guidance',
    description: '返回协议规范与适配引导文档全文。topic 可选：onboarding / bundle / annotations / operations / testing / protocol / stage-annotations / runtime-modules / granularity / behavior / draft / interfaces / hierarchy / diagnostics / artifact / schema / twin-schema / all。',
    inputSchema: {
      type: 'object',
      required: ['topic'],
      properties: {
        topic: { type: 'string', enum: ['onboarding', 'bundle', 'annotations', 'operations', 'testing', 'protocol', 'stage-annotations', 'runtime-modules', 'granularity', 'behavior', 'draft', 'interfaces', 'hierarchy', 'diagnostics', 'artifact', 'schema', 'twin-schema', 'all'] },
      },
    },
    handler: async (a) => readDoc(a.topic),
  },
  {
    name: 'scaffold_bundle',
    description: '在目标项目目录生成 project.bundle.json 骨架（含内联 tsconfig 与空协议）。已存在时默认不覆盖，除非 force=true。生成后仍需按引导文档完善协议与注释。',
    inputSchema: {
      type: 'object',
      required: ['projectDir'],
      properties: {
        projectDir: { type: 'string' },
        projectId: { type: 'string', description: '可选，默认 project:<目录名>' },
        name: { type: 'string' },
        force: { type: 'boolean', description: '是否覆盖已有 bundle，默认 false' },
      },
    },
    handler: async (a) => await scaffoldBundle(a),
  },
  {
    name: 'compile_bundle',
    description: '编译指定 Bundle 并把 Twin 写回同一文件，返回路径、覆盖率与诊断摘要。骨架模式默认不读源码；代码迭代/重构后需防漂移校对（检查行号、签名、漏写分支或新增状态）时可传 verifySource=true，核对全通过的接口升级为 verified-source。日常或非 TS/JS 项目无需开启。协议为空或非法时返回引导而不是编造结果。',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string', description: 'project.bundle.json 的绝对路径' },
        verifySource: { type: 'boolean', description: '代码改动后按需开启：用 TS7 AST 核对骨架声明与源码是否一致（防漂移校对，等同 --verify-source）；日常或非 TS/JS 骨架请保持 false' },
      },
    },
    handler: async (a) => await compileBundleTool(a),
  },
  {
    name: 'draft_interfaces',
    description: '用 TS7 AST 为接口骨架“打机械草稿”：提取行号、签名、行为不同的分支、类型状态判别式与写入，以及全仓判别了已声明类型但尚无接口的候选方法（candidates）。适用场景：(1) 存量 TS/JS 项目冷启动补全接口行为；(2) 排查某数据类型状态是否漏建入口。职责边界：只负责机械事实，不替代人工/Agent 补业务语义（states.meaning、mapsTo Outcome、explain）。传 apply=true 时非破坏性合并（不覆盖已有 authored 分支）；只读理解项目或非 TS/JS 项目无需调用。',
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string', description: 'project.bundle.json 或 protocol JSON 的绝对路径' },
        projectRoot: { type: 'string', description: '源码根目录，默认取协议 project.root' },
        apply: { type: 'boolean', description: '是否将缺失的行号 / 分支(source=drafted) / 状态域非破坏性合入 Bundle；默认 false 只返回草稿供审阅' },
        candidates: { type: 'boolean', description: '是否扫描全仓查找“判别了已声明类型但尚无接口”的方法（默认 true；大仓库可传 false 仅起草已链接接口）' },
      },
    },
    handler: async (a) => await draftInterfacesTool(a),
  },
  {
    name: 'sync_project_bundle',
    description: '主入口：接受项目目录路径，生成或更新 bundle 并返回 bundle 文件位置。未适配时生成骨架并返回详尽引导；已适配时编译更新。phase 可选 auto / inspect / scaffold / compile。' + MOUNT_WARNING,
    inputSchema: {
      type: 'object',
      required: ['projectDir'],
      properties: {
        projectDir: { type: 'string' },
        phase: { type: 'string', enum: ['auto', 'inspect', 'scaffold', 'compile'], description: '默认 auto' },
        projectId: { type: 'string' },
        name: { type: 'string' },
        force: { type: 'boolean' },
      },
    },
    handler: async (a) => await syncProjectBundle(a),
  },
  {
    name: 'verify_bundle',
    description: '模式二：只执行目标项目 psil-tests 中的测试案例（由 testing 工作流生成与维护），把 testReport 写回 Bundle。不编译。',
    inputSchema: {
      type: 'object', required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string' },
        projectRoot: { type: 'string', description: '目标项目根目录，默认 Bundle 所在目录' },
      },
    },
    handler: async (a) => await verifyBundleTool(a),
  },
  {
    name: 'full_bundle',
    description: '模式三：先执行测试案例验证，再编译骨架为 Twin。测试失败不阻断编译，但 testReport 如实记录。',
    inputSchema: {
      type: 'object', required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string' },
        projectRoot: { type: 'string' },
      },
    },
    handler: async (a) => await fullBundleTool(a),
  },
  {
    name: 'mount_bundle',
    description: '加载一个 Twin / ProjectBundle 文件路径进入运行时会话，返回 overview。' + MOUNT_WARNING,
    inputSchema: {
      type: 'object',
      required: ['bundlePath'],
      properties: {
        bundlePath: { type: 'string', description: 'Bundle 或 Twin JSON 的绝对路径' },
        sessionId: { type: 'string', description: '会话 ID，默认 default；可挂载多个实例' },
      },
    },
    handler: async (a) => mountBundle(a),
  },
  {
    name: 'query_bundle',
    description: '查询已挂载的孪生图景。初次了解项目先调 brief（一跳获取功能目录、模块、数据模型、盲区与缺口）；再按需用 locate 反查、coverage_map 看盲区、flow/branches/type 下钻方法分支与类型状态、interfaces/interface 看骨架。operation 支持：' + OPERATIONS.join(' / ') + '。返回受预算限制的 JSON 文本，避免大产物冲爆上下文。',
    inputSchema: {
      type: 'object',
      required: ['operation'],
      properties: {
        sessionId: { type: 'string', description: '默认 default' },
        operation: { type: 'string', enum: OPERATIONS },
        budget: { type: 'number', description: '输出字符预算，默认 20000，上限 200000' },
        args: {
          type: 'object',
          description: 'operation 参数：id / feature / severity / limit / q / tool / args 等',
          properties: {
            id: { type: 'string' },
            feature: { type: 'string' },
            severity: { type: 'string', enum: ['error', 'warning', 'info', 'fatal'] },
            q: { type: 'string' },
            query: { type: 'string' },
            limit: { type: 'number' },
            offset: { type: 'number', description: 'operation=interfaces 分页起点' },
            stage: { type: 'string' },
            stageId: { type: 'string' },
            symbol: { type: 'string' },
            file: { type: 'string', description: 'operation=locate 时的源码文件路径（子串匹配）' },
            type: { type: 'string', description: 'operation=branches 时按数据类型过滤判别式' },
            value: { type: 'string', description: 'operation=branches 时按状态值过滤判别式' },
            typeId: { type: 'string', description: 'operation=type 时的类型 ID 或名称' },
            tool: { type: 'string', description: 'operation=raw 时指定 compiler 查询工具名' },
            args: { type: 'object' },
          },
        },
      },
    },
    handler: async (a) => await queryBundle(a),
  },
  {
    name: 'unmount_bundle',
    description: '解除挂载。传 sessionId 卸载单个会话；传 all=true 卸载全部。' + MOUNT_WARNING,
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        all: { type: 'boolean' },
      },
    },
    handler: async (a) => unmountBundle(a),
  },
  {
    name: 'list_sessions',
    description: '列出当前仍在运行时中的 Bundle 会话，用于确认哪些文件需要手动解除挂载。',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => listSessions(),
  },
];

const byName = new Map(tools.map((t) => [t.name, t]));

function respond(message) {
  process.stdout.write(JSON.stringify(message) + String.fromCharCode(10));
}

export function handle(req) {
  if (!req || !req.method) return null;
  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0', id: req.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'psil-semantic-viewer', version: '0.5.0' },
      },
    };
  }
  if (req.method === 'ping') return { jsonrpc: '2.0', id: req.id, result: {} };
  if (req.method === 'tools/list') {
    return {
      jsonrpc: '2.0', id: req.id,
      result: { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) },
    };
  }
  if (req.method === 'tools/call') {
    const name = req.params?.name;
    const args = req.params?.arguments || {};
    const tool = byName.get(name);
    if (!tool) {
      return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'unknown tool: ' + name }], isError: true } };
    }
    return Promise.resolve(tool.handler(args))
      .then((data) => ({
        jsonrpc: '2.0', id: req.id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: false },
      }))
      .catch((error) => ({
        jsonrpc: '2.0', id: req.id,
        result: { content: [{ type: 'text', text: 'PSIL MCP error: ' + (error?.message || String(error)) }], isError: true },
      }));
  }
  if (req.method.startsWith('notifications/')) return null;
  return { jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'method not found: ' + req.method } };
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf(String.fromCharCode(10))) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let response;
    try {
      response = handle(JSON.parse(line));
    } catch (error) {
      respond({ jsonrpc: '2.0', id: null, error: { code: -32700, message: error.message } });
      continue;
    }
    Promise.resolve(response).then((r) => { if (r) respond(r); });
  }
});

process.stderr.write('[psil-mcp] ready; tools=' + tools.length + String.fromCharCode(10));
