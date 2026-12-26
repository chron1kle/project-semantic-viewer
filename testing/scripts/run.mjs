import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readBundle, saveBundle, listInterfaces } from './bundle.mjs';

function findManifest(root) {
  for (const name of ['psil-tests/manifest.json', 'tests/psil/manifest.json']) {
    const p = path.join(root, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function parseRunnerArgs(runner) {
  const input = String(runner || '').trim();
  const parts = [];
  let current = '';
  let quote = null;
  let inToken = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < input.length && (input[i + 1] === '"' || input[i + 1] === '\\' || /\s/.test(input[i + 1]))) {
        current += input[++i];
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '\\' && i + 1 < input.length && (/\s/.test(input[i + 1]) || input[i + 1] === '"' || input[i + 1] === "'")) {
      current += input[++i];
      inToken = true;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        parts.push(current);
        current = '';
        inToken = false;
      }
    } else {
      current += ch;
      inToken = true;
    }
  }
  if (quote) throw new Error(`runner 引号未闭合: ${input}`);
  if (inToken) parts.push(current);
  return parts;
}

function runCase(entry, root, timeoutMs = 30000, manifestDir = null) {
  let file = path.resolve(root, entry.file);
  if (!fs.existsSync(file) && manifestDir) {
    const fallback = path.resolve(manifestDir, entry.file);
    if (fs.existsSync(fallback)) file = fallback;
  }
  if (!fs.existsSync(file)) return { status: 'failed', error: 'case file not found: ' + file };
  const runner = entry.runner || (file.endsWith('.py') ? 'python' : file.endsWith('.go') ? 'go run' : 'node');
  let parts;
  try {
    parts = parseRunnerArgs(runner);
  } catch (error) {
    return { status: 'failed', error: error?.message || String(error) };
  }
  if (!parts.length) return { status: 'failed', error: 'empty runner command' };
  const cmd = parts.shift();
  const args = [...parts, file];
  const result = spawnSync(cmd, args, {
    cwd: root, encoding: 'utf8', timeout: timeoutMs,
    env: { ...process.env, PSIL_PROJECT_ROOT: root, PSIL_CASE_INPUT: JSON.stringify(entry.input || {}), PSIL_CASE_ID: entry.id },
  });
  if (result.error) return { status: 'failed', error: String(result.error) };
  let output = null, ok = result.status === 0;
  try { output = JSON.parse((result.stdout || '').trim().split(String.fromCharCode(10)).filter(Boolean).at(-1)); ok = output?.ok === true && ok; }
  catch { output = (result.stdout || '').trim().slice(0, 1000); }
  return { status: ok ? 'passed' : 'failed', output, error: output?.error || (result.stderr || '').trim().slice(0, 1000) || null, exitCode: result.status };
}

export function runTests({ bundlePath, projectRoot, timeoutMs = 30000, dryRun = false }) {
  const { file, bundle, protocol } = readBundle(bundlePath);
  const root = path.resolve(projectRoot || path.dirname(file));
  const manifestPath = findManifest(root);
  const interfaces = listInterfaces(protocol);
  const manifest = manifestPath ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : { cases: [] };
  const cases = manifest.cases || [];
  const byId = new Map(cases.map((c) => [c.id === undefined ? c.interface : c.id, c]));
  const results = [];
  let passed = 0, failed = 0, skipped = 0;

  for (const inf of interfaces) {
    if (!inf.testRef) {
      skipped++;
      results.push({ interface: inf.id, status: 'skipped', reason: 'no-testRef' });
      continue;
    }
    const entry = byId.get(inf.id) || { id: inf.id, file: inf.testRef, runner: inf.runner || null };
    const r = runCase(entry, root, timeoutMs, manifestPath ? path.dirname(manifestPath) : null);
    if (r.status === 'passed') passed++; else failed++;
    results.push({ interface: inf.id, testRef: inf.testRef, ...r });
  }

  const report = {
    protocol: 'psil-test-report/0.1',
    generatedAt: new Date().toISOString(),
    projectRoot: root,
    manifest: manifestPath ? path.relative(root, manifestPath).split(path.sep).join('/') : null,
    summary: { interfaces: interfaces.length, passed, failed, skipped },
    results,
  };
  bundle.testReport = report;
  delete bundle.verification;
  if (!dryRun) saveBundle(file, bundle);
  return { file, report, dryRun: Boolean(dryRun), written: !dryRun };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const argv = process.argv.slice(2);
  const usage = '用法: node testing/scripts/run.mjs <bundle> [--root <projectDir>] [--dry-run]';
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(usage);
    process.exit(0);
  }
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--root') {
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) i++;
      continue;
    }
    if (token.startsWith('--') || token === '-h') continue;
    positional.push(token);
  }
  const file = positional[0];
  if (!file) {
    console.error(`缺少必填的 Bundle 文件参数。\n${usage}`);
    process.exit(1);
  }
  const rootArg = argv.indexOf('--root');
  const root = rootArg >= 0 && argv[rootArg + 1] && !argv[rootArg + 1].startsWith('--') ? argv[rootArg + 1] : undefined;
  const dryRun = argv.includes('--dry-run');
  try {
    const { report, written } = runTests({ bundlePath: file, projectRoot: root, dryRun });
    console.log(JSON.stringify({ out: file, dryRun, written, protocol: report.protocol, summary: report.summary }, null, 2));
  } catch (error) {
    console.error(`执行失败: ${error?.message || String(error)}`);
    process.exit(1);
  }
}
