// Shared TypeScript 7 AST session for `psil draft` and `--verify-source`.
// Opens a project (checker + program) over only the files we need, and offers small, read-only AST helpers.
// Never writes to the project: temporary tsconfig wrappers are removed on close().
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { tsRuntime, resolveTsRuntime } from './ts-provider.mjs';
import { KIND_CANONICAL } from './ts5-adapter.mjs';
import { slash } from './util.mjs';

async function loadFlags() {
  if (!tsRuntime) return null;
  if (tsRuntime.TypeFlags && tsRuntime.SymbolFlags) {
    return { TypeFlags: tsRuntime.TypeFlags, SymbolFlags: tsRuntime.SymbolFlags };
  }
  try {
    const m = await import(pathToFileURL(path.join(tsRuntime.root, 'typescript', 'dist', 'api', 'sync', 'api.js')).href);
    return m.TypeFlags && m.SymbolFlags ? { TypeFlags: m.TypeFlags, SymbolFlags: m.SymbolFlags } : null;
  } catch { return null; }
}

export const tsFlags = await loadFlags();
export const tsAvailable = Boolean(tsRuntime && tsFlags);

export function isTsAvailableFor(base = null) {
  if (tsAvailable) return true;
  const rt = resolveTsRuntime(base);
  return Boolean(rt && rt.TypeFlags && rt.SymbolFlags);
}

const SCRIPT_LANG = /^(typescript|javascript|ts|js|tsx|jsx|mjs|cjs)$/i;
const SCRIPT_EXT = /\.(?:[cm]?[jt]sx?)$/i;

/** True when a link points at TS/JS source that the TS checker can read. Other languages are skipped, never failed. */
export function isScriptLink(inf, link) {
  const language = link?.language || inf?.language;
  if (language) return SCRIPT_LANG.test(String(language));
  return SCRIPT_EXT.test(String(link?.file || ''));
}

/** Project root of a protocol relative to the file it was loaded from. */
export function resolveBase(filePath, protocolOrBundle, override) {
  const protocol = protocolOrBundle?.kind === 'ProjectBundle' ? protocolOrBundle.protocol : protocolOrBundle;
  return path.resolve(path.dirname(path.resolve(filePath)), override || protocol?.project?.root || '.');
}

const DEFAULT_OPTIONS = { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: false, skipLibCheck: true, allowJs: true, noEmit: true, types: [] };

/**
 * Open a TS project.
 *  mode 'linked' : program rooted at `files` only (+ transitive imports) — cheap, for per-method analysis.
 *  mode 'full'   : program from the project's own tsconfig include — for the candidate scan.
 * Returns { ok:false, reason } instead of throwing.
 */
