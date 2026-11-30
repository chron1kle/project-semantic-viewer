import type { Twin } from '../types';
import type { ViewId } from '../views';

interface Props { twin: Twin; view: ViewId; note: string; }

export function TopBar({ twin, view, note }: Props) {
  const cov = twin.coverage || {};
  const errors = twin.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = twin.diagnostics.filter((d) => d.severity === 'warning').length;
  const pct = (v: any) => typeof v === 'number' ? Math.round(v * 100) + '%' : '—';
  return (
    <header className="topbar">
      <div className="topbar-title">
        <span className="eyebrow">当前视图 · {view}</span>
        <h1>{twin.project?.name || twin.build?.projectId}</h1>
        <span className="subtle">{twin.build?.projectId} · {twin.build?.sourceRevision} · {twin.build?.provider}</span>
      </div>
      <div className="kpis">
        <div className="kpi"><span>功能覆盖</span><strong>{pct(cov.featureCoverage)}</strong></div>
        <div className="kpi"><span>场景覆盖</span><strong>{pct(cov.scenarioCoverage)}</strong></div>
        <div className="kpi"><span>阶段绑定</span><strong>{pct(cov.stageBindingCoverage)}</strong></div>
        <div className="kpi"><span>Outcome 证据</span><strong>{pct(cov.outcomeEvidenceCoverage)}</strong></div>
        <div className="kpi"><span>语义压缩</span><strong>{cov.semanticCompressionRate ?? '—'}×</strong></div>
        <div className="kpi"><span>诊断</span><strong className={errors ? 'bad' : warnings ? 'warn-text' : ''}>{errors} / {warnings}</strong></div>
      </div>
      <div className="view-note">{note}</div>
    </header>
  );
}
