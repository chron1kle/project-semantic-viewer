// AST drafter (`psil draft`) and shared method-behavior extractor.
// Reads TypeScript/JavaScript source via TS7 checker to *propose* interface branches, discriminants,
// writes, and contract states — never writes a persisted digest section; `protocol.interfaces` stays the sole truth.
import fs from 'node:fs';
import path from 'node:path';
import {
  openSession, isScriptLink, resolveBase, kindOf, nodeText, compact,
  locationOf, signatureHashOf, nameOf, isFunctionLike, listUnits, locateSymbol, sourceFileOf,
} from './ast-session.mjs';
import { createConditionAnalyzer, publicDiscriminant, normalizeCondition } from './condition-analysis.mjs';
import { read, write, slash } from './util.mjs';

const DEFAULT_METHOD_BUDGET = 200;
const DEFAULT_MAX_CANDIDATE_FILES = 1500;
const DEFAULT_CANDIDATE_MS = 12000;
const LOG_CALLEE = /^(?:(?:console|logger)\.\w+|(?:log|debug|trace|track|audit)(?:For\w+|Event|Message|Error)?)$/i;
const ASSIGN_OP = new Set(['EqualsToken', 'PlusEqualsToken', 'MinusEqualsToken']);

const idTail = (id) => String(id || '').split('/').pop().replace(/@\d+$/, '').split(':').pop();
const typeNameOfRef = (ref) => (ref ? String(ref).split('#').pop() : null);

export function indexProtocolContracts(protocol = {}) {
  const list = protocol.contracts || [];
  const byId = new Map(list.map((c) => [c.id, c]));
  const byName = new Map();
  const remember = (k, c) => { if (k && !byName.has(String(k))) byName.set(String(k), c); };
  for (const c of list) {
    remember(c.name, c);
    remember(typeNameOfRef(c.typeRef), c);
    remember(idTail(c.id), c);
  }
  return {
    list,
    byId,
    resolve(ref) {
      if (!ref) return null;
      return byId.get(ref) || byName.get(String(ref)) || null;
    },
  };
}

function isLogCall(callee) {
  return Boolean(callee && LOG_CALLEE.test(String(callee)));
}

function armBehaviorKey(arm) {
  const calls = arm.calls.filter((c) => !isLogCall(c.callee)).map((c) => c.callee).sort();
  const exits = arm.exits.map((e) => `${e.kind}:${e.errorType || compact(e.text, 60)}`).sort();
  const writes = arm.writes.map((w) => `${w.type}.${w.member}=${JSON.stringify(w.value)}`).sort();
  return JSON.stringify({ calls, exits, writes });
}

function isSubstantiveDiscriminant(d, decision) {
  if (d.member != null) return true;
  if (d.op === 'eq' || d.op === 'neq' || d.op === 'switch' || d.op === 'instanceof' || d.op === 'typeof' || d.op === 'in') return true;
  // Top-level nullish/present (e.g. `if (!order) throw new Error(...)`) is a guard when there is only 1 arm that only throws.
  const arms = decision.arms || [];
  const singleThrowGuard = arms.length === 1 && !arms[0].writes.length
    && arms[0].calls.every((c) => isLogCall(c.callee))
    && arms[0].exits.length === 1 && arms[0].exits[0].kind === 'throw' && (!arms[0].exits[0].errorType || arms[0].exits[0].errorType === 'Error');
  return !singleThrowGuard;
}

/**
 * Decide whether an extracted decision reflects meaningful logic:
 * (1) discriminates on a type's state, or (2) arms differ in observable behavior.
 * Otherwise returns `{ keep: false, reason }`.
 */