export function openSession({ base, protocol = {}, bundle = null, files = [], mode = 'linked' }) {
  const runtime = resolveTsRuntime(base);
  const flags = (runtime?.TypeFlags && runtime?.SymbolFlags)
    ? { TypeFlags: runtime.TypeFlags, SymbolFlags: runtime.SymbolFlags }
    : tsFlags;
  if (!runtime || !flags) return { ok: false, reason: 'typescript-runtime-unavailable' };
  if (!base || !fs.existsSync(base)) return { ok: false, reason: 'base-missing' };
  const { API, ast, version } = runtime;
  const stamp = process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
  const temp = [];
  const writeTemp = (dir, name, obj) => {
    for (const d of [dir, os.tmpdir()]) {
      try {
        const file = path.join(d, name);
        fs.writeFileSync(file, JSON.stringify(obj));
        temp.push(file);
        return file;
      } catch {}
    }
    return null;
  };
  const cleanup = () => { for (const f of temp) fs.rmSync(f, { force: true }); temp.length = 0; };

  let baseConfig = null;
  const declared = protocol.project?.tsconfig ? path.resolve(base, protocol.project.tsconfig) : null;
  if (declared && fs.existsSync(declared)) baseConfig = declared;
  else if (bundle?.compilerConfig?.tsconfig && Object.keys(bundle.compilerConfig.tsconfig).length) {
    baseConfig = writeTemp(base, `.psil-draft-${stamp}.base.tsconfig.json`, bundle.compilerConfig.tsconfig);
  }
  if (!baseConfig) {
    for (const name of ['tsconfig.psil.json', 'tsconfig.json']) {
      const p = path.join(base, name);
      if (fs.existsSync(p)) { baseConfig = p; break; }
    }
  }

  const scriptFiles = [...new Set(files)].filter((f) => SCRIPT_EXT.test(f) && fs.existsSync(path.join(base, f)));
  let configFile = null;
  if (mode === 'linked') {
    if (!scriptFiles.length) return cleanup(), { ok: false, reason: 'no-script-files' };
    const wrapper = {
      ...(baseConfig ? { extends: slash(baseConfig) } : { compilerOptions: DEFAULT_OPTIONS }),
      files: scriptFiles.map((f) => slash(path.resolve(base, f))),
      include: [],
    };
    configFile = writeTemp(baseConfig ? path.dirname(baseConfig) : base, `.psil-draft-${stamp}.tsconfig.json`, wrapper);
  } else if (baseConfig) {
    configFile = baseConfig;
  } else {
    configFile = writeTemp(base, `.psil-draft-${stamp}.tsconfig.json`, {
      compilerOptions: DEFAULT_OPTIONS,
      include: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
      exclude: ['node_modules', 'dist', 'build'],
    });
  }
  if (!configFile) return cleanup(), { ok: false, reason: 'tsconfig-unwritable' };

  const api = new API();
  try {
    const snapshot = api.updateSnapshot({ openProjects: [slash(configFile)] });
    const project = snapshot.getProjects()[0];
    if (!project) { api.close(); cleanup(); return { ok: false, reason: 'project-not-opened' }; }
    const session = {
      ok: true, api, ast, version, base, mode, project,
      tsFlags: flags, backend: runtime.backend || 'ts7',
      program: project.program, checker: project.checker,
      relOf(fileName) { return slash(path.relative(base, slash(fileName).split('/').join(path.sep))); },
      sourceFile(rel) {
        try { return project.program.getSourceFile(slash(path.resolve(base, rel))) || null; } catch { return null; }
      },
      close() { try { api.close(); } catch {} cleanup(); },
    };
    return session;
  } catch (error) {
    try { api.close(); } catch {}
    cleanup();
    return { ok: false, reason: 'project-open-failed: ' + String(error?.message || error).slice(0, 200) };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Node helpers (kept byte-compatible with ts-provider.mjs where hashes/positions must agree)

export const kindOf = (ast, node) => {
  if (!node) return null;
  const raw = ast.SyntaxKind[node.kind];
  return KIND_CANONICAL[raw] || raw || null;
};

export function nodeText(node, sf) {
  if (!node) return '';
  try { return sf.text.slice(node.getStart(sf), node.getEnd()); } catch {
    try { return node.getText(sf); } catch { return ''; }
  }
}

export function compact(text, max = 240) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function locationOf(node, sf) {
  const start = sf.getLineAndCharacterOfPosition(node.getStart(sf));
  const end = sf.getLineAndCharacterOfPosition(node.getEnd());
  return { line: start.line + 1, column: start.character + 1, endLine: end.line + 1 };
}

/** Same FNV-1a over the first 400 chars of the declaration text as ts-provider.mjs `signatureHash`. */
export function signatureHashOf(node, sf) {
  const text = nodeText(node, sf).slice(0, 400);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function nameOf(ast, node) {
  if (!node) return null;
  const k = kindOf(ast, node);
  if (k === 'Identifier' || k === 'PrivateIdentifier' || k === 'StringLiteral' || k === 'NoSubstitutionTemplateLiteral') return node.text;
  if (k === 'NumericLiteral') return node.text;
  if (k === 'ThisKeyword') return 'this';
  if (k === 'SuperKeyword') return 'super';
  if (k === 'PropertyAccessExpression') {
    const left = nameOf(ast, node.expression);
    const right = nameOf(ast, node.name);
    return left && right ? `${left}.${right}` : right;
  }
  if (k === 'ElementAccessExpression') {
    const left = nameOf(ast, node.expression);
    const arg = node.argumentExpression ? nameOf(ast, node.argumentExpression) : null;
    return left && arg ? `${left}[${arg}]` : left;
  }
  if (k === 'CallExpression' || k === 'NonNullExpression' || k === 'ParenthesizedExpression') return nameOf(ast, node.expression);
  if (k === 'ComputedPropertyName') return nameOf(ast, node.expression);
  return null;
}

export function isFunctionLike(ast, node) {
  const k = kindOf(ast, node);
  return k === 'FunctionDeclaration' || k === 'MethodDeclaration' || k === 'ArrowFunction' || k === 'FunctionExpression'
    || k === 'GetAccessor' || k === 'SetAccessor' || k === 'Constructor';
}

export function hasModifier(ast, node, name) {
  return (node?.modifiers || []).some((m) => ast.SyntaxKind[m.kind] === name);
}

export function sourceFileOf(node) {
  let cur = node;
  while (cur && cur.parent) cur = cur.parent;
  return cur && cur.fileName ? cur : null;
}

// ---------------------------------------------------------------------------------------------------------
// Units: every named function-like (function, method, accessor, const arrow) with its declaration node.
// `declNode` is the node ts-provider hashes / locates (FunctionDeclaration | MethodDeclaration | VariableDeclaration | PropertyDeclaration).

function unwrapObjectLiteral(ast, expr) {
  let cur = expr;
  for (let depth = 0; cur && depth < 6; depth++) {
    const k = kindOf(ast, cur);
    if (k === 'ObjectLiteralExpression') return cur;
    if (k === 'ParenthesizedExpression' || k === 'AsExpression' || k === 'SatisfiesExpression' || k === 'TypeAssertion') {
      cur = cur.expression;
      continue;
    }
    if (k === 'CallExpression') {
      for (const arg of cur.arguments || []) {
        const inner = unwrapObjectLiteral(ast, arg);
        if (inner) return inner;
      }
      return null;
    }
    break;
  }
  return null;
}

function collectObjectMethodUnits(ast, objLiteral, prefix, exported, push) {
  const parentObject = prefix.join('.');
  for (const prop of objLiteral.properties || []) {
    const pk = kindOf(ast, prop);
    const methodName = nameOf(ast, prop.name);
    if (!methodName) continue;
    if ((pk === 'MethodDeclaration' || pk === 'GetAccessor' || pk === 'SetAccessor') && prop.body) {
      push([...prefix, methodName].join('.'), prop, prop, 'method', exported, parentObject);
    } else if (pk === 'PropertyAssignment' && prop.initializer && isFunctionLike(ast, prop.initializer)) {
      push([...prefix, methodName].join('.'), prop, prop.initializer, 'method', exported, parentObject);
    }
  }
}

export function listUnits(ast, sf) {
  const units = [];
  const push = (qualified, declNode, fnNode, kind, exported, parentObject = null, parentClass = null) =>
    units.push({
      qualified,
      name: qualified.split('.').pop(),
      declNode,
      fnNode,
      kind,
      exported,
      ...(parentObject ? { parentObject } : {}),
      ...(parentClass ? { parentClass } : {}),
    });
  const visitStatements = (statements, prefix) => {
    for (const st of statements || []) {
      const k = kindOf(ast, st);
      if (k === 'FunctionDeclaration') {
        const name = st.name?.text || (hasModifier(ast, st, 'DefaultKeyword') ? 'default' : null);
        if (name && st.body) push([...prefix, name].join('.'), st, st, 'function', hasModifier(ast, st, 'ExportKeyword'));
      } else if (k === 'VariableStatement') {
        const exported = hasModifier(ast, st, 'ExportKeyword');
        for (const d of st.declarationList?.declarations || []) {
          const init = d.initializer;
          const name = d.name?.text;
          if (!name || !init) continue;
          if (isFunctionLike(ast, init)) {
            push([...prefix, name].join('.'), d, init, 'function', exported);
          } else {
            const objLiteral = unwrapObjectLiteral(ast, init);
            if (objLiteral) collectObjectMethodUnits(ast, objLiteral, [...prefix, name], exported, push);
          }
        }
      } else if (k === 'ClassDeclaration') {
        const className = st.name?.text;
        if (!className) continue;
        const exported = hasModifier(ast, st, 'ExportKeyword');
        const parentClass = [...prefix, className].join('.');
        for (const m of st.members || []) {
          const mk = kindOf(ast, m);
          if (mk === 'MethodDeclaration' || mk === 'GetAccessor' || mk === 'SetAccessor') {
            const name = nameOf(ast, m.name);
            if (name && m.body) push([...prefix, className, name].join('.'), m, m, 'method', exported, null, parentClass);
          } else if (mk === 'Constructor' && m.body) push([...prefix, className, 'constructor'].join('.'), m, m, 'method', exported, null, parentClass);
          else if (mk === 'PropertyDeclaration' && m.initializer && isFunctionLike(ast, m.initializer)) {
            const name = nameOf(ast, m.name);
            if (name) push([...prefix, className, name].join('.'), m, m.initializer, 'method', exported, null, parentClass);
          }
        }
      } else if (k === 'ModuleDeclaration') {
        const name = nameOf(ast, st.name);
        const body = st.body;
        if (name && body) visitStatements(kindOf(ast, body) === 'ModuleBlock' ? body.statements : [], [...prefix, name]);
      }
    }
  };
  visitStatements(sf.statements, []);
  return units;
}

const TYPE_DECL = new Set(['ClassDeclaration', 'InterfaceDeclaration', 'TypeAliasDeclaration', 'EnumDeclaration', 'ModuleDeclaration']);

/** Find the declaration a link's `symbol` refers to. Returns { declNode, fnNode|null, kind, qualified, exported } or null. */
export function locateSymbol(ast, sf, symbol) {
  const units = listUnits(ast, sf);
  const target = String(symbol || '');
  const tail = target.split('.').pop();
  let hit = units.find((u) => u.qualified === target);
  if (!hit && !target.includes('.')) {
    const tails = units.filter((u) => u.name === target);
    if (tails.length === 1) hit = tails[0];
  }
  if (hit) return hit;

  // Fallback: search nested functions / named function expressions / local const arrows inside bodies
  const nested = [];
  const walkNested = (node) => {
    if (!node) return;
    const k = kindOf(ast, node);
    if (k === 'FunctionDeclaration' && node.name?.text && node.body) {
      nested.push({ qualified: node.name.text, name: node.name.text, declNode: node, fnNode: node, kind: 'function', exported: false });
    } else if (k === 'FunctionExpression' && node.name?.text && node.body) {
      nested.push({ qualified: node.name.text, name: node.name.text, declNode: node, fnNode: node, kind: 'function', exported: false });
    } else if (k === 'VariableDeclaration' && node.name?.text && node.initializer && isFunctionLike(ast, node.initializer)) {
      nested.push({ qualified: node.name.text, name: node.name.text, declNode: node, fnNode: node.initializer, kind: 'function', exported: false });
    }
    node.forEachChild(walkNested);
  };
  walkNested(sf);
  const nestedExact = nested.filter((u) => u.name === target || u.name === tail);
  if (nestedExact.length) return nestedExact[0];

  const findDecl = (statements, prefix) => {
    for (const st of statements || []) {
      const k = kindOf(ast, st);
      if (TYPE_DECL.has(k) && st.name?.text) {
        const qual = [...prefix, st.name.text].join('.');
        if (qual === target || (!target.includes('.') && st.name.text === target)) {
          const subUnits = k === 'ClassDeclaration'
            ? units.filter((u) => u.parentClass === qual)
            : [];
          return {
            declNode: st,
            fnNode: null,
            kind: k === 'ClassDeclaration' ? 'class' : 'type',
            qualified: qual,
            name: st.name.text,
            exported: hasModifier(ast, st, 'ExportKeyword'),
            ...(subUnits.length ? { subUnits } : {}),
          };
        }
      }
      if (k === 'VariableStatement') {
        for (const d of st.declarationList?.declarations || []) {
          if (d.name?.text) {
            const qual = [...prefix, d.name.text].join('.');
            if (qual === target || (!target.includes('.') && d.name.text === target)) {
              const subUnits = units.filter((u) => u.parentObject === qual);
              return {
                declNode: d, fnNode: null, kind: 'variable', qualified: qual, name: d.name.text,
                exported: hasModifier(ast, st, 'ExportKeyword'),
                ...(subUnits.length ? { subUnits } : {}),
              };
            }
          }
        }
      }
      if (k === 'ModuleDeclaration') {
        const mName = nameOf(ast, st.name);
        const body = st.body;
        if (mName && body && kindOf(ast, body) === 'ModuleBlock') {
          const found = findDecl(body.statements, [...prefix, mName]);
          if (found) return found;
        }
      }
    }
    return null;
  };
  return findDecl(sf.statements, []);
}
