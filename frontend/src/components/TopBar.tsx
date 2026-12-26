import type { NavState, Twin } from '../types';
import { viewLabel, type TwinIndex } from '../data';

interface Props {
  twin: Twin;
  index: TwinIndex;
  nav: NavState;
  note: string;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onToggleSidebar: () => void;
  sidebarCollapsed: boolean;
}

export function TopBar({ twin, index, nav, note, canBack, canForward, onBack, onForward, onToggleSidebar, sidebarCollapsed }: Props) {
  const coverage = twin.coverage || {};
  const errors = twin.diagnostics.filter((item) => item.severity === 'error').length;
  const warnings = twin.diagnostics.filter((item) => item.severity === 'warning').length;
  const pct = (value: any) => (typeof value === 'number' ? Math.round(value * 100) + '%' : '—');
  const featureName = nav.feature && twin.features?.[nav.feature] ? twin.features[nav.feature].name : null;
  const stageName = nav.stage && twin.stages?.[nav.stage] ? twin.stages[nav.stage].name : null;
  const typeName = nav.type && index.types.get(nav.type) ? index.types.get(nav.type)!.name : null;
  const symbolName = nav.symbol && index.symbols.get(nav.symbol) ? index.symbols.get(nav.symbol)!.name : null;
  const moduleName = nav.module && twin.runtimeModules?.[nav.module] ? twin.runtimeModules[nav.module].name : null;
  const extraLabel = nav.type ? typeName : nav.symbol ? symbolName : nav.module ? moduleName : null;

  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="topbar-actions">
          <button className="icon-button" onClick={onToggleSidebar} title={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}>{sidebarCollapsed ? '»' : '«'}</button>
          <button className="icon-button" onClick={onBack} disabled={!canBack} title="后退 (Alt+←)">←</button>
          <button className="icon-button" onClick={onForward} disabled={!canForward} title="前进 (Alt+→)">→</button>
        </div>
        <div className="topbar-title">
          <span className="eyebrow">{viewLabel(nav.view)}</span>
          <h1>{twin.project?.name || twin.build?.projectId}</h1>
          <span className="subtle">{twin.build?.projectId} · {twin.build?.sourceRevision || 'working-tree'} · {twin.build?.provider || 'unknown'}</span>
        </div>
      </div>
      <div className="breadcrumb">
        <span className="crumb-project">{twin.project?.name || twin.build?.projectId}</span>
        <span className="crumb-sep">/</span>
        <span className="crumb-current">{viewLabel(nav.view)}</span>
        {featureName && <><span className="crumb-sep">/</span><span className="crumb-item">{featureName}</span></>}
        {stageName && <><span className="crumb-sep">/</span><span className="crumb-item">{stageName}</span></>}
        {extraLabel && <><span className="crumb-sep">/</span><span className="crumb-item muted">{extraLabel}</span></>}
      </div>
      <div className="kpis">
        <div className="kpi"><span>功能覆盖</span><strong>{pct(coverage.featureCoverage)}</strong></div>
        <div className="kpi"><span>场景覆盖</span><strong>{pct(coverage.scenarioCoverage)}</strong></div>
        <div className="kpi"><span>阶段绑定</span><strong>{pct(coverage.stageBindingCoverage)}</strong></div>
        <div className="kpi"><span>条件覆盖</span><strong>{pct(coverage.branchCoverage)}</strong></div>
        <div className="kpi"><span>类型链接</span><strong>{pct(coverage.typeLinkCoverage)}</strong></div>
        <div className="kpi"><span>Outcome 证据</span><strong>{pct(coverage.outcomeEvidenceCoverage)}</strong></div>
        <div className="kpi"><span>诊断</span><strong className={errors ? 'bad' : warnings ? 'warn-text' : ''}>{errors} / {warnings}</strong></div>
      </div>
      <div className="view-note">{note}</div>
    </header>
  );
}
