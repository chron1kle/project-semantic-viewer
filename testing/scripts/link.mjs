import { readBundle, saveBundle, findInterface } from './bundle.mjs';

const argv = process.argv.slice(2);
const usage = '用法: node testing/scripts/link.mjs <bundle> <interface-id> <case-path>';
if (argv.includes('-h') || argv.includes('--help')) {
  console.log(usage);
  process.exit(0);
}
const [file, id, ref] = argv.filter((x) => !x.startsWith('--'));
if (!file || !id || !ref) {
  console.error(`缺少必填参数。\n${usage}`);
  process.exit(1);
}
try {
  const { bundle, protocol } = readBundle(file);
  const target = findInterface(protocol, id);
  if (!target) {
    console.error('接口不存在: ' + id);
    process.exit(1);
  }
  target.testRef = ref;
  delete target.verification;
  saveBundle(file, bundle);
  console.log(JSON.stringify({ ok: true, id: target.id, testRef: ref }, null, 2));
} catch (error) {
  console.error(`链接测试案例失败: ${error?.message || String(error)}`);
  process.exit(1);
}