export function classifySignificance(decision, { contracts, hasDeclaredMatches } = {}) {
  const discs = decision.discriminants || [];
  const arms = decision.arms || [];
  const hasRealDiscriminant = discs.some((d) => isSubstantiveDiscriminant(d, decision));
  const declaredDisc = hasDeclaredMatches ?? discs.some((d) => Boolean(contracts?.resolve(d.type)));

  if (hasRealDiscriminant && (declaredDisc || !contracts?.list?.length || discs.some((d) => d.member != null || d.op !== 'nullish'))) {
    return { keep: true, reasons: [declaredDisc ? 'discriminates-declared-type' : 'discriminates-type'] };
  }

  const nonLogCalls = arms.flatMap((a) => a.calls).filter((c) => !isLogCall(c.callee));
  const allWrites = arms.flatMap((a) => a.writes);
  const allExits = arms.flatMap((a) => a.exits);

  if (decision.kind === 'loop') {
    if (!nonLogCalls.length && !allWrites.length && !allExits.length) return { keep: false, reason: 'loop-trivial' };
    return { keep: true, reasons: ['loop-with-effects'] };
  }

  // Only logs across all arms
  if (!allWrites.length && !allExits.length && arms.some((a) => a.calls.length) && !nonLogCalls.length) {
    return { keep: false, reason: 'log-only' };
  }

  // Single arm (`if (cond) ...` without `else`): compare against implicit fallthrough (empty behavior)
  if (arms.length === 1) {
    const a = arms[0];
    const hasCustomThrow = a.exits.some((e) => e.kind === 'throw' && e.errorType && e.errorType !== 'Error');
    const hasGenericThrowOnly = !nonLogCalls.length && !allWrites.length && a.exits.length && a.exits.every((e) => e.kind === 'throw' && (!e.errorType || e.errorType === 'Error'));
    if (hasGenericThrowOnly) return { keep: false, reason: 'guard-only' };
    if (nonLogCalls.length || allWrites.length || a.exits.some((e) => e.kind === 'return') || hasCustomThrow) {
      return { keep: true, reasons: ['arms-differ'] };
    }
    return { keep: false, reason: 'no-observable-effect' };
  }

  // Two or more arms: keep iff at least two arms behave differently
  const keys = new Set(arms.map(armBehaviorKey));
  if (keys.size > 1) return { keep: true, reasons: ['arms-differ'] };
  if (arms.some((a) => a.calls.length) && !nonLogCalls.length) return { keep: false, reason: 'log-only' };
  return { keep: false, reason: 'same-behavior' };
}

function signatureInfo(unit, sf, checker, ast) {
  const fn = unit.fnNode;
  if (!fn) return { signature: null, params: [], returns: null, referencedTypes: [] };
  const referenced = [];
  const seenTypes = new Set();
  const recordType = (t, role) => {
    if (!t || t.isErrorType?.()) return;
    const sym = t.getAliasSymbol?.() || t.getSymbol?.();
    const name = sym?.name && !sym.name.startsWith('__') ? sym.name : null;
    if (name && !seenTypes.has(`${name}:${role}`)) {
      seenTypes.add(`${name}:${role}`);
      referenced.push({ name, role, typeObject: t });
    }
    if (t.isUnionType?.()) for (const part of t.getTypes()) recordType(part, role);
  };
  let sigObj = null;
  try { sigObj = checker.getSignatureFromDeclaration(fn); } catch {}
  const params = (fn.parameters || []).map((p) => {
    const name = nameOf(ast, p.name) || compact(nodeText(p.name, sf), 60);
    let typeStr = p.type ? compact(nodeText(p.type, sf), 120) : null;
    try {
      const sym = checker.getSymbolAtLocation(p.name);
      const t = sym ? checker.getTypeOfSymbol(sym) : checker.getTypeAtLocation(p);
      if (t) {
        if (!typeStr) typeStr = checker.typeToString(t).slice(0, 120);
        recordType(t, 'param');
      }
    } catch {}
    return { name, type: typeStr };
  });
  let returns = fn.type ? compact(nodeText(fn.type, sf), 120) : null;
  try {
    const retT = sigObj ? checker.getReturnTypeOfSignature(sigObj) : null;
    if (retT) {
      if (!returns) returns = checker.typeToString(retT).slice(0, 120);
      recordType(retT, 'return');
    }
  } catch {}
  const paramStr = params.map((p) => (p.type ? `${p.name}: ${p.type}` : p.name)).join(', ');
  const signature = `${unit.qualified}(${paramStr})${returns ? `: ${returns}` : ''}`;
  return { signature, params, returns, referencedTypes: referenced };
}

/**
 * Extract raw decisions, significance-filtered branches, folding stats, signature, and referenced types
 * from one function/method unit. Anonymous nested closures roll up into this unit marked `via: 'closure'`.
 */
