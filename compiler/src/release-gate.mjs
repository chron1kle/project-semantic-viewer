// Release-gate evaluation for PSIL v0.5 bundles: enforces CI hard redlines in strict mode while surfacing structured gate status in standard mode.
import { diag } from './util.mjs';
import { isCoordinatorProtocol } from './hierarchy.mjs';

export const STRICT_BLOCKER_CODES = new Set([
  'LINK_STALE',
  'REFERENCE_MISSING',
  'EMPTY_BRANCHES_ON_LARGE_SYMBOL',
  'OUTCOME_EVIDENCE_ZERO',
  'ALL_DRAFTED_INTERFACE',
  'NARRATIVE_COVERAGE_LOW',
  'SECURITY_RISK_SCHEMA_INVALID',
  'SECURITY_RISK_EXPIRED',
  'SECURITY_RISK_IN_NON_GOALS',
  'EXTERNAL_DEPENDENCY_UNCONTRACTED',
  'INVARIANT_UNVERIFIED',
  'TERRITORY_UNCOVERED_SCRIPTS',
]);

export function resolveStrictMode(protocol, options = {}) {
  const gatePolicy = protocol?.project?.gatePolicy || {};
  const policyStrict = gatePolicy.mode !== undefined
    ? gatePolicy.mode === 'strict'
    : gatePolicy.strict;
  return Boolean(options.strict ?? policyStrict);
}

function isExemptLargeSymbol(diagnostic, exemptList = []) {
  if (!Array.isArray(exemptList) || !exemptList.length) return false;
  const candidates = [diagnostic.scope, diagnostic.symbol, diagnostic.file].filter(Boolean).map(String);
  const msg = String(diagnostic.message || '');
  for (const raw of exemptList) {
    const pat = String(raw || '').trim();
    if (!pat) continue;
    if (candidates.some((c) => c === pat || c.includes(pat))) return true;
    if (msg.includes(pat)) return true;
  }
  return false;
}

function groupDiagnostics(list) {
  const byCode = new Map();
  for (const d of list) {
    const entry = byCode.get(d.code) || { code: d.code, count: 0, sample: d.message };
    entry.count++;
    byCode.set(d.code, entry);
  }
  return [...byCode.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

export function evaluateReleaseGate({ protocol, twin, options = {} }) {
  const gatePolicy = protocol?.project?.gatePolicy || {};
  const strict = resolveStrictMode(protocol, options);
  const mode = strict ? 'strict' : 'standard';
  const coordinator = isCoordinatorProtocol(protocol);
  const diagnostics = twin.diagnostics || (twin.diagnostics = []);

  const outcomeCount = Object.keys(twin.outcomes || {}).length || (protocol?.outcomes || []).length;
  const outcomeEvidenceCoverage = twin.coverage?.outcomeEvidenceCoverage ?? 0;
  const rawMinOutcome = options.minOutcomeEvidenceCoverage ?? gatePolicy.minOutcomeEvidenceCoverage;
  const hasExplicitMinOutcome = typeof rawMinOutcome === 'number' && Number.isFinite(rawMinOutcome) && rawMinOutcome >= 0 && rawMinOutcome <= 1;

  if (rawMinOutcome !== undefined && !hasExplicitMinOutcome) {
    diagnostics.push(diag(
      'SCHEMA_INVALID',
      'error',
      `$.project.gatePolicy.minOutcomeEvidenceCoverage: expected finite number within [0, 1], got ${JSON.stringify(rawMinOutcome)}`,
      { condition: 'GATE_POLICY', scope: protocol?.project?.id || 'project', responsibility: 'protocol-author' },
    ));
  }

  if (!coordinator && outcomeCount > 0) {
    const belowThreshold = hasExplicitMinOutcome
      ? outcomeEvidenceCoverage < rawMinOutcome
      : outcomeEvidenceCoverage === 0;
    const alreadyHas = diagnostics.some((d) => d.code === 'OUTCOME_EVIDENCE_ZERO');
    if (belowThreshold && !alreadyHas) {
      diagnostics.push(diag(
        'OUTCOME_EVIDENCE_ZERO',
        strict ? 'error' : 'warning',
        hasExplicitMinOutcome
          ? `outcomeEvidenceCoverage (${outcomeEvidenceCoverage}) is below threshold ${rawMinOutcome}; run psil-tests and attach tested-layer evidence`
          : `outcomeEvidenceCoverage is 0 across ${outcomeCount} outcome(s); no tested-layer evidence has been collected`,
        {
          condition: 'RELEASE_GATE',
          scope: protocol?.project?.id || 'project',
          outcomeCount,
          outcomeEvidenceCoverage,
          ...(hasExplicitMinOutcome ? { threshold: rawMinOutcome } : {}),
          responsibility: 'protocol-author',
        },
      ));
    }
  }

  const exemptLargeSymbols = Array.isArray(gatePolicy.exemptLargeSymbols) ? gatePolicy.exemptLargeSymbols : [];
  for (const d of diagnostics) {
    if (d.code === 'EMPTY_BRANCHES_ON_LARGE_SYMBOL' && isExemptLargeSymbol(d, exemptLargeSymbols)) {
      d.exempted = true;
      d.severity = 'info';
    }
  }

  if (strict) {
    for (const d of diagnostics) {
      if (d.exempted) continue;
      if (STRICT_BLOCKER_CODES.has(d.code) && d.severity !== 'error') {
        d.originalSeverity = d.severity;
        d.severity = 'error';
        d.promotedByReleaseGate = true;
      }
    }
  }

  const errorDiagnostics = diagnostics.filter((d) => d.severity === 'error');
  const strictCandidateDiagnostics = diagnostics.filter((d) => !d.exempted && (d.severity === 'error' || STRICT_BLOCKER_CODES.has(d.code)));
  const blockers = groupDiagnostics(errorDiagnostics);
  const strictBlockers = groupDiagnostics(strictCandidateDiagnostics);

  const countCode = (code) => diagnostics.filter((d) => d.code === code && !d.exempted).length;
  const metrics = {
    outcomeEvidenceCoverage,
    linkStale: countCode('LINK_STALE'),
    referenceMissing: countCode('REFERENCE_MISSING'),
    emptyBranchesLargeSymbols: countCode('EMPTY_BRANCHES_ON_LARGE_SYMBOL'),
    allDraftedInterfaces: countCode('ALL_DRAFTED_INTERFACE'),
    branchNarrativeRatio: twin.coverage?.narrativeCoverage?.branches?.ratio ?? null,
    expiredSecurityRisks: countCode('SECURITY_RISK_EXPIRED'),
    nonGoalSecurityWarnings: countCode('SECURITY_RISK_IN_NON_GOALS'),
    uncontractedExternalDeps: countCode('EXTERNAL_DEPENDENCY_UNCONTRACTED'),
    unverifiedInvariants: countCode('INVARIANT_UNVERIFIED'),
    uncoveredScripts: countCode('TERRITORY_UNCOVERED_SCRIPTS'),
  };

  return {
    passed: errorDiagnostics.length === 0,
    strict,
    mode,
    wouldPassStrict: strictCandidateDiagnostics.length === 0,
    errorCount: errorDiagnostics.length,
    blockerCount: strict ? errorDiagnostics.length : strictCandidateDiagnostics.length,
    blockers,
    strictBlockers,
    metrics,
  };
}
