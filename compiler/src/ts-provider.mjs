import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
import { slash } from './util.mjs';
import { loadTs5FromRoots, ancestorNodeModules } from './ts5-adapter.mjs';

async function importFile(file) {
  return import(pathToFileURL(path.resolve(file)).href);
}

let cachedDefaultRoots = null;
function collectDefaultRoots() {
  if (cachedDefaultRoots) return cachedDefaultRoots;
  const roots = [];
  try {
    roots.push(path.resolve(import.meta.dirname, '..', 'node_modules'));
    roots.push(path.resolve(import.meta.dirname, '..'));
    roots.push(path.resolve(import.meta.dirname, '..', '..', 'node_modules'));
    const siblingFrontend = path.resolve(import.meta.dirname, '..', '..', 'frontend', 'node_modules');
    if (fs.existsSync(siblingFrontend)) roots.push(siblingFrontend);
  } catch {}
  try {
    const out = execSync('npm root -g', { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const last = out.split(/\r?\n/).filter(Boolean).pop();
    if (last) roots.push(last);
  } catch {}
  if (process.env.npm_config_prefix) roots.push(path.join(process.env.npm_config_prefix, 'node_modules'));
  if (process.env.APPDATA) roots.push(path.join(process.env.APPDATA, 'npm', 'node_modules'));
  if (process.env.HOME) roots.push(path.join(process.env.HOME, '.npm-global', 'lib', 'node_modules'));
  roots.push(path.join(path.dirname(process.execPath), 'node_modules'));
  for (const dir of (process.env.NODE_PATH || '').split(path.delimiter)) if (dir) roots.push(dir);
  for (const dir of ancestorNodeModules(process.cwd())) roots.push(dir);
  cachedDefaultRoots = [...new Set(roots.filter(Boolean))];
  return cachedDefaultRoots;
}

async function loadTypeScript() {
  const roots = collectDefaultRoots();
  for (const root of roots) {
    try {
      const apiPath = path.join(root, 'typescript', 'dist', 'api', 'sync', 'api.js');
      const astPath = path.join(root, 'typescript', 'dist', 'ast', 'index.js');
      const versionPath = path.join(root, 'typescript', 'package.json');
      if (!fs.existsSync(apiPath) || !fs.existsSync(astPath)) continue;
      const [apiMod, ast] = await Promise.all([importFile(apiPath), importFile(astPath)]);
      const version = JSON.parse(fs.readFileSync(versionPath, 'utf8')).version;
      return {
        API: apiMod.API,
        ast,
        TypeFlags: apiMod.TypeFlags || null,
        SymbolFlags: apiMod.SymbolFlags || null,
        version,
        root,
        backend: 'ts7',
      };
    } catch {}
  }
  return loadTs5FromRoots(roots);
}

export const tsRuntime = await loadTypeScript();

/** Resolve a TypeScript runtime, falling back to TS 5.x in ancestor `node_modules` of `base`. */
export function resolveTsRuntime(base = null) {
  if (tsRuntime) return tsRuntime;
  if (!base) return null;
  return loadTs5FromRoots([...ancestorNodeModules(base), ...collectDefaultRoots()]);
}

const TYPE_KINDS = new Set(['interface', 'type', 'class', 'enum']);
const PRIMITIVE_TYPE_NAMES = new Set([
  'any', 'unknown', 'never', 'void', 'undefined', 'null', 'string', 'number', 'boolean', 'bigint', 'symbol', 'object',
  'true', 'false', 'this', 'readonly', 'keyof', 'typeof', 'infer', 'extends', 'in', 'out',
  'Array', 'ReadonlyArray', 'Promise', 'Record', 'Partial', 'Required', 'Pick', 'Omit', 'Exclude', 'Extract',
  'ReturnType', 'Parameters', 'InstanceType', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'Error', 'RegExp',
  'JSON', 'Object', 'String', 'Number', 'Boolean', 'Function', 'Symbol', 'BigInt', 'Iterable', 'Iterator',
  'AsyncIterable', 'AsyncIterator', 'Generator', 'AsyncGenerator', 'Readonly', 'NonNullable', 'Awaited',
]);
const MAX_DECISIONS = 6000;
const MAX_TYPE_REFS = 8000;

function relOf(base, fileName) {
  const normalized = slash(path.relative(base, slash(fileName).replace(/\//g, path.sep)));
  return normalized.replace(/\\/g, '/');
}

function resolveSpecifier(base, fromFile, spec) {
  if (!spec.startsWith('.')) return { kind: 'external', target: null, specifier: spec };
  const dir = path.dirname(path.join(base, fromFile));
  const raw = path.resolve(dir, spec);
  const candidates = [raw, raw.replace(/\.jsx?$/, '.ts'), raw.replace(/\.jsx?$/, '.tsx'), path.join(raw, 'index.ts'), path.join(raw, 'index.tsx')];
  for (const c of candidates) {
    if (!fs.existsSync(c) || !fs.statSync(c).isFile()) continue;
    const rel = slash(path.relative(base, c)).replace(/\\/g, '/');
    return { kind: 'relative', target: rel, specifier: spec };
  }
  return { kind: 'unresolved', target: null, specifier: spec };
}

function nameOf(node, ast) {
  if (!node) return null;
  const k = ast.SyntaxKind[node.kind];
  if (k === 'Identifier' || k === 'PrivateIdentifier') return node.text;
  if (k === 'StringLiteral' || k === 'NoSubstitutionTemplateLiteral') return node.text;
  if (k === 'ThisKeyword') return 'this';
  if (k === 'SuperKeyword') return 'super';
  if (k === 'PropertyAccessExpression') {
    const left = nameOf(node.expression, ast);
    const right = nameOf(node.name, ast);
    return left && right ? `${left}.${right}` : right;
  }
  if (k === 'ElementAccessExpression') {
    const left = nameOf(node.expression, ast);
    const arg = node.argumentExpression ? nameOf(node.argumentExpression, ast) : null;
    return left && arg ? `${left}[${arg}]` : left;
  }
  if (k === 'CallExpression') return nameOf(node.expression, ast);
  if (k === 'ComputedPropertyName') return nameOf(node.expression, ast);
  return null;
}

function symbolKind(node, ast) {
  const k = ast.SyntaxKind[node.kind];
  if (k === 'FunctionDeclaration') return 'function';
  if (k === 'ClassDeclaration' || k === 'ClassExpression') return 'class';
  if (k === 'InterfaceDeclaration') return 'interface';
  if (k === 'TypeAliasDeclaration') return 'type';
  if (k === 'EnumDeclaration') return 'enum';
  if (k === 'MethodDeclaration') return 'method';
  if (k === 'GetAccessor' || k === 'SetAccessor') return 'accessor';
  if (k === 'PropertyDeclaration') return 'property';
  if (k === 'ArrowFunction' || k === 'FunctionExpression') return 'function-expression';
  if (k === 'VariableDeclaration') return 'variable';
  if (k === 'ModuleDeclaration') return 'namespace';
  return null;
}

function isFunctionLike(node, ast) {
  if (!node) return false;
  const k = ast.SyntaxKind[node.kind];
  return ['FunctionDeclaration', 'MethodDeclaration', 'ArrowFunction', 'FunctionExpression', 'GetAccessor', 'SetAccessor', 'Constructor'].includes(k);
}

function modifiersText(node, ast) {
  return (node.modifiers || []).map((m) => ast.SyntaxKind[m.kind]).filter(Boolean);
}

function qualifiedName(node, ast, fallbackLine, prefix = []) {
  const parts = [...prefix];
  let current = node;
  while (current) {
    const k = ast.SyntaxKind[current.kind];
    if (['ClassDeclaration', 'InterfaceDeclaration', 'EnumDeclaration', 'ModuleDeclaration'].includes(k) && current.name) {
      parts.unshift(nameOf(current.name, ast));
    }
    current = current.parent;
  }
  const own = nameOf(node.name, ast) || fallbackLine;
  return [...parts, own].filter(Boolean).join('.');
}

function locationOf(node, sf) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  const end = sf.getLineAndCharacterOfPosition(node.getEnd());
  return { line: start.line + 1, column: start.character + 1, endLine: end.line + 1 };
}

function hashText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function nodeText(node, sf) {
  if (!node) return '';
  try {
    return sf.text.slice(node.getStart(sf), node.getEnd());
  } catch {
    try { return node.getText(sf); } catch { return ''; }
  }
}

function compact(text, max = 240) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function docOwner(node, ast) {
  if (!node) return null;
  if (node.jsDoc && node.jsDoc.length) return node;
  let current = node.parent;
  while (current) {
    const k = ast.SyntaxKind[current.kind];
    if (!['VariableDeclaration', 'VariableDeclarationList', 'VariableStatement', 'PropertyDeclaration', 'PropertyAssignment'].includes(k)) break;
    if (current.jsDoc && current.jsDoc.length) return current;
    current = current.parent;
  }
  return null;
}

function docTextOf(node, sf, ast) {
  const owner = docOwner(node, ast);
  if (!owner) return null;
  const doc = owner.jsDoc?.[0];
  if (!doc) return null;
  const raw = nodeText(doc, sf);
  const lines = raw
    .replace(/^\/\*\*?/, '')
    .replace(/\*\/$/, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .filter((line) => line && !line.startsWith('@psil.') && !line.startsWith('@param') && !line.startsWith('@returns') && !line.startsWith('@return') && !line.startsWith('@type') && !line.startsWith('@template') && !line.startsWith('@internal') && !line.startsWith('@deprecated') && !line.startsWith('@example'));
  return compact(lines.join(' '), 700) || null;
}

function functionParts(node, sf, ast) {
  const params = (node?.parameters || []).map((p) => ({
    name: nameOf(p.name, ast) || 'arg',
    type: p.type ? compact(nodeText(p.type, sf), 160) : null,
    optional: Boolean(p.questionToken || p.initializer),
    rest: Boolean(p.dotDotDotToken),
  }));
  const returnType = node?.type ? compact(nodeText(node.type, sf), 200) : null;
  return { params, returnType };
}

function signatureTextOf(name, params, returnType, kind) {
  if (!params.length && !returnType) return null;
  const args = params.map((p) => `${p.name}${p.optional ? '?' : ''}${p.type ? ': ' + p.type : ''}`).join(', ');
  return `${kind === 'method' || kind === 'function' || kind === 'function-expression' || kind === 'variable' ? '' : ''}${name || 'fn'}(${args})${returnType ? ': ' + returnType : ''}`;
}

function membersOf(node, sf, ast) {
  const members = [];
  for (const member of node?.members || []) {
    const k = ast.SyntaxKind[member.kind];
    if (k === 'SemicolonClassElement') continue;
    let kind = 'property';
    if (k === 'MethodSignature' || k === 'MethodDeclaration') kind = 'method';
    else if (k === 'CallSignature') kind = 'call';
    else if (k === 'ConstructSignature') kind = 'constructor-signature';
    else if (k === 'IndexSignature') kind = 'index';
    else if (k === 'GetAccessor') kind = 'getter';
    else if (k === 'SetAccessor') kind = 'setter';
    else if (k === 'Constructor') kind = 'constructor';
    else if (k === 'EnumMember') kind = 'enum-member';
    const fallback = kind === 'index' ? '[index]' : kind === 'call' ? '<call>' : kind === 'constructor-signature' ? '<new>' : kind === 'constructor' ? 'constructor' : null;
    const name = member.name ? nameOf(member.name, ast) : fallback;
    const mods = modifiersText(member, ast);
    const type = member.type ? compact(nodeText(member.type, sf), 220) : (member.initializer ? compact(nodeText(member.initializer, sf), 120) : null);
    members.push({
      name: name || '<member>',
      kind,
      type,
      optional: Boolean(member.questionToken),
      readonly: mods.includes('ReadonlyKeyword'),
      static: mods.includes('StaticKeyword'),
      visibility: mods.find((m) => ['PublicKeyword', 'PrivateKeyword', 'ProtectedKeyword'].includes(m))?.replace('Keyword', '').toLowerCase() || null,
      doc: docTextOf(member, sf, ast),
      line: locationOf(member, sf).line,
    });
  }
  return members;
}

function heritageOf(node, sf, ast) {
  const out = { extends: [], implements: [] };
  for (const clause of node?.heritageClauses || []) {
    const relation = ast.SyntaxKind[clause.token] === 'ImplementsKeyword' ? 'implements' : 'extends';
    for (const type of clause.types || []) {
      const text = compact(nodeText(type, sf), 200);
      if (text) out[relation].push(text);
    }
  }
  return out;
}

function identifiersInType(text) {
  const out = [];
  for (const raw of String(text || '').matchAll(/[A-Za-z_$][\w$]*/g)) {
    const name = raw[0];
    if (PRIMITIVE_TYPE_NAMES.has(name) || name.length < 2) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

function normalizeCondition(text) {
  return String(text || '').toLowerCase().replace(/[`'"\s]/g, '').replace(/[()]/g, '');
}

function finalizeTypes(result) {
  const typeSymbols = result.symbols.filter((s) => TYPE_KINDS.has(s.kind));
  const byName = new Map();
  const byFile = new Map();
  for (const symbol of typeSymbols) {
    if (!byName.has(symbol.name)) byName.set(symbol.name, []);
    byName.get(symbol.name).push(symbol);
    if (!byFile.has(symbol.file)) byFile.set(symbol.file, []);
    byFile.get(symbol.file).push(symbol);
  }
  const resolve = (name, file) => {
    if (!name || PRIMITIVE_TYPE_NAMES.has(name)) return null;
    const imported = result.fileImports.get(file)?.get(name);
    if (imported?.file) {
      const candidates = (byFile.get(imported.file) || []).filter((s) => s.name === imported.name || s.name.endsWith('.' + imported.name));
      if (candidates.length) return candidates[0];
    }
    const sameFile = (byFile.get(file) || []).filter((s) => s.name === name);
    if (sameFile.length) return sameFile[0];
    const anywhere = byName.get(name) || [];
    return anywhere.length === 1 ? anywhere[0] : null;
  };
  const usages = new Map();
  const addUsage = (typeId, usage) => {
    if (!usages.has(typeId)) usages.set(typeId, []);
    const list = usages.get(typeId);
    if (list.some((x) => x.symbol === usage.symbol && x.role === usage.role && x.typeText === usage.typeText)) return;
    list.push(usage);
  };
  let refCount = 0;
  for (const symbol of result.symbols) {
    const rawRefs = [
      ...(symbol.params || []).map((p) => ({ text: p.type, role: 'param', line: symbol.line })),
      ...(symbol.returnType ? [{ text: symbol.returnType, role: 'return', line: symbol.line }] : []),
      ...(symbol.members || []).map((m) => ({ text: m.type, role: 'member', line: m.line })),
      ...(symbol.typeText ? [{ text: symbol.typeText, role: 'alias', line: symbol.line }] : []),
      ...(symbol.extends || []).map((text) => ({ text, role: 'extends', line: symbol.line })),
      ...(symbol.implements || []).map((text) => ({ text, role: 'implements', line: symbol.line })),
    ];
    const typeRefs = [];
    for (const ref of rawRefs) {
      for (const name of identifiersInType(ref.text)) {
        const target = resolve(name, symbol.file);
        if (!target || target.id === symbol.id) continue;
        const key = name + '|' + ref.role + '|' + ref.text;
        if (typeRefs.some((x) => x.name === name && x.role === ref.role && x.typeText === ref.text)) continue;
        typeRefs.push({ name, role: ref.role, typeText: ref.text, resolvedId: target.id });
        addUsage(target.id, { symbol: symbol.id, symbolName: symbol.name, role: ref.role, typeText: ref.text, line: ref.line, file: symbol.file });
        if (refCount < MAX_TYPE_REFS) {
          result.facts.push({
            id: `fact:uses-type:${symbol.id}:${target.id}:${refCount++}`,
            subject: symbol.id, predicate: 'uses-type', object: name,
            source: 'ts-ast', certainty: 'observed', location: { file: symbol.file, line: ref.line, column: null, endLine: null },
            extractor: result.extractor, resolved: true, targetSymbol: target.id, condition: ref.role,
          });
        }
        void key;
      }
    }
    symbol.typeRefs = typeRefs;
  }
  result.types = typeSymbols.map((symbol) => ({
    id: symbol.id,
    name: symbol.name,
    kind: symbol.kind,
    file: symbol.file,
    line: symbol.line,
    endLine: symbol.endLine,
    exported: symbol.exported,
    doc: symbol.doc || null,
    typeText: symbol.typeText || null,
    extends: symbol.extends || [],
    implements: symbol.implements || [],
    members: symbol.members || [],
    usedBy: usages.get(symbol.id) || [],
    guarantee: 'static-observed',
  }));
}

export function extractTypeScriptFacts({ base, files, protocol }) {
  const runtime = resolveTsRuntime(base);
  if (!runtime) return null;
  const configRel = protocol.project?.tsconfig || 'tsconfig.psil.json';
  const config = path.resolve(base, configRel);
  if (!fs.existsSync(config)) return null;
  const { API, ast, version } = runtime;
  const api = new API();
  try {
    const snapshot = api.updateSnapshot({ openProjects: [slash(config)] });
    const project = snapshot.getProjects()[0];
    if (!project) return null;
    const program = project.program;
    const checker = project.checker;
    const tracked = new Set(files);
    const names = program.getSourceFileNames();
    const result = {
      facts: [], symbols: [], imports: [], calls: [], decisions: [], types: [],
      heritage: [], dynamicImports: [], annotations: [], fileImports: new Map(), symbolExits: new Map(),
      extractor: `typescript@${version}`, projectFiles: 0, parseFailures: [],
    };
    for (const fileName of names) {
      const rel = relOf(base, fileName);
      if (!tracked.has(rel)) continue;
      let sf;
      try { sf = program.getSourceFile(fileName); } catch { result.parseFailures.push(rel); continue; }
      if (!sf) { result.parseFailures.push(rel); continue; }
      result.projectFiles++;
      const facts = [];
      const symbolStack = [];
      const importMap = new Map();
      const arrowOwner = new Map();
      const classStack = [];
      const branchStack = [];
      const armStack = [];
      const exitsBySymbol = new Map();
      let factSeq = 0;
      let decisionSeq = 0;
      const add = (subject, predicate, object, node, extra = {}) => {
        const fact = {
          id: `fact:${subject}:${predicate}:${rel}:${factSeq++}`,
          subject, predicate, object,
          source: 'ts-ast',
          certainty: extra.certainty || 'observed',
          location: node ? { file: rel, ...locationOf(node, sf) } : { file: rel },
          extractor: result.extractor,
          resolved: Boolean(extra.targetSymbol),
          targetSymbol: extra.targetSymbol || null,
          condition: extra.condition || null,
        };
        facts.push(fact);
        return fact;
      };
      const pushSymbol = (node, name, kind) => {
        if (!name) return null;
        const id = `ts:${rel}#${qualifiedName(node, ast, `L${locationOf(node, sf).line}`, classStack)}`;
        const mods = modifiersText(node, ast);
        const loc = locationOf(node, sf);
        const functionNode = isFunctionLike(node, ast) ? node : (isFunctionLike(node.initializer, ast) ? node.initializer : null);
        const { params, returnType } = functionParts(functionNode, sf, ast);
        const heritage = heritageOf(node, sf, ast);
        const typeAlias = ast.SyntaxKind[node.kind] === 'TypeAliasDeclaration';
        const typeLiteral = typeAlias && node.type && ast.SyntaxKind[node.type.kind] === 'TypeLiteral' ? node.type : null;
        const members = TYPE_KINDS.has(kind) ? (kind === 'enum' ? membersOf(node, sf, ast) : membersOf(typeLiteral || node, sf, ast)) : [];
        const typeText = typeAlias ? compact(nodeText(node.type, sf), 260) : null;
        const doc = docTextOf(node, sf, ast);
        const signature = functionNode ? signatureTextOf(name, params, returnType, kind) : (TYPE_KINDS.has(kind) ? `${kind} ${name}${typeText ? ' = ' + typeText : ''}` : null);
        const symbol = {
          id, name, kind, file: rel, line: loc.line, endLine: loc.endLine,
          exported: mods.includes('ExportKeyword') || mods.includes('DefaultKeyword'),
          signatureHash: hashText(nodeText(node, sf).slice(0, 400)),
          jsDocStart: doc ? loc.line : null,
          jsDocEnd: doc ? loc.line : null,
          signature, doc, params, returnType, async: mods.includes('AsyncKeyword'),
          typeText, members, extends: heritage.extends, implements: heritage.implements,
          typeRefs: [],
        };
        result.symbols.push(symbol);
        add(id, 'defines', name, node, { targetSymbol: id });
        if (TYPE_KINDS.has(kind)) add(id, 'defines-type', kind, node, { targetSymbol: id });
        return id;
      };

      const currentOwner = () => symbolStack.at(-1) || null;
      const currentBranch = () => branchStack.at(-1) || null;
      const pathText = () => branchStack.map((b) => `${b.condition} → ${b.arm}`).join(' / ');
      const addDecision = (kind, condition, node) => {
        const owner = currentOwner();
        if (!owner || result.decisions.length >= MAX_DECISIONS) return null;
        const loc = locationOf(node, sf);
        const parent = currentBranch();
        const id = `decision:${owner}#L${loc.line}C${loc.column}S${decisionSeq++}`;
        const decision = {
          id, symbol: owner, kind, condition: compact(condition, 240) || null,
          file: rel, line: loc.line, endLine: loc.endLine,
          parent: parent?.id || null, parentArm: parent?.arm || null, depth: branchStack.length,
          arms: [], guarantee: 'static-observed',
        };
        result.decisions.push(decision);
        add(owner, 'branchesOn', decision.condition || kind, node, { condition: 'static-branch' });
        return decision;
      };
      const addArm = (decision, arm, node) => {
        const loc = node ? locationOf(node, sf) : { line: decision.line, endLine: decision.line };
        const record = { arm, line: loc.line, endLine: loc.endLine, calls: [], exits: [] };
        decision.arms.push(record);
        return record;
      };
      const withArm = (decision, armRecord, fn) => {
        armStack.push({ decision, arm: armRecord });
        branchStack.push({ id: decision.id, condition: decision.condition || decision.kind, arm: armRecord.arm });
        try { fn(); } finally { branchStack.pop(); armStack.pop(); }
      };
      const recordExit = (kind, node) => {
        const owner = currentOwner();
        if (!owner) return;
        const expr = node.expression;
        const record = {
          kind, text: expr ? compact(nodeText(expr, sf), 200) : null,
          line: locationOf(node, sf).line,
          errorType: kind === 'throw' && expr && ast.SyntaxKind[expr.kind] === 'NewExpression' ? nameOf(expr.expression, ast) : null,
        };
        const top = armStack.at(-1);
        if (top) top.arm.exits.push(record);
        else {
          if (!exitsBySymbol.has(owner)) exitsBySymbol.set(owner, []);
          exitsBySymbol.get(owner).push(record);
        }
      };
      const visitArm = (decision, armLabel, armNode, fn) => {
        const record = addArm(decision, armLabel, armNode);
        withArm(decision, record, fn);
        return record;
      };

      const visit = (node) => {
        const k = ast.SyntaxKind[node.kind];
        const owner = currentOwner();
        if (k === 'ImportDeclaration') {
          const spec = node.moduleSpecifier?.text || '';
          const res = resolveSpecifier(base, rel, spec);
          const imports = [];
          const clause = node.importClause;
          if (clause?.name) imports.push(clause.name.text);
          const bindings = clause?.namedBindings;
          if (bindings) {
            if (ast.SyntaxKind[bindings.kind] === 'NamedImports') {
              for (const el of bindings.elements || []) {
                const local = nameOf(el.name, ast);
                const exported = nameOf(el.propertyName, ast) || local;
                imports.push(local);
                if (res.target && local) importMap.set(local, { file: res.target, name: exported, namespace: false });
              }
            } else {
              const local = nameOf(bindings.name, ast);
              imports.push(local);
              if (res.target && local) importMap.set(local, { file: res.target, name: 'default', namespace: true });
            }
          }
          if (res.target && clause?.name) importMap.set(clause.name.text, { file: res.target, name: 'default', namespace: false });
          const imp = { subject: rel, predicate: 'imports', object: spec, target: res.target, kind: res.kind, names: imports, location: locationOf(node, sf), source: 'ts-ast' };
          result.imports.push(imp);
          add(`file:${rel}`, 'imports', spec, node, { targetSymbol: res.target ? `file:${res.target}` : null, certainty: res.kind === 'unresolved' ? 'unknown' : 'observed' });
          return;
        }
        if (k === 'ExportDeclaration' && node.moduleSpecifier) {
          const spec = node.moduleSpecifier.text;
          const res = resolveSpecifier(base, rel, spec);
          result.imports.push({ subject: rel, predicate: 're-exports', object: spec, target: res.target, kind: res.kind, names: [], location: locationOf(node, sf), source: 'ts-ast' });
          add(`file:${rel}`, 're-exports', spec, node, { targetSymbol: res.target ? `file:${res.target}` : null });
          return;
        }
        if (isFunctionLike(node, ast)) {
          const name = nameOf(node.name, ast) || (ast.SyntaxKind[node.kind] === 'ArrowFunction' ? `<arrow@${locationOf(node, sf).line}>` : null);
          const id = arrowOwner.get(node.getStart(sf)) || pushSymbol(node, name, symbolKind(node, ast));
          if (id) symbolStack.push(id);
          const savedBranches = branchStack.splice(0);
          const savedArms = armStack.splice(0);
          node.forEachChild(visit);
          branchStack.push(...savedBranches);
          armStack.push(...savedArms);
          if (id) symbolStack.pop();
          return;
        }
        if (k === 'ClassDeclaration' || k === 'ClassExpression' || k === 'InterfaceDeclaration' || k === 'EnumDeclaration' || k === 'ModuleDeclaration' || k === 'TypeAliasDeclaration') {
          const typeName = nameOf(node.name, ast);
          const pushed = pushSymbol(node, typeName, symbolKind(node, ast));
          void pushed;
          if (typeName && (k === 'ClassDeclaration' || k === 'ClassExpression')) classStack.push(typeName);
          node.forEachChild(visit);
          if (typeName && (k === 'ClassDeclaration' || k === 'ClassExpression')) classStack.pop();
          return;
        }
        if (k === 'PropertyDeclaration' && isFunctionLike(node.initializer, ast)) {
          const id = pushSymbol(node, nameOf(node.name, ast), 'property');
          if (id) arrowOwner.set(node.initializer.getStart(sf), id);
        } else if (k === 'VariableDeclaration' && node.initializer && (isFunctionLike(node.initializer, ast) || node.exclamationToken === undefined)) {
          const name = nameOf(node.name, ast);
          if (name && (isFunctionLike(node.initializer, ast) || node.parent?.parent && modifiersText(node.parent.parent, ast).includes('ExportKeyword'))) {
            const id = pushSymbol(node, name, 'variable');
            if (id && isFunctionLike(node.initializer, ast)) arrowOwner.set(node.initializer.getStart(sf), id);
          }
        }

        if (owner && result.decisions.length < MAX_DECISIONS) {
          if (k === 'IfStatement') {
            const decision = addDecision('if', nodeText(node.expression, sf), node);
            if (decision) {
              visit(node.expression);
              if (node.thenStatement) visitArm(decision, 'then', node.thenStatement, () => visit(node.thenStatement));
              if (node.elseStatement) {
                const arm = visitArm(decision, 'else', node.elseStatement, () => visit(node.elseStatement));
                if (ast.SyntaxKind[node.elseStatement.kind] === 'IfStatement') arm.childDecision = result.decisions.find((d) => d.parent === decision.id && d.parentArm === 'else')?.id || null;
              }
              return;
            }
          } else if (k === 'SwitchStatement') {
            const decision = addDecision('switch', nodeText(node.expression, sf), node);
            if (decision) {
              visit(node.expression);
              for (const clause of node.caseBlock?.clauses || []) {
                const clauseKind = ast.SyntaxKind[clause.kind];
                const label = clauseKind === 'DefaultClause' ? 'default' : 'case ' + compact(nodeText(clause.expression, sf), 100);
                visitArm(decision, label, clause, () => {
                  if (clause.expression) visit(clause.expression);
                  for (const statement of clause.statements || []) visit(statement);
                });
              }
              return;
            }
          } else if (k === 'ConditionalExpression') {
            const decision = addDecision('ternary', nodeText(node.condition, sf), node);
            if (decision) {
              visit(node.condition);
              visitArm(decision, 'then', node.whenTrue, () => visit(node.whenTrue));
              visitArm(decision, 'else', node.whenFalse, () => visit(node.whenFalse));
              return;
            }
          } else if (k === 'TryStatement') {
            const decision = addDecision('try', 'try', node);
            if (decision) {
              visitArm(decision, 'body', node.tryBlock, () => visit(node.tryBlock));
              if (node.catchClause) {
                const type = node.catchClause.variableDeclaration?.type ? ': ' + compact(nodeText(node.catchClause.variableDeclaration.type, sf), 120) : '';
                visitArm(decision, 'catch' + type, node.catchClause, () => visit(node.catchClause));
              }
              if (node.finallyBlock) visitArm(decision, 'finally', node.finallyBlock, () => visit(node.finallyBlock));
              return;
            }
          } else if (k === 'WhileStatement' || k === 'DoStatement') {
            const decision = addDecision('loop', nodeText(node.expression, sf), node);
            if (decision) {
              visit(node.expression);
              visitArm(decision, 'body', node.statement, () => visit(node.statement));
              return;
            }
          } else if (k === 'ForStatement') {
            const decision = addDecision('loop', nodeText(node.condition, sf) || 'for', node);
            if (decision) {
              if (node.initializer) visit(node.initializer);
              if (node.condition) visit(node.condition);
              if (node.incrementor) visit(node.incrementor);
              visitArm(decision, 'body', node.statement, () => visit(node.statement));
              return;
            }
          } else if (k === 'ForOfStatement' || k === 'ForInStatement') {
            const decision = addDecision('loop', nodeText(node.expression, sf), node);
            if (decision) {
              visit(node.expression);
              visitArm(decision, 'body', node.statement, () => visit(node.statement));
              return;
            }
          } else if (k === 'ReturnStatement' || k === 'ThrowStatement') {
            recordExit(k === 'ReturnStatement' ? 'return' : 'throw', node);
            if (node.expression) visit(node.expression);
            return;
          }
        }

        if (k === 'CallExpression' && ast.SyntaxKind[node.expression?.kind] === 'ImportKeyword') {
          const arg = node.arguments?.[0];
          const spec = arg?.text || null;
          const res = spec ? resolveSpecifier(base, rel, spec) : { kind: 'unknown', target: null };
          result.dynamicImports.push({ subject: symbolStack.at(-1) || `file:${rel}`, object: spec, target: res.target, location: locationOf(node, sf) });
          add(symbolStack.at(-1) || `file:${rel}`, 'dynamic-import', spec || '<dynamic>', node, { targetSymbol: res.target ? `file:${res.target}` : null, certainty: 'inferred', condition: 'feature-or-lazy-load' });
        } else if (k === 'CallExpression') {
          const callee = nameOf(node.expression, ast);
          if (callee) {
            const caller = symbolStack.at(-1) || `file:${rel}`;
            let target = null;
            const object = ast.SyntaxKind[node.expression?.kind] === 'PropertyAccessExpression' ? nameOf(node.expression.expression, ast) : null;
            if (object) {
              const namespace = importMap.get(object);
              if (namespace?.namespace) target = `ts:${namespace.file}#${callee.split('.').pop()}`;
              else if (namespace) target = `ts:${namespace.file}#${namespace.name}`;
            } else {
              const imported = importMap.get(callee);
              if (imported) target = `ts:${imported.file}#${imported.name}`;
            }
            if (!target) {
              try {
                const symbol = checker.getSymbolAtLocation(node.expression);
                if (symbol) {
                  const resolved = symbol.flags === 2097152 ? checker.getAliasedSymbol(symbol) : symbol;
                  if (resolved?.name) target = `name:${resolved.name}`;
                }
              } catch {}
            }
            const fact = add(caller, 'calls', callee, node, { targetSymbol: target, condition: target?.startsWith('ts:') ? 'symbol-resolved' : target?.startsWith('name:') ? 'name-resolved' : null });
            const branch = currentBranch();
            if (branch) {
              fact.branchId = branch.id;
              fact.conditionPath = pathText();
            }
            result.calls.push({
              id: fact.id, subject: caller, predicate: 'calls', object: callee, objectBase: object,
              file: rel, targetSymbol: target, location: fact.location, source: 'ts-ast',
              branchId: fact.branchId || null, conditionPath: fact.conditionPath || null,
            });
            const top = armStack.at(-1);
            if (top) top.arm.calls.push({ callee, targetSymbol: target || null, line: fact.location.line, conditionPath: fact.conditionPath || null });
          }
        } else if (k === 'HeritageClause') {
          const type = node.types?.[0]?.expression;
          const target = nameOf(type, ast);
          if (target) {
            const relation = ast.SyntaxKind[node.token] === 'ImplementsKeyword' ? 'implements' : 'extends';
            const holder = symbolStack.at(-1) || `file:${rel}`;
            result.heritage.push({ subject: holder, predicate: relation, object: target, file: rel, location: locationOf(node, sf) });
            add(holder, relation, target, node);
          }
        }
        node.forEachChild(visit);
      };
      visit(sf);
      result.facts.push(...facts);
      result.fileImports.set(rel, importMap);
      for (const [symbolId, exits] of exitsBySymbol) {
        if (!result.symbolExits.has(symbolId)) result.symbolExits.set(symbolId, []);
        result.symbolExits.get(symbolId).push(...exits);
      }
    }
    api.close();
    finalizeTypes(result);
    for (const symbol of result.symbols) {
      const exits = result.symbolExits.get(symbol.id);
      if (exits?.length) symbol.exits = exits;
    }
    delete result.symbolExits;
    return result;
  } finally {
    try { api.close(); } catch {}
  }
}
