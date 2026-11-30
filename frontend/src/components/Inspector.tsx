import { useState, type ReactNode } from 'react';
import type { NavState, Twin, ViewId } from '../types';
import {
  entityLabel, featureStages, kindLabel, resolveEntityKind, shortId, stageDecisionList, stageTypeList, type TwinIndex,
} from '../data';

interface Props {
  twin: Twin;
  index: TwinIndex;
  selectedId: string | null;
  onOpen: (id: string) => void;
  onView: (view: ViewId, patch?: Partial<NavState>) => void;
}

interface Ctx {
  twin: Twin;
  index: TwinIndex;
  onOpen: (id: string) => void;
  onView: (view: ViewId, patch?: Partial<NavState>) => void;
}

function Card({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="inspector-card">
      <div className="card-head"><h3>{title}</h3>{actions}</div>
      {children}
    </section>
  );
}
function KV({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <div className="kv">{rows.map(([key, value], index) => <div key={index}><span>{key}</span><span>{value ?? '—'}</span></div>)}</div>;
}
function Chip({ id, ctx, label, kind }: { id: string; ctx: Ctx; label?: string; kind?: string }) {
  return <button className={'chip ' + (kind || '')} onClick={() => ctx.onOpen(id)} title={id}>{label || shortId(id)}</button>;
}
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="copy-button"
      title="复制 ID"
      onClick={() => {
        navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }).catch(() => {});
      }}
    >{copied ? '已复制' : '复制'}</button>
  );
}
function statusPill(value?: string | null) {
  if (!value) return <span className="pill">—</span>;
  const clean = String(value);
  const tone = /resolved|aligned|verified|observed|passed/.test(clean) ? 'ok' : /missing|broken|diverged|failed|error/.test(clean) ? 'bad' : 'warn';
  return <span className={'pill ' + tone}>{clean}</span>;
}
const text = (value: any, max = 160) => {
  if (value === null || value === undefined) return '—';
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return raw.length > max ? raw.slice(0, max - 1) + '…' : raw;
};

