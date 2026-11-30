import { useMemo, useState } from 'react';
import type { Twin } from './types';
import { buildGraph, type ViewId } from './views';
import { layoutGraph, type PositionedNode } from './layout';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { GraphCanvas } from './components/GraphCanvas';
import { Inspector } from './components/Inspector';

export default function App() {
  const [twin, setTwin] = useState<Twin | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<ViewId>('features');
  const [focusFeature, setFocusFeature] = useState<string | null>(null);
  const [focusStage, setFocusStage] = useState<string | null>(null);
  const [focusModule, setFocusModule] = useState<string | null>(null);
  const [selected, setSelected] = useState<PositionedNode | null>(null);

  const importFile = async (file: File) => {
    setError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data: Twin = parsed.kind === 'ProjectBundle' && parsed.twin ? parsed.twin : parsed;
      if (data.format !== 'psil-feature-twin') throw new Error('不是有效的 psil-feature-twin JSON');
      setTwin(data);
      setFileName(file.name);
      setSelected(null);
      setFocusFeature(null);
      setFocusStage(null);
      setFocusModule(null);
      setView('features');
    } catch (e) {
      setError(String(e));
      setTwin(null);
      setFileName(null);
    }
  };

  const graph = useMemo(() => {
    if (!twin) return { nodes: [], edges: [], note: '', width: 980, height: 620 };
    const data = buildGraph(twin, view, { feature: focusFeature || undefined, stage: focusStage || undefined, module: focusModule || undefined });
    return layoutGraph(data.nodes, data.edges);
  }, [twin, view, focusFeature, focusStage, focusModule]);
  const note = useMemo(() => twin ? buildGraph(twin, view, { feature: focusFeature || undefined, stage: focusStage || undefined, module: focusModule || undefined }).note : '', [twin, view, focusFeature, focusStage, focusModule]);

  const openFeature = (id: string) => { setFocusFeature(id); setView('feature-chain'); setSelected(null); };
  const openModule = (id: string) => { setFocusModule(id); setView('runtime'); setSelected(null); };

  const handleSelect = (node: PositionedNode) => {
    setSelected(node);
    const id = node.id;
    if (twin?.features?.[id]) { setFocusFeature(id); setView('feature-chain'); return; }
    if (twin?.scenarios?.[id]) { setFocusFeature(twin.scenarios[id].feature); setView('feature-chain'); return; }
    if (twin?.stages?.[id]) { setFocusStage(id); setView('stage'); return; }
    if (twin?.runtimeModules?.[id]) { setFocusModule(id); setView('runtime'); return; }
  };

  const handleNavigate = (id: string, target: ViewId) => {
    if (twin?.features?.[id]) { setFocusFeature(id); setView(target); }
    else if (twin?.scenarios?.[id]) { setFocusFeature(twin.scenarios[id].feature); setView(target); }
    else if (twin?.stages?.[id]) { setFocusStage(id); setView(target); }
    else if (twin?.runtimeModules?.[id]) { setFocusModule(id); setView(target); }
    else { setSelected({ id, label: id.split(':').pop() || id, kind: 'entity', layer: 0, x: 0, y: 0 }); setView(target); }
  };

  if (error) return <div className="loading error"><h1>导入失败</h1><code>{error}</code><p>请选择由 PSIL 编译器生成的 Twin 或 ProjectBundle JSON 文件。</p><label className="import-button"><span>重新选择文件</span><input type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) importFile(file); }} /></label></div>;
  const importText = () => {
    try {
      const parsed = JSON.parse(pasteText);
      const data: Twin = parsed.kind === 'ProjectBundle' && parsed.twin ? parsed.twin : parsed;
      if (data.format !== 'psil-feature-twin') throw new Error('不是有效的 psil-feature-twin JSON');
      setTwin(data); setFileName('粘贴内容'); setSelected(null); setFocusFeature(null); setFocusStage(null); setFocusModule(null); setView('features'); setError(null);
    } catch (e) { setError(String(e)); }
  };
  if (!twin) return <div className="loading"><div className="spinner" /><span>请选择本地 Twin JSON 文件以开始</span><label className="import-button"><span>选择文件</span><input type="file" accept=".json,application/json" onChange={(e) => { const file = e.target.files?.[0]; if (file) importFile(file); }} /></label><div className="paste-area"><textarea value={pasteText} onChange={(e) => setPasteText(e.target.value)} placeholder="或粘贴 Twin / Bundle JSON 内容" /><button onClick={importText}>从粘贴内容导入</button></div></div>;

  return (
    <div className="app">
      <Sidebar
        twin={twin} fileName={fileName} onImport={importFile} view={view}
        onViewChange={setView}
        focusFeature={focusFeature} onFeature={openFeature}
        focusModule={focusModule} onModule={openModule}
        onOpen={(id) => handleNavigate(id, view)}
      />
      <main className="main">
        <TopBar twin={twin} view={view} note={note} />
        <GraphCanvas layout={graph} selectedId={selected?.id || null} onSelect={handleSelect} />
      </main>
      <Inspector twin={twin} selected={selected} onNavigate={handleNavigate} />
    </div>
  );
}
