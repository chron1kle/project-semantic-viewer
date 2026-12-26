import { readBundle, listInterfaces } from './bundle.mjs';

const argv = process.argv.slice(2);
const usage = '用法: node testing/scripts/coverage.mjs <bundle>';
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
  const linked = all.filter((i) => i.testRef);
  console.log(JSON.stringify({ total: all.length, linked: linked.length, coverage: all.length ? Number((linked.length / all.length).toFixed(3)) : 0, unlinked: all.filter((i) => !i.testRef).map((i) => i.id) }, null, 2));
} catch (error) {
  console.error(`读取 Bundle 失败: ${error?.message || String(error)}`);
  process.exit(1);
}