export function Inspector({ twin, index, selectedId, onOpen, onView }: Props) {
  if (!selectedId) {
    return (
      <div className="inspector">
        <div className="inspector-empty">
          <h2>点击画布中的节点</h2>
          <p>功能、场景、阶段、条件、类型、符号与运行时模块都可以继续下钻。</p>
          <div className="empty-tips">
            <div><kbd>单击</kbd> 查看详情</div>
            <div><kbd>双击</kbd> 进入下一层</div>
            <div><kbd>Esc</kbd> 返回上一处</div>
            <div><kbd>/</kbd> 聚焦搜索</div>
          </div>
        </div>
      </div>
    );
  }

  const id = selectedId;
  const ctx: Ctx = { twin, index, onOpen, onView };
  let stage = twin.stages?.[id] || null;
  let stageScoped: string | null = null;
  let decision = index.decisions.get(id) || null;
  let selectedArm: string | null = null;
  const armAt = id.indexOf('#arm:');
  const exitAt = id.indexOf('#exit:');
  if (!decision && armAt >= 0) {
    decision = index.decisions.get(id.slice(0, armAt)) || null;
    selectedArm = id.slice(armAt + 5, exitAt >= 0 ? exitAt : undefined).split('#')[0];
  }
  let type = index.types.get(id) || null;
  let selectedMember: string | null = null;
  const memberAt = id.indexOf('#member:');
  if (!type && memberAt >= 0) {
    type = index.types.get(id.slice(0, memberAt)) || null;
    selectedMember = id.slice(memberAt + 8);
  }
  let symbol = index.symbols.get(id) || null;
  if (!symbol && decision) symbol = index.symbols.get(decision.symbol) || null;
  if (!stage && !decision && !type && !symbol) {
    const hashAt = id.indexOf('#');
    if (hashAt > 0) {
      const base = id.slice(0, hashAt);
      if (twin.stages?.[base]) {
        stage = twin.stages[base];
        stageScoped = id.slice(hashAt + 1);
      }
    }
  }
  const feature = twin.features?.[id] || (stage?.feature ? twin.features?.[stage.feature] : null);
  const scenario = twin.scenarios?.[id] || (stage?.scenario ? twin.scenarios?.[stage.scenario] : null);
  const outcome = twin.outcomes?.[id] || null;
  const module = twin.runtimeModules?.[id] || null;
  const contract = twin.contracts?.[id] || null;
  const resource = twin.resources?.[id] || null;
  const effect = twin.effects?.[id] || null;
  const actor = twin.actors?.[id] || null;
  const channel = twin.channels?.[id] || null;
  const evidence = (twin.evidence || []).find((item) => item.id === id) || null;
  const kind = decision ? 'decision' : stage ? 'stage' : type ? 'type' : symbol ? 'symbol' : feature ? 'feature' : scenario ? 'scenario' : outcome ? 'outcome' : module ? 'module' : resolveEntityKind(twin, index, id);
  const relatedIds = new Set([id, stage?.id, stage?.scenario, stage?.feature, scenario?.id, scenario?.feature, feature?.id, decision?.symbol, symbol?.id].filter(Boolean) as string[]);
  const relatedDiagnostics = (twin.diagnostics || []).filter((item) => relatedIds.has(item.feature || '') || relatedIds.has(item.scenario || '') || relatedIds.has(item.stage || '') || relatedIds.has(item.outcome || '') || relatedIds.has(item.scope || ''));
  const displayLabel = decision && selectedArm
    ? `${entityLabel(twin, index, decision.id)} · ${selectedArm}`
    : type && selectedMember
      ? `${type.name}.${selectedMember}`
      : stageScoped && stage
        ? `${stage.name} · ${stageScoped.replace(/^branch:/, '若 ').replace(/^fail:/, '失败 ')}`
        : entityLabel(twin, index, id);

  return (
    <div className="inspector">
      <div className="inspector-head">
        <span className={'pill ' + kind}>{kindLabel(kind)}</span>
        <h2>{displayLabel}</h2>
        <div className="inspector-id"><code>{id}</code><CopyButton text={id} /></div>
      </div>

      {decision && <DecisionCard decision={decision} selectedArm={selectedArm} symbol={symbol} ctx={ctx} />}
      {!decision && stage && <StageCard stage={stage} stageScoped={stageScoped} ctx={ctx} />}
      {!decision && !stage && type && <TypeCard type={type} selectedMember={selectedMember} ctx={ctx} />}
      {!decision && !stage && !type && symbol && <SymbolCard symbol={symbol} ctx={ctx} />}
      {feature && !stage && !decision && !type && !symbol && <FeatureCard feature={feature} ctx={ctx} />}
      {scenario && !stage && !decision && !type && !symbol && <ScenarioCard scenario={scenario} ctx={ctx} />}
      {outcome && !feature && !scenario && !stage && !decision && !type && !symbol && <OutcomeCard outcome={outcome} ctx={ctx} />}
      {module && <ModuleCard module={module} ctx={ctx} />}
      {evidence && <Card title="证据"><KV rows={[['类型', evidence.kind], ['等级', evidence.level || '—'], ['保证', evidence.guarantee || '—'], ['Stage', evidence.stage || '—'], ['实现单元', evidence.implementationUnit ? <Chip id={evidence.implementationUnit} ctx={ctx} /> : '—'], ['事实', (evidence.factIds || []).slice(0, 8).join(', ') || '—']]} /></Card>}
      {(contract || resource || effect || actor || channel) && <EntityCard entity={contract || resource || effect || actor || channel} ctx={ctx} />}
      {!decision && !stage && !type && !symbol && !feature && !scenario && !outcome && !module && !evidence && !contract && !resource && !effect && !actor && !channel && (
        <Card title="未识别的节点"><p className="subtle">该节点可能是分支 / 失败的局部标识；从所属阶段或条件进入查看完整上下文。</p></Card>
      )}
      <DiagnosticsCard diagnostics={relatedDiagnostics} />
    </div>
  );
}

