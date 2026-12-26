// Condition analysis: turns a TS condition / switch into `discriminants[]` (the shape used by interface.branches[]).
// Only recognised forms yield items; anything else yields [] — never fabricated.
//
//   x.m === 'lit' | !== | == | !=     (literal / enum member / const on either side)  -> eq | neq   (+ domain)
//   switch (x.m) { case ... }                                                          -> switch     (+ values, domain)
//   x instanceof Foo | typeof x === 's' | 'k' in x                                      -> instanceof | typeof | in
//   x == null | x != null | x?.y | if (x) | if (x.opt) | !x                            -> nullish | present
//   &&  ||  !  decomposed into atoms; ONE level of const aliasing (const s = x.m; const { m } = x)
import { tsFlags, kindOf } from './ast-session.mjs';

const MAX_DOMAIN = 64;

export function normalizeCondition(text) {
  return String(text || '').toLowerCase().replace(/[`'"\s]/g, '').replace(/[()]/g, '');
}

export const discriminantKey = (d) => JSON.stringify([d.type, d.member ?? null, d.op, d.values ?? null, d.negated ?? false]);

/** Strip non-serialisable internals (the checker Type kept on `typeObject`). */
export function publicDiscriminant(d) {
  const out = { type: d.type };
  if (d.member != null) out.member = d.member;
  out.op = d.op;
  if (d.values !== undefined) out.values = d.values;
  if (d.domain !== undefined) out.domain = d.domain;
  if (d.negated) out.negated = true;
  return out;
}

export function createConditionAnalyzer({ ast, checker, flags = null }) {
  const resolvedFlags = flags || tsFlags;
  const F = resolvedFlags.TypeFlags;
  const SF = resolvedFlags.SymbolFlags;
  const kind = (n) => kindOf(ast, n);
  const LITERAL = F.StringLiteral | F.NumberLiteral | F.BooleanLiteral;
  const NULLISH = F.Undefined | F.Null;

  const unwrap = (n) => {
    let cur = n;
    while (cur) {
      const k = kind(cur);
      if (k === 'ParenthesizedExpression' || k === 'NonNullExpression') cur = cur.expression;
      else break;
    }
    return cur;
  };
  const resolveDecl = (symbol) => {
    try { return symbol?.valueDeclaration?.resolve?.() || null; } catch { return null; }
  };
  const symbolAt = (node) => {
    try { return checker.getSymbolAtLocation(node) || null; } catch { return null; }
  };

  // ---- types ---------------------------------------------------------------------------------------
  function typeOf(node) {
    const n = unwrap(node);
    let t = null;
    try {
      if (kind(n) === 'Identifier') {
        // declared type, not the flow-narrowed one: `shape.kind === 'a'` inside an else-if must still name `Shape`
        const s = symbolAt(n);
        if (s) { t = checker.getTypeOfSymbol(s); if (!t || t.isErrorType?.()) t = null; }
      }
      if (!t) t = checker.getTypeAtLocation(n) || null;
    } catch { return null; }
    return t && !t.isErrorType?.() ? t : null;
  }
  const hasNullish = (t) => Boolean(t && ((t.flags & NULLISH) || (t.isUnionType?.() && t.getTypes().some((x) => x.flags & NULLISH))));
  function nonNullable(t) {
    if (!t) return null;
    if (!hasNullish(t)) return t;
    try { return checker.getNonNullableType(t) || t; } catch { return t; }
  }
  function typeNameOf(t) {
    if (!t) return null;
    const alias = t.getAliasSymbol?.();
    if (alias?.name && !alias.name.startsWith('__')) return alias.name;
    const sym = t.getSymbol?.();
    if (sym?.name && !sym.name.startsWith('__')) return sym.name;
    try { return checker.typeToString(t).slice(0, 120); } catch { return null; }
  }
  const isOpaque = (t) => !t || (t.flags & (F.Any | F.Unknown | F.Never)) !== 0;

  // ---- domains (finite literal / enum value sets) ---------------------------------------------------
  function literalNodes(typeNode) {
    const k = kind(typeNode);
    if (!typeNode) return [];
    if (k === 'ParenthesizedType') return literalNodes(typeNode.type);
    if (k === 'UnionType') return typeNode.types.flatMap(literalNodes);
    if (k === 'LiteralType') {
      const lit = typeNode.literal;
      const lk = kind(lit);
      if (lk === 'StringLiteral' || lk === 'NoSubstitutionTemplateLiteral') return [lit.text];
      if (lk === 'NumericLiteral') return [Number(lit.text)];
      if (lk === 'TrueKeyword') return [true];
      if (lk === 'FalseKeyword') return [false];
    }
    return [];
  }
  // Declaration order is friendlier than checker order; best effort, falls back to checker order.
  function declaredOrder(t, propSymbol) {
    const attempts = [];
    const decl = resolveDecl(propSymbol);
    if (decl?.type) attempts.push(() => literalNodes(decl.type));
    const alias = t.getAliasSymbol?.();
    if (alias) attempts.push(() => literalNodes(alias.declarations?.[0]?.resolve?.()?.type));
    const sym = t.getSymbol?.();
    if (sym) {
      attempts.push(() => {
        const d = sym.declarations?.[0]?.resolve?.();
        if (kind(d) !== 'EnumDeclaration') return [];
        return (d.members || []).map((m) => { try { return checker.getConstantValue(m); } catch { return undefined; } });
      });
    }
    for (const attempt of attempts) {
      try { const list = attempt(); if (list.length) return list; } catch {}
    }
    return [];
  }
  function domainOf(type, propSymbol = null) {
    const t = nonNullable(type);
    if (!t) return null;
    const parts = t.isUnionType?.() ? t.getTypes() : [t];
    const values = [];
    for (const p of parts) {
      if (!(p.flags & LITERAL) || p.value === undefined) return null;
      values.push(p.value);
    }
    if (!values.length || values.length > MAX_DOMAIN) return null;
    const order = declaredOrder(t, propSymbol);
    if (order.length && values.every((v) => order.includes(v))) values.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return values;
  }
  const isBooleanDomain = (d) => Array.isArray(d) && d.length === 2 && d.includes(true) && d.includes(false);

  // ---- literal & reference extraction ---------------------------------------------------------------
  const isConstDecl = (vd) => Boolean(vd?.parent && (vd.parent.flags & ast.NodeFlags.Const));
  function isConstantReference(expr) {
    const n = unwrap(expr);
    const k = kind(n);
    if (k === 'Identifier') {
      let s = symbolAt(n);
      if (!s) return false;
      if (s.flags & SF.Alias) {
        try { s = checker.getAliasedSymbol(s) || s; } catch {}
      }
      if (s.flags & (SF.EnumMember | SF.Enum)) return true;
      const d = resolveDecl(s);
      return kind(d) === 'VariableDeclaration' && isConstDecl(d);
    }
    if (k === 'PropertyAccessExpression') {
      const s = symbolAt(n);
      if (s && (s.flags & SF.EnumMember)) return true;
      const root = unwrap(n.expression);
      return kind(root) === 'Identifier' && isConstantReference(root);
    }
    return false;
  }
  /** -> { value } | { nullish: 'null'|'undefined' } | null */
  function literalValue(expr) {
    const n = unwrap(expr);
    const k = kind(n);
    if (k === 'StringLiteral' || k === 'NoSubstitutionTemplateLiteral') return { value: n.text };
    if (k === 'NumericLiteral') return { value: Number(n.text) };
    if (k === 'TrueKeyword') return { value: true };
    if (k === 'FalseKeyword') return { value: false };
    if (k === 'NullKeyword') return { nullish: 'null' };
    if (k === 'Identifier' && n.text === 'undefined') return { nullish: 'undefined' };
    if (k === 'VoidExpression') return { nullish: 'undefined' };
    if (k === 'PrefixUnaryExpression' && ast.SyntaxKind[n.operator] === 'MinusToken' && kind(n.operand) === 'NumericLiteral') return { value: -Number(n.operand.text) };
    if ((k === 'Identifier' || k === 'PropertyAccessExpression') && isConstantReference(n)) {
      try {
        const t = checker.getTypeAtLocation(n);
        if (t && (t.flags & LITERAL) && t.value !== undefined) return { value: t.value };
      } catch {}
    }
    return null;
  }

  function aliasOf(id) {
    const decl = resolveDecl(symbolAt(id));
    const k = kind(decl);
    if (k === 'VariableDeclaration' && decl.initializer && isConstDecl(decl) && kind(decl.name) === 'Identifier') {
      const ref = valueRef(decl.initializer, 1);
      return ref && ref.member != null ? ref : null;
    }
    if (k === 'BindingElement' && kind(decl.name) === 'Identifier' && kind(decl.parent) === 'ObjectBindingPattern') {
      const vd = decl.parent.parent;
      if (kind(vd) === 'VariableDeclaration' && vd.initializer && isConstDecl(vd)) {
        const member = decl.propertyName ? (decl.propertyName.text ?? null) : decl.name.text;
        if (member) return { object: vd.initializer, member };
      }
    }
    return null;
  }
  /** expression -> { object, member|null, aliased? } ; one level of const aliasing */
  function valueRef(expr, depth = 0) {
    const n = unwrap(expr);
    const k = kind(n);
    if (k === 'PropertyAccessExpression') return { object: n.expression, member: n.name.text };
    if (k === 'ElementAccessExpression') {
      const arg = literalValue(n.argumentExpression);
      return typeof arg?.value === 'string' ? { object: n.expression, member: arg.value } : null;
    }
    if (k === 'Identifier' || k === 'ThisKeyword') {
      if (k === 'Identifier' && depth === 0) {
        const alias = aliasOf(n);
        if (alias) return { ...alias, aliased: n.text };
      }
      return { object: n, member: null };
    }
    return null;
  }

  // ---- atoms ----------------------------------------------------------------------------------------
  function describe(ref) {
    // owner type + member property info for a reference
    const ownerType = nonNullable(typeOf(ref.object));
    if (!ownerType || isOpaque(ownerType)) return null;
    let propSymbol = null;
    let propType = null;
    if (ref.member != null) {
      try {
        propSymbol = checker.getPropertyOfType(ownerType, ref.member) || null;
        propType = propSymbol ? checker.getTypeOfSymbol(propSymbol) : null;
      } catch {}
    }
    return { ownerType, propSymbol, propType, typeName: typeNameOf(ownerType) };
  }
  function atom(type, member, op, values, domain, negated, typeObject) {
    const a = { type, op };
    if (member != null) a.member = member;
    if (values !== undefined) a.values = values;
    if (domain) a.domain = domain;
    if (negated) a.negated = true;
    Object.defineProperty(a, 'typeObject', { value: typeObject || null, enumerable: false });
    return a;
  }
  function valueAtom(ref, op, values, negated) {
    const info = describe(ref);
    if (!info?.typeName) return null;
    if (ref.member != null) return atom(info.typeName, ref.member, op, values, domainOf(info.propType, info.propSymbol), negated, info.ownerType);
    return atom(info.typeName, null, op, values, domainOf(info.ownerType), negated, info.ownerType);
  }
  function presenceAtom(ref, present) {
    // present/nullish on a value or on a member; returns null when the expression cannot be absent
    const info = describe(ref);
    if (!info?.typeName) return null;
    const op = present ? 'present' : 'nullish';
    if (ref.member != null) {
      if (!info.propSymbol) return null;
      const propType = info.propType;
      const dom = domainOf(propType, info.propSymbol);
      if (isBooleanDomain(dom)) return atom(info.typeName, ref.member, 'eq', [present], dom, false, info.ownerType);
      const optional = Boolean(info.propSymbol.flags & SF.Optional);
      if (!(hasNullish(propType) || optional)) return null;
      return atom(info.typeName, ref.member, op, undefined, undefined, false, info.ownerType);
    }
    const t = typeOf(ref.object);
    if (info.ownerType && (info.ownerType.flags & (F.String | F.Number | F.Boolean | F.BigInt | F.ESSymbol | F.Void | LITERAL))) return null;
    if (!(hasNullish(t) || (t && (t.flags & F.Object)))) return null;
    return atom(info.typeName, null, op, undefined, undefined, false, info.ownerType);
  }
  const flip = { eq: 'neq', neq: 'eq', nullish: 'present', present: 'nullish' };

  function chainAtoms(expr, out) {
    // `a?.b?.c` in a condition implies a is present, a.b is present
    let cur = unwrap(expr);
    const objects = [];
    while (cur) {
      const k = kind(cur);
      if (k !== 'PropertyAccessExpression' && k !== 'ElementAccessExpression') break;
      if (cur.questionDotToken) objects.push(cur.expression);
      cur = unwrap(cur.expression);
    }
    for (const object of objects.reverse()) {
      const ref = valueRef(object);
      const a = ref && presenceAtom(ref, true);
      if (a) out.push(a);
    }
  }

  function atomsOf(expr, negated, out) {
    const n = unwrap(expr);
    const k = kind(n);
    if (k === 'PrefixUnaryExpression' && ast.SyntaxKind[n.operator] === 'ExclamationToken') return atomsOf(n.operand, !negated, out);
    if (k === 'BinaryExpression') {
      const op = kind(n.operatorToken);
      if (op === 'AmpersandAmpersandToken' || op === 'BarBarToken') {
        atomsOf(n.left, negated, out);
        atomsOf(n.right, negated, out);
        return out;
      }
      if (op === 'EqualsEqualsEqualsToken' || op === 'EqualsEqualsToken' || op === 'ExclamationEqualsEqualsToken' || op === 'ExclamationEqualsToken') {
        const isNeq = (op === 'ExclamationEqualsEqualsToken' || op === 'ExclamationEqualsToken') !== negated;
        const sides = [[n.left, n.right], [n.right, n.left]];
        for (const [a, b] of sides) {
          if (kind(unwrap(a)) !== 'TypeOfExpression') continue;
          const lit = literalValue(b);
          if (typeof lit?.value !== 'string') continue;
          const ref = valueRef(unwrap(a).expression);
          const info = ref && describe(ref);
          if (info?.typeName) {
            const x = atom(info.typeName, ref.member, 'typeof', [lit.value], undefined, isNeq, info.ownerType);
            out.push(x);
          }
          return out;
        }
        for (const [a, b] of sides) {
          const lit = literalValue(b);
          if (!lit?.nullish) continue;
          if (isNeq) chainAtoms(a, out);
          const ref = valueRef(a);
          const x = ref && presenceAtom(ref, isNeq);
          if (x) out.push(x);
          return out;
        }
        for (const [a, b] of sides) {
          const lit = literalValue(b);
          if (!lit || lit.value === undefined) continue;
          const ref = valueRef(a);
          if (!ref) continue;
          const x = valueAtom(ref, isNeq ? 'neq' : 'eq', [lit.value], false);
          if (x) out.push(x);
          return out;
        }
        return out;
      }
      if (op === 'InstanceOfKeyword') {
        const ref = valueRef(n.left);
        const right = unwrap(n.right);
        const rightName = kind(right) === 'Identifier' ? right.text : (kind(right) === 'PropertyAccessExpression' ? right.name.text : null);
        if (!ref || !rightName) return out;
        const info = describe(ref);
        const subject = ref.member != null ? info?.propType : info?.ownerType;
        const named = subject && !isOpaque(nonNullable(subject)) ? typeNameOf(nonNullable(subject)) : null;
        const baseOpaque = !named || named === 'Error' || named === 'Object';
        let domain;
        const st = nonNullable(subject);
        if (st?.isUnionType?.()) {
          const names = st.getTypes().map((x) => typeNameOf(x)).filter(Boolean);
          if (names.length > 1 && names.length <= MAX_DOMAIN) domain = names;
        }
        out.push(atom(baseOpaque ? rightName : named, baseOpaque ? null : ref.member, 'instanceof', [rightName], domain, negated, info?.ownerType));
        return out;
      }
      if (op === 'InKeyword') {
        const key = literalValue(n.left);
        const object = unwrap(n.right);
        if (typeof key?.value !== 'string') return out;
        const t = nonNullable(typeOf(object));
        const name = !isOpaque(t) ? typeNameOf(t) : null;
        if (name) out.push(atom(name, key.value, 'in', undefined, undefined, negated, t));
        return out;
      }
      return out;
    }
    // truthiness leaf
    if (k === 'PropertyAccessExpression' || k === 'ElementAccessExpression' || k === 'Identifier') {
      if (!negated) chainAtoms(n, out);
      const ref = valueRef(n);
      if (!ref) return out;
      const x = presenceAtom(ref, !negated);
      if (x) out.push(x);
    }
    return out;
  }

  function dedupe(atoms) {
    const seen = new Set();
    return atoms.filter((a) => { const key = discriminantKey(a); if (seen.has(key)) return false; seen.add(key); return true; });
  }

  /** Discriminants of an if / ternary / loop condition expression. */
  function analyzeCondition(expr) {
    if (!expr) return [];
    try { return dedupe(atomsOf(expr, false, [])); } catch { return []; }
  }

  /** Discriminants of a `switch` statement. */
  function analyzeSwitch(node) {
    try {
      const expr = unwrap(node.expression);
      const clauses = node.caseBlock?.clauses || [];
      if (kind(expr) === 'TrueKeyword') {
        const out = [];
        for (const c of clauses) if (kind(c) === 'CaseClause') atomsOf(c.expression, false, out);
        return dedupe(out);
      }
      const values = [];
      for (const c of clauses) {
        if (kind(c) !== 'CaseClause') continue;
        const lit = literalValue(c.expression);
        if (lit && lit.value !== undefined && !values.includes(lit.value)) values.push(lit.value);
      }
      if (kind(expr) === 'TypeOfExpression') {
        const ref = valueRef(expr.expression);
        const info = ref && describe(ref);
        return info?.typeName ? [atom(info.typeName, ref.member, 'typeof', values, undefined, false, info.ownerType)] : [];
      }
      const ref = valueRef(expr);
      if (!ref) return [];
      const x = valueAtom(ref, 'switch', values, false);
      return x ? [x] : [];
    } catch { return []; }
  }

  return { analyzeCondition, analyzeSwitch, literalValue, typeOf, nonNullable, typeNameOf, domainOf, describe, hasNullish, isBooleanDomain };
}
