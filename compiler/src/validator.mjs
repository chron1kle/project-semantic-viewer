import fs from 'node:fs';
import path from 'node:path';
import { diag, stableIds, normalizeFailureEntry, walk, slash, glob } from './util.mjs';
import { checkProtocol } from './schema.mjs';
import { detectStageCycles } from './paths.mjs';
import { isCoordinatorProtocol, validateBundleHierarchy } from './hierarchy.mjs';
import { normalizeInterfaceStages, resolveInterfaceRef } from './skeleton.mjs';
import { resolveStrictMode } from './release-gate.mjs';

const VALID_SECURITY_SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
const NON_GOAL_SECURITY_RES = [
  /\b(?:rce|ssrf|command\s+injection|shell:\s*true|sandbox\s+escape|auth(?:entication|orization)?\s+bypass|unauthenticated|fail[-\s]?open|blacklist\s+bypass|privilege\s+escalation|path\s+traversal|arbitrary\s+(?:file|command|code)\s+(?:read|write|exec(?:ution)?))\b/i,
  /(?:远程代码执行|命令注入|沙箱逃逸|内核级?沙箱|容器级?.*(?:沙箱|隔离)|鉴权缺失|未鉴权|零鉴权|认证绕过|权限绕过|正则.*(?:黑名单|拦截|启发式)|黑名单绕过|白名单.*放行|未配置.*放行|空白名单|任意文件读写|路径穿越|提权|暂缓修复|高危.*安全.*豁免)/,
];

export function parseIsoCalendarDate(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  return { y, m: mo, d, iso: `${m[1]}-${m[2]}-${m[3]}` };
}

function resolveNowIsoDate(nowOption) {
  if (typeof nowOption === 'string') {
    const direct = parseIsoCalendarDate(nowOption);
    if (direct) return direct.iso;
    const prefix = parseIsoCalendarDate(nowOption.slice(0, 10));
    if (prefix) return prefix.iso;
  }
  if (nowOption instanceof Date && !Number.isNaN(nowOption.getTime())) {
    return nowOption.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

export function validateSecurityRisks(protocol, options = {}) {
  const diagnostics = [];
  const risks = [];
  const strict = resolveStrictMode(protocol, options);
  const scopeId = protocol?.project?.id || 'project';
  const todayIso = resolveNowIsoDate(options.now);

  const rawRisks = protocol?.project?.knownSecurityRisks;
  if (rawRisks !== undefined) {
    if (!Array.isArray(rawRisks)) {
      diagnostics.push(diag(
        'SECURITY_RISK_SCHEMA_INVALID',
        'error',
        `$.project.knownSecurityRisks must be an array`,
        { condition: 'SECURITY_GOVERNANCE', scope: scopeId, responsibility: 'protocol-author' },
      ));
    } else {
      for (const [idx, item] of rawRisks.entries()) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          diagnostics.push(diag(
            'SECURITY_RISK_SCHEMA_INVALID',
            'error',
            `$.project.knownSecurityRisks[${idx}] must be an object`,
            { condition: 'SECURITY_GOVERNANCE', scope: scopeId, responsibility: 'protocol-author' },
          ));
          continue;
        }
        const missing = [];
        if (typeof item.id !== 'string' || !item.id.trim()) missing.push('id');
        if (!VALID_SECURITY_SEVERITIES.has(item.severity)) missing.push('severity(critical|high|medium|low)');
        if (typeof item.owner !== 'string' || !item.owner.trim()) missing.push('owner');
        if (typeof item.summary !== 'string' || !item.summary.trim()) missing.push('summary');
        const parsedDate = parseIsoCalendarDate(item.expiresAt);
        if (!parsedDate) missing.push('expiresAt(valid YYYY-MM-DD)');
        if (missing.length) {
          diagnostics.push(diag(
            'SECURITY_RISK_SCHEMA_INVALID',
            'error',
            `knownSecurityRisks[${idx}] (${item.id || 'unnamed'}) invalid or missing: ${missing.join(', ')}`,
            { condition: 'SECURITY_GOVERNANCE', scope: item.id || scopeId, riskId: item.id || null, responsibility: 'protocol-author' },
          ));
          risks.push({ ...item, expired: false, valid: false });
          continue;
        }
        const closed = item.status === 'closed' || item.status === 'mitigated';
        const expired = !closed && parsedDate.iso < todayIso;
        if (expired) {
          const sev = (strict || item.severity === 'critical' || item.severity === 'high') ? 'error' : 'warning';
          diagnostics.push(diag(
            'SECURITY_RISK_EXPIRED',
            sev,
            `knownSecurityRisks "${item.id}" (severity=${item.severity}, owner=${item.owner}) expired on ${parsedDate.iso} (today=${todayIso}); remediate or renew with explicit approval`,
            { condition: 'SECURITY_GOVERNANCE', scope: item.id, riskId: item.id, severityLevel: item.severity, owner: item.owner, expiresAt: parsedDate.iso, today: todayIso, responsibility: 'protocol-author' },
          ));
        }
        risks.push({ ...item, expiresAt: parsedDate.iso, expired });
      }
    }
  }

  for (const [idx, entry] of (protocol?.project?.nonGoals || []).entries()) {
    const text = String(entry || '');
    const matched = NON_GOAL_SECURITY_RES.some((re) => re.test(text));
    if (matched) {
      diagnostics.push(diag(
        'SECURITY_RISK_IN_NON_GOALS',
        strict ? 'error' : 'warning',
        `project.nonGoals[${idx}] appears to waive a security risk ("${text.slice(0, 120)}"); move it to project.knownSecurityRisks with owner, severity, and expiresAt`,
        { condition: 'SECURITY_GOVERNANCE', scope: scopeId, index: idx, responsibility: 'protocol-author' },
      ));
    }
  }

  return { diagnostics, risks };
}