function FeatureCard({ feature, ctx }: { feature: any; ctx: Ctx }) {
  const stages = featureStages(ctx.twin, feature.id);
  const decisions = stages.reduce((sum, stage) => sum + (stage.implementation?.decisionCount || 0), 0);
  const types = new Set(stages.flatMap((stage) => (stage.implementation?.typeRefs || []).map((ref: any) => ref.resolvedId).filter(Boolean)));
  return (
    <Card title="功能全貌" actions={<button className="card-action" onClick={() => ctx.onView('feature-chain', { feature: feature.id })}>打开功能链 →</button>}>
      <KV rows={[
        ['面向', (feature.actors || []).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.actors?.[id]?.name || shortId(id)} />)],
        ['入口', (feature.channels || []).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.channels?.[id]?.name || shortId(id)} />)],
        ['输入契约', typeof feature.input === 'string' ? <Chip id={feature.input} ctx={ctx} /> : feature.input?.contract || '—'],
        ['说明', feature.description || '—'],
        ['规模', `${feature.scenarios.length} 场景 · ${stages.length} 阶段 · ${decisions} 条件 · ${types.size} 类型`],
      ]} />
      <h4>场景</h4>
      <div className="rows">
        {(feature.scenarios || []).map((scenarioId: string) => {
          const scenario = ctx.twin.scenarios?.[scenarioId];
          const pathStatus = ctx.twin.paths?.[scenarioId]?.comparison?.status;
          return (
            <button key={scenarioId} className="row-button" onClick={() => ctx.onOpen(scenarioId)}>
              <span>{scenario?.name || shortId(scenarioId)}</span>
              <small>{scenario?.stages?.length || 0} 阶段</small>
              {statusPill(pathStatus)}
            </button>
          );
        })}
      </div>
      <h4>外部结果</h4>
      <div className="chips">{(feature.outcomes || []).map((outcomeId: string) => <Chip key={outcomeId} id={outcomeId} ctx={ctx} label={ctx.twin.outcomes?.[outcomeId]?.name || shortId(outcomeId)} kind="outcome" />)}</div>
    </Card>
  );
}

function ScenarioCard({ scenario, ctx }: { scenario: any; ctx: Ctx }) {
  const path = ctx.twin.paths?.[scenario.id];
  return (
    <>
      <Card title="场景与阶段链" actions={statusPill(path?.comparison?.status)}>
        <KV rows={[
          ['功能', <Chip id={scenario.feature} ctx={ctx} label={ctx.twin.features?.[scenario.feature]?.name} kind="feature" />],
          ['触发', text(scenario.trigger)],
          ['上下文', text(scenario.context)],
          ['输入', scenario.input],
          ['最终结果', <Chip id={scenario.outcome} ctx={ctx} label={ctx.twin.outcomes?.[scenario.outcome]?.name} kind="outcome" />],
        ]} />
        <h4>阶段链</h4>
        <div className="rows">
          {(scenario.stages || []).map((stage: any, i: number) => {
            const compiled = ctx.twin.stages?.[stage.id];
            return (
              <button key={stage.id} className="row-button" onClick={() => ctx.onOpen(stage.id)}>
                <span className="row-index">{i + 1}</span>
                <span>{stage.name}</span>
                <small>{compiled?.implementation?.decisionCount || 0} 条件</small>
                {statusPill(compiled?.binding?.status)}
              </button>
            );
          })}
        </div>
      </Card>
      <PathPanel scenarioId={scenario.id} ctx={ctx} />
    </>
  );
}

