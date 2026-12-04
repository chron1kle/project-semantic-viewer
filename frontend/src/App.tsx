import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { NavState, Twin } from './types';
import { buildIndex, navTargetFor } from './data';
import { buildGraph } from './views';
import { layoutGraph } from './layout';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { GraphCanvas } from './components/GraphCanvas';
import { Inspector } from './components/Inspector';
import { HierarchyView } from './components/HierarchyView';

interface HistoryEntry { nav: NavState; selectedId: string | null; }
const INITIAL_NAV: NavState = { view: 'features' };

export default function App() {
  const [twin, setTwin] = useState<Twin | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [urlText, setUrlText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [nav, setNav] = useState<NavState>(INITIAL_NAV);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [centerNonce, setCenterNonce] = useState(0);
  const historyRef = useRef<HistoryEntry[]>([{ nav: INITIAL_NAV, selectedId: null }]);
  const historyIndexRef = useRef(0);
  const [historyIndex, setHistoryIndex] = useState(0);
  const navRef = useRef(nav);
  navRef.current = nav;
  const initialUrlLoaded = useRef(false);

  const index = useMemo(() => (twin ? buildIndex(twin) : null), [twin]);

  const firstFeature = useCallback(() => (twin ? Object.keys(twin.features || {})[0] || null : null), [twin]);
  const firstStage = useCallback((preferDecisions = false) => {
    if (!twin) return null;
    const stages = Object.values(twin.stages || {});
    const preferred = preferDecisions ? stages.find((stage) => (stage.implementation?.decisionCount || 0) > 0) : null;
    return (preferred || stages.find((stage) => stage.binding?.symbol) || stages[0])?.id || null;
  }, [twin]);
  const firstModule = useCallback(() => (twin ? Object.keys(twin.runtimeModules || {})[0] || null : null), [twin]);

  const normalizeNav = useCallback((next: NavState): NavState => {
    const value = { ...next };
    if (!twin) return value;
    if (value.view === 'feature-chain') {
      if (!value.feature || !twin.features?.[value.feature]) value.feature = firstFeature();
      value.stage = null;
    }
    if (value.view === 'stage') {
      if (!value.stage || !twin.stages?.[value.stage]) value.stage = firstStage(false);
      const stage = value.stage ? twin.stages?.[value.stage] : null;
      value.feature = stage?.feature || value.feature || null;
      value.symbol = stage?.binding?.symbol || value.symbol || null;
    }
    if (value.view === 'flow') {
      if (!value.stage || !twin.stages?.[value.stage]) value.stage = firstStage(true);
      const stage = value.stage ? twin.stages?.[value.stage] : null;
      if (!value.symbol) value.symbol = stage?.binding?.symbol || null;
      value.feature = stage?.feature || value.feature || null;
    }
    if (value.view === 'runtime') {
      if (!value.module || !twin.runtimeModules?.[value.module]) value.module = firstModule();
    }
    if (value.view === 'evidence' && (!value.feature || !twin.features?.[value.feature])) value.feature = firstFeature();
    return value;
  }, [twin, firstFeature, firstStage, firstModule]);

  const autoSelect = useCallback((next: NavState): string | null => {
    if (next.view === 'hierarchy') return null;
    if (next.view === 'feature-chain') return next.feature || null;
    if (next.view === 'stage') return next.stage || null;
    if (next.view === 'flow') return next.symbol || next.stage || null;
    if (next.view === 'types') return next.type || null;
    if (next.view === 'runtime') return next.module || null;
    if (next.view === 'evidence') return next.feature || null;
    return next.feature || null;
  }, []);

  const commit = useCallback((nextNav: NavState, selectId: string | null = null) => {
    const last = historyRef.current[historyIndexRef.current];
    if (last && JSON.stringify(last.nav) === JSON.stringify(nextNav) && last.selectedId === selectId) {
      setNav(nextNav);
      setSelectedId(selectId);
      return;
    }
    const trimmed = historyRef.current.slice(0, historyIndexRef.current + 1);
    trimmed.push({ nav: nextNav, selectedId: selectId });
    historyRef.current = trimmed.slice(-60);
    historyIndexRef.current = historyRef.current.length - 1;
    setHistoryIndex(historyIndexRef.current);
    setNav(nextNav);
    setSelectedId(selectId);
  }, []);

  const navigate = useCallback((patch: Partial<NavState>, selectId?: string | null) => {
    const merged = { ...navRef.current, ...patch };
    if ((patch.stage || patch.view === 'flow') && !('symbol' in patch)) merged.symbol = null;
    const next = normalizeNav(merged);
    const selected = selectId !== undefined ? selectId : autoSelect(next);
    commit(next, selected);
  }, [normalizeNav, autoSelect, commit]);

  const goBack = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    setHistoryIndex(historyIndexRef.current);
    const entry = historyRef.current[historyIndexRef.current];
    setNav(entry.nav);
    setSelectedId(entry.selectedId);
  }, []);

  const goForward = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1;
    setHistoryIndex(historyIndexRef.current);
    const entry = historyRef.current[historyIndexRef.current];
    setNav(entry.nav);
    setSelectedId(entry.selectedId);
  }, []);

  const openEntity = useCallback((id: string) => {
    if (!twin || !index) return;
    const target = navTargetFor(twin, index, id);
    if (target && target.view) commit(normalizeNav({ ...navRef.current, ...target } as NavState), id);
    else setSelectedId(id);
  }, [twin, index, normalizeNav, commit]);

  const resetWorkspace = useCallback(() => {
    const entry: HistoryEntry = { nav: INITIAL_NAV, selectedId: null };
    historyRef.current = [entry];
    historyIndexRef.current = 0;
    setHistoryIndex(0);
    setNav(INITIAL_NAV);
    setSelectedId(null);
    setCenterNonce(0);
  }, []);

  const acceptTwin = useCallback((data: Twin, name: string) => {
    setTwin(data);
    setFileName(name);
    setError(null);
    setLoading(false);
    resetWorkspace();
  }, [resetWorkspace]);

  const parseAndLoad = useCallback((raw: string, name: string) => {
    const parsed = JSON.parse(raw);
    const data: Twin = parsed.kind === 'ProjectBundle' && parsed.twin ? parsed.twin : parsed;
    if (data.format !== 'psil-feature-twin') throw new Error('不是有效的 psil-feature-twin JSON');
    acceptTwin(data, name);
  }, [acceptTwin]);

  const importFile = useCallback(async (file: File) => {
    setError(null);
    setLoading(true);
    try {
      const text = await file.text();
      await new Promise((resolve) => setTimeout(resolve, 30));
      parseAndLoad(text, file.name);
    } catch (reason) {
      setLoading(false);
      setError(String(reason));
    }
  }, [parseAndLoad]);

  const importUrl = useCallback(async (url: string) => {
    if (!url.trim()) return;
    setError(null);
    setLoading(true);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.text();
      parseAndLoad(raw, url.split('/').pop() || url);
    } catch (reason) {
      setLoading(false);
      setError(String(reason));
    }
  }, [parseAndLoad]);

  useEffect(() => {
    if (initialUrlLoaded.current) return;
    initialUrlLoaded.current = true;
    const params = new URLSearchParams(window.location.search);
    const twinUrl = params.get('twin');
    if (twinUrl) importUrl(twinUrl);
  }, [importUrl]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (selectedId) setSelectedId(null);
        else if (historyIndexRef.current > 0) goBack();
      }
      if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); goBack(); }
      if (event.altKey && event.key === 'ArrowRight') { event.preventDefault(); goForward(); }
      if (event.key === '/' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) {
        const input = document.getElementById('global-search') as HTMLInputElement | null;
        if (input) { event.preventDefault(); input.focus(); }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, goBack, goForward]);

  const graph = useMemo(() => {
    if (!twin || !index) return { data: { nodes: [], edges: [], note: '' }, layout: layoutGraph([], []) };
    const data = buildGraph(twin, index, nav.view, nav);
    return { data, layout: layoutGraph(data.nodes, data.edges) };
  }, [twin, index, nav]);

  const fitToken = [twin?.build?.generatedAt || '', nav.view, nav.feature || '', nav.stage || '', nav.module || '', nav.type || '', nav.symbol || ''].join('|');

  const onDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) await importFile(file);
  };

  if (!twin) {
    return (
      <div className={'landing' + (dragging ? ' dragging' : '')} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
        <div className="landing-card">
          <div className="brand landing-brand"><div className="brand-mark">P</div><div><strong>PSIL Feature Map</strong><small>功能行为地图 · 从功能下钻到方法分支与对象类型</small></div></div>
          {loading && <div className="loading-row"><div className="spinner" /><span>正在解析 Twin…</span></div>}
          {error && <div className="error-box"><strong>导入失败</strong><code>{error}</code><span>请选择 PSIL 编译器生成的 Twin 或 ProjectBundle JSON。</span></div>}
          {!loading && (
            <>
              <label className="primary import-large">选择 Twin / Bundle JSON<input type="file" accept=".json,application/json" onChange={(event) => { const file = event.target.files?.[0]; if (file) importFile(file); event.target.value = ''; }} /></label>
              <div className="landing-hint">或把文件拖到这里</div>
              <div className="paste-area">
                <textarea value={pasteText} onChange={(event) => setPasteText(event.target.value)} placeholder="粘贴 Twin / Bundle JSON 内容" />
                <button onClick={() => { setLoading(true); setTimeout(() => { try { parseAndLoad(pasteText, '粘贴内容'); } catch (reason) { setLoading(false); setError(String(reason)); } }, 20); }}>从粘贴内容导入</button>
              </div>
              <div className="url-area">
                <input value={urlText} onChange={(event) => setUrlText(event.target.value)} placeholder="或输入 JSON URL（支持 ?twin= 分享链接）" onKeyDown={(event) => { if (event.key === 'Enter') importUrl(urlText); }} />
                <button onClick={() => importUrl(urlText)}>从 URL 导入</button>
              </div>
              <div className="landing-points">
                <span>功能 → 场景 → 阶段</span><span>方法内条件 / 分支 / 出口</span><span>对象类型与使用点</span><span>运行时模块条件调用</span>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={'app' + (sidebarCollapsed ? ' sidebar-collapsed' : '') + (dragging ? ' dragging' : '')}
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {!sidebarCollapsed && index && (
        <Sidebar
          twin={twin}
          index={index}
          fileName={fileName}
          nav={nav}
          onImport={importFile}
          onViewChange={(view) => navigate({ view })}
          onFeature={(id) => navigate({ view: 'feature-chain', feature: id, stage: null }, id)}
          onModule={(id) => navigate({ view: 'runtime', module: id }, id)}
          onType={(id) => navigate({ view: 'types', type: id }, id)}
          onOpen={openEntity}
        />
      )}
      <main className="main">
        <TopBar
          twin={twin}
          index={index!}
          nav={nav}
          note={graph.data.note}
          canBack={historyIndex > 0}
          canForward={historyIndex < historyRef.current.length - 1}
          onBack={goBack}
          onForward={goForward}
          onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
          sidebarCollapsed={sidebarCollapsed}
        />
        {error && <div className="error-banner"><strong>导入失败：</strong>{error}<button onClick={() => setError(null)}>关闭</button></div>}
        {nav.view === 'hierarchy'
          ? <HierarchyView twin={twin} />
          : (
            <GraphCanvas
              key={twin.build?.generatedAt || fileName || 'twin'}
              layout={graph.layout}
              selectedId={selectedId}
              fitToken={fitToken}
              centerId={selectedId}
              centerNonce={centerNonce}
              onSelect={setSelectedId}
              onOpen={openEntity}
            />
          )}
      </main>
      {index && <Inspector twin={twin} index={index} selectedId={selectedId} onOpen={openEntity} onView={(view, patch) => navigate({ view, ...(patch || {}) })} />}
      {dragging && <div className="drop-overlay"><div>松开以导入 Twin / Bundle JSON</div></div>}
      {loading && <div className="loading-overlay"><div className="spinner" /><span>正在解析…</span></div>}
    </div>
  );
}
