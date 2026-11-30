import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
import { slash } from './util.mjs';

async function importFile(file) {
  return import(pathToFileURL(path.resolve(file)).href);
}

async function loadTypeScript() {
  const roots = [];
  try {
    roots.push(path.resolve(import.meta.dirname, '..', 'node_modules'));
    roots.push(path.resolve(import.meta.dirname, '..'));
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
  for (const root of [...new Set(roots)]) {
    if (!root) continue;
    try {
      const apiPath = path.join(root, 'typescript', 'dist', 'api', 'sync', 'api.js');
      const astPath = path.join(root, 'typescript', 'dist', 'ast', 'index.js');
      const versionPath = path.join(root, 'typescript', 'package.json');
      if (!fs.existsSync(apiPath) || !fs.existsSync(astPath)) continue;
      const [{ API }, ast] = await Promise.all([importFile(apiPath), importFile(astPath)]);
      const version = JSON.parse(fs.readFileSync(versionPath, 'utf8')).version;
      return { API, ast, version, root };
    } catch {}
  }
  return null;
}

export const tsRuntime = await loadTypeScript();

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
  return ['FunctionDeclaration', 'MethodDeclaration', 'ArrowFunction', 'FunctionExpression', 'GetAccessor', 'SetAccessor'].includes(k);
}