function StageCard({ stage, stageScoped, ctx }: { stage: any; stageScoped: string | null; ctx: Ctx }) {
  const decisions = stageDecisionList(ctx.twin, ctx.index, stage);
  const types = stageTypeList(ctx.twin, ctx.index, stage);
  const implementation = stage.implementation;
  const declared = stage.branchAlignment?.length ? stage.branchAlignment : stage.branches || [];
  return (
    <>
      <Card title="阶段详情" actions={
        <div className="card-actions">
          {stage.binding?.symbol && <button className="card-action" onClick={() => ctx.onView('flow', { stage: stage.id, symbol: stage.binding.symbol, feature: stage.feature })}>打开实现流 →</button>}
          {stage.scenario && <button className="card-action" onClick={() => ctx.onOpen(stage.scenario)}>场景</button>}
        </div>
      }>
        {stageScoped && <div className="scoped-note">正在查看阶段内的局部节点：<code>{stageScoped}</code></div>}
        <KV rows={[
          ['场景', stage.scenario ? <Chip id={stage.scenario} ctx={ctx} label={ctx.twin.scenarios?.[stage.scenario]?.name} /> : '—'],
          ['顺序', stage.after ? 'after ' + shortId(stage.after) : '首阶段'],
          ['绑定符号', stage.binding?.symbol ? <Chip id={stage.binding.symbol} ctx={ctx} label={stage.binding.symbolName || shortId(stage.binding.symbol)} kind="symbol" /> : '未绑定'],
          ['保证', statusPill(stage.binding?.guarantee || stage.binding?.status)],
          ['折叠来源', stage.folding?.source || '—'],
          ['状态转换', stage.stateTransition ? `${shortId(stage.stateTransition.entity)} ${stage.stateTransition.from} → ${stage.stateTransition.to}` : '—'],
          ['输入', (stage.inputs || []).join(', ') || '—'],
          ['输出', (stage.outputs || []).join(', ') || '—'],
          ['读取', (stage.reads || []).join(', ') || '—'],
          ['写入', (stage.writes || []).join(', ') || '—'],
          ['副作用', (stage.effects || []).join(', ') || '—'],
          ['前置条件', (stage.preconditions || []).join('；') || '—'],
          ['后置条件', (stage.postconditions || []).join('；') || '—'],
        ]} />
        {implementation && (
          <>
            <h4>实现摘要</h4>
            <KV rows={[
              ['签名', <code>{implementation.signature || implementation.symbolName}</code>],
              ['说明', implementation.doc || stage.binding?.explain || '—'],
              ['位置', `${implementation.file || stage.binding?.file || '—'}:${implementation.line || stage.binding?.line || '—'}`],
              ['规模', `${implementation.decisionCount || 0} 条件 · ${implementation.branchCount || 0} 分支 · ${implementation.callCount || 0} 调用 · ${implementation.typeCount || 0} 类型`],
            ]} />
            <div className="inline-actions">
              <button onClick={() => ctx.onView('flow', { stage: stage.id, symbol: implementation.symbol, feature: stage.feature })}>查看方法内部 →</button>
              <button onClick={() => ctx.onOpen(implementation.symbol)}>符号详情</button>
            </div>
          </>
        )}
      </Card>

      {!!declared.length && (
        <Card title="声明分支">
          {declared.map((branch: any) => (
            <div key={branch.condition} className="branch-row">
              <code>{branch.condition}</code>
              {branch.mapsTo ? <> → <Chip id={branch.mapsTo} ctx={ctx} /></> : null}
              {branch.observed ? <span className="pill ok">已观察</span> : <span className="pill warn">仅声明</span>}
            </div>
          ))}
        </Card>
      )}

      {!!decisions.length && (
        <Card title={'方法内条件 (' + decisions.length + ')'} actions={<span className="subtle">静态观察</span>}>
          {decisions.slice(0, 14).map((decision) => (
            <button key={decision.id} className="row-button decision-row" onClick={() => ctx.onOpen(decision.id)}>
              <span className="decision-mark">◇</span>
              <span>{decision.condition || decision.kind}</span>
              <small>{(decision.arms || []).map((arm) => arm.arm).join(' / ')}</small>
            </button>
          ))}
          {decisions.length > 14 && <div className="subtle">还有 {decisions.length - 14} 个条件，进入实现流查看。</div>}
        </Card>
      )}

      {!!types.length && (
        <Card title="涉及的对象类型">
          <div className="chips">{types.map((type) => <Chip key={type.id} id={type.id} ctx={ctx} label={type.name} kind="type" />)}</div>
          <div className="type-docs">
            {types.slice(0, 6).map((type) => <div key={type.id} className="type-doc"><code>{type.name}</code><span>{type.doc || '无类型说明'}</span></div>)}
          </div>
        </Card>
      )}

      <Card title="失败映射">
        {stage.failures?.length ? stage.failures.map((failure: any, index: number) => (
          <div key={index} className="failure-row">
            <code>{failure.condition}</code>
            <span>→</span>
            {failure.mapsTo ? <Chip id={failure.mapsTo} ctx={ctx} /> : <span>—</span>}
            {failure.compensation ? <em>补偿 <Chip id={failure.compensation} ctx={ctx} /></em> : null}
          </div>
        )) : <span className="subtle">无</span>}
      </Card>

      <Card title="证据">
        {stage.evidence?.length ? stage.evidence.map((item: any) => (
          <div key={item.id} className="evidence-row">
            <span className="pill">{item.kind}</span>
            <code>{item.guarantee || '—'}</code>
            {item.factIds?.length ? <small>{item.factIds.length} facts</small> : null}
          </div>
        )) : <span className="subtle">无</span>}
      </Card>
    </>
  );
}

