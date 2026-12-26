import type { ReactNode } from 'react';
import type { BundleChild, BundleHierarchy, Twin } from '../types';

interface Props {
  twin: Twin;
}

const roleLabel = (role?: string | null): string => ({
  coordinator: '顶层协调 Bundle',
  child: '子 Bundle',
  hybrid: '协调 + 子 Bundle',
  standalone: '独立 Bundle',
}[String(role || '')] || role || '未声明');

const statusLabel = (status?: string | null): string => ({
  compiled: '已编译',
  uncompiled: '未编译',
  missing: '缺失',
  cycle: '循环引用',
  invalid: '无效',
  valid: '通过',
  warnings: '告警',
  errors: '错误',
}[String(status || '')] || status || '未知');

const toneOf = (value?: string | null): string => {
  const clean = String(value || '').toLowerCase();
  if (/error|invalid|missing|cycle|bad|failed/.test(clean)) return 'bad';
  if (/warn|uncompiled/.test(clean)) return 'warn';
  if (/valid|compiled|ok|verified|passed/.test(clean)) return 'ok';
  return '';
};

const asStrings = (value: any): string[] => {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap(asStrings);
  if (typeof value === 'object') return [JSON.stringify(value)];
  return [String(value)];
};

const boundaryEntries = (boundaries: BundleChild['boundaries']): Array<[string, string[]]> => {
  if (!boundaries) return [];
  if (Array.isArray(boundaries)) return [['边界', asStrings(boundaries)]];
  return Object.entries(boundaries).map(([key, value]) => [key, asStrings(value)]);
};

function InfoRows({ rows }: { rows: Array<[string, ReactNode]> }) {
  return <div className="kv">{rows.map(([label, value], index) => <div key={index}><span>{label}</span><span>{value ?? '—'}</span></div>)}</div>;
}

function Chips({ items, label }: { items?: string[] | null; label?: string }) {
  const values = asStrings(items);
  if (!values.length) return <span className="subtle">—</span>;
  return <div className="chips">{values.map((value, index) => <span key={index} className="chip" title={value}>{label ? `${label}: ${value}` : value}</span>)}</div>;
}

function StringList({ items }: { items?: any[] | null }) {
  const values = asStrings(items);
  return values.length
    ? <ul className="bundle-list">{values.map((value, index) => <li key={index}>{value}</li>)}</ul>
    : <span className="subtle">—</span>;
}

function BundleTree({ nodes, depth = 0 }: { nodes: BundleChild[]; depth?: number }) {
  return (
    <div className="bundle-tree">
      {nodes.map((child, index) => {
        const children = child.subBundles || [];
        return (
          <details key={child.id || child.path || index} className={'bundle-node bundle-node-' + (child.status || 'unknown')} open={depth === 0}>
            <summary className="bundle-node-head">
              <span className="bundle-caret">▸</span>
              <span className={'pill ' + toneOf(child.status)}>{statusLabel(child.status)}</span>
              <strong>{child.name || child.id || '未命名 Bundle'}</strong>
              <span className="bundle-node-role">{roleLabel(child.role)}</span>
              <small>{child.declaredId || child.id}</small>
            </summary>
            <div className="bundle-node-body">
              <div className="bundle-path"><code>{child.path || '—'}</code></div>
              <InfoRows rows={[
                ['声明 ID', child.declaredId || null],
                ['实际 ID', child.id || null],
                ['角色', roleLabel(child.role)],
                ['功能数', child.featureCount ?? '—'],
                ['子 Bundle', children.length],
                ['解析路径', child.resolvedPath || null],
              ]} />
              <h4>职责</h4>
              <StringList items={child.responsibilities} />
              <h4>边界契约</h4>
              <Chips items={child.declaredContracts} />
              <h4>边界约束</h4>
              {boundaryEntries(child.boundaries).length
                ? boundaryEntries(child.boundaries).map(([key, values]) => (
                    <div className="bundle-boundary" key={key}><span>{key}</span><Chips items={values} /></div>
                  ))
                : <span className="subtle">—</span>}
              <h4>非目标</h4>
              <StringList items={child.nonGoals} />
              {children.length > 0 && <BundleTree nodes={children} depth={depth + 1} />}
            </div>
          </details>
        );
      })}
    </div>
  );
}