function contractId(x) {
  if (!x) return null;
  return typeof x === 'string' ? x : x.contract || x.id || null;
}

function hasStageRef(stageSet, ref) {
  if (!ref) return false;
  if (stageSet.has(ref)) return true;
  const stripped = String(ref).replace(/^stage:/, '');
  for (const st of stageSet) {
    if (String(st).replace(/^stage:/, '') === stripped) return true;
  }
  return false;
}

function matchPattern(value, pattern) {
  if (!pattern || !value) return false;
  const p = String(pattern);
  const v = String(value);
  if (v === p) return true;
  if (p.includes('*')) return glob(p).test(v);
  try {
    return new RegExp(p).test(v);
  } catch {
    return v.includes(p);
  }
}

function collectFederationScope(protocol, resolvedHierarchy) {
  const h = resolvedHierarchy?.hierarchy || resolvedHierarchy || null;
  const knownContracts = new Set((protocol.contracts || []).map((c) => c.id));
  const knownProjects = new Set([protocol.project?.id].filter(Boolean));
  for (const cid of h?.boundaryVerification?.sharedContracts || []) {
    knownContracts.add(cid);
  }
  const addSubRefs = (subs = []) => {
    for (const sub of subs) {
      if (sub?.id) knownProjects.add(sub.id);
      for (const c of sub?.contracts || []) if (typeof c === 'string') knownContracts.add(c);
      const b = sub?.boundaries;
      if (b && !Array.isArray(b)) {
        for (const c of b.exposes || []) if (typeof c === 'string') knownContracts.add(c);
        for (const c of b.consumes || []) { const cid = contractId(c); if (cid) knownContracts.add(cid); }
        for (const c of b.implements || []) { const cid = contractId(c); if (cid) knownContracts.add(cid); }
      }
    }
  };
  addSubRefs(protocol.project?.subBundles || protocol.project?.coordinates || []);
  for (const child of h?.flatSubBundles || h?.subBundles || []) {
    if (child?.id) knownProjects.add(child.id);
    for (const c of child?.contracts || []) knownContracts.add(c);
    for (const c of child?.declaredContracts || []) knownContracts.add(c);
  }
  const parentRef = h?.parentBundle || h?.parent || null;
  if (parentRef?.exists && parentRef.resolvedPath) {
    try {
      const raw = JSON.parse(fs.readFileSync(parentRef.resolvedPath, 'utf8'));
      const parentProto = raw?.protocol || raw;
      if (parentProto?.project?.id) knownProjects.add(parentProto.project.id);
      for (const c of parentProto?.contracts || []) if (c?.id) knownContracts.add(c.id);
      addSubRefs(parentProto?.project?.subBundles || parentProto?.project?.coordinates || []);
    } catch { /* ignore unreadable parent */ }
  }
  return { knownContracts, knownProjects };
}