function SymbolCard({ symbol, ctx }: { symbol: any; ctx: Ctx }) {
  const stageIds = ctx.index.stageIdsBySymbol.get(symbol.id) || [];
  const stages = stageIds.map((id) => ctx.twin.stages?.[id]).filter(Boolean);
  const decisions = ctx.index.decisionsBySymbol.get(symbol.id) || [];
  const outgoing = (ctx.index.callsBySubject.get(symbol.id) || []).slice(0, 24);
  const incomingMap = new Map<string, any>();
  for (const call of [...(ctx.index.callsByTarget.get(symbol.id) || []), ...(ctx.index.callsByTarget.get('name:' + symbol.name) || [])]) incomingMap.set(call.id, call);
  const incoming = [...incomingMap.values()].slice(0, 12);
  const types = (symbol.typeRefs || []).map((ref: any) => ref.resolvedId ? ctx.index.types.get(ref.resolvedId) : null).filter(Boolean);
  return (
    <>
      <Card title="符号" actions={<button className="card-action" onClick={() => ctx.onView('flow', { symbol: symbol.id, stage: stageIds[0] || null })}>打开实现流 →</button>}>
        <KV rows={[
          ['类型', symbol.kind], ['位置', `${symbol.file}:${symbol.line}`],
          ['签名', <code>{symbol.signature || '—'}</code>], ['导出', symbol.exported ? '是' : '否'],
          ['异步', symbol.async ? '是' : '否'], ['说明', symbol.doc || '—'],
        ]} />
        <h4>所属阶段</h4>
        <div className="chips">{stages.map((stage) => <Chip key={stage!.id} id={stage!.id} ctx={ctx} label={stage!.name} kind="stage" />)}{!stages.length && <span className="subtle">未被 Stage 绑定</span>}</div>
        <h4>参数</h4>
        {symbol.params?.length ? (
          <div className="member-table">
            {symbol.params.map((param: any, index: number) => (
              <div key={index} className="member-row"><code>{param.name}{param.optional ? '?' : ''}</code><span>{param.type || 'any'}</span></div>
            ))}
          </div>
        ) : <span className="subtle">无参数</span>}
        {symbol.returnType && <KV rows={[['返回类型', <code>{symbol.returnType}</code>]]} />}
      </Card>

      {!!types.length && <Card title="使用的对象类型"><div className="chips">{types.map((type: any) => <Chip key={type.id} id={type.id} ctx={ctx} label={type.name} kind="type" />)}</div></Card>}

      {!!decisions.length && (
        <Card title={'方法内条件 (' + decisions.length + ')'}>
          {decisions.slice(0, 20).map((decision) => (
            <button key={decision.id} className="row-button decision-row" onClick={() => ctx.onOpen(decision.id)}>
              <span className="decision-mark">◇</span>
              <span>{decision.condition || decision.kind}</span>
              <small>{(decision.arms || []).length} 分支</small>
            </button>
          ))}
        </Card>
      )}

      <Card title={'发出的调用 (' + outgoing.length + ')'}>
        {outgoing.length ? outgoing.map((call) => (
          <div key={call.id} className="call-row">
            <span>{call.object}</span>
            {call.conditionPath ? <span className="pill warn" title={call.conditionPath}>{text(call.conditionPath, 34)}</span> : <span className="pill">无条件</span>}
            {call.targetSymbol ? <Chip id={call.targetSymbol} ctx={ctx} label={shortId(call.targetSymbol)} kind="symbol" /> : <small>未解析</small>}
          </div>
        )) : <span className="subtle">无</span>}
      </Card>

      <Card title={'被调用 (' + incoming.length + ')'}>
        {incoming.length ? incoming.map((call) => (
          <div key={call.id} className="call-row">
            <Chip id={call.subject} ctx={ctx} label={shortId(call.subject)} kind="symbol" />
            <span>{call.object}</span>
            {call.conditionPath ? <small>{text(call.conditionPath, 40)}</small> : null}
          </div>
        )) : <span className="subtle">无</span>}
      </Card>

      {!!symbol.exits?.length && <Card title="顶层出口">{symbol.exits.map((exit: any, index: number) => <div key={index} className="exit-row"><span className="pill">{exit.kind}</span><code>{text(exit.text, 100)}</code></div>)}</Card>}
    </>
  );
}