function exportedNode(node) {
  const mods = node.modifiers || [];
  return mods.some((m) => ['ExportKeyword', 'DefaultKeyword'].includes(node.__ast?.SyntaxKind?.[m.kind] || m.kindName || ''));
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

export function extractTypeScriptFacts({ base, files, protocol }) {
  if (!tsRuntime) return null;
  const configRel = protocol.project?.tsconfig || 'tsconfig.psil.json';
  const config = path.resolve(base, configRel);
  if (!fs.existsSync(config)) return null;
  const { API, ast, version } = tsRuntime;
  const api = new API();
  let result;
  try {
    const snapshot = api.updateSnapshot({ openProjects: [slash(config)] });
    const project = snapshot.getProjects()[0];
    if (!project) return null;
    const program = project.program;
    const checker = project.checker;
    const tracked = new Set(files);
    const names = program.getSourceFileNames();
    const result = { facts: [], symbols: [], imports: [], calls: [], heritage: [], dynamicImports: [], annotations: [], extractor: `typescript@${version}`, projectFiles: 0, parseFailures: [] };
    for (const fileName of names) {
      const rel = relOf(base, fileName);
      if (!tracked.has(rel)) continue;
      let sf;
      try { sf = program.getSourceFile(fileName); } catch { result.parseFailures.push(rel); continue; }
      if (!sf) { result.parseFailures.push(rel); continue; }
      result.projectFiles++;
      const text = sf.text;
      const facts = [];
      const symbolStack = [];
      const importMap = new Map();
      const arrowOwner = new Map();
      const classStack = [];
      let factSeq = 0;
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
        if (!name) return;
        const id = `ts:${rel}#${qualifiedName(node, ast, `L${locationOf(node, sf).line}`, classStack)}`;
        const mods = modifiersText(node, ast);
        const loc = locationOf(node, sf);
        const snippet = text.slice(node.getStart(sf), Math.min(node.getEnd(), node.getStart(sf) + 400)).replace(/\s+/g, ' ');
        const jsDoc = node.jsDoc?.[0] || (node.parent && ast.SyntaxKind[node.parent.kind] === 'VariableStatement' ? node.parent.jsDoc?.[0] : null);
        const symbol = {
          id, name, kind, file: rel, line: loc.line, endLine: loc.endLine,
          exported: mods.includes('ExportKeyword') || mods.includes('DefaultKeyword'),
          signatureHash: hashText(snippet),
          jsDocStart: jsDoc ? sf.getLineAndCharacterOfPosition(jsDoc.getStart(sf)).line + 1 : null,
          jsDocEnd: jsDoc ? sf.getLineAndCharacterOfPosition(jsDoc.end).line + 1 : null,
        };
        result.symbols.push(symbol);
        add(id, 'defines', name, node, { targetSymbol: id });
        return id;
      };
      const visit = (node) => {
        const k = ast.SyntaxKind[node.kind];
        if (k === 'ImportDeclaration') {
          const spec = node.moduleSpecifier?.text || '';
          const res = resolveSpecifier(base, rel, spec);
          const names = [];
          const clause = node.importClause;
          if (clause?.name) names.push(clause.name.text);
          const bindings = clause?.namedBindings;
          if (bindings) {
            if (ast.SyntaxKind[bindings.kind] === 'NamedImports') {
              for (const el of bindings.elements || []) {
                const local = nameOf(el.name, ast);
                const exported = nameOf(el.propertyName, ast) || local;
                names.push(local);
                if (res.target && local) importMap.set(local, { file: res.target, name: exported, namespace: false });
              }
            } else {
              const local = nameOf(bindings.name, ast);
              names.push(local);
              if (res.target && local) importMap.set(local, { file: res.target, name: 'default', namespace: true });
            }
          }
          if (res.target && clause?.name) importMap.set(clause.name.text, { file: res.target, name: 'default', namespace: false });
          const imp = { subject: rel, predicate: 'imports', object: spec, target: res.target, kind: res.kind, names, location: locationOf(node, sf), source: 'ts-ast' };
          result.imports.push(imp);
          add(`file:${rel}`, 'imports', spec, node, { targetSymbol: res.target ? `file:${res.target}` : null, certainty: res.kind === 'unresolved' ? 'unknown' : 'observed' });
        } else if (k === 'ExportDeclaration' && node.moduleSpecifier) {
          const spec = node.moduleSpecifier.text;
          const res = resolveSpecifier(base, rel, spec);
          result.imports.push({ subject: rel, predicate: 're-exports', object: spec, target: res.target, kind: res.kind, names: [], location: locationOf(node, sf), source: 'ts-ast' });
          add(`file:${rel}`, 're-exports', spec, node, { targetSymbol: res.target ? `file:${res.target}` : null });
        } else if (k === 'CallExpression' && ast.SyntaxKind[node.expression?.kind] === 'ImportKeyword') {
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
              const ns = importMap.get(object);
              if (ns?.namespace) target = `ts:${ns.file}#${callee.split('.').pop()}`;
              else if (ns) target = `ts:${ns.file}#${ns.name}`;
            } else {
              const imported = importMap.get(callee);
              if (imported) target = `ts:${imported.file}#${imported.name}`;
            }
            if (!target) {
              try {
                const sym = checker.getSymbolAtLocation(node.expression);
                if (sym) {
                  const resolved = sym.flags === 2097152 ? checker.getAliasedSymbol(sym) : sym;
                  if (resolved?.name) target = `name:${resolved.name}`;
                }
              } catch {}
            }
            const fact = add(caller, 'calls', callee, node, { targetSymbol: target, condition: target?.startsWith('ts:') ? 'symbol-resolved' : target?.startsWith('name:') ? 'name-resolved' : null });
            result.calls.push({ id: fact.id, subject: caller, predicate: 'calls', object: callee, objectBase: object, file: rel, targetSymbol: target, location: fact.location, source: 'ts-ast' });
          }
        } else if (k === 'HeritageClause') {
          const type = node.types?.[0]?.expression;
          const target = nameOf(type, ast);
          if (target) {
            const relation = ast.SyntaxKind[node.token] === 'ImplementsKeyword' ? 'implements' : 'extends';
            const owner = symbolStack.at(-1) || `file:${rel}`;
            result.heritage.push({ subject: owner, predicate: relation, object: target, file: rel, location: locationOf(node, sf) });
            add(owner, relation, target, node);
          }
        }
        if (isFunctionLike(node, ast)) {
          const name = nameOf(node.name, ast) || (ast.SyntaxKind[node.kind] === 'ArrowFunction' ? `<arrow@${locationOf(node, sf).line}>` : null);
          const id = arrowOwner.get(node.getStart(sf)) || pushSymbol(node, name, symbolKind(node, ast));
          if (id) symbolStack.push(id);
          node.forEachChild(visit);
          if (id) symbolStack.pop();
          return;
        }
        if (k === 'ClassDeclaration' || k === 'InterfaceDeclaration' || k === 'EnumDeclaration' || k === 'ModuleDeclaration') {
          const className = nameOf(node.name, ast);
          pushSymbol(node, className, symbolKind(node, ast));
          if (className) classStack.push(className);
          node.forEachChild(visit);
          if (className) classStack.pop();
          return;
        } else if (k === 'PropertyDeclaration' && isFunctionLike(node.initializer, ast)) {
          const id = pushSymbol(node, nameOf(node.name, ast), 'property');
          if (id) arrowOwner.set(node.initializer.getStart(sf), id);
        } else if (k === 'VariableDeclaration' && node.initializer && (isFunctionLike(node.initializer, ast) || node.exclamationToken === undefined)) {
          const name = nameOf(node.name, ast);
          if (name && (isFunctionLike(node.initializer, ast) || node.parent?.parent && modifiersText(node.parent.parent, ast).includes('ExportKeyword'))) {
            const id = pushSymbol(node, name, 'variable');
            if (id && isFunctionLike(node.initializer, ast)) arrowOwner.set(node.initializer.getStart(sf), id);
          }
        }
        node.forEachChild(visit);
      };
      visit(sf);
      result.facts.push(...facts);
    }
    api.close();
    return result;
  } finally {
    try { api.close(); } catch {}
  }
}
