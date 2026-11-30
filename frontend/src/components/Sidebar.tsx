import { useMemo, useState } from 'react';
import type { Twin } from '../types';
import type { ViewId } from '../views';

interface Props {
  twin: Twin;
  fileName: string | null;
  onImport: (file: File) => void;
  view: ViewId;
  onViewChange: (v: ViewId) => void;
  focusFeature: string | null;
  onFeature: (id: string) => void;
  focusModule: string | null;
  onModule: (id: string) => void;
  onOpen: (id: string) => void;
}

const views: Array<{ id: ViewId; label: string; icon: string }> = [
  { id: 'features', label: '功能全景', icon: '◈' },
  { id: 'feature-chain', label: '功能链', icon: '⇢' },
  { id: 'stage', label: '阶段详情', icon: '◉' },
  { id: 'evidence', label: '实现证据', icon: '⌁' },
  { id: 'runtime', label: '运行时模块', icon: '⬡' },
];

export function Sidebar({ twin, fileName, onImport, view, onViewChange, focusFeature, onFeature, focusModule, onModule, onOpen }: Props) {
  const [query, setQuery] = useState('');
  const [moduleQuery, setModuleQuery] = useState('');
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const out: Array<{ id: string; label: string; kind: string }> = [];
    for (const f of Object.values(twin.features || {})) if (f.name.toLowerCase().includes(q) || f.id.toLowerCase().includes(q)) out.push({ id: f.id, label: f.name, kind: 'feature' });
    for (const s of Object.values(twin.scenarios || {})) if (s.name.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)) out.push({ id: s.id, label: s.name, kind: 'scenario' });
    for (const s of Object.values(twin.stages || {})) if (s.name?.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)) out.push({ id: s.id, label: s.name, kind: 'stage' });
    for (const m of Object.values(twin.runtimeModules || {})) if (m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)) out.push({ id: m.id, label: m.name, kind: 'runtime' });
    for (const o of Object.values(twin.outcomes || {})) if (o.name.toLowerCase().includes(q) || o.id.toLowerCase().includes(q)) out.push({ id: o.id, label: o.name, kind: 'outcome' });
    return out.slice(0, 12);
  }, [query, twin]);

  const modules = Object.values(twin.runtimeModules || {}).filter((m) => !moduleQuery || m.name.toLowerCase().includes(moduleQuery.toLowerCase()) || m.id.toLowerCase().includes(moduleQuery.toLowerCase()));

  return (
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">P</div><div><strong>PSIL Feature Map</strong><small>功能行为地图 · v{twin.formatVersion}</small></div></div>
      <label className="import-button">
        <span>{fileName ? '已导入: ' + fileName : '导入 Twin / Bundle JSON'}</span>
        <input type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) onImport(file); e.target.value = ''; }} />
      </label>
      <div className="import-hint">从本地文件夹选择 JSON；前端不会扫描磁盘。</div>
      <div className="search-box">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索功能 / 场景 / 阶段 / 模块" />
        {query && <div className="search-results">{results.length ? results.map((r) => <button key={r.id} onClick={() => { onOpen(r.id); setQuery(''); }}><span className={'pill ' + r.kind}>{r.kind}</span>{r.label}</button>) : <div className="empty">无匹配结果</div>}</div>}
      </div>
      <nav className="nav">{views.map((v) => <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => onViewChange(v.id)}><span className="nav-icon">{v.icon}</span>{v.label}</button>)}</nav>
      <section className="side-section">
        <h3>功能目录 <span>{Object.keys(twin.features || {}).length}</span></h3>
        <div className="card-list">
          {Object.values(twin.features || {}).map((f) => {
            const issues = twin.diagnostics.filter((d) => d.feature === f.id).length;
            return <button key={f.id} className={'side-card' + (focusFeature === f.id ? ' active' : '')} onClick={() => onFeature(f.id)}>
              <span className="side-card-title">{f.name}</span>
              <span className="side-card-meta">{f.scenarios.length} 场景 · {f.outcomes.length} Outcome</span>
              <span className={'badge ' + (issues ? 'warn' : 'ok')}>{issues ? issues + ' 告警' : '健康'}</span>
            </button>;
          })}
        </div>
      </section>
      <section className="side-section">
        <h3>运行时模块 <span>{Object.keys(twin.runtimeModules || {}).length}</span></h3>
        <input className="mini-search" value={moduleQuery} onChange={(e) => setModuleQuery(e.target.value)} placeholder="筛选模块" />
        <div className="card-list compact">
          {modules.map((m) => <button key={m.id} className={'side-card' + (focusModule === m.id ? ' active' : '')} onClick={() => onModule(m.id)}>
            <span className="side-card-title">{m.name}</span>
            <span className="side-card-meta">{m.kind || 'runtime'} · {m.callers.length} callers</span>
          </button>)}
        </div>
      </section>
    </aside>
  );
}