function DecisionCard({ decision, selectedArm, symbol, ctx }: { decision: any; selectedArm: string | null; symbol: any; ctx: Ctx }) {
  return (
    <Card title="条件与分支" actions={<button className="card-action" onClick={() => ctx.onView('flow', { symbol: decision.symbol, stage: ctx.index.stageIdsBySymbol.get(decision.symbol)?.[0] || null })}>打开实现流 →</button>}>
      <KV rows={[
        ['符号', <Chip id={decision.symbol} ctx={ctx} label={symbol?.name || shortId(decision.symbol)} kind="symbol" />],
        ['类型', decision.kind], ['条件', <code>{decision.condition || '—'}</code>],
        ['位置', `${decision.file || '—'}:${decision.line}`],
        ['嵌套', decision.parent ? <Chip id={decision.parent} ctx={ctx} label={'上层条件'} kind="decision" /> : '顶层'],
        ['保证', statusPill(decision.guarantee)],
      ]} />
      <h4>分支去向</h4>
      {(decision.arms || []).map((arm: any) => (
        <div key={arm.arm} className={'arm-block' + (selectedArm === arm.arm ? ' active' : '')}>
          <div className="arm-head"><span className="pill warn">{arm.arm}</span><small>line {arm.line}{arm.endLine && arm.endLine !== arm.line ? `–${arm.endLine}` : ''}</small></div>
          {arm.calls?.length ? arm.calls.map((call: any, index: number) => (
            <div key={index} className="call-row">
              <span>调用</span><code>{call.callee}</code>
              {call.targetSymbol ? <Chip id={call.targetSymbol} ctx={ctx} label={shortId(call.targetSymbol)} kind="symbol" /> : <small>未解析</small>}
            </div>
          )) : <div className="subtle">该分支无调用</div>}
          {arm.exits?.length ? arm.exits.map((exit: any, index: number) => (
            <div key={index} className="exit-row"><span className="pill">{exit.kind}</span><code>{text(exit.text, 140)}</code>{exit.errorType ? <small>{exit.errorType}</small> : null}</div>
          )) : null}
        </div>
      ))}
    </Card>
  );
}

function TypeCard({ type, selectedMember, ctx }: { type: any; selectedMember: string | null; ctx: Ctx }) {
  const extendsTypes = [...(type.extends || []), ...(type.implements || [])];
  return (
    <Card title="类型定义" actions={<button className="card-action" onClick={() => ctx.onView('types', { type: type.id })}>打开类型模型 →</button>}>
      <KV rows={[
        ['类型', type.kind], ['位置', `${type.file}:${type.line}`],
        ['导出', type.exported ? '是' : '否'], ['用途', type.doc || '（无 JSDoc 说明）'],
        ['类型表达式', <code>{type.typeText || '—'}</code>],
        ['继承 / 实现', extendsTypes.length ? extendsTypes.map((base: string) => {
          const resolved = ctx.index.typesByName.get(base.split('<')[0].trim())?.[0];
          return resolved ? <Chip key={base} id={resolved.id} ctx={ctx} label={base} kind="type" /> : <code key={base}>{base}</code>;
        }) : '—'],
      ]} />
      <h4>成员 ({type.members?.length || 0})</h4>
      {type.members?.length ? (
        <div className="member-table">
          {type.members.map((member: any) => (
            <div key={member.name} className={'member-row' + (selectedMember === member.name ? ' active' : '')}>
              <code>{member.name}{member.optional ? '?' : ''}</code>
              <span>{member.type || member.kind}</span>
              <small>{[member.readonly ? 'readonly' : null, member.kind, member.doc].filter(Boolean).join(' · ')}</small>
            </div>
          ))}
        </div>
      ) : <span className="subtle">无成员（type alias 或函数类型）</span>}
      <h4>使用点 ({type.usedBy?.length || 0})</h4>
      {type.usedBy?.length ? type.usedBy.map((usage: any, index: number) => (
        <div key={index} className="call-row">
          <Chip id={usage.symbol} ctx={ctx} label={usage.symbolName || shortId(usage.symbol)} kind="symbol" />
          <span className="pill">{usage.role}</span>
          <small>{usage.typeText || ''}{usage.file ? ` · ${usage.file}:${usage.line || ''}` : ''}</small>
          {(ctx.index.stageIdsBySymbol.get(usage.symbol) || []).slice(0, 3).map((stageId: string) => <Chip key={stageId} id={stageId} ctx={ctx} label={ctx.twin.stages?.[stageId]?.name || shortId(stageId)} kind="stage" />)}
        </div>
      )) : <span className="subtle">暂无可解析的使用点</span>}
    </Card>
  );
}

