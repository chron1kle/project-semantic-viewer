// TypeScript 5.x compatibility adapter matching the TS7 Sync API surface used by
// ts-provider.mjs, ast-session.mjs, condition-analysis.mjs, draft.mjs, and verify-source.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const RAW = Symbol('ts5Raw');

export const KIND_CANONICAL = {
  FirstLiteralToken: 'NumericLiteral',
  FirstTemplateToken: 'NoSubstitutionTemplateLiteral',
  FirstAssignment: 'EqualsToken',
  FirstCompoundAssignment: 'PlusEqualsToken',
  FirstStatement: 'VariableStatement',
  FirstNode: 'QualifiedName',
  FirstPunctuation: 'OpenBraceToken',
  FirstBinaryOperator: 'LessThanToken',
  FirstFutureReservedWord: 'ImplementsKeyword',
};

const unwrap = (v) => (v && typeof v === 'object' && RAW in v ? v[RAW] : v);

function createCanonicalSyntaxKind(rawSyntaxKind) {
  return new Proxy(rawSyntaxKind, {
    get(target, prop, receiver) {
      const val = Reflect.get(target, prop, receiver);
      if (typeof val === 'string' && KIND_CANONICAL[val]) return KIND_CANONICAL[val];
      return val;
    },
  });
}

