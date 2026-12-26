import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function resolveBundle(p) {
  const file = path.resolve(String(p || ''));
  if (!fs.existsSync(file)) throw new Error('Bundle 不存在: ' + file);
  return file;
}

export function readBundle(p) {
  const file = resolveBundle(p);
  const bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
  const root = bundle.kind === 'ProjectBundle' ? bundle : { protocol: bundle, twin: null };
  if (!root.protocol) throw new Error('Bundle 缺少 protocol');
  return { file, bundle, protocol: root.protocol };
}

export function saveBundle(file, bundle) {
  fs.writeFileSync(file, JSON.stringify(bundle));
}

export function listInterfaces(protocol) {
  return protocol.interfaces || [];
}

export function findInterface(protocol, id) {
  return listInterfaces(protocol).find((i) => i.id === id || i.id.endsWith(':' + id) || i.id.endsWith('/' + id));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const argv = process.argv.slice(2);
  const usage = '用法: bundle.mjs 是 testing/scripts 的共享工具模块（导出 resolveBundle / readBundle / saveBundle / listInterfaces / findInterface），也可传入 <bundle> 查看接口摘要。';
  if (!argv.length || argv.includes('-h') || argv.includes('--help')) {
    if (argv.includes('-h') || argv.includes('--help')) {
      console.log(usage);
      process.exit(0);
    }
    console.error(`缺少参数。\n${usage}`);
    process.exit(1);
  }
  const file = argv.find((x) => !x.startsWith('--'));
  if (!file) {
    console.error(`缺少必填的 Bundle 文件参数。\n${usage}`);
    process.exit(1);
  }
  try {
    const { file: resolved, protocol } = readBundle(file);
    console.log(JSON.stringify({ file: resolved, interfaces: listInterfaces(protocol).length }, null, 2));
  } catch (error) {
    console.error(`读取 Bundle 失败: ${error?.message || String(error)}`);
    process.exit(1);
  }
}