function ModuleCard({ module, ctx }: { module: any; ctx: Ctx }) {
  const decisionIds = (module.decisionIds || []).map((id: string) => ctx.index.decisions.get(id)).filter(Boolean);
  return (
    <Card title="运行时模块契约" actions={statusPill(module.guarantee)}>
      <KV rows={[
        ['类型', module.kind || 'runtime'], ['说明', module.explain || '—'],
        ['符号', (module.symbolIds || []).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={shortId(id)} kind="symbol" />)],
        ['关联功能', (module.features || []).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.features?.[id]?.name} kind="feature" />)],
      ]} />
      <h4>触发条件</h4>
      {module.conditions?.length ? module.conditions.map((condition: string, index: number) => <div key={index} className="list-row">· {condition}</div>) : <span className="subtle">无</span>}
      <h4>调用者（谁在什么条件下调用）</h4>
      {module.callers?.length ? module.callers.slice(0, 16).map((caller: any, index: number) => (
        <div key={index} className="call-row">
          <Chip id={caller.caller} ctx={ctx} label={shortId(caller.caller)} kind="symbol" />
          <span>{caller.file}:{caller.line}</span>
          {caller.condition ? <span className="pill warn" title={caller.condition}>{text(caller.condition, 32)}</span> : <span className="pill">无条件</span>}
        </div>
      )) : <span className="subtle">无</span>}
      <h4>输入来源 / 格式标准</h4>
      {module.inputSources?.length ? module.inputSources.slice(0, 12).map((input: any, index: number) => (
        <div key={index} className="list-row"><code>{input.source || input.contract || '—'}</code><span>{input.kind || 'declared'}</span></div>
      )) : <span className="subtle">无</span>}
      <h4>输出消费者</h4>
      {module.outputConsumers?.length ? module.outputConsumers.slice(0, 12).map((output: any, index: number) => (
        <div key={index} className="list-row"><code>{output.consumer || output.destination || '—'}</code><span>{output.kind || 'declared'}</span></div>
      )) : <span className="subtle">无</span>}
      <h4>状态联动</h4>
      {module.stateLinks?.length ? module.stateLinks.slice(0, 12).map((state: any, index: number) => (
        <div key={index} className="list-row"><code>{shortId(state.resource)}</code><span>{state.mode}</span></div>
      )) : <span className="subtle">无</span>}
      <h4>内部调用（含条件）</h4>
      {module.callees?.length ? module.callees.slice(0, 16).map((callee: any, index: number) => (
        <div key={index} className="call-row">
          <code>{callee.callee}</code>
          {callee.condition ? <span className="pill warn" title={callee.condition}>{text(callee.condition, 32)}</span> : null}
          {callee.targetSymbol ? <Chip id={callee.targetSymbol} ctx={ctx} label={shortId(callee.targetSymbol)} kind="symbol" /> : null}
        </div>
      )) : <span className="subtle">无</span>}
      {!!decisionIds.length && <><h4>模块内条件</h4>{decisionIds.slice(0, 12).map((decision: any) => <button key={decision.id} className="row-button decision-row" onClick={() => ctx.onOpen(decision.id)}><span className="decision-mark">◇</span><span>{decision.condition || decision.kind}</span><small>{decision.kind}</small></button>)}</>}
      {!!(module.typeIds || []).length && <><h4>涉及类型</h4><div className="chips">{module.typeIds.slice(0, 12).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.index.types.get(id)?.name || shortId(id)} kind="type" />)}</div></>}
    </Card>
  );
}

