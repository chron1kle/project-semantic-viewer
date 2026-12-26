import fs from 'node:fs';
import { query, TOOLS } from './queries.mjs';

const twinPath = process.argv[2];
if (!twinPath) {
  console.error('usage: node src/mcp-server.mjs <project-twin.json>');
  process.exit(1);
}
const loaded = JSON.parse(fs.readFileSync(twinPath, 'utf8'));
const twin = loaded.kind === 'ProjectBundle' && loaded.twin ? loaded.twin : loaded;

const schemas = {
  list_features: { type: 'object', properties: { budget: { type: 'number' } } },
  explain_feature: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, budget: { type: 'number' } } },
  list_scenarios: { type: 'object', properties: { feature: { type: 'string' } } },
  trace_scenario: { type: 'object', required: ['id'], properties: { id: { type: 'string' }, budget: { type: 'number' } } },
  explain_stage: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  compare_declared_and_observed_path: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  get_feature_input_contract: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  get_feature_outcomes: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  get_stage_implementation: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  analyze_feature_impact: { type: 'object', required: ['symbol'], properties: { symbol: { type: 'string' } } },
  get_edit_contract: { type: 'object', required: ['symbol'], properties: { symbol: { type: 'string' } } },
  get_internal_call_slice: { type: 'object', properties: { stageId: { type: 'string' }, symbol: { type: 'string' }, direction: { type: 'string' }, maxDepth: { type: 'number' } } },
  list_runtime_modules: { type: 'object', properties: { budget: { type: 'number' } } },
  explain_runtime_module: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  trace_runtime_module: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  get_runtime_module_contract: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  get_diagnostics: { type: 'object', properties: { severity: { type: 'string', enum: ['info', 'warning', 'error', 'fatal'] } } },
  render_view: { type: 'object', properties: { view: { type: 'string' } } },
  get_stage_flow: { type: 'object', properties: { stageId: { type: 'string' }, id: { type: 'string' }, symbol: { type: 'string' } } },
  explain_symbol: { type: 'object', properties: { symbol: { type: 'string' }, id: { type: 'string' } } },
  list_branches: { type: 'object', properties: { symbol: { type: 'string' }, stageId: { type: 'string' }, q: { type: 'string' }, limit: { type: 'number' } } },
  list_types: { type: 'object', properties: { q: { type: 'string' }, limit: { type: 'number' } } },
  explain_type: { type: 'object', properties: { typeId: { type: 'string' }, type: { type: 'string' }, id: { type: 'string' } } },
};

function respond(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

export function handle(req) {
  if (!req || !req.method) return null;
  if (req.method === 'initialize') {
    return { jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'psil-feature-map', version: twin.formatVersion } } };
  }
  if (req.method === 'tools/list') {
    return { jsonrpc: '2.0', id: req.id, result: { tools: TOOLS.map((name) => ({ name, description: `PSIL 功能地图工具 ${name}`, inputSchema: schemas[name] || { type: 'object' } })) } };
  }
  if (req.method === 'tools/call') {
    const name = req.params?.name;
    const args = req.params?.arguments || {};
    try {
      const data = query(twin, name, args);
      return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: false } };
    } catch (error) {
      return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: `PSIL error: ${error.message}` }], isError: true } };
    }
  }
  if (req.method.startsWith('notifications/')) return null;
  return { jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `method not found: ${req.method}` } };
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    try {
      const response = handle(JSON.parse(line));
      if (response) respond(response);
    } catch (error) {
      respond({ jsonrpc: '2.0', id: null, error: { code: -32700, message: error.message } });
    }
  }
});
