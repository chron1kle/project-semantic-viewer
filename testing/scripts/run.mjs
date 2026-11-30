import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readBundle, saveBundle, listInterfaces } from './bundle.mjs';

function findManifest(root) {
  for (const name of ['psil-tests/manifest.json', 'tests/psil/manifest.json']) {
    const p = path.join(root, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function runCase(entry, root, timeoutMs = 30000) {
  const file = path.resolve(root, entry.file);
  if (!fs.existsSync(file)) return { status: 'failed', error: 'case file not found: ' + file };
  const runner = entry.runner || (file.endsWith('.py') ? 'python' : 'node');
  const parts = String(runner).split(/\s+/);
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

export function runTests({ bundlePath, projectRoot, timeoutMs = 30000 }) {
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
    const r = runCase(entry, root, timeoutMs);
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
  saveBundle(file, bundle);
  return { file, report };
}

if (process.argv[1] && path.basename(process.argv[1]) === 'run.mjs') {
  const file = process.argv[2];
  const rootArg = process.argv.indexOf('--root');
  const root = rootArg >= 0 ? process.argv[rootArg + 1] : undefined;
  const { report } = runTests({ bundlePath: file, projectRoot: root });
  console.log(JSON.stringify({ out: file, protocol: report.protocol, summary: report.summary }, null, 2));
}