export function extractMethodBehavior(unit, sf, { ast, checker, analyzer, contracts, budget = DEFAULT_METHOD_BUDGET }) {
  const kind = (n) => kindOf(ast, n);
  const sig = unit.fnNode ? signatureInfo(unit, sf, checker, ast) : { signature: null, params: [], returns: null, referencedTypes: [] };
  if (!unit.fnNode) return { ...sig, allDecisions: [], allCalls: [], kept: [], folded: [], truncated: false, typeObjects: new Map() };

  const typeObjects = new Map();
  for (const r of sig.referencedTypes) if (r.typeObject && !typeObjects.has(r.name)) typeObjects.set(r.name, r.typeObject);

  const allDecisions = [];
  const allCalls = [];
  const branchStack = [];
  const armStack = [];
  let seq = 0;
  let closureDepth = 0;
  let truncated = false;

  const mapTypeName = (tsName) => contracts?.resolve(tsName)?.id || tsName;
  const attachDiscriminants = (rawList) => rawList.map((d) => {
    if (d.typeObject && !typeObjects.has(d.type)) typeObjects.set(d.type, d.typeObject);
    const out = publicDiscriminant(d);
    out.type = mapTypeName(out.type);
    return out;
  });

  const startDecision = (dkind, condition, node, discriminants = []) => {
    if (allDecisions.length >= budget) { truncated = true; return null; }
    const loc = locationOf(node, sf);
    const parent = branchStack.at(-1) || null;
    const dec = {
      id: `b${++seq}`,
      condition: compact(condition, 240) || null,
      kind: dkind,
      line: loc.line,
      endLine: loc.endLine,
      parent: parent?.id || null,
      parentArm: parent?.arm || null,
      via: closureDepth > 0 ? 'closure' : undefined,
      discriminants: attachDiscriminants(discriminants),
      arms: [],
    };
    allDecisions.push(dec);
    return dec;
  };

  const withArm = (decision, armName, node, extra, fn) => {
    const loc = node ? locationOf(node, sf) : { line: decision.line, endLine: decision.endLine };
    const arm = { arm: armName, line: loc.line, endLine: loc.endLine, calls: [], exits: [], writes: [], ...(extra || {}) };
    decision.arms.push(arm);
    branchStack.push({ id: decision.id, condition: decision.condition, arm: armName });
    armStack.push(arm);
    try { fn(); } finally { armStack.pop(); branchStack.pop(); }
    return arm;
  };

  const recordWrite = (lhs, rhs) => {
    const arm = armStack.at(-1);
    if (!arm) return;
    const lk = kind(lhs);
    if (lk !== 'PropertyAccessExpression' && lk !== 'ElementAccessExpression') return;
    const member = lk === 'PropertyAccessExpression' ? lhs.name?.text : analyzer.literalValue(lhs.argumentExpression)?.value;
    if (typeof member !== 'string' || !member) return;
    const ownerT = analyzer.nonNullable(analyzer.typeOf(lhs.expression));
    const ownerName = analyzer.typeNameOf(ownerT);
    if (!ownerName || ownerName === 'Object' || ownerName === 'Array' || ownerName === 'Window' || ownerName === 'globalThis') return;
    if (!typeObjects.has(ownerName)) typeObjects.set(ownerName, ownerT);
    const lit = analyzer.literalValue(rhs);
    const value = lit ? (lit.nullish ?? lit.value) : compact(nodeText(rhs, sf), 60);
    // Keep writes onto declared contracts, or onto named object properties assigned literal/nullish/enum values
    const contract = contracts?.resolve(ownerName);
    if (!contract && !lit) return;
    arm.writes.push({ type: contract?.id || ownerName, member, value });
  };

  const visit = (node) => {
    if (!node) return;
    const k = kind(node);
    if (node !== unit.fnNode && isFunctionLike(ast, node)) {
      // Predicate closure like `orders.filter((o) => o.status === 'paid')`
      if (node.body && kind(node.body) !== 'Block') {
        const discs = analyzer.analyzeCondition(node.body);
        if (discs.length) {
          closureDepth++;
          const dec = startDecision('if', nodeText(node.body, sf), node.body, discs);
          if (dec) withArm(dec, 'match', node.body, null, () => {});
          closureDepth--;
          return;
        }
      }
      closureDepth++;
      node.forEachChild(visit);
      closureDepth--;
      return;
    }

    if (k === 'IfStatement') {
      const discs = analyzer.analyzeCondition(node.expression);
      const dec = startDecision('if', nodeText(node.expression, sf), node, discs);
      if (!dec) return;
      visit(node.expression);
      if (node.thenStatement) withArm(dec, 'then', node.thenStatement, null, () => visit(node.thenStatement));
      if (node.elseStatement) withArm(dec, 'else', node.elseStatement, null, () => visit(node.elseStatement));
      return;
    }
    if (k === 'SwitchStatement') {
      const discs = analyzer.analyzeSwitch(node);
      const dec = startDecision('switch', nodeText(node.expression, sf), node, discs);
      if (!dec) return;
      visit(node.expression);
      for (const clause of node.caseBlock?.clauses || []) {
        const ck = kind(clause);
        const label = ck === 'DefaultClause' ? 'default' : 'case ' + compact(nodeText(clause.expression, sf), 80);
        const lit = ck === 'CaseClause' ? analyzer.literalValue(clause.expression) : null;
        const extra = lit && lit.value !== undefined ? { values: [lit.value] } : undefined;
        withArm(dec, label, clause, extra, () => {
          for (const st of clause.statements || []) visit(st);
        });
      }
      return;
    }
    if (k === 'ConditionalExpression') {
      const discs = analyzer.analyzeCondition(node.condition);
      const dec = startDecision('ternary', nodeText(node.condition, sf), node, discs);
      if (!dec) return;
      visit(node.condition);
      withArm(dec, 'then', node.whenTrue, null, () => visit(node.whenTrue));
      withArm(dec, 'else', node.whenFalse, null, () => visit(node.whenFalse));
      return;
    }
    if (k === 'TryStatement') {
      const dec = startDecision('try', 'try', node, []);
      if (!dec) return;
      withArm(dec, 'body', node.tryBlock, null, () => visit(node.tryBlock));
      if (node.catchClause) {
        const type = node.catchClause.variableDeclaration?.type ? ': ' + compact(nodeText(node.catchClause.variableDeclaration.type, sf), 80) : '';
        withArm(dec, 'catch' + type, node.catchClause, null, () => visit(node.catchClause));
      }
      if (node.finallyBlock) withArm(dec, 'finally', node.finallyBlock, null, () => visit(node.finallyBlock));
      return;
    }
    if (k === 'WhileStatement' || k === 'DoStatement') {
      const dec = startDecision('loop', nodeText(node.expression, sf), node, analyzer.analyzeCondition(node.expression));
      if (!dec) return;
      visit(node.expression);
      withArm(dec, 'body', node.statement, null, () => visit(node.statement));
      return;
    }
    if (k === 'ForStatement') {
      const cond = node.condition ? nodeText(node.condition, sf) : 'for';
      const dec = startDecision('loop', cond, node, node.condition ? analyzer.analyzeCondition(node.condition) : []);
      if (!dec) return;
      if (node.initializer) visit(node.initializer);
      if (node.condition) visit(node.condition);
      if (node.incrementor) visit(node.incrementor);
      withArm(dec, 'body', node.statement, null, () => visit(node.statement));
      return;
    }
    if (k === 'ForOfStatement' || k === 'ForInStatement') {
      const dec = startDecision('loop', nodeText(node.expression, sf), node, []);
      if (!dec) return;
      visit(node.expression);
      withArm(dec, 'body', node.statement, null, () => visit(node.statement));
      return;
    }
    if (k === 'ReturnStatement' || k === 'ThrowStatement') {
      const arm = armStack.at(-1);
      if (arm) {
        const loc = locationOf(node, sf);
        let errorType = null;
        if (k === 'ThrowStatement' && kind(node.expression) === 'NewExpression') errorType = nameOf(ast, node.expression.expression);
        arm.exits.push({ kind: k === 'ReturnStatement' ? 'return' : 'throw', text: compact(nodeText(node.expression, sf), 120) || null, line: loc.line, errorType });
      }
      if (node.expression) visit(node.expression);
      return;
    }
    if (k === 'BinaryExpression' && ASSIGN_OP.has(kind(node.operatorToken))) {
      recordWrite(node.left, node.right);
    }
    if (k === 'CallExpression') {
      const arm = armStack.at(-1);
      const callee = nameOf(ast, node.expression);
      if (callee) {
        const loc = locationOf(node, sf);
        allCalls.push({ callee, line: loc.line });
        if (arm) arm.calls.push({ callee, line: loc.line });
      }
    }
    node.forEachChild(visit);
  };

  visit(unit.fnNode.body || unit.fnNode);

  // Filter by significance & repair parent links if an ancestor was folded
  const kept = [];
  const keptIds = new Set();
  const folded = [];
  const parentMap = new Map(allDecisions.map((d) => [d.id, d]));

  for (const d of allDecisions) {
    const verdict = classifySignificance(d, { contracts });
    if (!verdict.keep) {
      folded.push({ id: d.id, condition: d.condition, line: d.line, reason: verdict.reason });
      continue;
    }
    // Walk up parent chain to nearest kept ancestor so `parent` never dangles
    let p = d.parent;
    let pArm = d.parentArm;
    while (p && !keptIds.has(p)) {
      const anc = parentMap.get(p);
      if (!anc) { p = null; pArm = null; break; }
      p = anc.parent;
      pArm = anc.parentArm;
    }
    keptIds.add(d.id);
    kept.push({ ...d, parent: p || null, parentArm: p ? pArm : null, source: 'drafted', significance: verdict.reasons });
  }

  return { ...sig, allDecisions, allCalls, kept, folded, truncated, typeObjects };
}