function stripComments(source) {
  return String(source || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

function listProjectSourceFiles(baseDir, project = {}) {
  if (!baseDir || !fs.existsSync(baseDir)) return [];
  let all;
  try { all = walk(baseDir); } catch { return []; }
  const includeRes = (project.trackedGlobs?.length ? project.trackedGlobs : ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs', '**/*.cjs']).map(glob);
  const excludeRes = [
    '**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/*.d.ts',
    ...(project.excludedGlobs || []),
  ].map(glob);
  const out = [];
  for (const abs of all) {
    const rel = slash(path.relative(baseDir, abs));
    if (rel.startsWith('..')) continue;
    if (excludeRes.some((r) => r.test(rel))) continue;
    if (!/\.(?:[cm]?[tj]sx?)$/i.test(rel)) continue;
    if (includeRes.some((r) => r.test(rel) || r.test('./' + rel))) out.push({ abs, rel });
  }
  return out;
}

function validatePolicyAndInvariants(protocol, bundlePath) {
  const out = [];
  const dp = protocol.project?.dependencyPolicy;
  const inv = protocol.project?.invariants;
  if ((!dp && !inv) || !bundlePath) return out;

  const resolvedBundle = path.resolve(bundlePath);
  const bundleDir = path.dirname(resolvedBundle);
  if (!fs.existsSync(bundleDir)) return out;
  const baseDir = path.resolve(bundleDir, protocol.project?.root || '.');
  if (!fs.existsSync(baseDir)) return out;
  const scopeId = protocol.project?.id || 'project';

  let pkg = null;
  const pkgPath = path.join(baseDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch { pkg = null; }
  }

  const srcFiles = (inv || dp?.allowedWorkspaceDeps || dp?.forbiddenWorkspaceDeps)
    ? listProjectSourceFiles(baseDir, protocol.project)
    : [];

  if (dp) {
    const runtimeDeps = Object.keys(pkg?.dependencies || {});
    if (dp.zeroRuntimeDeps === true && runtimeDeps.length > 0) {
      out.push(diag(
        'DEPENDENCY_POLICY_VIOLATION',
        'warning',
        `${scopeId} declares zeroRuntimeDeps=true but package.json has runtime dependencies: ${runtimeDeps.join(', ')}`,
        { condition: 'DEPENDENCY_POLICY', scope: scopeId, file: 'package.json' },
      ));
    }
    const pkgEntries = { ...(pkg?.dependencies || {}), ...(pkg?.peerDependencies || {}) };
    const wsPrefix = pkg?.name?.startsWith('@') ? pkg.name.split('/')[0] + '/' : null;
    const isWorkspaceDep = (depName, ver) => (
      String(ver || '').startsWith('workspace:')
      || String(ver || '').startsWith('file:')
      || (wsPrefix && depName.startsWith(wsPrefix))
      || (dp.allowedWorkspaceDeps || []).some((p) => p.startsWith('@') && depName.startsWith(p.split('/')[0] + '/'))
      || (dp.forbiddenWorkspaceDeps || []).some((p) => matchPattern(depName, p))
    );
    for (const [depName, ver] of Object.entries(pkgEntries)) {
      if ((dp.forbiddenWorkspaceDeps || []).some((p) => matchPattern(depName, p))) {
        out.push(diag(
          'DEPENDENCY_POLICY_VIOLATION',
          'warning',
          `${scopeId} package.json depends on forbidden workspace package "${depName}"`,
          { condition: 'DEPENDENCY_POLICY', scope: scopeId, file: 'package.json' },
        ));
      } else if (Array.isArray(dp.allowedWorkspaceDeps) && isWorkspaceDep(depName, ver)) {
        const allowed = dp.allowedWorkspaceDeps.some((p) => matchPattern(depName, p));
        if (!allowed) {
          out.push(diag(
            'DEPENDENCY_POLICY_VIOLATION',
            'warning',
            `${scopeId} package.json workspace dependency "${depName}" is not in allowedWorkspaceDeps`,
            { condition: 'DEPENDENCY_POLICY', scope: scopeId, file: 'package.json' },
          ));
        }
      }
    }
  }

  if (srcFiles.length && (inv || dp?.forbiddenWorkspaceDeps?.length || Array.isArray(dp?.allowedWorkspaceDeps))) {
    const importRe = /(?:from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"])/g;
    const exportFromRe = /export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/g;
    const wsPrefix = pkg?.name?.startsWith('@') ? pkg.name.split('/')[0] + '/' : null;

    for (const { abs, rel } of srcFiles) {
      let raw;
      try { raw = fs.readFileSync(abs, 'utf8'); } catch { continue; }
      const code = stripComments(raw);

      const imports = [];
      let m;
      importRe.lastIndex = 0;
      while ((m = importRe.exec(code))) {
        const spec = m[1] || m[2] || m[3];
        if (spec) imports.push(spec);
      }

      if (dp) {
        for (const spec of imports) {
          const pkgSpec = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
          if ((dp.forbiddenWorkspaceDeps || []).some((p) => matchPattern(spec, p) || matchPattern(pkgSpec, p))) {
            out.push(diag(
              'DEPENDENCY_POLICY_VIOLATION',
              'warning',
              `${rel} imports forbidden workspace dependency "${spec}"`,
              { condition: 'DEPENDENCY_POLICY', scope: scopeId, file: rel },
            ));
          } else if (Array.isArray(dp.allowedWorkspaceDeps) && wsPrefix && pkgSpec.startsWith(wsPrefix) && pkgSpec !== pkg?.name) {
            if (!dp.allowedWorkspaceDeps.some((p) => matchPattern(pkgSpec, p) || matchPattern(spec, p))) {
              out.push(diag(
                'DEPENDENCY_POLICY_VIOLATION',
                'warning',
                `${rel} imports "${spec}" which is not in allowedWorkspaceDeps`,
                { condition: 'DEPENDENCY_POLICY', scope: scopeId, file: rel },
              ));
            }
          }
        }
      }

      if (inv?.forbidImportPatterns?.length) {
        for (const spec of imports) {
          for (const pat of inv.forbidImportPatterns) {
            if (matchPattern(spec, pat)) {
              out.push(diag(
                'INVARIANT_VIOLATION',
                'warning',
                `${rel} imports "${spec}" matching forbidden pattern "${pat}"`,
                { condition: 'INVARIANT', scope: scopeId, file: rel },
              ));
            }
          }
        }
      }

      if (inv?.forbidExportFrom?.length) {
        exportFromRe.lastIndex = 0;
        while ((m = exportFromRe.exec(code))) {
          const spec = m[1];
          for (const pat of inv.forbidExportFrom) {
            if (matchPattern(spec, pat)) {
              out.push(diag(
                'INVARIANT_VIOLATION',
                'warning',
                `${rel} re-exports from "${spec}" matching forbidden pattern "${pat}"`,
                { condition: 'INVARIANT', scope: scopeId, file: rel },
              ));
            }
          }
        }
      }

      if (inv?.requireNoHardcodedKinds?.length) {
        for (const kindLit of inv.requireNoHardcodedKinds) {
          const escaped = String(kindLit).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const litRe = new RegExp(`['"\`]${escaped}['"\`]`);
          if (litRe.test(code)) {
            out.push(diag(
              'INVARIANT_VIOLATION',
              'warning',
              `${rel} contains forbidden hardcoded kind literal "${kindLit}"`,
              { condition: 'INVARIANT', scope: scopeId, file: rel },
            ));
          }
        }
      }
    }
  }

  return out;
}

function validateExternalDependenciesAndCrossInvariants(protocol, knownProjects, options = {}) {
  const out = [];
  const strict = resolveStrictMode(protocol, options);
  const scopeId = protocol?.project?.id || 'project';
  const projectExternalContracts = [
    ...(Array.isArray(protocol?.project?.externalContracts) ? protocol.project.externalContracts : []),
    ...(Array.isArray(protocol?.project?.wireContracts) ? protocol.project.wireContracts : []),
  ];
  const interfaceIds = new Set((protocol?.interfaces || []).map((i) => i?.id).filter(Boolean));
  const crossRules = [
    ...(Array.isArray(protocol?.project?.invariants?.rules) ? protocol.project.invariants.rules : []),
    ...(Array.isArray(protocol?.project?.invariants?.crossPackage) ? protocol.project.invariants.crossPackage : []),
  ];

  const matchesExternalContract = (entryName, entryId) => {
    const tokens = [entryName, entryId].filter(Boolean).map((x) => String(x).toLowerCase());
    if (!tokens.length) return false;
    return projectExternalContracts.some((c) => {
      const fields = [c?.id, c?.system, c?.target, c?.host, c?.adapter].filter(Boolean).map((x) => String(x).toLowerCase());
      return fields.some((f) => tokens.some((t) => f === t || t.includes(f) || f.includes(t)));
    });
  };

  for (const arch of protocol?.project?.architecture || []) {
    const isExternal = arch?.external === true || (Array.isArray(arch?.dirs) && arch.dirs.length === 0);
    if (!isExternal) continue;
    const nodeContracts = [
      ...(Array.isArray(arch?.externalContracts) ? arch.externalContracts : []),
      ...(Array.isArray(arch?.wireContracts) ? arch.wireContracts : []),
    ];
    if (nodeContracts.length === 0 && !matchesExternalContract(arch?.name, arch?.id)) {
      out.push(diag(
        'EXTERNAL_DEPENDENCY_UNCONTRACTED',
        strict ? 'error' : 'warning',
        `${scopeId} architecture entry "${arch?.name || 'unnamed'}" is external (external=true or dirs=[]) without externalContracts/wireContracts`,
        { condition: 'EXTERNAL_CONTRACT', scope: scopeId, target: arch?.name || null, responsibility: 'protocol-author' },
      ));
    }
  }

  for (const sub of protocol?.project?.subBundles || protocol?.project?.coordinates || []) {
    const isExternal = sub?.external === true || (Array.isArray(sub?.dirs) && sub.dirs.length === 0);
    if (!isExternal) continue;
    const nodeContracts = [
      ...(Array.isArray(sub?.externalContracts) ? sub.externalContracts : []),
      ...(Array.isArray(sub?.wireContracts) ? sub.wireContracts : []),
    ];
    if (nodeContracts.length === 0 && !matchesExternalContract(sub?.name, sub?.id)) {
      out.push(diag(
        'EXTERNAL_DEPENDENCY_UNCONTRACTED',
        strict ? 'error' : 'warning',
        `${scopeId} subBundle "${sub?.id || sub?.name || 'unnamed'}" is external (external=true or dirs=[]) without externalContracts/wireContracts`,
        { condition: 'EXTERNAL_CONTRACT', scope: sub?.id || scopeId, target: sub?.id || sub?.name || null, responsibility: 'protocol-author' },
      ));
    }
  }

  for (const [idx, rule] of crossRules.entries()) {
    if (!rule || typeof rule !== 'object') continue;
    const ruleId = rule.id || `rule#${idx + 1}`;
    const participants = Array.isArray(rule.participants) ? rule.participants : [];
    for (const p of participants) {
      if (typeof p !== 'string' || !p.trim()) continue;
      if (!knownProjects.has(p) && !interfaceIds.has(p)) {
        out.push(diag(
          'REFERENCE_MISSING',
          strict ? 'error' : 'warning',
          `invariant "${ruleId}" participant "${p}" is not in known federation projects or interfaces`,
          { condition: 'CROSS_PACKAGE_INVARIANT', scope: scopeId, invariantId: ruleId, participant: p, responsibility: 'protocol-author' },
        ));
      }
    }
    const verRef = rule.verificationRef || rule.verification || rule.testRef;
    if (typeof verRef !== 'string' || !verRef.trim()) {
      out.push(diag(
        'INVARIANT_UNVERIFIED',
        strict ? 'error' : 'warning',
        `cross-package invariant "${ruleId}" lacks verification/verificationRef/testRef`,
        { condition: 'CROSS_PACKAGE_INVARIANT', scope: scopeId, invariantId: ruleId, responsibility: 'protocol-author' },
      ));
    }
  }

  return out;
}

export function validateModel({ protocol, bindings = [], stages = {}, paths = {}, entrypoints = [], bundlePath = null, hierarchyResult = null, mode = null, options = {} }) {
  const d = [];
  const coordinator = isCoordinatorProtocol(protocol);
  const isSkeleton = mode ? mode === 'skeleton' : ((protocol.interfaces || []).length > 0 || coordinator);
  for (const error of checkProtocol(protocol)) {
    d.push(diag('SCHEMA_INVALID', 'error', error, { condition: 'PROTOCOL_SCHEMA', responsibility: 'protocol-author' }));
  }
  if (!coordinator && !(protocol.features || []).length) {
    d.push(diag('SCHEMA_INVALID', 'error', '$.features: expected at least 1 items for non-coordinator protocol', { condition: 'PROTOCOL_SCHEMA', responsibility: 'protocol-author' }));
  }
  const resolvedHierarchy = hierarchyResult || (bundlePath || coordinator || protocol.project?.parentBundle ? validateBundleHierarchy({ protocol, bundlePath }) : null);
  if (resolvedHierarchy?.diagnostics?.length) {
    d.push(...resolvedHierarchy.diagnostics);
  }
  const { knownContracts, knownProjects } = collectFederationScope(protocol, resolvedHierarchy);
  const featureIds = new Set((protocol.features || []).map((f) => f.id));
  const scenarioIds = new Set((protocol.scenarios || []).map((s) => s.id));
  const outcomeIds = new Set((protocol.outcomes || []).map((o) => o.id));
  const effectIds = new Set((protocol.effects || []).map((e) => e.id));
  const reachedOutcomes = new Set();
  const allDeclaredStages = new Set([
    ...(protocol.scenarios || []).flatMap((s) => (s.stages || []).map((st) => st.id)),
    ...Object.keys(stages || {}),
  ]);

  for (const f of protocol.features || []) {
    const missing = [];
    if (!f.actors?.length) missing.push('actors');
    if (!f.channels?.length) missing.push('channels');
    if (!contractId(f.input)) missing.push('input');
    if (!f.scenarios?.length) missing.push('scenarios');
    if (!f.outcomes?.length) missing.push('outcomes');
    if (missing.length) d.push(diag('FEATURE_INCOMPLETE', 'error', `${f.id} missing ${missing.join(', ')}`, { feature: f.id, condition: 'INPUT_OUTPUT_CONTRACT' }));
    for (const s of f.scenarios || []) if (!scenarioIds.has(s)) d.push(diag('REFERENCE_MISSING', 'error', `${f.id} references unknown scenario ${s}`, { feature: f.id }));
    for (const o of f.outcomes || []) {
      if (!outcomeIds.has(o)) d.push(diag('REFERENCE_MISSING', 'error', `${f.id} references unknown outcome ${o}`, { feature: f.id }));
    }
    if (contractId(f.input) && !knownContracts.has(contractId(f.input))) {
      d.push(diag('REFERENCE_MISSING', 'error', `${f.id} references unknown contract ${contractId(f.input)}`, { feature: f.id }));
    }
  }

  const allStageIds = new Set();
  for (const s of protocol.scenarios || []) {
    if (!featureIds.has(s.feature)) d.push(diag('REFERENCE_MISSING', 'error', `${s.id} references unknown feature ${s.feature}`, { scenario: s.id }));
    const missing = [];
    if (!s.trigger) missing.push('trigger');
    if (!s.context) missing.push('context');
    if (!contractId(s.input)) missing.push('input');
    if (!s.stages?.length) missing.push('stages');
    if (!s.outcome) missing.push('outcome');
    if (missing.length) d.push(diag('SCENARIO_INCOMPLETE', 'error', `${s.id} missing ${missing.join(', ')}`, { scenario: s.id }));
    if (s.input && !knownContracts.has(s.input)) d.push(diag('REFERENCE_MISSING', 'error', `${s.id} references unknown contract ${s.input}`, { scenario: s.id }));
    if (s.outcome && !outcomeIds.has(s.outcome)) d.push(diag('REFERENCE_MISSING', 'error', `${s.id} references unknown outcome ${s.outcome}`, { scenario: s.id }));
    else if (s.outcome) reachedOutcomes.add(s.outcome);

    const local = new Set((s.stages || []).map((x) => x.id));
    for (const st of s.stages || []) {
      if (allStageIds.has(st.id)) d.push(diag('STAGE_DUPLICATE', 'error', `duplicate stage ${st.id}`, { stage: st.id, scenario: s.id }));
      allStageIds.add(st.id);
      if (st.after && !local.has(st.after) && !local.has(st.after.replace(/^stage:/, ''))) {
        d.push(diag('STAGE_UNREACHABLE', 'error', `${st.id} follows unknown stage ${st.after}`, { stage: st.id, scenario: s.id }));
      }
      for (const e of st.effects || []) {
        if (effectIds.size && !effectIds.has(e)) d.push(diag('REFERENCE_MISSING', 'warning', `${st.id} references unknown effect ${e}`, { stage: st.id, scenario: s.id }));
      }
      for (const f of st.failures || []) {
        if (f.requiresCompensation && !(f.compensation && (local.has(f.compensation) || allDeclaredStages.has(f.compensation)))) {
          d.push(diag('COMPENSATION_MISSING', 'error', `${st.id} failure ${f.condition} lacks compensation stage`, { stage: st.id, scenario: s.id }));
        }
      }
      const stageEvidence = stages[st.id]?.evidence || [];
      if ((st.effects || []).length && !stageEvidence.some((e) => e.kind !== 'declared')) {
        d.push(diag('EFFECT_UNEVIDENCED', 'warning', `${st.id} declares effects ${st.effects.join(', ')} without implementation/test/runtime evidence`, { stage: st.id, scenario: s.id, effects: [...st.effects] }));
      }
    }
    for (const cycle of detectStageCycles(s)) {
      d.push(diag('STAGE_CYCLE', 'error', `${s.id} has undeclared after-cycle: ${cycle.join(' -> ')}`, { scenario: s.id, stages: cycle, condition: 'STAGE_ORDER' }));
    }
    if (!entrypoints.some((e) => e.scenario === s.id)) {
      d.push(diag('STAGE_UNREACHABLE', 'warning', `${s.id} has no discovered entrypoint for trigger ${JSON.stringify(s.trigger)}`, { scenario: s.id, condition: 'BOUNDARY_DISCOVERY' }));
    }
    const cmp = paths[s.id]?.comparison;
    if (cmp?.issues?.length) {
      for (const issue of cmp.issues) {
        const emptyUnwiredSkeletonLayer = isSkeleton
          && ['staticSliced', 'tested', 'runtime'].includes(issue.layer)
          && !(issue.stages || []).length;
        const severity = emptyUnwiredSkeletonLayer ? 'info' : 'warning';
        d.push(diag('PATH_DIVERGENCE', severity, `${s.id} ${issue.layer} path diverged: missing=${issue.missing.length} extra=${issue.extra.length} orderChanged=${issue.orderChanged.length}`, {
          scenario: s.id, layer: issue.layer, missing: issue.missing, extra: issue.extra, orderChanged: issue.orderChanged,
          guarantee: 'declared-vs-observed', condition: 'PATH_COMPARISON',
        }));
      }
    }
  }

  for (const o of protocol.outcomes || []) {
    if (!reachedOutcomes.has(o.id)) d.push(diag('OUTCOME_UNREACHABLE', 'warning', `${o.id} is declared but no scenario reaches it`, { outcome: o.id, condition: 'OUTCOME_REACHABILITY' }));
    const entry = stages && Object.values(stages).find((s) => s.outcome === o.id);
    if (entry && !(o.externalOutput && Object.keys(o.externalOutput).length)) {
      d.push(diag('OUTCOME_UNREACHABLE', 'warning', `${o.id} has no external output`, { outcome: o.id }));
    }
  }

  for (const b of bindings) {
    if (b.status === 'broken') {
      d.push(diag('BINDING_BROKEN', 'error', `${b.stage} binds missing symbol ${b.symbol}`, { stage: b.stage, scenario: b.scenario, file: b.file, line: b.line, certainty: 'proven' }));
    }
  }
  const stageSources = Object.keys(stages || {}).length
    ? Object.values(stages)
    : (protocol.scenarios || []).flatMap((s) => (s.stages || []).map((st) => ({ ...st, scenario: s.id, feature: s.feature })));
  for (const st of stageSources) {
    const bound = bindings.filter((b) => b.stage === st.id && b.status === 'resolved');
    if (!bound.length) d.push(diag('BINDING_MISSING', 'warning', `${st.id} has no resolved implementation binding`, { stage: st.id, scenario: st.scenario, certainty: 'observed' }));
  }

  // Reference integrity checks across interfaces[] and runtimeModules[]
  const interfaces = protocol.interfaces || [];
  const runtimeModules = protocol.runtimeModules || [];
  const runtimeModuleIds = new Set(runtimeModules.map((m) => m.id));
  const isProtocolOnly = /-protocol(?:$|[@/])/i.test(protocol.project?.id || '');

  for (const inf of interfaces) {
    const inCid = contractId(inf.input);
    if (inCid && !knownContracts.has(inCid)) {
      d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} input references unknown contract ${inCid}`, { scope: inf.id, condition: 'INTERFACE_REFERENCE' }));
    }
    const outId = contractId(inf.output);
    if (outId && !knownContracts.has(outId) && !outcomeIds.has(outId)) {
      d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} output references unknown contract/outcome ${outId}`, { scope: inf.id, condition: 'INTERFACE_REFERENCE' }));
    }
    for (const stId of normalizeInterfaceStages(inf)) {
      if (!hasStageRef(allDeclaredStages, stId)) {
        d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} stage references unknown stage ${stId}`, { scope: inf.id, stage: stId, condition: 'INTERFACE_REFERENCE' }));
      }
    }
    for (const mid of inf.modules || []) {
      if (!runtimeModuleIds.has(mid)) {
        d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} modules references unknown runtimeModule ${mid}`, { scope: inf.id, condition: 'INTERFACE_REFERENCE' }));
      }
    }
    for (const f of inf.failures || []) {
      const nf = normalizeFailureEntry(f);
      if (nf?.mapsTo && !outcomeIds.has(nf.mapsTo) && !hasStageRef(allDeclaredStages, nf.mapsTo) && !knownContracts.has(nf.mapsTo)) {
        d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} failure mapsTo unknown target ${nf.mapsTo}`, { scope: inf.id, condition: 'INTERFACE_REFERENCE' }));
      }
    }
    for (const call of inf.calls || []) {
      const fromInf = resolveInterfaceRef(interfaces, call.from);
      const toInf = resolveInterfaceRef(interfaces, call.to);
      if (!fromInf || !toInf) {
        const missingRef = !fromInf ? call.from : call.to;
        d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} call references unknown interface ${missingRef}`, { scope: inf.id, condition: 'INTERFACE_REFERENCE' }));
      }
    }
    for (const br of inf.branches || []) {
      for (const arm of br.arms || []) {
        if (arm.mapsTo && !outcomeIds.has(arm.mapsTo) && !hasStageRef(allDeclaredStages, arm.mapsTo) && !knownContracts.has(arm.mapsTo)) {
          d.push(diag('REFERENCE_MISSING', 'warning', `${inf.id} branch arm "${arm.arm}" mapsTo unknown target ${arm.mapsTo}`, { scope: inf.id, condition: 'INTERFACE_REFERENCE' }));
        }
      }
    }

    if (isSkeleton && !coordinator && !isProtocolOnly) {
      const emptyBehavior = !(inf.branches || []).length && !(inf.calls || []).length && !(inf.failures || []).length;
      const hasClassLink = inf.kind === 'class' || (inf.links || []).some((l) => (
        l.kind === 'class'
        || (!l.kind && !inf.kind && !/\.(?:tsx|jsx)$/i.test(l.file || '') && /^[A-Z][A-Za-z0-9]*$/.test(l.symbol || '') && !String(l.symbol).includes('.'))
      ));
      if (emptyBehavior && hasClassLink) {
        d.push(diag(
          'SHALLOW_SKELETON_INTERFACE',
          'warning',
          `${inf.id} binds class-level symbol without branches, calls, or failures; split into method-level interfaces`,
          { scope: inf.id, condition: 'SHALLOW_SKELETON', responsibility: 'protocol-author' },
        ));
      }
    }
  }

  for (const rm of runtimeModules) {
    for (const req of rm.requires || []) {
      if (req.contract && !knownContracts.has(req.contract)) {
        d.push(diag('REFERENCE_MISSING', 'warning', `${rm.id} requires unknown contract ${req.contract}`, { scope: rm.id, condition: 'RUNTIME_MODULE_REFERENCE' }));
      }
      if (req.targetProjectId && !knownProjects.has(req.targetProjectId)) {
        d.push(diag('REFERENCE_MISSING', 'warning', `${rm.id} requires unknown targetProjectId ${req.targetProjectId}`, { scope: rm.id, condition: 'RUNTIME_MODULE_REFERENCE' }));
      }
    }
    for (const inp of rm.inputs || []) {
      const cid = contractId(inp?.contract);
      if (cid && !knownContracts.has(cid)) {
        d.push(diag('REFERENCE_MISSING', 'warning', `${rm.id} input references unknown contract ${cid}`, { scope: rm.id, condition: 'RUNTIME_MODULE_REFERENCE' }));
      }
    }
  }

  d.push(...validatePolicyAndInvariants(protocol, bundlePath));
  d.push(...validateSecurityRisks(protocol, options).diagnostics);
  d.push(...validateExternalDependenciesAndCrossInvariants(protocol, knownProjects, options));
  return d;
}

export function severityCount(diagnostics) {
  return diagnostics.reduce((acc, x) => ({ ...acc, [x.severity]: (acc[x.severity] || 0) + 1 }), {});
}

export function uniqueDiagnostics(list) {
  const seen = new Set();
  return list.filter((x) => {
    const key = [x.code, x.feature, x.scenario, x.stage, x.outcome, x.layer, x.scope || '', x.path || '', ...(x.scope || x.path ? [x.message || ''] : []), ...stableIds(x.stages || [])].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
