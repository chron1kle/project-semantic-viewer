import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const VERIFY_PROTOCOL = 'psil-probe/0.1';
const ADAPTER_DIR = path.resolve(import.meta.dirname, '..', 'adapters');

function loadAdapterRegistry() {
  const registryPath = path.join(ADAPTER_DIR, 'registry.json');
  const registry = fs.existsSync(registryPath) ? JSON.parse(fs.readFileSync(registryPath, 'utf8')) : { adapters: [] };
  const manifests = [];
  for (const entry of registry.adapters || []) {
    const file = path.isAbsolute(entry) ? entry : path.join(ADAPTER_DIR, entry);
    if (!fs.existsSync(file)) continue;
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
    manifests.push({ ...manifest, file, entryPath: path.join(path.dirname(file), manifest.entry || '') });
  }
  return { registry, manifests };
}
export function listAdapters() {
  const { registry, manifests } = loadAdapterRegistry();
  return { protocol: registry.protocol, adapters: manifests.map((m) => ({ id: m.id, languages: m.languages, runtime: m.runtime, capabilities: m.capabilities || [], entry: path.relative(ADAPTER_DIR, m.entryPath).split(path.sep).join('/') })) };
}

function adapterFor(interfaceEntry, link) {
  const configured = interfaceEntry.verification?.adapter || link.adapter || null;
  if (configured) {
    const resolved = path.isAbsolute(configured) ? configured : path.resolve(adapterFor.root, configured);
    return { entryPath: resolved, runtime: configured.endsWith('.py') ? 'python' : 'node', id: 'configured', languages: [] };
  }
  const language = String(link.language || interfaceEntry.language || 'unknown').toLowerCase();
  const { manifests } = loadAdapterRegistry();
  return manifests.find((m) => (m.languages || []).some((l) => l.toLowerCase() === language)) || null;
}
adapterFor.root = process.cwd();

function compare(actual, expected, mode = 'deep') {
  if (mode === 'contains') return JSON.stringify(actual).includes(JSON.stringify(expected));
  if (mode === 'subset') {
    if (!expected || typeof expected !== 'object') return JSON.stringify(actual) === JSON.stringify(expected);
    for (const [k, v] of Object.entries(expected)) {
      if (JSON.stringify(actual?.[k]) !== JSON.stringify(v)) return false;
    }
    return true;
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function invokeAdapter(adapter, request, projectRoot, timeoutMs = 30000) {
  const input = JSON.stringify({ protocol: VERIFY_PROTOCOL, ...request }) + String.fromCharCode(10);
  const adapterPath = adapter.entryPath;
  if (adapter.runtime === 'python' || adapterPath.endsWith('.py')) {
    const result = spawnSync('python', [adapterPath], {
      input, encoding: 'utf8', cwd: projectRoot, timeout: timeoutMs,
      env: { ...process.env, PSIL_PROJECT_ROOT: projectRoot },
    });
    if (result.error) return { ok: false, error: String(result.error) };
    try { return JSON.parse((result.stdout || '').trim().split(String.fromCharCode(10)).filter(Boolean).at(-1)); }
    catch { return { ok: false, error: 'invalid adapter output', stdout: result.stdout, stderr: result.stderr }; }
  }
  if (adapterPath.endsWith('.mjs')) {
    const result = spawnSync(process.execPath, [adapterPath], {
      input, encoding: 'utf8', cwd: projectRoot, timeout: timeoutMs,
      env: { ...process.env, PSIL_PROJECT_ROOT: projectRoot },
    });
    if (result.error) return { ok: false, error: String(result.error) };
    const lines = (result.stdout || '').trim().split(String.fromCharCode(10)).filter(Boolean);
    try { return JSON.parse(lines.at(-1)); }
    catch { return { ok: false, error: 'invalid adapter output', stdout: result.stdout, stderr: result.stderr }; }
  }
  const result = spawnSync(adapterPath, [], {
    input, encoding: 'utf8', cwd: projectRoot, timeout: timeoutMs,
    env: { ...process.env, PSIL_PROJECT_ROOT: projectRoot },
  });
  if (result.error) return { ok: false, error: String(result.error) };
  try { return JSON.parse((result.stdout || '').trim().split(String.fromCharCode(10)).filter(Boolean).at(-1)); }
  catch { return { ok: false, error: 'invalid adapter output', stdout: result.stdout, stderr: result.stderr }; }
}

export function verifySkeleton({ bundlePath, projectRoot, timeoutMs = 30000, only = null }) {
  const resolved = path.resolve(bundlePath);
  const bundle = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const protocol = bundle.kind === 'ProjectBundle' ? bundle.protocol : bundle;
  const root = path.resolve(projectRoot || path.dirname(resolved));
  const interfaces = protocol.interfaces || [];
  const results = [];
  let checked = 0, passed = 0, failed = 0, skipped = 0;

  for (const inf of interfaces) {
    const fixtures = inf.verification?.fixtures || [];
    for (const link of inf.links || []) {
      const adapter = adapterFor(inf, link);
      if (!fixtures.length || !adapter) {
        skipped++;
        results.push({ interface: inf.id, file: link.file, symbol: link.symbol, language: link.language || inf.language || 'unknown', status: 'skipped', reason: !fixtures.length ? 'no-fixtures' : 'no-adapter-for-language' });
        continue;
      }
      for (const fixture of fixtures) {
        checked++;
        const request = {
          op: 'invoke',
          interface: inf.id,
          link: { file: link.file, symbol: link.symbol, language: link.language || inf.language, selector: link.selector || null },
          input: fixture.input ?? null,
          context: fixture.context || {},
        };
        const response = invokeAdapter(adapter, request, root, timeoutMs);
        const match = response.ok === true && compare(response.output, fixture.expect, fixture.match || inf.verification?.match || 'deep');
        if (match) passed++; else failed++;
        results.push({
          interface: inf.id,
          file: link.file,
          symbol: link.symbol,
          fixture: fixture.name || null,
          status: match ? 'passed' : 'failed',
          expected: fixture.expect ?? null,
          actual: response.output ?? null,
          error: response.error || null,
          guarantee: match ? 'verified-adapter' : 'verification-failed',
        });
      }
    }
  }

  const report = {
    protocol: VERIFY_PROTOCOL,
    verifiedAt: new Date().toISOString(),
    projectRoot: root,
    source: path.basename(resolved),
    summary: { interfaces: interfaces.length, checked, passed, failed, skipped },
    results,
  };
  return { bundle, report, results };
}

export function writeVerification(bundlePath, report) {
  const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
  if (bundle.kind !== 'ProjectBundle') throw new Error('verification requires a ProjectBundle');
  bundle.verification = report;
  fs.writeFileSync(bundlePath, JSON.stringify(bundle));
  return bundlePath;
}
