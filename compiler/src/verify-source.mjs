// --verify-source: compare declared interface links, branches, and type states against real TS/JS source.
// Pure with respect to `protocol` and `twin`: returns `{ diagnostics, summary, upgrades }`.
import fs from 'node:fs';
import path from 'node:path';
import {
  openSession, isTsAvailableFor, isScriptLink, locationOf, signatureHashOf, locateSymbol,
} from './ast-session.mjs';
import { createConditionAnalyzer, normalizeCondition } from './condition-analysis.mjs';
import { extractUnitBehavior, indexProtocolContracts } from './draft.mjs';
import { normalizeInterfaceStages } from './skeleton.mjs';
import { diag } from './util.mjs';

const valueKey = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

function matchesCondition(declaredCond, observedCond) {
  const a = normalizeCondition(declaredCond);
  const b = normalizeCondition(observedCond);
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
}

export function verifySource({ protocol, twin, base }) {
  const startMs = Date.now();
  const interfaces = protocol.interfaces || [];
  if (!isTsAvailableFor(base)) {
    return {
      diagnostics: [],
      upgrades: [],
      summary: { checked: false, reason: 'typescript-runtime-unavailable', base, durationMs: Date.now() - startMs },
    };
  }

  const scriptFiles = [];
  let skippedNonScript = 0;
  let hasAnyScriptLink = false;
  for (const inf of interfaces) {
    for (const l of inf.links || []) {
      if (!isScriptLink(inf, l)) { skippedNonScript++; continue; }
      hasAnyScriptLink = true;
      if (l.file) scriptFiles.push(l.file);
    }
  }
  if (!hasAnyScriptLink) {
    return {
      diagnostics: [],
      upgrades: [],
      summary: { checked: false, reason: 'no-script-links', base, skippedNonScript, durationMs: Date.now() - startMs },
    };
  }

  const existingFiles = [...new Set(scriptFiles)].filter((f) => fs.existsSync(path.join(base, f)));
  const session = existingFiles.length ? openSession({ base, protocol, files: existingFiles, mode: 'linked' }) : { ok: false, reason: 'no-script-files' };
  if (!session.ok && existingFiles.length) {
    return {
      diagnostics: [],
      upgrades: [],
      summary: { checked: false, reason: session.reason, base, skippedNonScript, durationMs: Date.now() - startMs },
    };
  }

  const contracts = indexProtocolContracts(protocol);
  const diagnostics = [];
  const upgrades = [];
  let linkOk = 0;
  let linkStale = 0;
  let linkBroken = 0;
  let branchesDeclared = 0;
  let branchesMatched = 0;
  let undeclaredSignificant = 0;
  let typeStateIssues = 0;
  let classLevelLinks = 0;
  let emptyBranchesLargeSymbols = 0;

  try {
    const ast = session.ok ? session.ast : null;
    const checker = session.ok ? session.checker : null;
    const analyzer = session.ok ? createConditionAnalyzer({ ast, checker, flags: session.tsFlags }) : null;

    for (const inf of interfaces) {
      let infOkLinks = 0;
      let infIssues = 0;
      const analyzable = [];
      const seenUnitKeys = new Set();

      for (const l of inf.links || []) {
        if (!isScriptLink(inf, l)) continue;
        const sf = session.ok ? session.sourceFile(l.file) : null;
        if (!sf) {
          linkBroken++;
          infIssues++;
          diagnostics.push(diag('LINK_BROKEN', 'warning', `${inf.id} link ${l.file}#${l.symbol} file missing on disk`, {
            condition: 'VERIFY_SOURCE', scope: inf.id, file: l.file, responsibility: 'protocol-author',
          }));
          continue;
        }
        const unit = locateSymbol(ast, sf, l.symbol);
        if (!unit) {
          linkBroken++;
          infIssues++;
          diagnostics.push(diag('LINK_BROKEN', 'error', `${inf.id} symbol ${l.symbol} not found in ${l.file}`, {
            condition: 'VERIFY_SOURCE', scope: inf.id, file: l.file, responsibility: 'protocol-author',
          }));
          continue;
        }
        const loc = locationOf(unit.declNode, sf);
        if (unit.kind === 'class') {
          const nonTrivialMethods = (unit.subUnits || []).filter((sub) => {
            if (sub.name === 'constructor') return false;
            const sloc = locationOf(sub.declNode, sf);
            return (sloc.endLine - sloc.line + 1) >= 3 || (sub.fnNode?.body?.statements?.length || 0) >= 2;
          });
          if (nonTrivialMethods.length >= 2) {
            classLevelLinks++;
            infIssues++;
            diagnostics.push(diag(
              'CLASS_LEVEL_LINK',
              'warning',
              `${inf.id} links directly to class ${unit.qualified} with ${nonTrivialMethods.length} non-trivial methods (${nonTrivialMethods.map((m) => m.qualified).join(', ')}); split into ${unit.qualified}.<method> interfaces`,
              {
                condition: 'VERIFY_SOURCE',
                scope: inf.id,
                file: l.file,
                line: loc.line,
                methods: nonTrivialMethods.map((m) => m.qualified),
                responsibility: 'protocol-author',
              },
            ));
          }
        }
        if (unit.fnNode || unit.subUnits?.length) {
          const uKey = `${l.file}#${unit.qualified}`;
          if (!seenUnitKeys.has(uKey)) {
            seenUnitKeys.add(uKey);
            analyzable.push({ unit, sf, loc, file: l.file });
          }
        }
        const hash = signatureHashOf(unit.declNode, sf);
        const lineDrift = l.line != null && (loc.line !== l.line || (l.endLine != null && loc.endLine !== l.endLine));
        const hashDrift = l.signatureHash != null && hash !== l.signatureHash;
        if (lineDrift || hashDrift) {
          linkStale++;
          infIssues++;
          const detail = [
            lineDrift ? `line ${l.line}${l.endLine ? '-' + l.endLine : ''} -> ${loc.line}-${loc.endLine}` : null,
            hashDrift ? `signatureHash ${l.signatureHash} -> ${hash}` : null,
          ].filter(Boolean).join('; ');
          diagnostics.push(diag('LINK_STALE', 'warning', `${inf.id} link ${l.file}#${l.symbol} stale (${detail})`, {
            condition: 'VERIFY_SOURCE', scope: inf.id, file: l.file, line: loc.line, responsibility: 'protocol-author',
          }));
        } else {
          linkOk++;
          infOkLinks++;
        }
      }

      const declared = inf.branches || [];
      branchesDeclared += declared.length;
      if (!analyzable.length) {
        if (declared.length) {
          for (const b of declared) {
            infIssues++;
            diagnostics.push(diag('BRANCH_DECLARED_ONLY', 'warning', `${inf.id} branch "${b.condition}" could not be checked against source`, {
              condition: 'VERIFY_SOURCE', scope: inf.id,
            }));
          }
        }
        continue;
      }

      const allDecisions = [];
      const keptWithOrigin = [];
      let maxLoc = 0;
      let largestItem = analyzable[0];
      for (const item of analyzable) {
        const itemLoc = item.loc.endLine - item.loc.line + 1;
        if (itemLoc > maxLoc) {
          maxLoc = itemLoc;
          largestItem = item;
        }
        const uRes = extractUnitBehavior(item.unit, item.sf, { ast, checker, analyzer, contracts, budget: 200 });
        for (const d of uRes.allDecisions) allDecisions.push(d);
        for (const d of uRes.kept) keptWithOrigin.push({ decision: d, unit: item.unit, sf: item.sf });
      }
      const res = { allDecisions, kept: keptWithOrigin.map((x) => x.decision) };

      if (declared.length === 0 && (res.kept.length >= 3 || (maxLoc >= 50 && res.kept.length >= 1))) {
        emptyBranchesLargeSymbols++;
        infIssues++;
        diagnostics.push(diag(
          'EMPTY_BRANCHES_ON_LARGE_SYMBOL',
          'warning',
          `${inf.id} (${largestItem.unit.qualified}) declares 0 branches while source spans ${maxLoc} LOC with ${res.kept.length} significant branch(es)`,
          {
            condition: 'VERIFY_SOURCE',
            scope: inf.id,
            file: session.relOf(largestItem.sf.fileName),
            line: largestItem.loc.line,
            loc: maxLoc,
            significantBranches: res.kept.length,
            responsibility: 'protocol-author',
          },
        ));
      }

      const primary = analyzable[0];
      for (const b of declared) {
        const hit = res.allDecisions.find((d) => matchesCondition(b.condition, d.condition));
        if (hit) branchesMatched++;
        else {
          infIssues++;
          diagnostics.push(diag('BRANCH_DECLARED_ONLY', 'warning', `${inf.id} declared branch "${b.condition}" not found in ${analyzable.map((a) => a.unit.qualified).join(', ')}`, {
            condition: 'VERIFY_SOURCE', scope: inf.id, file: session.relOf(primary.sf.fileName),
          }));
        }
      }

      for (const { decision: obs, unit: obsUnit, sf: obsSf } of keptWithOrigin) {
        const hit = declared.find((b) => matchesCondition(b.condition, obs.condition));
        if (!hit) {
          undeclaredSignificant++;
          infIssues++;
          diagnostics.push(diag('BRANCH_UNDECLARED', 'info', `${inf.id} (${obsUnit.qualified}) implements unannotated significant branch "${obs.condition}" at line ${obs.line}`, {
            condition: 'VERIFY_SOURCE', scope: inf.id, file: session.relOf(obsSf.fileName), line: obs.line,
          }));
        }
      }

      const declaredDiscValues = new Map(); // contractId:member -> Set(valueKey)
      for (const b of declared) {
        for (const d of b.discriminants || []) {
          const c = contracts.resolve(d.type);
          if (!c || !d.member) continue;
          const k = `${c.id}:${d.member}`;
          if (!declaredDiscValues.has(k)) declaredDiscValues.set(k, new Set());
          for (const v of d.values || []) declaredDiscValues.get(k).add(valueKey(v));
        }
        for (const arm of b.arms || []) {
          if (!arm.values?.length) continue;
          for (const d of b.discriminants || []) {
            const c = contracts.resolve(d.type);
            if (!c || !d.member) continue;
            const k = `${c.id}:${d.member}`;
            if (!declaredDiscValues.has(k)) declaredDiscValues.set(k, new Set());
            for (const v of arm.values) declaredDiscValues.get(k).add(valueKey(v));
          }
        }
      }

      for (const obs of res.kept) {
        for (const d of obs.discriminants || []) {
          const c = contracts.resolve(d.type);
          if (!c || !d.member) continue;
          const obsValues = [...new Set([...(d.values || []), ...(obs.arms || []).flatMap((a) => a.values || [])])];
          if (!obsValues.length) continue;
          const declaredState = c.states?.[d.member];
          const domain = Array.isArray(declaredState) ? declaredState : declaredState?.domain;
          if (!domain) {
            typeStateIssues++;
            diagnostics.push(diag('TYPE_STATE_UNDECLARED', 'info', `${inf.id} discriminates ${c.id}.${d.member} (${obsValues.join(', ')}), which has no states declared on the contract`, {
              condition: 'VERIFY_SOURCE', scope: inf.id, line: obs.line,
            }));
            continue;
          }
          const missingInDomain = obsValues.filter((v) => !domain.some((x) => valueKey(x) === valueKey(v)));
          if (missingInDomain.length) {
            typeStateIssues++;
            diagnostics.push(diag('TYPE_STATE_UNDECLARED', 'warning', `${inf.id} tests ${c.id}.${d.member} against ${missingInDomain.join(', ')} which is not declared in contract states`, {
              condition: 'VERIFY_SOURCE', scope: inf.id, line: obs.line,
            }));
          } else if (declared.length) {
            const seen = declaredDiscValues.get(`${c.id}:${d.member}`) || new Set();
            const unannotated = obsValues.filter((v) => !seen.has(valueKey(v)));
            if (unannotated.length) {
              typeStateIssues++;
              diagnostics.push(diag('TYPE_STATE_UNDECLARED', 'warning', `${inf.id} handles ${c.id}.${d.member}=${unannotated.join(', ')} in source without declaring it in branches`, {
                condition: 'VERIFY_SOURCE', scope: inf.id, line: obs.line,
              }));
            }
          }
        }
      }

      if (infOkLinks > 0 && infIssues === 0) {
        upgrades.push({ interface: inf.id, stages: normalizeInterfaceStages(inf) });
      }
    }
  } finally {
    if (session.ok) session.close();
  }

  return {
    diagnostics,
    upgrades,
    summary: {
      checked: true,
      base,
      interfaces: interfaces.length,
      skippedNonScript,
      linkOk,
      linkStale,
      linkBroken,
      classLevelLinks,
      emptyBranchesLargeSymbols,
      branchesDeclared,
      branchesMatched,
      undeclaredSignificant,
      typeStateIssues,
      verifiedInterfaces: upgrades.length,
      durationMs: Date.now() - startMs,
    },
  };
}