export function HierarchyView({ twin }: Props) {
  const hierarchy: BundleHierarchy | null | undefined = twin.bundleHierarchy;
  if (!hierarchy) {
    return (
      <div className="hierarchy-panel">
        <div className="hierarchy-empty">
          <div className="hierarchy-empty-mark">⌘</div>
          <h2>尚无 Bundle 层级数据</h2>
          <p>当前 Twin 不包含 <code>bundleHierarchy</code>，无法展示协调 Bundle 与子 Bundle 的父子结构。</p>
          <p>需要先在顶层 Bundle 的 <code>protocol.project.subBundles</code> 中声明子 Bundle（子 Bundle 可用 <code>project.parentBundle</code> 回指），再重新编译该协调 Bundle，并导入新生成的 Twin / ProjectBundle。</p>
        </div>
      </div>
    );
  }

  const root = hierarchy.root;
  const parent = hierarchy.parentBundle;
  const verification = hierarchy.boundaryVerification;
  const discovery = hierarchy.discovery;
  const children = hierarchy.subBundles || [];
  const issues = verification?.issues || [];

  return (
    <div className="hierarchy-panel">
      <section className="inspector-card">
        <div className="card-head">
          <h3>顶层协调 Bundle</h3>
          <span className={'pill ' + toneOf(hierarchy.role)}>{roleLabel(hierarchy.role)}</span>
        </div>
        <InfoRows rows={[
          ['名称', root?.name || null],
          ['ID', root?.id || null],
          ['路径', root?.path ? <code>{root.path}</code> : null],
          ['父 Bundle', parent ? <><code>{parent.path || parent.id || '—'}</code>{parent.exists === false && <span className="pill bad">路径不存在</span>}</> : null],
          ['直接子 Bundle', hierarchy.subBundleCount ?? children.length],
          ['后代总数', hierarchy.totalDescendants ?? 0],
        ]} />
      </section>

      <section className="inspector-card">
        <div className="card-head">
          <h3>子 Bundle 树</h3>
          <span className="subtle">{children.length} 个直接子 Bundle · {hierarchy.totalDescendants ?? 0} 个后代</span>
        </div>
        {children.length
          ? <BundleTree nodes={children} />
          : <div className="empty hierarchy-hint">当前 Bundle 未声明 <code>project.subBundles</code>。请在协调 Bundle 中声明子 Bundle 后重新编译。</div>}
      </section>

      <section className="inspector-card">
        <div className="card-head">
          <h3>边界校验摘要</h3>
          <span className={'pill ' + toneOf(verification?.status)}>{statusLabel(verification?.status)}</span>
        </div>
        <InfoRows rows={[
          ['检查链接', verification?.checkedLinks ?? 0],
          ['共享契约', (verification?.sharedContracts || []).length],
          ['问题数', issues.length],
        ]} />
        <h4>共享契约</h4>
        <Chips items={verification?.sharedContracts} />
        {issues.length > 0 && (
          <>
            <h4>校验问题</h4>
            {issues.map((issue, index) => (
              <div className={'diag ' + (issue.severity === 'error' ? 'error' : '')} key={index}>
                <strong>{issue.code || issue.severity || '问题'}</strong>
                {issue.source && <span> · {issue.source}</span>}
                {issue.target && <span> → {issue.target}</span>}
                <div><small>{issue.message || issue.ref || issue.file || ''}</small></div>
              </div>
            ))}
          </>
        )}
      </section>

      {discovery && (
        <section className="inspector-card">
          <div className="card-head">
            <h3>顶层 Bundle 发现</h3>
            <span className={'pill ' + toneOf(discovery.status)}>{discovery.status || '未知'}</span>
          </div>
          <InfoRows rows={[
            ['扫描目录', discovery.rootDir ? <code>{discovery.rootDir}</code> : null],
            ['顶层 Bundle 数', discovery.topLevelCount ?? '—'],
          ]} />
          {discovery.recommendation && (
            <div className="scoped-note">
              <strong>{discovery.recommendation.code || '建议'}</strong>
              <div>{discovery.recommendation.reason}</div>
              <div>{discovery.recommendation.action}</div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
