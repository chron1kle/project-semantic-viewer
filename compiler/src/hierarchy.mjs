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

function resolveSubBundleFile(baseDir, declaredPath) {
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
      for (const c of child.boundaries.consumes || []) declaredSharedContracts.add(c);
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

    // 2. Check explicit sibling references in runtimeModules.consumers / project dependencies
    const explicitRefs = [
      ...(childProto.project?.dependencies || []),
      ...(childProto.project?.consumes || []),
      ...(childProto.runtimeModules || []).flatMap((rm) => rm.consumers || []),
    ];
    for (const targetRef of explicitRefs) {
      const sibling = childById.get(targetRef);
      if (sibling && sibling.id !== child.id) {
        checkedLinks++;
        const declaredBoundary = (child.declaredContracts || []).length > 0
          || (sibling.declaredContracts || []).length > 0
          || Boolean(child.boundaries)
          || Boolean(sibling.boundaries)
          || parentContracts.size > 0;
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
