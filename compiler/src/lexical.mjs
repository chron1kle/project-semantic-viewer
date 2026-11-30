import fs from 'node:fs';
import path from 'node:path';
import { sha } from './util.mjs';

function matchingBrace(source, open) {
  let depth = 0;
  let quote = null;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

export function lexicalSymbols(source, file) {
  const out = [];
  const re = /(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+|class\s+|const\s+|let\s+|var\s+)?([A-Za-z_$][\w$]*)\s*(?:\([^)]*\)\s*\{|=>\s*\{|\{\s*)/g;
  let m;
  while ((m = re.exec(source))) {
    const open = source.indexOf('{', m.index);
    if (open < 0 || open > m.index + 300) continue;
    const end = matchingBrace(source, open);
    if (end < 0) continue;
    const line = source.slice(0, m.index).split('\n').length;
    const before = source.slice(Math.max(0, m.index - 1200), m.index);
    const comments = [...before.matchAll(/\/\*\*[\s\S]*?\*\//g)];
    const lastComment = comments.at(-1);
    const jsDocStart = lastComment
      ? source.slice(0, Math.max(0, m.index - 1200) + lastComment.index).split('\n').length
      : null;
    out.push({
      id: `ts:${file}#${m[1]}`,
      name: m[1],
      kind: 'function',
      file,
      line,
      endLine: source.slice(0, end).split('\n').length,
      jsDocStart,
      signatureHash: sha(m[0]),
      lexical: true,
    });
  }
  return out;
}

export function lexicalCalls(source, file, symbolId) {
  const out = [];
  const re = /(?:await\s+)?\bnew\s+([A-Za-z_$][\w$]*)|(?:await\s+)?\b([A-Za-z_$][\w$]*(?:\?\.[\w$]+|\.[\w$]+)*)\s*\(/g;
  let m;
  let seq = 0;
  while ((m = re.exec(source))) {
    const callee = m[2] || m[1];
    if (['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'await', 'new'].includes(callee)) continue;
    const line = source.slice(0, m.index).split('\n').length;
    out.push({
      id: `fact:lexical:${file}:${line}:${seq++}`,
      subject: symbolId,
      predicate: 'calls',
      object: callee,
      file,
      targetSymbol: null,
      certainty: 'observed',
      location: { file, line },
      source: 'regex',
    });
  }
  return out;
}

export function lexicalFacts(base, files) {
  const symbols = [];
  const calls = [];
  for (const file of files) {
    const source = fs.readFileSync(path.join(base, file), 'utf8');
    const found = lexicalSymbols(source, file);
    symbols.push(...found);
    for (const s of found) {
      const lines = source.split('\n');
      const start = lines.slice(0, s.line - 1).join('\n').length + (s.line > 1 ? 1 : 0);
      const end = lines.slice(0, s.endLine).join('\n').length;
      calls.push(...lexicalCalls(source.slice(start, end), file, s.id));
    }
  }
  return { symbols, calls, imports: [], facts: [], projectFiles: files.length, parseFailures: [], extractor: 'regex@0.5' };
}