/**
 * Extract behavior for either a single function/method unit or a class/factory/config object with `subUnits`.
 */
export function extractUnitBehavior(unit, sf, ctx) {
  if (unit.fnNode) return extractMethodBehavior(unit, sf, ctx);
  const subs = unit.subUnits || [];
  if (!subs.length) {
    return { signature: null, params: [], returns: null, allDecisions: [], allCalls: [], kept: [], folded: [], truncated: false, typeObjects: new Map() };
  }
  const allDecisions = [];
  const allCalls = [];
  const kept = [];
  const folded = [];
  const typeObjects = new Map();
  let truncated = false;
  let seq = 0;

  for (const sub of subs) {
    const subBudget = Math.max(10, (ctx.budget || DEFAULT_METHOD_BUDGET) - allDecisions.length);
    const res = extractMethodBehavior(sub, sf, { ...ctx, budget: subBudget });
    if (res.truncated) truncated = true;
    for (const c of res.allCalls || []) {
      allCalls.push({ ...c, via: sub.name, parentClass: sub.parentClass || null, parentObject: sub.parentObject || null });
    }
    const idRemap = new Map();
    for (const d of res.allDecisions) {
      const nextId = `b${++seq}`;
      idRemap.set(d.id, nextId);
      allDecisions.push({
        ...d,
        id: nextId,
        parent: d.parent ? (idRemap.get(d.parent) || null) : null,
        via: d.via ? `${sub.name}:${d.via}` : sub.name,
      });
    }
    for (const d of res.kept) {
      const nextId = idRemap.get(d.id) || `b${++seq}`;
      kept.push({
        ...d,
        id: nextId,
        parent: d.parent ? (idRemap.get(d.parent) || null) : null,
        via: d.via ? `${sub.name}:${d.via}` : sub.name,
      });
    }
    for (const f of res.folded) folded.push({ ...f, via: sub.name });
    for (const [name, t] of res.typeObjects) if (!typeObjects.has(name)) typeObjects.set(name, t);
  }
  return {
    signature: `${unit.qualified}({ ${subs.map((s) => s.name).join(', ')} })`,
    params: [],
    returns: null,
    allDecisions,
    allCalls,
    kept,
    folded,
    truncated,
    typeObjects,
  };
}

