// Hierarchical multi-bundle discovery, traversal, and validation.
// Supports top-down branch-stop SSOT discovery and lightweight parent-child bundle coordination.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diag, slash } from './util.mjs';

const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'dist-test', 'build', 'coverage',
  '.tmp', '.next', '.cache', '__pycache__', 'target', 'vendor', '.venv',
]);

const WORKSPACE_MARKERS = [
  '.git', 'package.json', 'pnpm-workspace.yaml', 'turbo.json', 'nx.json',
  'lerna.json', 'Cargo.toml', 'go.work', 'pyproject.toml', 'settings.gradle', 'pom.xml',
];

function shouldIgnoreDir(name) {
  return IGNORE_DIRS.has(name) || name.startsWith('.psil-');
}

function safeReadJson(filePath) {
  try {
    return { ok: true, data: JSON.parse(fs.readFileSync(filePath, 'utf8')) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function canonicalFile(filePath) {
  const resolved = path.resolve(filePath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function isBoundaryRoot(dir) {
  const resolved = path.resolve(dir);
  if (path.parse(resolved).root === resolved) return true;
  try {
    if (canonicalFile(resolved) === canonicalFile(os.tmpdir())) return true;
    if (canonicalFile(resolved) === canonicalFile(os.homedir())) return true;
  } catch { /* ignore */ }
  return false;
}

function hasWorkspaceMarker(dir) {
  return WORKSPACE_MARKERS.some((m) => fs.existsSync(path.join(dir, m)));
}

export function getDeclaredSubBundles(protocol) {
  const project = protocol?.project || {};
  const raw = [
    ...(Array.isArray(project.subBundles) ? project.subBundles : []),
    ...(Array.isArray(project.coordinates) ? project.coordinates : []),
  ];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const key = `${item.id || ''}|${item.path || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function isCoordinatorProtocol(protocol) {
  return getDeclaredSubBundles(protocol).length > 0;
}

/**
 * Top-down directory-tree bundle scanner.
 * Ignores node_modules, .git, dist, dist-test, .psil-*, etc.
 * Stops descent on each branch as soon as the first `project.bundle.json` is encountered.
 */
export function discoverTopLevelBundles(targetDir) {
  const rootDir = path.resolve(String(targetDir || ''));
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    return {
      rootDir: slash(rootDir),
      topLevelBundles: [],
      topLevelCount: 0,
      hasSingleRoot: false,
      multiplePeerBundles: false,
      status: 'invalid-dir',
      recommendation: null,
      diagnostic: null,
    };
  }

  const found = [];
  const visit = (currentDir, depth) => {
    const candidate = path.join(currentDir, 'project.bundle.json');
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const relPath = slash(path.relative(rootDir, candidate)) || 'project.bundle.json';
      const parsed = safeReadJson(candidate);
      const raw = parsed.ok ? parsed.data : null;
      const protocol = raw?.protocol || raw || {};
      const subBundles = getDeclaredSubBundles(protocol);
      found.push({
        path: slash(candidate),
        relPath,
        depth,
        validJson: parsed.ok,
        ...(parsed.ok ? {} : { parseError: parsed.error }),
        projectId: protocol.project?.id || raw?.project?.id || null,
        name: protocol.project?.name || raw?.project?.name || null,
        isCoordinator: subBundles.length > 0,
        subBundleCount: subBundles.length,
        parentBundle: protocol.project?.parentBundle || raw?.project?.parentBundle || null,
        featureCount: Array.isArray(protocol.features) ? protocol.features.length : 0,
        hasTwin: Boolean(raw?.twin),
      });
      // Stop descent on this branch once the first project.bundle.json is encountered.
      return;
    }

    let entries = [];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    const subdirs = entries
      .filter((e) => e.isDirectory() && !shouldIgnoreDir(e.name))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));

    for (const name of subdirs) {
      visit(path.join(currentDir, name), depth + 1);
    }
  };

  visit(rootDir, 0);

  const multiplePeerBundles = found.length > 1;
  const hasSingleRoot = found.length === 1;
  const status = found.length === 0
    ? 'none'
    : hasSingleRoot
      ? 'single-root'
      : 'multiple-peer-bundles';

  const recommendation = multiplePeerBundles
    ? {
        code: 'ESTABLISH_PARENT_BUNDLE',
        severity: 'warning',
        reason: `发现 ${found.length} 个互不统属的同级顶层 Bundle（${found.map((b) => b.relPath).join(', ')}），缺少统一的顶层单一真相源（SSOT）。`,
        action: '在共同父目录创建顶层协调 project.bundle.json，通过 project.subBundles 声明各子 Bundle 的相对路径、职责角色与边界契约，避免跨子项目重复建模。',
        targetBundlePath: slash(path.join(rootDir, 'project.bundle.json')),
        peerBundles: found.map((b) => ({
          id: b.projectId || `project:${path.basename(path.dirname(b.relPath))}`,
          path: b.relPath,
          name: b.name || null,
        })),
      }
    : null;

  const diagnostic = multiplePeerBundles
    ? diag(
        'MULTIPLE_TOP_LEVEL_BUNDLES',
        'warning',
        `Discovered ${found.length} uncoordinated top-level bundles (${found.map((b) => b.relPath).join(', ')}) under ${slash(rootDir)} without a common parent bundle (SSOT). Establish a root project.bundle.json declaring project.subBundles.`,
        {
          condition: 'SINGLE_TOP_LEVEL_SSOT',
          certainty: 'proven',
          responsibility: 'protocol-author',
          recommendation,
        },
      )
    : null;

  return {
    rootDir: slash(rootDir),
    topLevelBundles: found,
    topLevelCount: found.length,
    hasSingleRoot,
    multiplePeerBundles,
    status,
    recommendation,
    diagnostic,
  };
}

export function normalizeConsumeEntry(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') return { contract: entry, purpose: null };
  if (typeof entry === 'object' && entry.contract) {
    return { contract: String(entry.contract), purpose: entry.purpose || entry.explain || null };
  }
  return null;
}

export function normalizeImplementEntry(entry) {
  if (!entry) return null;
  if (typeof entry === 'string') return { contract: entry, capability: null, role: null, explain: null };
  if (typeof entry === 'object' && entry.contract) {
    return {
      contract: String(entry.contract),
      capability: entry.capability ? String(entry.capability) : null,
      role: entry.role ? String(entry.role) : null,
      explain: entry.explain || entry.purpose || null,
    };
  }
  return null;
}

function hasDeclaredBoundary(child) {
  if (!child) return false;
  if ((child.declaredContracts || []).length > 0) return true;
  const b = child.boundaries;
  if (!b) return false;
  if (Array.isArray(b)) return b.length > 0;
  if (typeof b === 'object') {
    return (Array.isArray(b.owns) && b.owns.length > 0)
      || (Array.isArray(b.consumes) && b.consumes.length > 0)
      || (Array.isArray(b.exposes) && b.exposes.length > 0)
      || (Array.isArray(b.implements) && b.implements.length > 0)
      || (Array.isArray(b.forbidden) && b.forbidden.length > 0);
  }
  return false;
}

export function resolveSubBundleFile(baseDir, declaredPath) {
  if (!declaredPath) return null;
  const resolved = path.resolve(baseDir, declaredPath);
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    return path.join(resolved, 'project.bundle.json');
  }
  return resolved;
}

function collectBundleContractRefs(protocol) {
  const refs = new Set();
  const add = (v) => {
    if (!v) return;
    if (typeof v === 'string') refs.add(v);
    else if (typeof v === 'object') {
      if (v.contract) refs.add(v.contract);
      if (v.id) refs.add(v.id);
    }
  };
  for (const f of protocol.features || []) {
    add(f.input);
    add(f.output);
  }
  for (const s of protocol.scenarios || []) {
    add(s.input);
    for (const st of s.stages || []) {
      for (const x of st.inputs || []) add(x);
      for (const x of st.outputs || []) add(x);
    }
  }
  for (const inf of protocol.interfaces || []) {
    add(inf.input);
    add(inf.output);
  }
  for (const rm of protocol.runtimeModules || []) {
    for (const c of rm.contracts || []) add(c);
  }
  return refs;
}

function collectBundleTouchedPaths(protocol) {
  const paths = [];
  for (const inf of protocol.interfaces || []) {
    for (const l of inf.links || []) if (l.file) paths.push(slash(l.file));
  }
  for (const a of protocol.annotationIndex || []) {
    if (a.file) paths.push(slash(a.file));
  }
  for (const rm of protocol.runtimeModules || []) {
    for (const s of rm.symbols || []) if (s.file) paths.push(slash(s.file));
  }
  for (const s of protocol.scenarios || []) {
    if (s.trigger?.entry?.file) paths.push(slash(s.trigger.entry.file));
  }
  return [...new Set(paths)];
}

function matchBoundaryPattern(filePath, pattern) {
  const cleanFile = slash(String(filePath || '')).replace(/^\.\//, '');
  const cleanPat = slash(String(pattern || '')).replace(/^\.\//, '');
  if (!cleanFile || !cleanPat) return false;
  if (cleanPat.endsWith('/**')) {
    const prefix = cleanPat.slice(0, -3);
    return cleanFile === prefix || cleanFile.startsWith(prefix + '/');
  }
  if (cleanPat.endsWith('/*')) {
    const prefix = cleanPat.slice(0, -2);
    return cleanFile.startsWith(prefix + '/') && !cleanFile.slice(prefix.length + 1).includes('/');
  }
  return cleanFile === cleanPat || cleanFile.startsWith(cleanPat.replace(/\/$/, '') + '/');
}

function projectNamespace(projectId) {
  const tail = String(projectId || '').split(':').pop() || '';
  return tail.split('/')[0] || '';
}

function verifySiblingBoundaries({ parentProtocol, childrenRecords }) {
  const diagnostics = [];
  const parentContracts = new Set((parentProtocol.contracts || []).map((c) => c.id));
  const declaredSharedContracts = new Set(parentContracts);
  const childById = new Map();

  for (const child of childrenRecords) {
    if (child.status === 'missing' || child.status === 'cycle' || child.status === 'invalid') continue;
    childById.set(child.id, child);
    if (child.declaredId) childById.set(child.declaredId, child);
    for (const c of child.declaredContracts || []) declaredSharedContracts.add(c);
    if (child.boundaries && !Array.isArray(child.boundaries)) {
      for (const c of child.boundaries.exposes || []) declaredSharedContracts.add(c);
      for (const rawConsume of child.boundaries.consumes || []) {
        const norm = normalizeConsumeEntry(rawConsume);
        if (norm) declaredSharedContracts.add(norm.contract);
      }
    }
  }

  const validChildren = childrenRecords.filter((c) => !['missing', 'cycle', 'invalid'].includes(c.status));
  const namespaceOwner = new Map();
  for (const child of validChildren) {
    const ns = projectNamespace(child.id);
    if (ns) namespaceOwner.set(ns, child);
    const declNs = projectNamespace(child.declaredId);
    if (declNs && !namespaceOwner.has(declNs)) namespaceOwner.set(declNs, child);
  }

  let checkedLinks = 0;
  const issues = [];

  for (const child of validChildren) {
    const childProto = child._protocol || {};
    const localContracts = new Set((childProto.contracts || []).map((c) => c.id));
    const refs = collectBundleContractRefs(childProto);

    // 1. Check cross-sibling contract references
    for (const ref of refs) {
      if (localContracts.has(ref)) continue;
      checkedLinks++;
      const m = /^contract:([^/]+)\//.exec(ref);
      const ns = m ? m[1] : null;
      const owner = ns ? namespaceOwner.get(ns) : null;
      const isSiblingOwned = owner && owner.id !== child.id;
      const isContractInSibling = validChildren.some(
        (other) => other.id !== child.id && (other._protocol?.contracts || []).some((c) => c.id === ref),
      );
      if (isSiblingOwned || isContractInSibling) {
        const targetSibling = owner || validChildren.find((other) => other.id !== child.id && (other._protocol?.contracts || []).some((c) => c.id === ref));
        const allowedByParent = declaredSharedContracts.has(ref)
          || (child.declaredContracts || []).includes(ref)
          || (targetSibling?.declaredContracts || []).includes(ref);
        if (!allowedByParent) {
          const msg = `Sub-bundle "${child.id}" references contract "${ref}" belonging to sibling "${targetSibling?.id || ns}" without declaring it in parent contracts or subBundles[].boundaries/contracts`;
          issues.push({ code: 'SIBLING_BOUNDARY_UNDECLARED', severity: 'warning', source: child.id, target: targetSibling?.id || ns, ref, message: msg });
          diagnostics.push(diag('SIBLING_BOUNDARY_UNDECLARED', 'warning', msg, {
            condition: 'SIBLING_BOUNDARY',
            scope: child.id,
            responsibility: 'protocol-author',
          }));
        }
      }
    }

    // 2. Check explicit sibling references in runtimeModules.consumers / requires.targetProjectId / project dependencies
    const explicitRefs = [
      ...(childProto.project?.dependencies || []),
      ...(childProto.project?.consumes || []),
      ...(childProto.runtimeModules || []).flatMap((rm) => rm.consumers || []),
      ...(childProto.runtimeModules || []).flatMap((rm) => (rm.requires || []).map((r) => r?.targetProjectId).filter(Boolean)),
    ];
    for (const targetRef of explicitRefs) {
      const sibling = childById.get(targetRef);
      if (sibling && sibling.id !== child.id) {
        checkedLinks++;
        const declaredBoundary = hasDeclaredBoundary(child);
        if (!declaredBoundary) {
          const msg = `Sub-bundle "${child.id}" directly references sibling "${sibling.id}" without declared parent boundary or shared contract`;
          issues.push({ code: 'SIBLING_BOUNDARY_UNDECLARED', severity: 'warning', source: child.id, target: sibling.id, ref: targetRef, message: msg });
          diagnostics.push(diag('SIBLING_BOUNDARY_UNDECLARED', 'warning', msg, {
            condition: 'SIBLING_BOUNDARY',
            scope: child.id,
            responsibility: 'protocol-author',
          }));
        }
      }
    }

    // 3. Check forbidden path boundaries on the child bundle
    const forbidden = (!Array.isArray(child.boundaries) && Array.isArray(child.boundaries?.forbidden))
      ? child.boundaries.forbidden
      : [];
    if (forbidden.length) {
      const touched = collectBundleTouchedPaths(childProto);
      for (const file of touched) {
        for (const pat of forbidden) {
          if (matchBoundaryPattern(file, pat)) {
            const msg = `Sub-bundle "${child.id}" touches "${file}" which violates its forbidden boundary "${pat}"`;
            issues.push({ code: 'SIBLING_BOUNDARY_VIOLATION', severity: 'error', source: child.id, file, boundary: pat, message: msg });
            diagnostics.push(diag('SIBLING_BOUNDARY_VIOLATION', 'error', msg, {
              condition: 'SIBLING_BOUNDARY',
              scope: child.id,
              file,
              responsibility: 'protocol-author',
            }));
          }
        }
      }
    }
  }

  // 4. Parent arbitration: overlapping ownership and ambiguous shared contracts between siblings.
  const ownsOf = (child) => {
    const b = child.boundaries;
    if (Array.isArray(b)) return b;
    return Array.isArray(b?.owns) ? b.owns : [];
  };
  const normPattern = (p) => {
    let s = slash(String(p || ''));
    if (s.startsWith('./')) s = s.slice(2);
    while (s.endsWith('/')) s = s.slice(0, -1);
    return s;
  };
  const stripWildcard = (s) => (s.endsWith('/**') ? s.slice(0, -3) : s.endsWith('/*') ? s.slice(0, -2) : s);
  const overlaps = (a, b) => {
    if (!a || !b) return false;
    const x = stripWildcard(normPattern(a));
    const y = stripWildcard(normPattern(b));
    if (!x || !y) return false;
    return x === y || x.startsWith(y + '/') || y.startsWith(x + '/');
  };
  for (let i = 0; i < validChildren.length; i++) {
    for (let j = i + 1; j < validChildren.length; j++) {
      const a = validChildren[i];
      const b = validChildren[j];
      for (const pa of ownsOf(a)) {
        for (const pb of ownsOf(b)) {
          if (!overlaps(pa, pb)) continue;
          const msg = `Sub-bundles "${a.id}" and "${b.id}" both claim ownership of "${pa}" / "${pb}"; the parent must arbitrate the ownership boundary`;
          issues.push({ code: 'SIBLING_OWNERSHIP_OVERLAP', severity: 'warning', source: a.id, target: b.id, message: msg });
          diagnostics.push(diag('SIBLING_OWNERSHIP_OVERLAP', 'warning', msg, {
            condition: 'SIBLING_BOUNDARY', scope: a.id, responsibility: 'protocol-author',
          }));
        }
      }
    }
  }
  const contractExposers = new Map();
  for (const child of validChildren) {
    const b = child.boundaries;
    const exposes = Array.isArray(b) ? [] : (Array.isArray(b?.exposes) ? b.exposes : []);
    for (const contract of exposes) {
      const owner = contractExposers.get(contract);
      if (owner && owner !== child.id && !parentContracts.has(contract)) {
        const msg = `Contract "${contract}" is exposed by both "${owner}" and "${child.id}" without a parent contract arbitration`;
        issues.push({ code: 'SIBLING_CONTRACT_AMBIGUITY', severity: 'warning', source: child.id, target: owner, contract, message: msg });
        diagnostics.push(diag('SIBLING_CONTRACT_AMBIGUITY', 'warning', msg, {
          condition: 'SIBLING_BOUNDARY', scope: child.id, responsibility: 'protocol-author',
        }));
      } else if (!owner) contractExposers.set(contract, child.id);
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  const hasWarnings = issues.some((i) => i.severity === 'warning');
  return {
    diagnostics,
    summary: {
      status: hasErrors ? 'errors' : hasWarnings ? 'warnings' : 'valid',
      checkedLinks,
      sharedContracts: [...declaredSharedContracts],
      issues,
    },
  };
}

function traverseTree({ bundlePath, protocol, ancestorPaths, ancestorIds, depth = 0 }) {
  const baseDir = path.dirname(bundlePath);
  const declared = getDeclaredSubBundles(protocol);
  const diagnostics = [];
  const children = [];

  for (const sub of declared) {
    const childFile = resolveSubBundleFile(baseDir, sub.path);
    if (!childFile || !fs.existsSync(childFile) || !fs.statSync(childFile).isFile()) {
      diagnostics.push(diag(
        'SUB_BUNDLE_MISSING',
        'error',
        `Declared sub-bundle "${sub.id}" not found at "${sub.path}" (resolved: ${slash(childFile || '')})`,
        { condition: 'BUNDLE_HIERARCHY', scope: sub.id, path: sub.path, responsibility: 'protocol-author' },
      ));
      children.push({
        id: sub.id,
        declaredId: sub.id,
        name: sub.name || sub.id,
        path: sub.path,
        resolvedPath: childFile ? slash(childFile) : null,
        role: sub.role || null,
        responsibilities: sub.responsibilities || [],
        boundaries: sub.boundaries || null,
        declaredContracts: sub.contracts || [],
        nonGoals: sub.nonGoals || [],
        status: 'missing',
        depth: depth + 1,
        subBundles: [],
      });
      continue;
    }

    const canon = canonicalFile(childFile);
    if (ancestorPaths.has(canon)) {
      const cycleChain = [...ancestorIds, sub.id];
      diagnostics.push(diag(
        'SUB_BUNDLE_CYCLE',
        'error',
        `Cycle detected in bundle hierarchy: ${cycleChain.join(' -> ')}`,
        { condition: 'BUNDLE_HIERARCHY', scope: sub.id, path: sub.path, cycle: cycleChain, responsibility: 'protocol-author' },
      ));
      children.push({
        id: sub.id,
        declaredId: sub.id,
        name: sub.name || sub.id,
        path: sub.path,
        resolvedPath: slash(childFile),
        role: sub.role || null,
        responsibilities: sub.responsibilities || [],
        boundaries: sub.boundaries || null,
        declaredContracts: sub.contracts || [],
        nonGoals: sub.nonGoals || [],
        status: 'cycle',
        depth: depth + 1,
        subBundles: [],
      });
      continue;
    }

    const parsed = safeReadJson(childFile);
    if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
      diagnostics.push(diag(
        'SUB_BUNDLE_INVALID',
        'error',
        `Declared sub-bundle "${sub.id}" at "${sub.path}" is not valid JSON: ${parsed.error || 'invalid object'}`,
        { condition: 'BUNDLE_HIERARCHY', scope: sub.id, path: sub.path, responsibility: 'protocol-author' },
      ));
      children.push({
        id: sub.id,
        declaredId: sub.id,
        name: sub.name || sub.id,
        path: sub.path,
        resolvedPath: slash(childFile),
        role: sub.role || null,
        status: 'invalid',
        depth: depth + 1,
        subBundles: [],
      });
      continue;
    }

    const childRaw = parsed.data;
    const childProtocol = childRaw.protocol || childRaw;
    const actualId = childProtocol.project?.id || sub.id;
    if (childProtocol.project?.id && sub.id && childProtocol.project.id !== sub.id) {
      diagnostics.push(diag(
        'SUB_BUNDLE_ID_MISMATCH',
        'warning',
        `Declared sub-bundle id "${sub.id}" does not match child project.id "${childProtocol.project.id}" in ${sub.path}`,
        { condition: 'BUNDLE_HIERARCHY', scope: sub.id, path: sub.path, responsibility: 'protocol-author' },
      ));
    }

    const declaredParent = childProtocol.project?.parentBundle;
    if (declaredParent) {
      const parentRel = typeof declaredParent === 'string' ? declaredParent : declaredParent.path;
      if (parentRel) {
        const resolvedParent = resolveSubBundleFile(path.dirname(childFile), parentRel);
        if (resolvedParent && canonicalFile(resolvedParent) !== canonicalFile(bundlePath)) {
          diagnostics.push(diag(
            'PARENT_BUNDLE_MISMATCH',
            'warning',
            `Child bundle "${actualId}" declares parentBundle "${parentRel}", which does not resolve to parent "${slash(bundlePath)}"`,
            { condition: 'BUNDLE_HIERARCHY', scope: actualId, path: parentRel, responsibility: 'protocol-author' },
          ));
        }
      }
    }

    const nextPaths = new Set([...ancestorPaths, canon]);
    const nextIds = new Set([...ancestorIds, actualId]);
    const nested = traverseTree({
      bundlePath: childFile,
      protocol: childProtocol,
      ancestorPaths: nextPaths,
      ancestorIds: nextIds,
      depth: depth + 1,
    });
    diagnostics.push(...nested.diagnostics);

    const childTwin = childRaw.twin || null;
    children.push({
      id: actualId,
      declaredId: sub.id,
      name: childProtocol.project?.name || sub.name || actualId,
      path: sub.path,
      resolvedPath: slash(childFile),
      role: sub.role || null,
      responsibilities: sub.responsibilities || [],
      boundaries: sub.boundaries || null,
      declaredContracts: sub.contracts || [],
      nonGoals: sub.nonGoals || [],
      status: childTwin ? 'compiled' : 'uncompiled',
      depth: depth + 1,
      featureCount: (childProtocol.features || []).length,
      features: (childProtocol.features || []).map((f) => ({ id: f.id, name: f.name })),
      contracts: (childProtocol.contracts || []).map((c) => c.id),
      subBundles: nested.children,
      _protocol: childProtocol,
    });
  }

  const boundaryCheck = verifySiblingBoundaries({ parentProtocol: protocol, childrenRecords: children });
  diagnostics.push(...boundaryCheck.diagnostics);

  const sanitizedChildren = children.map(({ _protocol, ...rest }) => rest);
  return { children: sanitizedChildren, diagnostics, boundaryVerification: boundaryCheck.summary };
}

function flattenHierarchy(nodes, out = []) {
  for (const n of nodes) {
    const { subBundles, ...summary } = n;
    out.push({ ...summary, childCount: (subBundles || []).length });
    if (subBundles?.length) flattenHierarchy(subBundles, out);
  }
  return out;
}

/**
 * Validate and traverse a bundle's hierarchical relationships and check for uncoordinated peer bundles.
 */
export function validateBundleHierarchy({ protocol, bundlePath }) {
  const diagnostics = [];
  const declaredSubBundles = getDeclaredSubBundles(protocol);
  const declaredParent = protocol?.project?.parentBundle || null;
  const hasSubBundles = declaredSubBundles.length > 0;
  const hasParent = Boolean(declaredParent);

  const role = hasSubBundles && hasParent
    ? 'hybrid'
    : hasSubBundles
      ? 'coordinator'
      : hasParent
        ? 'child'
        : 'standalone';

  const resolvedBundlePath = bundlePath ? path.resolve(bundlePath) : null;
  const bundleDir = resolvedBundlePath ? path.dirname(resolvedBundlePath) : null;

  let treeResult = {
    children: [],
    diagnostics: [],
    boundaryVerification: { status: 'valid', checkedLinks: 0, sharedContracts: [], issues: [] },
  };

  if (resolvedBundlePath && hasSubBundles) {
    const rootCanon = canonicalFile(resolvedBundlePath);
    const rootId = protocol?.project?.id || 'project:root';
    treeResult = traverseTree({
      bundlePath: resolvedBundlePath,
      protocol,
      ancestorPaths: new Set([rootCanon]),
      ancestorIds: new Set([rootId]),
      depth: 0,
    });
    diagnostics.push(...treeResult.diagnostics);
  }

  let parentInfo = null;
  if (declaredParent) {
    const parentRel = typeof declaredParent === 'string' ? declaredParent : declaredParent.path;
    const parentId = typeof declaredParent === 'object' ? declaredParent.id || null : null;
    const parentRole = typeof declaredParent === 'object' ? declaredParent.role || null : null;
    const resolvedParent = bundleDir && parentRel ? resolveSubBundleFile(bundleDir, parentRel) : null;
    const parentExists = Boolean(resolvedParent && fs.existsSync(resolvedParent) && fs.statSync(resolvedParent).isFile());
    parentInfo = {
      id: parentId,
      path: parentRel || null,
      role: parentRole,
      resolvedPath: resolvedParent ? slash(resolvedParent) : null,
      exists: parentExists,
    };
    if (resolvedParent && !parentExists) {
      diagnostics.push(diag(
        'PARENT_BUNDLE_MISSING',
        'warning',
        `Declared parentBundle "${parentRel}" does not exist on disk`,
        { condition: 'BUNDLE_HIERARCHY', scope: protocol?.project?.id || 'project', path: parentRel, responsibility: 'protocol-author' },
      ));
    }
  }

  let discovery = null;
  if (bundleDir && fs.existsSync(bundleDir)) {
    const localScan = discoverTopLevelBundles(bundleDir);
    if (localScan.multiplePeerBundles) {
      discovery = localScan;
      if (localScan.diagnostic) diagnostics.push(localScan.diagnostic);
    } else if (!hasParent && !isBoundaryRoot(path.dirname(bundleDir))) {
      const parentDir = path.dirname(bundleDir);
      if (hasWorkspaceMarker(parentDir)) {
        const parentScan = discoverTopLevelBundles(parentDir);
        if (parentScan.multiplePeerBundles) {
          discovery = parentScan;
          if (parentScan.diagnostic) diagnostics.push(parentScan.diagnostic);
        } else {
          discovery = localScan;
        }
      } else {
        discovery = localScan;
      }
    } else {
      discovery = localScan;
    }
  }

  const flatSubBundles = flattenHierarchy(treeResult.children);
  const hierarchy = {
    role,
    root: {
      id: protocol?.project?.id || null,
      name: protocol?.project?.name || null,
      path: resolvedBundlePath ? slash(resolvedBundlePath) : null,
    },
    parentBundle: parentInfo,
    subBundleCount: treeResult.children.length,
    totalDescendants: flatSubBundles.length,
    subBundles: treeResult.children,
    flatSubBundles,
    boundaryVerification: treeResult.boundaryVerification,
    discovery: discovery
      ? {
          rootDir: discovery.rootDir,
          status: discovery.status,
          topLevelCount: discovery.topLevelCount,
          topLevelBundles: discovery.topLevelBundles,
          hasSingleRoot: discovery.hasSingleRoot,
          multiplePeerBundles: discovery.multiplePeerBundles,
          recommendation: discovery.recommendation,
        }
      : null,
  };

  return { hierarchy, diagnostics };
}

function toList(val) {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object') return Object.values(val);
  return [];
}

function loadBundleEntry(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    return { ok: false, error: `Bundle not found: ${resolved}`, path: resolved };
  }
  const parsed = safeReadJson(resolved);
  if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
    return { ok: false, error: parsed.error || 'Invalid JSON', path: resolved };
  }
  const raw = parsed.data;
  const isTwin = raw.format === 'psil-feature-twin';
  const protocol = raw.kind === 'ProjectBundle'
    ? (raw.protocol || {})
    : isTwin
      ? {
          project: raw.project || {},
          contracts: toList(raw.contracts),
          features: toList(raw.features),
          scenarios: toList(raw.scenarios),
          outcomes: toList(raw.outcomes),
          interfaces: toList(raw.interfaces),
          runtimeModules: toList(raw.runtimeModules),
        }
      : raw;
  const twin = raw.kind === 'ProjectBundle' ? (raw.twin || null) : (isTwin ? raw : null);
  const id = protocol.project?.id || raw.project?.id || twin?.project?.id || `project:${path.basename(path.dirname(resolved))}`;
  const name = protocol.project?.name || raw.project?.name || twin?.project?.name || id;
  return {
    ok: true,
    id,
    name,
    bundlePath: slash(resolved),
    canonPath: canonicalFile(resolved),
    raw,
    protocol,
    twin,
  };
}

function normalizeBoundaries(boundaries) {
  if (!boundaries) return { owns: [], consumes: [], exposes: [], implements: [], forbidden: [] };
  if (Array.isArray(boundaries)) return { owns: boundaries, consumes: [], exposes: [], implements: [], forbidden: [] };
  return {
    owns: Array.isArray(boundaries.owns) ? boundaries.owns : [],
    consumes: (Array.isArray(boundaries.consumes) ? boundaries.consumes : [])
      .map(normalizeConsumeEntry)
      .filter(Boolean),
    exposes: Array.isArray(boundaries.exposes) ? boundaries.exposes : [],
    implements: (Array.isArray(boundaries.implements) ? boundaries.implements : [])
      .map(normalizeImplementEntry)
      .filter(Boolean),
    forbidden: Array.isArray(boundaries.forbidden) ? boundaries.forbidden : [],
  };
}

/**
 * Resolve a single bundle or recursive multi-bundle dependency graph for visualization / analysis.
 * Supports:
 * - mode: 'auto' | 'single' | 'recursive'
 * - depth: -1 (unlimited) or >= 0
 */
export function resolveBundleGraph({ bundlePath, mode = 'auto', depth = -1 } = {}) {
  const warnings = [];
  const entry = loadBundleEntry(bundlePath);
  if (!entry.ok) {
    throw new Error(`Failed to load bundle "${bundlePath}": ${entry.error}`);
  }

  const entryIsCoord = isCoordinatorProtocol(entry.protocol);
  const effectiveMode = mode === 'auto' ? (entryIsCoord ? 'recursive' : 'single') : mode;
  const maxDepth = effectiveMode === 'single' ? 0 : (Number.isInteger(depth) ? depth : -1);

  // Locate coordinator if entry is a child bundle
  let coordinator = entryIsCoord ? entry : null;
  if (!coordinator && entry.protocol.project?.parentBundle) {
    const parentDecl = entry.protocol.project.parentBundle;
    const parentRel = typeof parentDecl === 'string' ? parentDecl : parentDecl.path;
    const parentFile = resolveSubBundleFile(path.dirname(entry.bundlePath), parentRel);
    if (parentFile && fs.existsSync(parentFile)) {
      const loadedParent = loadBundleEntry(parentFile);
      if (loadedParent.ok && isCoordinatorProtocol(loadedParent.protocol)) {
        coordinator = loadedParent;
      } else if (!loadedParent.ok) {
        warnings.push(`Parent coordinator bundle unreadable (${parentRel}): ${loadedParent.error}`);
      }
    } else if (parentRel) {
      warnings.push(`Declared parentBundle not found on disk: ${parentRel}`);
    }
  }

  // Index coordinator metadata: subBundle declarations, shared contracts, exposers, architecture layers
  const subMetaById = new Map();
  const subMetaByCanon = new Map();
  const sharedContracts = new Map();
  const contractExposers = new Map(); // contractId -> subBundleId[] (L0 SSOT definers)
  const contractImplementers = new Map(); // contractId -> subBundleId[] (L2 runtime providers)
  const capabilityProviders = new Map(); // capability -> Array<{ bundleId, runtimeModuleId, contract, facet, explain }>
  const architectureLayers = [];
  const territoryDecls = [];

  const addImplementer = (contractId, bundleId) => {
    if (!contractId || !bundleId) return;
    if (!contractImplementers.has(contractId)) contractImplementers.set(contractId, []);
    const list = contractImplementers.get(contractId);
    if (!list.includes(bundleId)) list.push(bundleId);
  };
  const addCapabilityProvider = (capability, entry) => {
    if (!capability || !entry?.bundleId) return;
    if (!capabilityProviders.has(capability)) capabilityProviders.set(capability, []);
    const list = capabilityProviders.get(capability);
    if (!list.some((x) => x.bundleId === entry.bundleId && x.runtimeModuleId === entry.runtimeModuleId && x.contract === entry.contract)) {
      list.push(entry);
    }
  };

  if (coordinator) {
    const coordDir = path.dirname(coordinator.bundlePath);
    for (const c of coordinator.protocol.contracts || []) {
      if (c?.id) sharedContracts.set(c.id, c);
    }
    for (const arch of coordinator.protocol.project?.architecture || []) {
      architectureLayers.push({
        name: arch.name,
        role: arch.role || null,
        dirs: Array.isArray(arch.dirs) ? arch.dirs : [],
      });
    }
    for (const t of coordinator.protocol.project?.territory || []) {
      territoryDecls.push(t);
    }
    for (const sub of getDeclaredSubBundles(coordinator.protocol)) {
      const subFile = resolveSubBundleFile(coordDir, sub.path);
      const exists = Boolean(subFile && fs.existsSync(subFile) && fs.statSync(subFile).isFile());
      const canon = exists ? canonicalFile(subFile) : null;
      const boundaries = normalizeBoundaries(sub.boundaries);
      const meta = {
        id: sub.id,
        name: sub.name || sub.id,
        relPath: sub.path,
        resolvedPath: subFile ? slash(subFile) : null,
        canonPath: canon,
        exists,
        role: sub.role || null,
        responsibilities: Array.isArray(sub.responsibilities) ? sub.responsibilities : [],
        boundaries,
        contracts: Array.isArray(sub.contracts) ? sub.contracts : [],
        nonGoals: Array.isArray(sub.nonGoals) ? sub.nonGoals : [],
      };
      subMetaById.set(sub.id, meta);
      if (canon) subMetaByCanon.set(canon, meta);
      for (const exp of boundaries.exposes) {
        if (!contractExposers.has(exp)) contractExposers.set(exp, []);
        if (!contractExposers.get(exp).includes(sub.id)) contractExposers.get(exp).push(sub.id);
      }
      for (const impl of boundaries.implements) {
        addImplementer(impl.contract, sub.id);
        if (impl.capability) {
          addCapabilityProvider(impl.capability, {
            bundleId: sub.id,
            runtimeModuleId: null,
            contract: impl.contract,
            facet: null,
            explain: impl.explain || impl.role || null,
          });
        }
      }
    }
  }

  const bundles = [];
  const loadedById = new Map();
  const visitedCanon = new Set();
  const stubs = new Map(); // id -> { id, name, role, contracts: Set }

  const registerBundle = (loaded, meta, d, isEntry) => {
    const boundaries = meta?.boundaries || normalizeBoundaries(loaded.protocol.project?.boundaries);
    const declaredContracts = meta?.contracts || (Array.isArray(loaded.protocol.project?.contracts) ? loaded.protocol.project.contracts : []);
    const record = {
      id: loaded.id,
      name: loaded.name || meta?.name || loaded.id,
      role: meta?.role || null,
      purpose: loaded.protocol.project?.purpose || null,
      responsibilities: meta?.responsibilities || [],
      relPath: meta?.relPath || path.basename(loaded.bundlePath),
      bundlePath: loaded.bundlePath,
      protocol: loaded.protocol,
      twin: loaded.twin,
      boundaries,
      declaredContracts,
      isEntry,
      depth: d,
    };
    bundles.push(record);
    loadedById.set(record.id, record);
    if (meta?.id && meta.id !== record.id) loadedById.set(meta.id, record);
    visitedCanon.add(loaded.canonPath);
    for (const c of loaded.protocol.contracts || []) {
      if (c?.id && !sharedContracts.has(c.id)) sharedContracts.set(c.id, c);
    }
    // Merge child-declared runtimeModules[].provides[] into contractImplementers & capabilityProviders
    for (const rm of loaded.protocol.runtimeModules || []) {
      for (const prov of rm.provides || []) {
        if (!prov || typeof prov !== 'object') continue;
        if (prov.contract) addImplementer(prov.contract, record.id);
        if (prov.capability) {
          addCapabilityProvider(prov.capability, {
            bundleId: record.id,
            runtimeModuleId: rm.id || null,
            contract: prov.contract || null,
            facet: prov.facet || null,
            explain: prov.explain || rm.explain || null,
          });
        }
      }
    }
    return record;
  };

  const addStub = (id, name, role, contractId) => {
    if (loadedById.has(id)) return;
    if (!stubs.has(id)) stubs.set(id, { id, name: name || id, role: role || null, contracts: new Set() });
    if (contractId) stubs.get(id).contracts.add(contractId);
  };

  if (entryIsCoord) {
    if (effectiveMode === 'single') {
      // Single mode on coordinator: show coordinator overview + stub each sub-bundle
      for (const meta of subMetaById.values()) {
        addStub(meta.id, meta.name, meta.role, null);
      }
    } else {
      // Recursive from coordinator: load declared sub-bundles (and nested coordinators up to maxDepth)
      const queue = [];
      for (const meta of subMetaById.values()) {
        queue.push({ meta, d: 1 });
      }
      while (queue.length) {
        const { meta, d } = queue.shift();
        if (maxDepth >= 0 && d > maxDepth) {
          addStub(meta.id, meta.name, meta.role, null);
          continue;
        }
        if (!meta.exists || !meta.resolvedPath) {
          warnings.push(`Sub-bundle "${meta.id}" missing at "${meta.relPath}"`);
          addStub(meta.id, meta.name, meta.role, null);
          continue;
        }
        if (meta.canonPath && visitedCanon.has(meta.canonPath)) continue;
        const loaded = loadBundleEntry(meta.resolvedPath);
        if (!loaded.ok) {
          warnings.push(`Failed to load sub-bundle "${meta.id}": ${loaded.error}`);
          addStub(meta.id, meta.name, meta.role, null);
          continue;
        }
        registerBundle(loaded, meta, d, false);
        // If nested coordinator, expand its sub-bundles
        if (isCoordinatorProtocol(loaded.protocol)) {
          const nestedDir = path.dirname(loaded.bundlePath);
          for (const sub of getDeclaredSubBundles(loaded.protocol)) {
            const subFile = resolveSubBundleFile(nestedDir, sub.path);
            const exists = Boolean(subFile && fs.existsSync(subFile) && fs.statSync(subFile).isFile());
            const nestedMeta = {
              id: sub.id,
              name: sub.name || sub.id,
              relPath: sub.path,
              resolvedPath: subFile ? slash(subFile) : null,
              canonPath: exists ? canonicalFile(subFile) : null,
              exists,
              role: sub.role || null,
              responsibilities: Array.isArray(sub.responsibilities) ? sub.responsibilities : [],
              boundaries: normalizeBoundaries(sub.boundaries),
              contracts: Array.isArray(sub.contracts) ? sub.contracts : [],
              nonGoals: Array.isArray(sub.nonGoals) ? sub.nonGoals : [],
            };
            if (!subMetaById.has(nestedMeta.id)) subMetaById.set(nestedMeta.id, nestedMeta);
            queue.push({ meta: nestedMeta, d: d + 1 });
          }
        }
      }
    }
  } else {
    // Entry is a leaf/standalone bundle
    const entryMeta = subMetaByCanon.get(entry.canonPath) || subMetaById.get(entry.id) || null;
    const entryRecord = registerBundle(entry, entryMeta, 0, true);

    const queue = [{ record: entryRecord, d: 0 }];
    while (queue.length) {
      const { record, d } = queue.shift();
      // Collect upstream dependencies: consumes -> exposes, plus runtimeModules[].requires[].targetProjectId
      const upstreamTargets = new Map(); // targetId -> Set<contractId>
      for (const c of record.boundaries.consumes || []) {
        const providers = contractExposers.get(c.contract) || [];
        for (const pid of providers) {
          if (pid === record.id) continue;
          if (!upstreamTargets.has(pid)) upstreamTargets.set(pid, new Set());
          upstreamTargets.get(pid).add(c.contract);
        }
      }
      for (const rm of record.protocol.runtimeModules || []) {
        for (const req of rm.requires || []) {
          if (req.targetProjectId && req.targetProjectId !== record.id) {
            if (!upstreamTargets.has(req.targetProjectId)) upstreamTargets.set(req.targetProjectId, new Set());
            if (req.contract) upstreamTargets.get(req.targetProjectId).add(req.contract);
          }
        }
      }

      for (const [targetId, contractSet] of upstreamTargets.entries()) {
        const targetMeta = subMetaById.get(targetId);
        if (!targetMeta) continue;
        if (loadedById.has(targetId) || (targetMeta.canonPath && visitedCanon.has(targetMeta.canonPath))) continue;
        if (maxDepth >= 0 && d + 1 > maxDepth) {
          for (const cid of contractSet) addStub(targetMeta.id, targetMeta.name, targetMeta.role, cid);
          if (!contractSet.size) addStub(targetMeta.id, targetMeta.name, targetMeta.role, null);
          continue;
        }
        if (!targetMeta.exists || !targetMeta.resolvedPath) {
          warnings.push(`Upstream bundle "${targetId}" missing at "${targetMeta.relPath}"`);
          addStub(targetMeta.id, targetMeta.name, targetMeta.role, null);
          continue;
        }
        const loaded = loadBundleEntry(targetMeta.resolvedPath);
        if (!loaded.ok) {
          warnings.push(`Failed to load upstream bundle "${targetId}": ${loaded.error}`);
          addStub(targetMeta.id, targetMeta.name, targetMeta.role, null);
          continue;
        }
        const loadedRecord = registerBundle(loaded, targetMeta, d + 1, false);
        queue.push({ record: loadedRecord, d: d + 1 });
      }
    }
  }

  return {
    entryBundlePath: entry.bundlePath,
    entryId: entry.id,
    entryName: entry.name,
    entryIsCoordinator: entryIsCoord,
    mode: effectiveMode,
    depth: maxDepth,
    coordinator: coordinator
      ? {
          id: coordinator.id,
          name: coordinator.name,
          purpose: coordinator.protocol.project?.purpose || null,
          bundlePath: coordinator.bundlePath,
        }
      : null,
    architectureLayers,
    territoryDecls,
    sharedContracts,
    contractExposers,
    contractImplementers,
    capabilityProviders,
    bundles,
    stubs: [...stubs.values()].map((s) => ({ ...s, contracts: [...s.contracts] })),
    warnings,
  };
}