function createWrappers(ts) {
  const declCache = new WeakMap();
  const symCache = new WeakMap();
  const typeCache = new WeakMap();

  const wrapDecl = (node) => {
    if (!node || typeof node !== 'object') return node || null;
    const raw = unwrap(node);
    if (declCache.has(raw)) return declCache.get(raw);
    const proxy = new Proxy(raw, {
      get(target, prop) {
        if (prop === RAW) return target;
        if (prop === 'resolve') return () => target;
        const val = target[prop];
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    declCache.set(raw, proxy);
    return proxy;
  };

  const wrapSymbol = (sym) => {
    if (!sym || typeof sym !== 'object') return null;
    const raw = unwrap(sym);
    if (symCache.has(raw)) return symCache.get(raw);
    const proxy = new Proxy(raw, {
      get(target, prop) {
        if (prop === RAW) return target;
        if (prop === 'valueDeclaration') return target.valueDeclaration ? wrapDecl(target.valueDeclaration) : undefined;
        if (prop === 'declarations') return target.declarations ? target.declarations.map(wrapDecl) : undefined;
        if (prop === 'getDeclarations') return () => (target.getDeclarations?.() || target.declarations || []).map(wrapDecl);
        const val = target[prop];
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    symCache.set(raw, proxy);
    return proxy;
  };

  const wrapType = (t) => {
    if (!t || typeof t !== 'object') return null;
    const raw = unwrap(t);
    if (typeCache.has(raw)) return typeCache.get(raw);
    const proxy = new Proxy(raw, {
      get(target, prop) {
        if (prop === RAW) return target;
        if (prop === 'isErrorType') return () => target.intrinsicName === 'error';
        if (prop === 'isUnionType') {
          return () => (typeof target.isUnion === 'function' ? target.isUnion() : Boolean(target.flags & ts.TypeFlags.Union));
        }
        if (prop === 'getTypes') return () => (target.types || []).map(wrapType);
        if (prop === 'getAliasSymbol') return () => wrapSymbol(target.aliasSymbol || null);
        if (prop === 'getSymbol') {
          return () => wrapSymbol((typeof target.getSymbol === 'function' ? target.getSymbol() : target.symbol) || null);
        }
        if (prop === 'value') {
          if (target.value !== undefined) return target.value;
          if (target.flags & ts.TypeFlags.BooleanLiteral) {
            if (target.intrinsicName === 'true') return true;
            if (target.intrinsicName === 'false') return false;
          }
          return undefined;
        }
        const val = target[prop];
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
    typeCache.set(raw, proxy);
    return proxy;
  };

  const wrapChecker = (checker) => new Proxy(checker, {
    get(target, prop) {
      if (prop === RAW) return target;
      if (prop === 'getSymbolAtLocation') return (node) => wrapSymbol(target.getSymbolAtLocation(unwrap(node)));
      if (prop === 'getAliasedSymbol') return (sym) => wrapSymbol(target.getAliasedSymbol(unwrap(sym)));
      if (prop === 'getTypeOfSymbol') return (sym) => wrapType(target.getTypeOfSymbol(unwrap(sym)));
      if (prop === 'getTypeAtLocation') return (node) => wrapType(target.getTypeAtLocation(unwrap(node)));
      if (prop === 'getNonNullableType') return (t) => wrapType(target.getNonNullableType(unwrap(t)));
      if (prop === 'typeToString') return (t, ...rest) => target.typeToString(unwrap(t), ...rest);
      if (prop === 'getPropertyOfType') return (t, name) => wrapSymbol(target.getPropertyOfType(unwrap(t), name));
      if (prop === 'getPropertiesOfType') return (t) => (target.getPropertiesOfType(unwrap(t)) || []).map(wrapSymbol);
      if (prop === 'getSignatureFromDeclaration') return (fn) => target.getSignatureFromDeclaration(unwrap(fn));
      if (prop === 'getReturnTypeOfSignature') return (sig) => wrapType(target.getReturnTypeOfSignature(sig));
      if (prop === 'getConstantValue') return (node) => target.getConstantValue(unwrap(node));
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });

  const wrapProgram = (program) => {
    const isWin = process.platform === 'win32';
    const norm = (f) => {
      const s = String(f || '').replace(/\\/g, '/');
      return isWin ? s.toLowerCase() : s;
    };
    let byNorm = null;
    const ensureIndex = () => {
      if (byNorm) return byNorm;
      byNorm = new Map();
      for (const sf of program.getSourceFiles()) byNorm.set(norm(sf.fileName), sf);
      return byNorm;
    };
    return new Proxy(program, {
      get(target, prop) {
        if (prop === RAW) return target;
        if (prop === 'getSourceFileNames') return () => target.getSourceFiles().map((sf) => sf.fileName);
        if (prop === 'getSourceFile') {
          return (fileName) => target.getSourceFile(fileName) || ensureIndex().get(norm(fileName)) || null;
        }
        const val = target[prop];
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };

  return { wrapChecker, wrapProgram };
}

export function createTs5Runtime(ts, version, root) {
  const { wrapChecker, wrapProgram } = createWrappers(ts);
  const ast = {
    SyntaxKind: createCanonicalSyntaxKind(ts.SyntaxKind),
    NodeFlags: ts.NodeFlags,
  };

  class API {
    updateSnapshot({ openProjects = [] } = {}) {
      const projects = [];
      for (const cfg of openProjects) {
        const absCfg = path.resolve(cfg);
        const readRes = ts.readConfigFile(absCfg, ts.sys.readFile);
        if (readRes.error) {
          throw new Error(ts.flattenDiagnosticMessageText(readRes.error.messageText, '\n'));
        }
        const parsed = ts.parseJsonConfigFileContent(readRes.config, ts.sys, path.dirname(absCfg), undefined, absCfg);
        const rawProgram = ts.createProgram({
          rootNames: parsed.fileNames,
          options: parsed.options,
        });
        const rawChecker = rawProgram.getTypeChecker();
        projects.push({
          program: wrapProgram(rawProgram),
          checker: wrapChecker(rawChecker),
        });
      }
      return { getProjects: () => projects };
    }
    close() {}
  }

  return {
    API,
    ast,
    TypeFlags: ts.TypeFlags,
    SymbolFlags: ts.SymbolFlags,
    version,
    root,
    backend: 'ts5',
  };
}

const ts5Cache = new Map();

/**
 * Synchronously try loading a standard TypeScript 5.x package from one of the candidate node_modules roots.
 */
export function loadTs5FromRoots(roots) {
  for (const root of [...new Set(roots)]) {
    if (!root) continue;
    if (ts5Cache.has(root)) {
      const cached = ts5Cache.get(root);
      if (cached) return cached;
      continue;
    }
    try {
      const libPath = path.join(root, 'typescript', 'lib', 'typescript.js');
      const pkgPath = path.join(root, 'typescript', 'package.json');
      if (!fs.existsSync(libPath) || !fs.existsSync(pkgPath)) {
        ts5Cache.set(root, null);
        continue;
      }
      const ts = require(libPath);
      const version = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
      const runtime = createTs5Runtime(ts, version, root);
      ts5Cache.set(root, runtime);
      return runtime;
    } catch {
      ts5Cache.set(root, null);
    }
  }
  return null;
}

/** Collect ancestor `node_modules` directories starting from `startDir`. */
export function ancestorNodeModules(startDir) {
  const dirs = [];
  if (!startDir) return dirs;
  let cur = path.resolve(startDir);
  while (true) {
    dirs.push(path.join(cur, 'node_modules'));
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dirs;
}