function summarizeTypeForContract({ name, typeObject, checker, ast, analyzer, relOf }) {
  const validName = /^[A-Za-z_$][\w$]*$/.test(String(name || ''));
  const sym = typeObject.getAliasSymbol?.() || typeObject.getSymbol?.();
  const decl = sym?.declarations?.[0]?.resolve?.() || null;
  const sf = decl ? sourceFileOf(decl) : null;
  const file = sf ? relOf(sf.fileName) : null;
  const typeRef = validName && file && name ? `${file}#${name}` : null;
  const props = (() => { try { return checker.getPropertiesOfType(typeObject) || []; } catch { return []; } })();
  const fields = [];
  const states = {};
  for (const prop of props) {
    if (!prop.name || prop.name.startsWith('__')) continue;
    let propType = null;
    try { propType = checker.getTypeOfSymbol(prop); } catch {}
    const typeText = propType ? (() => { try { return checker.typeToString(propType).slice(0, 80); } catch { return null; } })() : null;
    const dom = propType ? analyzer.domainOf(propType, prop) : null;
    const optional = Boolean(prop.flags & 16777216); // SymbolFlags.Optional
    const field = { name: prop.name, ...(typeText ? { type: typeText } : {}), ...(optional ? { optional: true } : {}) };
    if (dom && !analyzer.isBooleanDomain(dom)) {
      states[prop.name] = { domain: dom };
      field.domain = dom;
    }
    fields.push(field);
  }
  return { name, typeRef, fields, states: Object.keys(states).length ? states : null };
}

/**
 * Draft branch / discriminant / contract proposals for an existing Protocol or Bundle.
 */
