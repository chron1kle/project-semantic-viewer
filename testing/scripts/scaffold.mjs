import fs from 'node:fs';
import path from 'node:path';
import { readBundle, findInterface } from './bundle.mjs';

const argv = process.argv.slice(2);
const usage = '用法: node testing/scripts/scaffold.mjs <bundle> <interface-id> [--out <dir>]';
if (argv.includes('-h') || argv.includes('--help')) {
  console.log(usage);
  process.exit(0);
}
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const token = argv[i];
  if (token === '--out') {
    if (argv[i + 1] && !argv[i + 1].startsWith('--')) i++;
    continue;
  }
  if (token.startsWith('--') || token === '-h') continue;
  positional.push(token);
}
const [file, id] = positional;
const outArg = argv.indexOf('--out');
const outDir = outArg >= 0 && argv[outArg + 1] && !argv[outArg + 1].startsWith('--') ? path.resolve(argv[outArg + 1]) : path.resolve('psil-tests');
if (!file || !id) {
  console.error(`缺少必填参数。\n${usage}`);
  process.exit(1);
}
let loaded;
try {
  loaded = readBundle(file);
} catch (error) {
  console.error(`读取 Bundle 失败: ${error?.message || String(error)}`);
  process.exit(1);
}
const { file: resolvedBundleFile, protocol } = loaded;
const projectRoot = path.resolve(path.dirname(resolvedBundleFile), protocol.project?.root || '.');
const target = findInterface(protocol, id);
if (!target) {
  console.error('接口不存在: ' + id);
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const slug = String(target.id).replace(/^if:/, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const language = target.language || (target.links || [])[0]?.language || 'unknown';
const lang = String(language).toLowerCase();
const ext = lang === 'python' ? '.py' : lang === 'go' ? '.go' : '.test.mjs';
const runner = lang === 'python' ? 'python' : lang === 'go' ? 'go run' : 'node';
const casePath = path.join(outDir, slug + ext);
if (!fs.existsSync(casePath)) {
  const content = lang === 'python'
    ? '# TODO: 按接口契约编写断言，调用真实实现\n# 输入通过环境变量 PSIL_CASE_INPUT (JSON) 传入\nimport json, os\n\ndef main():\n    case = json.loads(os.environ.get("PSIL_CASE_INPUT", "{}"))\n    # TODO: invoke real implementation and assert\n    return {"ok": True, "output": None}\n\nif __name__ == "__main__":\n    print(json.dumps(main()))\n'
    : lang === 'go'
      ? [
          'package main',
          '',
          'import (',
          '\t"encoding/json"',
          '\t"io"',
          '\t"os"',
          ')',
          '',
          'func main() {',
          '\t// TODO: 按接口契约编写断言，调用真实实现',
          '\t// 优先从 stdin 读取 JSON；若 stdin 为空，则回退读取环境变量 PSIL_CASE_INPUT',
          '\tvar input map[string]any',
          '\traw, err := io.ReadAll(os.Stdin)',
          '\tif err == nil && len(raw) > 0 {',
          '\t\t_ = json.Unmarshal(raw, &input)',
          '\t} else if env := os.Getenv("PSIL_CASE_INPUT"); env != "" {',
          '\t\t_ = json.Unmarshal([]byte(env), &input)',
          '\t}',
          '\t// TODO: invoke real implementation and assert',
          '\tresult := map[string]any{"ok": true, "output": nil}',
          '\tenc, _ := json.Marshal(result)',
          "\t_, _ = os.Stdout.Write(append(enc, '\\n'))",
          '}',
          '',
        ].join('\n')
      : '// TODO: 按接口契约编写断言，调用真实实现\n// 输入通过环境变量 PSIL_CASE_INPUT (JSON) 传入\nconst input = JSON.parse(process.env.PSIL_CASE_INPUT || "{}");\n// TODO: invoke real implementation\nprocess.stdout.write(JSON.stringify({ ok: true, output: null }) + String.fromCharCode(10));\n';
  fs.writeFileSync(casePath, content);
}
const manifestPath = path.join(outDir, 'manifest.json');
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { cases: [] };
if (!manifest.cases.some((c) => c.id === target.id)) {
  const relToRoot = path.relative(projectRoot, casePath).split(path.sep).join('/');
  const relFile = !relToRoot.startsWith('..') && !path.isAbsolute(relToRoot)
    ? relToRoot
    : path.relative(path.dirname(manifestPath), casePath).split(path.sep).join('/');
  manifest.cases.push({ id: target.id, file: relFile, runner, language });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + String.fromCharCode(10));
}
console.log(JSON.stringify({ caseFile: casePath, manifest: manifestPath, next: '编辑案例文件，再运行 link.mjs 建立链接' }, null, 2));
