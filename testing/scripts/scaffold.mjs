import fs from 'node:fs';
import path from 'node:path';
import { readBundle, findInterface } from './bundle.mjs';

const [file, id] = process.argv.slice(2);
const outArg = process.argv.indexOf('--out');
const outDir = outArg >= 0 ? path.resolve(process.argv[outArg + 1]) : path.resolve('psil-tests');
if (!file || !id) throw new Error('usage: node scaffold.mjs <bundle> <interface-id> [--out <dir>]');
const { protocol } = readBundle(file);
const target = findInterface(protocol, id);
if (!target) throw new Error('接口不存在: ' + id);
fs.mkdirSync(outDir, { recursive: true });
const slug = String(target.id).replace(/^if:/, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const language = target.language || (target.links || [])[0]?.language || 'unknown';
const ext = language === 'python' ? '.py' : language === 'go' ? '.go' : '.test.mjs';
const casePath = path.join(outDir, slug + ext);
if (!fs.existsSync(casePath)) {
  const content = language === 'python'
    ? '# TODO: 按接口契约编写断言，调用真实实现\nimport json, sys\n\ndef main():\n    case = json.loads(sys.argv[1])\n    # TODO: invoke real implementation and assert\n    return {\"ok\": True, \"output\": None}\n\nif __name__ == \"__main__\":\n    print(json.dumps(main()))\n'
    : '// TODO: 按接口契约编写断言，调用真实实现\n// 输入通过环境变量 PSIL_CASE_INPUT (JSON) 传入\nconst input = JSON.parse(process.env.PSIL_CASE_INPUT || \"{}\");\n// TODO: invoke real implementation\nprocess.stdout.write(JSON.stringify({ ok: true, output: null }) + String.fromCharCode(10));\n';
  fs.writeFileSync(casePath, content);
}
const manifestPath = path.join(outDir, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { cases: [] };
if (!manifest.cases.some((c) => c.id === target.id)) {
  manifest.cases.push({ id: target.id, file: path.relative(path.dirname(manifestPath), casePath).split(path.sep).join('/'), runner: language === 'python' ? 'python' : 'node', language });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + String.fromCharCode(10));
}
console.log(JSON.stringify({ caseFile: casePath, manifest: manifestPath, next: '编辑案例文件，再运行 link.mjs 建立链接' }, null, 2));