export function draftInterfaces({ protocolOrBundle, filePath, projectRoot, options = {} }) {
  const isBundle = protocolOrBundle?.kind === 'ProjectBundle';
  const protocol = isBundle ? protocolOrBundle.protocol : protocolOrBundle;
  const bundle = isBundle ? protocolOrBundle : null;
  const base = resolveBase(filePath, protocolOrBundle, projectRoot);
  const contracts = indexProtocolContracts(protocol);
  const interfaces = protocol.interfaces || [];
  const budget = Number(options.methodBudget) || DEFAULT_METHOD_BUDGET;

  const scriptFiles = [];
  for (const inf of interfaces) {
    for (const l of inf.links || []) if (isScriptLink(inf, l) && l.file) scriptFiles.push(l.file);
  }
  const session = openSession({ base, protocol, bundle, files: scriptFiles, mode: 'linked' });
  const foldedReasons = {};
  const bumpFold = (r) => { foldedReasons[r] = (foldedReasons[r] || 0) + 1; };

  const draftedInterfaces = [];
  const discoveredTypes = new Map();
  const seenUnits = new Set();

  if (session.ok) {
    try {
      const { ast, checker } = session;
      const analyzer = createConditionAnalyzer({ ast, checker, flags: session.tsFlags });
      const siblingByQualified = new Map();
      const siblingByTail = new Map();
      const ambiguousTails = new Set();
      for (const sib of interfaces) {
        for (const sl of sib.links || []) {
          if (!sl.symbol) continue;
          if (!siblingByQualified.has(sl.symbol)) siblingByQualified.set(sl.symbol, sib.id);
          const tail = String(sl.symbol).split('.').pop();
          if (tail) {
            if (siblingByTail.has(tail) && siblingByTail.get(tail) !== sib.id) ambiguousTails.add(tail);
            else siblingByTail.set(tail, sib.id);
          }
        }
      }

      const resolveSiblingCallTarget = (callee, unit, callCtx = null) => {
        if (!callee || isLogCall(callee)) return null;
        const raw = String(callee);
        const ownerScope = callCtx?.parentClass || callCtx?.parentObject || unit.parentClass || unit.parentObject || (unit.kind === 'class' ? unit.qualified : null);
        if (raw.startsWith('this.') || raw.startsWith('super.')) {
          const method = raw.split('.').slice(1).join('.');
          if (ownerScope && siblingByQualified.has(`${ownerScope}.${method}`)) {
            return siblingByQualified.get(`${ownerScope}.${method}`);
          }
          if (!method.includes('.') && !ambiguousTails.has(method) && siblingByTail.has(method)) {
            return siblingByTail.get(method);
          }
          return null;
        }
        if (siblingByQualified.has(raw)) return siblingByQualified.get(raw);
        if (!raw.includes('.') && !ambiguousTails.has(raw) && siblingByTail.has(raw)) {
          return siblingByTail.get(raw);
        }
        return null;
      };

      for (const inf of interfaces) {
        const entry = { id: inf.id, links: [], signature: null, params: null, returns: null, branches: [], foldedCount: 0, notes: [] };
        let analyzedCount = 0;
        let branchSeq = 0;
        const draftedCalls = [];
        const seenCallTargets = new Set();
        const seenLinkUnits = new Set();

        for (const l of inf.links || []) {
          if (!isScriptLink(inf, l)) { entry.notes.push(`skip non-TS/JS link ${l.file}#${l.symbol}`); continue; }
          const sf = session.sourceFile(l.file);
          if (!sf) { entry.notes.push(`missing file ${l.file}`); continue; }
          const unit = locateSymbol(ast, sf, l.symbol);
          if (!unit) { entry.notes.push(`missing symbol ${l.file}#${l.symbol}`); continue; }
          const loc = locationOf(unit.declNode, sf);
          entry.links.push({
            file: l.file, symbol: l.symbol,
            line: loc.line, endLine: loc.endLine,
            signatureHash: signatureHashOf(unit.declNode, sf),
            exported: unit.exported,
          });

          if (unit.kind === 'class' && (unit.subUnits || []).length >= 2) {
            const splitCandidates = [];
            for (const sub of unit.subUnits) {
              const subLoc = locationOf(sub.declNode, sf);
              const subLocCount = subLoc.endLine - subLoc.line + 1;
              if (sub.name === 'constructor' && subLocCount < 3) continue;
              const subRes = extractMethodBehavior(sub, sf, { ast, checker, analyzer, contracts, budget });
              splitCandidates.push({
                symbol: sub.qualified,
                name: sub.name,
                file: l.file,
                line: subLoc.line,
                endLine: subLoc.endLine,
                loc: subLocCount,
                signature: subRes.signature,
                branchCount: subRes.kept.length,
              });
            }
            if (splitCandidates.length >= 2) {
              entry.suggestedSplit = [...(entry.suggestedSplit || []), ...splitCandidates];
              entry.notes.push(`class-level link ${l.file}#${unit.qualified} has ${splitCandidates.length} non-trivial methods; consider splitting into method-level interfaces`);
            }
          }

          if (unit.fnNode || unit.subUnits?.length) {
            const uKey = `${l.file}#${unit.qualified}`;
            if (seenLinkUnits.has(uKey)) continue;
            seenLinkUnits.add(uKey);
            analyzedCount++;
            seenUnits.add(uKey);
            for (const sub of unit.subUnits || []) seenUnits.add(`${l.file}#${sub.qualified}`);
            const res = extractUnitBehavior(unit, sf, { ast, checker, analyzer, contracts, budget });
            if (analyzedCount === 1) {
              entry.signature = res.signature;
              entry.params = res.params;
              entry.returns = res.returns;
            }
            const idRemap = new Map();
            for (const b of res.kept) {
              const nextId = analyzedCount === 1 ? b.id : `b${++branchSeq}`;
              if (analyzedCount === 1) {
                const num = Number(String(b.id || '').replace(/^b/, ''));
                if (Number.isFinite(num) && num > branchSeq) branchSeq = num;
              }
              idRemap.set(b.id, nextId);
              const mappedParent = b.parent ? (idRemap.get(b.parent) || b.parent) : null;
              const linkVia = analyzedCount > 1 ? (b.via ? `${unit.qualified}:${b.via}` : unit.qualified) : b.via;
              entry.branches.push({
                id: nextId, condition: b.condition, kind: b.kind, line: b.line, endLine: b.endLine,
                ...(mappedParent ? { parent: mappedParent, parentArm: b.parentArm } : {}),
                ...(linkVia ? { via: linkVia } : {}),
                source: 'drafted',
                significance: b.significance,
                discriminants: b.discriminants,
                arms: b.arms.map((a) => ({
                  arm: a.arm,
                  ...(a.values ? { values: a.values } : {}),
                  ...(a.calls.length ? { calls: a.calls.map((c) => c.callee) } : {}),
                  ...(a.exits.length ? { exits: a.exits } : {}),
                  ...(a.writes.length ? { writes: a.writes } : {}),
                })),
              });
            }
            for (const c of res.allCalls || []) {
              const targetInfId = resolveSiblingCallTarget(c.callee, unit, c);
              if (targetInfId && targetInfId !== inf.id && !seenCallTargets.has(targetInfId)) {
                seenCallTargets.add(targetInfId);
                draftedCalls.push({ from: inf.id, to: targetInfId, name: String(c.callee).split('.').pop() });
              }
            }
            entry.foldedCount += res.folded.length;
            if (res.truncated) entry.notes.push(`method decision budget (${budget}) reached`);
            for (const f of res.folded) bumpFold(f.reason);
            for (const [name, t] of res.typeObjects) if (!discoveredTypes.has(name)) discoveredTypes.set(name, t);
          }
        }
        if (draftedCalls.length) entry.calls = draftedCalls;
        draftedInterfaces.push(entry);
      }

      // Contract proposals (updates to existing contracts + unlinked types worth declaring)
      var contractProposals = [];
      var unlinkedTypes = [];
      const summaries = new Map();
      for (const [name, t] of discoveredTypes) {
        summaries.set(name, summarizeTypeForContract({ name, typeObject: t, checker, ast, analyzer, relOf: session.relOf }));
      }
      for (const c of contracts.list) {
        const hit = summaries.get(c.name) || summaries.get(typeNameOfRef(c.typeRef)) || summaries.get(idTail(c.id));
        if (!hit) continue;
        const proposed = {};
        if (!c.typeRef && hit.typeRef) proposed.typeRef = hit.typeRef;
        if (hit.fields.length) proposed.fields = hit.fields;
        if (hit.states) proposed.states = hit.states;
        if (Object.keys(proposed).length) contractProposals.push({ id: c.id, proposed });
      }
      for (const [name, hit] of summaries) {
        if (/^[A-Za-z_$][\w$]*$/.test(name) && !contracts.resolve(name) && (hit.states || hit.typeRef)) unlinkedTypes.push(hit);
      }
    } finally { session.close(); }
  } else {
    var contractProposals = [];
    var unlinkedTypes = [];
  }

  // Optional repo-wide scan for undeclared methods that discriminate on a declared contract type
  const candidates = [];
  let candidatesTruncated = false;
  let scannedCandidateFiles = 0;
  const candidateReason = [];
  if (options.candidates !== false && contracts.list.length && session.ok) {
    const startMs = Date.now();
    const maxFiles = Number(options.maxCandidateFiles) || DEFAULT_MAX_CANDIDATE_FILES;
    const maxMs = Number(options.maxCandidateMs) || DEFAULT_CANDIDATE_MS;
    const full = openSession({ base, protocol, bundle, mode: 'full' });
    if (full.ok) {
      try {
        const analyzer = createConditionAnalyzer({ ast: full.ast, checker: full.checker, flags: full.tsFlags });
        for (const fileName of full.program.getSourceFileNames()) {
          if (fileName.endsWith('.d.ts') || fileName.endsWith('.d.mts') || fileName.endsWith('.d.cts')) continue;
          const rel = full.relOf(fileName);
          if (rel.startsWith('..') || /(^|\/)(node_modules|dist|build)(\/|$)/.test(rel)) continue;
          if (scannedCandidateFiles >= maxFiles || Date.now() - startMs > maxMs) { candidatesTruncated = true; break; }
          let sf;
          try { sf = full.program.getSourceFile(fileName); } catch { continue; }
          if (!sf || sf.isDeclarationFile) continue;
          scannedCandidateFiles++;
          for (const unit of listUnits(full.ast, sf)) {
            if (!unit.fnNode || seenUnits.has(`${rel}#${unit.qualified}`)) continue;
            const res = extractMethodBehavior(unit, sf, { ast: full.ast, checker: full.checker, analyzer, contracts, budget: 80 });
            const matched = res.kept.filter((b) => b.discriminants.some((d) => contracts.resolve(d.type)));
            if (matched.length) {
              const loc = locationOf(unit.declNode, sf);
              const matchingContracts = [...new Set(matched.flatMap((b) => b.discriminants.map((d) => d.type).filter((t) => contracts.resolve(t))))];
              candidates.push({
                file: rel, symbol: unit.qualified, line: loc.line, endLine: loc.endLine,
                matchingContracts,
                branches: matched.slice(0, 12).map((b) => ({ condition: b.condition, line: b.line, discriminants: b.discriminants })),
              });
            }
          }
        }
      } finally { full.close(); }
    } else {
      candidateReason.push(full.reason);
    }
  }

  return {
    version: 'psil-draft/0.1',
    generatedAt: new Date().toISOString(),
    base: slash(base),
    astAvailable: session.ok,
    ...(session.ok ? {} : { astSkippedReason: session.reason }),
    specFirstGuidance: '所有由 draft_interfaces 抽取的分支均标记 source="drafted"（仅作机械初稿）。严禁直接作为终稿交付：必须按 Spec-First 规范人工补充业务 explain、状态机顺序、互斥约束、重试上限与不变量（invariants），否则在 --strict 发布门禁下会触发 ALL_DRAFTED_INTERFACE / NARRATIVE_COVERAGE_LOW 阻断。',
    interfaces: draftedInterfaces,
    contracts: contractProposals,
    unlinkedTypes,
    candidates,
    stats: {
      interfaces: interfaces.length,
      linkedDrafted: draftedInterfaces.filter((i) => i.links.length).length,
      keptBranches: draftedInterfaces.reduce((s, i) => s + i.branches.length, 0),
      foldedBranches: Object.values(foldedReasons).reduce((s, n) => s + n, 0),
      foldedByReason: foldedReasons,
      contractProposals: contractProposals.length,
      candidates: candidates.length,
      scannedCandidateFiles,
      candidatesTruncated,
      ...(candidateReason.length ? { candidateNote: candidateReason.join('; ') } : {}),
    },
  };
}

