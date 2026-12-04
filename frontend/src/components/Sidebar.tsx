import { useMemo, useState } from 'react';
import type { NavState, Twin, ViewId } from '../types';
import { kindLabel, shortId, viewLabel, type TwinIndex } from '../data';

interface Props {
  twin: Twin;
  index: TwinIndex;
  fileName: string | null;
  nav: NavState;
  onImport: (file: File) => void;
  onViewChange: (view: ViewId) => void;
  onFeature: (id: string) => void;
  onModule: (id: string) => void;
  onType: (id: string) => void;
  onOpen: (id: string) => void;
}

const views: Array<{ id: ViewId; icon: string }> = [
  { id: 'features', icon: '◈' },
  { id: 'feature-chain', icon: '⇢' },
  { id: 'stage', icon: '◉' },
  { id: 'flow', icon: '⌁' },
  { id: 'types', icon: '▤' },
  { id: 'evidence', icon: '⛏' },
  { id: 'runtime', icon: '⬡' },
  { id: 'hierarchy', icon: '⌘' },
];

interface SearchHit { id: string; label: string; kind: string; sub?: string; }

export function Sidebar({ twin, index, fileName, nav, onImport, onViewChange, onFeature, onModule, onType, onOpen }: Props) {
  const [query, setQuery] = useState('');
  const [moduleQuery, setModuleQuery] = useState('');
  const [typeQuery, setTypeQuery] = useState('');

  const features = useMemo(() => Object.values(twin.features || {}).map((feature) => ({
    ...feature,
    issues: (index.diagnosticsByFeature.get(feature.id) || []).length,
    decisions: (feature.scenarios || []).reduce((sum, scenarioId) => {
      const stages = twin.scenarios?.[scenarioId]?.stages || [];
      return sum + stages.reduce((inner, stage) => inner + (twin.stages?.[stage.id]?.implementation?.decisionCount || 0), 0);
    }, 0),
  })), [twin, index]);

  const modules = useMemo(() => Object.values(twin.runtimeModules || {}).filter((module) =>
    !moduleQuery || module.name.toLowerCase().includes(moduleQuery.toLowerCase()) || module.id.toLowerCase().includes(moduleQuery.toLowerCase()),
  ), [twin, moduleQuery]);

  const types = useMemo(() => [...index.types.values()]
    .filter((type) => !typeQuery || type.name.toLowerCase().includes(typeQuery.toLowerCase()) || (type.doc || '').toLowerCase().includes(typeQuery.toLowerCase()))
    .sort((a, b) => (b.usedBy?.length || 0) - (a.usedBy?.length || 0) || a.name.localeCompare(b.name))
    .slice(0, 18), [index, typeQuery]);

  const results = useMemo<SearchHit[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const hits: SearchHit[] = [];
    const push = (id: string, label: string, kind: string, sub?: string) => {
      if (String(label).toLowerCase().includes(needle) || String(id).toLowerCase().includes(needle)) hits.push({ id, label, kind, sub });
    };
    for (const feature of Object.values(twin.features || {})) push(feature.id, feature.name, 'feature', `${feature.scenarios.length} 场景`);
    for (const scenario of Object.values(twin.scenarios || {})) push(scenario.id, scenario.name, 'scenario', twin.features?.[scenario.feature]?.name);
    for (const stage of Object.values(twin.stages || {})) push(stage.id, stage.name, 'stage', stage.binding?.symbolName || undefined);
    for (const outcome of Object.values(twin.outcomes || {})) push(outcome.id, outcome.name, 'outcome', outcome.kind);
    for (const module of Object.values(twin.runtimeModules || {})) push(module.id, module.name, 'module', module.kind);
    for (const type of index.types.values()) push(type.id, type.name, 'type', type.file);
    for (const symbol of index.symbols.values()) {
      if (symbol.kind === 'function' || symbol.kind === 'method' || symbol.kind === 'class') push(symbol.id, symbol.name, 'symbol', `${symbol.file}:${symbol.line}`);
    }
    for (const decision of index.decisions.values()) push(decision.id, decision.condition || decision.kind, 'decision', decision.file ? `${decision.file}:${decision.line}` : undefined);
    const seen = new Set<string>();
    return hits.filter((hit) => {
      const key = hit.kind + '|' + hit.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 24);
  }, [query, twin, index]);

  return (
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">P</div><div><strong>PSIL Feature Map</strong><small>功能行为地图 · v{twin.formatVersion}</small></div></div>
      <label className="import-button">
        <span>{fileName ? '已导入: ' + fileName : '导入 Twin / Bundle JSON'}</span>
        <input type="file" accept=".json,application/json" onChange={(event) => { const file = event.target.files?.[0]; if (file) onImport(file); event.target.value = ''; }} />
      </label>
      <div className="import-hint">可拖拽文件到页面 · 前端不扫描磁盘</div>
      <div className="search-box">
        <input id="global-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索功能 / 阶段 / 分支 / 类型 / 符号" />
        {query && (
          <div className="search-results">
            {results.length ? results.map((result) => (
              <button key={result.kind + result.id} onClick={() => { onOpen(result.id); setQuery(''); }}>
                <span className={'pill ' + result.kind}>{kindLabel(result.kind)}</span>
                <span className="search-label">{result.label}</span>
                {result.sub && <small>{result.sub}</small>}
              </button>
            )) : <div className="empty">无匹配结果</div>}
          </div>
        )}
      </div>
      <nav className="nav">
        {views.map((view) => (
          <button key={view.id} className={nav.view === view.id ? 'active' : ''} onClick={() => onViewChange(view.id)}>
            <span className="nav-icon">{view.icon}</span>{viewLabel(view.id)}
          </button>
        ))}
      </nav>
      <section className="side-section">
        <h3>功能目录 <span>{features.length}</span></h3>
        <div className="card-list">
          {features.map((feature) => (
            <button key={feature.id} className={'side-card' + (nav.feature === feature.id ? ' active' : '')} onClick={() => onFeature(feature.id)}>
              <span className="side-card-title">{feature.name}</span>
              <span className="side-card-meta">{feature.scenarios.length} 场景 · {feature.outcomes.length} 结果{feature.decisions ? ` · ${feature.decisions} 条件` : ''}</span>
              <span className={'badge ' + (feature.issues ? 'warn' : 'ok')}>{feature.issues ? feature.issues + ' 告警' : '健康'}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="side-section">
        <h3>类型模型 <span>{index.types.size}</span></h3>
        <input className="mini-search" value={typeQuery} onChange={(event) => setTypeQuery(event.target.value)} placeholder="筛选类型 / 用途" />
        <div className="card-list compact">
          {types.map((type) => (
            <button key={type.id} className={'side-card' + (nav.type === type.id ? ' active' : '')} onClick={() => onType(type.id)}>
              <span className="side-card-title">{type.name}</span>
              <span className="side-card-meta">{type.kind} · {type.members?.length || 0} 成员 · {type.usedBy?.length || 0} 使用</span>
            </button>
          ))}
          {!types.length && <span className="subtle">没有匹配类型</span>}
        </div>
      </section>
      <section className="side-section">
        <h3>运行时模块 <span>{Object.keys(twin.runtimeModules || {}).length}</span></h3>
        <input className="mini-search" value={moduleQuery} onChange={(event) => setModuleQuery(event.target.value)} placeholder="筛选模块" />
        <div className="card-list compact">
          {modules.map((module) => (
            <button key={module.id} className={'side-card' + (nav.module === module.id ? ' active' : '')} onClick={() => onModule(module.id)}>
              <span className="side-card-title">{module.name}</span>
              <span className="side-card-meta">{module.kind || 'runtime'} · {module.callers?.length || 0} callers{module.decisionCount ? ` · ${module.decisionCount} 条件` : ''}</span>
            </button>
          ))}
        </div>
      </section>
      <div className="side-foot">source: {twin.build?.sourceRevision || 'working-tree'} · {shortId(twin.build?.provider || '')}</div>
    </aside>
  );
}
