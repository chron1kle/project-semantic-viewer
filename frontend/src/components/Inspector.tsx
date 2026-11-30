import type { PositionedNode } from '../layout';
import type { Twin } from '../types';
import type { ViewId } from '../views';

interface Props {
  twin: Twin;
  selected: PositionedNode | null;
  onNavigate: (id: string, view: ViewId) => void;
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="inspector-card"><h3>{title}</h3>{children}</section>;
}
function KV({ rows }: { rows: Array<[string, React.ReactNode]> }) {
  return <div className="kv">{rows.map(([k, v], i) => <div key={i}><span>{k}</span><span>{v ?? '—'}</span></div>)}</div>;
}
function Chips({ items, onClick }: { items: string[]; onClick?: (id: string) => void }) {
  if (!items?.length) return <span className="subtle">无</span>;
  return <div className="chips">{items.map((id) => <button key={id} onClick={() => onClick?.(id)}>{id.split(':').pop()}</button>)}</div>;
}

export function Inspector({ twin, selected, onNavigate }: Props) {
  if (!selected) {
    return <div className="inspector"><div className="inspector-empty"><h2>点击画布中的节点</h2><p>功能、场景、阶段、运行时模块与证据都可以继续下钻。</p></div></div>;
  }
  const id = selected.id;
  const f = twin.features?.[id];
  const s = twin.scenarios?.[id];
  const st = twin.stages?.[id];
  const o = twin.outcomes?.[id];
  const m = twin.runtimeModules?.[id];
  const contract = twin.contracts?.[id];
  const resource = twin.resources?.[id];
  const effect = twin.effects?.[id];
  const actor = twin.actors?.[id];
  const channel = twin.channels?.[id];
  const evidence = (twin.evidence || []).find((e) => e.id === id);
  const binding = (twin.bindings || []).find((b) => b.symbol === id || b.symbolName === id);
  const relatedDiagnostics = (twin.diagnostics || []).filter((d) => d.feature === id || d.scenario === id || d.stage === id || d.outcome === id || d.scope === id);

  return (
    <div className="inspector">
      <div className="inspector-head">
        <span className={'pill ' + selected.kind}>{selected.kind}</span>
        <h2>{selected.label}</h2>
        <code>{id}</code>
      </div>

      {f && <Card title="功能全貌">
        <KV rows={[['面向', f.actors.map((a) => twin.actors?.[a]?.name || a).join('、')], ['入口', f.channels.map((c) => twin.channels?.[c]?.name || c).join('、')], ['输入契约', typeof f.input === 'string' ? f.input : f.input?.contract || '—'], ['说明', f.description || '—']]} />
        <h4>场景</h4><Chips items={f.scenarios} onClick={(x) => onNavigate(x, 'feature-chain')} />
        <h4>外部结果</h4><Chips items={f.outcomes} onClick={(x) => onNavigate(x, 'features')} />
        <button className="primary" onClick={() => onNavigate(f.id, 'feature-chain')}>打开功能链 →</button>
      </Card>}

      {s && <Card title="场景与 Stage Chain">
        <KV rows={[['触发', JSON.stringify(s.trigger)], ['上下文', JSON.stringify(s.context)], ['输入', s.input], ['最终 Outcome', s.outcome]]} />
        <h4>阶段链</h4><Chips items={(s.stages || []).map((x) => x.id)} onClick={(x) => onNavigate(x, 'stage')} />
        <PathPanel twin={twin} scenarioId={s.id} />
      </Card>}

      {st && <Card title="阶段详情">
        <KV rows={[
          ['业务步骤', st.name], ['顺序', st.after ? 'after ' + st.after.split(':').pop() : '首阶段'],
          ['绑定', st.binding?.symbolName || '未绑定'], ['保证', st.binding?.guarantee || '—'],
          ['折叠来源', st.folding?.source || '—'], ['切片命中', st.folding?.sliceHit ? '是' : '否'],
          ['状态转换', st.stateTransition ? st.stateTransition.from + ' → ' + st.stateTransition.to : '—'],
          ['输入', (st.inputs || []).join(', ')], ['输出', (st.outputs || []).join(', ')],
          ['读取', (st.reads || []).join(', ')], ['写入', (st.writes || []).join(', ')],
          ['副作用', (st.effects || []).join(', ')], ['说明', st.binding?.explain || '—'],
        ]} />
        <h4>失败映射</h4>
        {st.failures?.length ? st.failures.map((x: any, i: number) => <div key={i} className="failure-row"><code>{x.condition}</code> → <span>{x.mapsTo?.split(':').pop()}</span>{x.compensation ? <em>补偿 {x.compensation.split(':').pop()}</em> : null}</div>) : <span className="subtle">无</span>}
        <h4>证据</h4>
        {st.evidence?.length ? st.evidence.map((e: any) => <div key={e.id} className="evidence-row"><span className="pill">{e.kind}</span><code>{e.guarantee || '—'}</code></div>) : <span className="subtle">无</span>}
        {st.binding?.symbol && <button className="primary" onClick={() => onNavigate(st.binding.symbol, 'evidence')}>查看实现证据 →</button>}
      </Card>}

      {m && <Card title="运行时模块契约">
        <KV rows={[['类型', m.kind || 'runtime'], ['保证', m.guarantee], ['符号', m.symbolIds.join(', ')], ['说明', m.explain || '—'], ['关联功能', m.features.join('、')]]} />
        <h4>触发条件</h4>{m.conditions.length ? m.conditions.map((x, i) => <div key={i} className="list-row">· {x}</div>) : <span className="subtle">无</span>}
        <h4>调用者（谁在什么情况下调用）</h4>
        {m.callers.slice(0, 12).map((x, i) => <div key={i} className="list-row"><code>{x.caller?.split('#').pop()}</code><span>{x.file}:{x.line}</span><span className="pill">{x.guarantee}</span></div>)}
        <h4>输入来源 / 格式标准</h4>
        {m.inputSources.slice(0, 12).map((x, i) => <div key={i} className="list-row"><code>{x.source || x.contract || '—'}</code><span>{x.kind || 'declared'}</span></div>)}
        <h4>输出去向 / 消费者</h4>
        {m.outputConsumers.slice(0, 12).map((x, i) => <div key={i} className="list-row"><code>{x.consumer || x.destination || '—'}</code><span>{x.kind || 'declared'}</span></div>)}
        <h4>状态联动</h4>
        {m.stateLinks.slice(0, 12).map((x, i) => <div key={i} className="list-row"><code>{x.resource?.split(':').pop()}</code><span>{x.mode}</span></div>)}
        <h4>内部调用</h4>
        {m.callees.slice(0, 10).map((x, i) => <div key={i} className="list-row"><code>{String(x.callee).split('.').pop()}</code><span>{x.targetSymbol?.split('#').pop() || 'name-resolved'}</span></div>)}
      </Card>}

      {o && <Card title="外部可观察结果">
        <KV rows={[['类型', o.kind], ['输出', JSON.stringify(o.externalOutput)], ['到达场景', (o.reachingScenarios || []).join(', ')], ['出口证据', (o.exits || []).length]]} />
      </Card>}

      {(contract || resource || effect || actor || channel) && <Card title="声明实体">
        <KV rows={Object.entries(contract || resource || effect || actor || channel || {}).filter(([k]) => k !== 'id').map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]) as Array<[string, React.ReactNode]>} />
      </Card>}

      {evidence && <Card title="证据"><KV rows={[['类型', evidence.kind], ['等级', evidence.level], ['保证', evidence.guarantee], ['Stage', evidence.stage], ['事实', (evidence.factIds || []).slice(0, 8).join(', ')]]} /></Card>}
      {binding && !st && <Card title="实现绑定"><KV rows={[['Stage', binding.stage], ['符号', binding.symbol || '—'], ['文件', binding.file || '—'], ['保证', binding.guarantee || '—']]} /></Card>}

      <Card title={'相关诊断 (' + relatedDiagnostics.length + ')'}>
        {relatedDiagnostics.length ? relatedDiagnostics.slice(0, 30).map((d, i) => <div key={i} className={'diag ' + d.severity}><strong>{d.code}</strong><div>{d.message}</div>{d.layer && <small>layer: {d.layer}</small>}</div>) : <span className="subtle">无诊断</span>}
      </Card>
    </div>
  );
}

function PathPanel({ twin, scenarioId }: { twin: Twin; scenarioId: string }) {
  const p = twin.paths?.[scenarioId];
  if (!p) return null;
  const layers = ['declared', 'staticAnnotated', 'staticSliced', 'tested', 'runtime'];
  return <Card title="五层路径对照">
    <div className="path-status" data-status={p.comparison?.status}>{p.comparison?.status || 'unknown'}</div>
    {layers.map((key) => {
      const cmp = p.comparison?.layers?.[key];
      const arr = (p as any)[key] || [];
      return <div key={key} className="path-row"><span>{key}</span><strong>{arr.length}</strong><small>{cmp ? '缺 ' + cmp.missing.length + ' · 多 ' + cmp.extra.length + ' · 乱序 ' + cmp.orderChanged.length : ''}</small></div>;
    })}
  </Card>;
}