/** Non-destructive merge: never overwrites authored branches, existing lines, or existing contract meanings. */
export function applyDraft(protocolOrBundle, draft) {
  const isBundle = protocolOrBundle?.kind === 'ProjectBundle';
  const out = structuredClone(protocolOrBundle);
  const protocol = isBundle ? out.protocol : out;
  const changes = { linksFilled: 0, signaturesFilled: 0, interfacesPopulated: 0, interfacesSkippedAuthored: 0, callsPopulated: 0, contractsUpdated: 0 };

  const byInfId = new Map((draft?.interfaces || []).map((d) => [d.id, d]));
  for (const inf of protocol.interfaces || []) {
    const d = byInfId.get(inf.id);
    if (!d) continue;
    for (const dl of d.links || []) {
      const link = (inf.links || []).find((l) => l.file === dl.file && l.symbol === dl.symbol);
      if (!link) continue;
      let filled = false;
      for (const k of ['line', 'endLine', 'signatureHash', 'exported']) {
        if ((link[k] === undefined || link[k] === null) && dl[k] !== undefined && dl[k] !== null) {
          link[k] = dl[k];
          filled = true;
        }
      }
      if (filled) changes.linksFilled++;
    }
    if (!inf.signature && d.signature) { inf.signature = d.signature; changes.signaturesFilled++; }
    if (!inf.params && d.params?.length) inf.params = d.params;
    if (!inf.returns && d.returns) inf.returns = d.returns;

    if (d.branches?.length) {
      if (inf.branches?.length) {
        changes.interfacesSkippedAuthored++;
      } else {
        inf.branches = d.branches.map((b) => {
          const clean = { ...b, source: 'drafted' };
          delete clean.significance;
          return clean;
        });
        changes.interfacesPopulated++;
      }
    }
    if (d.calls?.length && !(inf.calls || []).length) {
      inf.calls = d.calls.map((c) => ({ ...c }));
      changes.callsPopulated++;
    }
  }

  const byContract = new Map((draft?.contracts || []).map((c) => [c.id, c.proposed]));
  for (const c of protocol.contracts || []) {
    const prop = byContract.get(c.id);
    if (!prop) continue;
    let touched = false;
    if (!c.typeRef && prop.typeRef) { c.typeRef = prop.typeRef; touched = true; }
    if (prop.fields?.length && !(c.fields || []).some((f) => typeof f === 'object')) {
      const existingNames = new Set((c.fields || []).map((f) => (typeof f === 'string' ? f : f?.name)));
      const merged = prop.fields.filter((f) => !existingNames.size || existingNames.has(f.name));
      if (merged.length) { c.fields = merged; touched = true; }
    }
    if (prop.states) {
      c.states = c.states || {};
      for (const [member, st] of Object.entries(prop.states)) {
        if (!c.states[member]) { c.states[member] = st; touched = true; }
      }
    }
    if (touched) changes.contractsUpdated++;
  }

  return { result: out, changes };
}

export function draftBundleFile({ bundlePath, projectRoot, apply = false, outPath = null, options = {} }) {
  const abs = path.resolve(bundlePath);
  const raw = read(abs);
  const draft = draftInterfaces({ protocolOrBundle: raw, filePath: abs, projectRoot, options });
  if (apply) {
    const { result, changes } = applyDraft(raw, draft);
    write(abs, result);
    draft.applied = changes;
  }
  if (outPath) write(path.resolve(outPath), draft);
  return draft;
}