function OutcomeCard({ outcome, ctx }: { outcome: any; ctx: Ctx }) {
  return (
    <Card title="外部可观察结果">
      <KV rows={[['类型', outcome.kind], ['输出', text(outcome.externalOutput)], ['到达场景', (outcome.reachingScenarios || []).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.scenarios?.[id]?.name} kind="scenario" />)], ['出口证据', (outcome.exits || []).length]]} />
      {!!outcome.exits?.length && <><h4>出口</h4>{outcome.exits.map((exit: any, index: number) => (
        <div key={index} className="list-row">
          <span>{exit.scenario}</span>
          {exit.implementationUnit ? <Chip id={exit.implementationUnit} ctx={ctx} label={shortId(exit.implementationUnit)} kind="symbol" /> : null}
          <small>{exit.exitKinds?.join(', ')}</small>
        </div>
      ))}</>}
    </Card>
  );
}

function EntityCard({ entity, ctx }: { entity: any; ctx?: Ctx }) {
  void ctx;
  return <Card title="声明实体"><KV rows={Object.entries(entity).filter(([key]) => key !== 'id').map(([key, value]) => [key, text(value, 220)] as [string, ReactNode])} /></Card>;
}

function PathPanel({ scenarioId, ctx }: { scenarioId: string; ctx: Ctx }) {
  const path = ctx.twin.paths?.[scenarioId];
  if (!path) return <Card title="五层路径对照"><span className="subtle">该场景没有路径记录</span></Card>;
  const layers = ['declared', 'staticAnnotated', 'staticSliced', 'tested', 'runtime'];
  return (
    <Card title="五层路径对照" actions={statusPill(path.comparison?.status)}>
      {layers.map((layer) => {
        const stages = (path as any)[layer] || [];
        const comparison = path.comparison?.layers?.[layer];
        const missing = comparison?.missing || [];
        const extra = comparison?.extra || [];
        const orderChanged = comparison?.orderChanged || [];
        return (
          <div key={layer} className="path-layer">
            <div className="path-head">
              <span>{layer}</span><strong>{stages.length}</strong>
              <small>{comparison ? `缺 ${missing.length} · 多 ${extra.length} · 乱序 ${orderChanged.length}` : ''}</small>
            </div>
            {!!stages.length && <div className="path-stages">{stages.slice(0, 8).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.stages?.[id]?.name || shortId(id)} kind="stage" />)}{stages.length > 8 ? <span className="subtle">+{stages.length - 8}</span> : null}</div>}
            {!!missing.length && <div className="path-diff">缺少：{missing.slice(0, 6).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.stages?.[id]?.name || shortId(id)} kind="stage" />)}</div>}
            {!!extra.length && <div className="path-diff">多出：{extra.slice(0, 6).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.stages?.[id]?.name || shortId(id)} kind="stage" />)}</div>}
            {!!orderChanged.length && <div className="path-diff">乱序：{orderChanged.slice(0, 6).map((id: string) => <Chip key={id} id={id} ctx={ctx} label={ctx.twin.stages?.[id]?.name || shortId(id)} kind="stage" />)}</div>}
          </div>
        );
      })}
    </Card>
  );
}

function DiagnosticsCard({ diagnostics }: { diagnostics: any[] }) {
  return (
    <Card title={'相关诊断 (' + diagnostics.length + ')'}>
      {diagnostics.length ? diagnostics.slice(0, 30).map((diagnostic, index) => (
        <div key={index} className={'diag ' + diagnostic.severity}>
          <strong>{diagnostic.code}</strong>
          <div>{diagnostic.message}</div>
          {diagnostic.layer && <small>layer: {diagnostic.layer}</small>}
        </div>
      )) : <span className="subtle">无诊断</span>}
    </Card>
  );
}
