import { readBundle, listInterfaces } from './bundle.mjs';

const argv = process.argv.slice(2);
const usage = '用法: node testing/scripts/list.mjs <bundle>';
if (argv.includes('-h') || argv.includes('--help')) {
  console.log(usage);
  process.exit(0);
}
const file = argv.find((x) => !x.startsWith('--'));
if (!file) {
  console.error(`缺少必填的 Bundle 文件参数。\n${usage}`);
  process.exit(1);
}
try {
  const { protocol } = readBundle(file);
  const all = listInterfaces(protocol);
  const pending = all.filter((i) => !i.testRef);
  console.log(JSON.stringify({ total: all.length, linked: all.length - pending.length, pending: pending.map((i) => ({ id: i.id, name: i.name, language: i.language || (i.links || [])[0]?.language || 'unknown', stages: i.stages || [] })) }, null, 2));
} catch (error) {
  console.error(`读取 Bundle 失败: ${error?.message || String(error)}`);
  process.exit(1);
}
