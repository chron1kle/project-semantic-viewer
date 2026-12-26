import fs from 'node:fs';
import path from 'node:path';
import { read } from './util.mjs';
import { parseAnnotations } from './annotations.mjs';

function kebab(x) {
  return String(x).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

function parts(id) {
  const [prefix, rest = ''] = String(id).split(':');
  const [ns, name = rest] = rest.split('/');
  return { prefix, ns: ns || 'legacy', name };
}

export function migrateProtocol(sourcePath) {
  const legacy = read(sourcePath);
  const base = path.dirname(path.resolve(sourcePath));
  const entities = legacy.entities || [];
  const relations = legacy.relations || [];
  const usecases = entities.filter((e) => ['usecase', 'capability', 'operation', 'workflow'].includes(e.kind));
  const resources = entities.filter((e) => e.kind === 'resource');
  const events = entities.filter((e) => e.kind === 'event');

  const features = [];
  const scenarios = [];
  const stages = [];
  const outcomes = [];
  const unresolved = [];

  for (const e of usecases) {
    const { ns, name } = parts(e.id);
    const featureId = `feature:${ns}/${kebab(name)}`;
    const scenarioId = `scenario:${ns}/${kebab(name)}/to-be-confirmed`;
    const outcomeId = `outcome:${ns}/${kebab(name)}-result`;
    const own = relations.filter((r) => r.from === e.id);
    const stageIds = own
      .filter((r) => ['calls', 'requires', 'emits', 'writes', 'reads'].includes(r.type) && !r.to.startsWith('file:'))
      .map((r) => `stage:${ns}/${kebab(name)}/${kebab(parts(r.to).name)}`);
    const stageDrafts = own
      .filter((r) => ['calls', 'requires', 'emits', 'writes', 'reads'].includes(r.type) && !r.to.startsWith('file:'))
      .map((r) => {
        const target = parts(r.to);
        const stageId = `stage:${ns}/${kebab(name)}/${kebab(target.name)}`;
        const stage = {
          id: stageId, name: `${e.explain?.purpose || e.id} → ${target.name}`,
          reads: r.type === 'reads' ? [r.to] : [], writes: r.type === 'writes' ? [r.to] : [],
          effects: r.type === 'emits' ? [r.to] : [],
          preconditions: [], postconditions: [], failures: [],
          after: '', migratedFrom: { entity: e.id, relation: r.type, target: r.to },
        };
        if (r.modality === 'MUST') stage.preconditions.push(`MUST ${r.type} ${r.to}`);
        stages.push(stage);
        return stageId;
      });
    features.push({
      id: featureId, name: e.explain?.purpose || e.id, actors: ['actor:unspecified'], channels: ['channel:unspecified'],
      input: 'contract:legacy/Unspecified@0', scenarios: [scenarioId], outcomes: [outcomeId],
      reviewRequired: true, migratedFrom: { entity: e.id, kind: e.kind },
    });
    scenarios.push({
      id: scenarioId, name: `${e.explain?.purpose || name}（待人工确认）`, feature: featureId,
      trigger: { type: 'unspecified', operation: '' }, context: {}, input: 'contract:legacy/Unspecified@0',
      stages: stageDrafts, outcome: outcomeId, reviewRequired: true,
    });
    outcomes.push({
      id: outcomeId, name: `${name}（结果待人工确认）`, kind: 'success',
      externalOutput: {}, reviewRequired: true, migratedFrom: e.id,
    });
    if (!stageIds.length) {
      const stageId = `stage:${ns}/${kebab(name)}/${kebab(name)}-implementation`;
      stages.push({ id: stageId, name: `${name} 实现（待人工确认）`, after: '', preconditions: [], postconditions: [], failures: [], reviewRequired: true, migratedFrom: { entity: e.id, reason: 'no-relations' } });
      scenarios.at(-1).stages.push(stageId);
      unresolved.push(`no relation-derived stages for ${e.id}; generated review placeholder ${stageId}`);
    }
  }

  const addBindingStage = (entityId, file, symbol, formal = []) => {
    const owner = features.find((f) => f.migratedFrom?.entity === entityId);
    if (!owner) return;
    const scenario = scenarios.find((s) => s.feature === owner.id);
    const { ns, name } = parts(entityId);
    const stageId = `stage:${ns}/${kebab(name)}/${kebab(symbol)}`;
    const reads = [];
    const writes = [];
    const effects = [];
    for (const line of formal) {
      let m;
      if ((m = /^reads\s+(.+)$/.exec(line))) reads.push(m[1].trim());
      else if ((m = /^writes\s+(.+)$/.exec(line))) writes.push(m[1].trim());
      else if ((m = /^emits\s+(.+)$/.exec(line))) effects.push(m[1].trim());
    }
    if (!stages.some((s) => s.id === stageId)) {
      stages.push({ id: stageId, name: `${symbol}（迁移草案）`, reads, writes, effects, after: '', preconditions: [], postconditions: [], failures: [], reviewRequired: true, binding: { file, symbol }, migratedFrom: { entity: entityId, source: 'annotation' } });
    }
    if (scenario && !scenario.stages.includes(stageId)) scenario.stages.push(stageId);
  };

  const annotationDrafts = [];
  for (const indexed of legacy.annotationIndex || []) {
    const stageId = `stage:${kebab(parts(indexed.id).ns)}/${kebab(parts(indexed.id).name)}/${kebab(indexed.symbol)}`;
    annotationDrafts.push({ stage: stageId, file: indexed.file, symbol: indexed.symbol, tags: ['@psil.stage', '@psil.scenario', '@psil.implements', '@psil.input', '@psil.output', '@psil.effect', '@psil.failure'] });
    addBindingStage(indexed.id, indexed.file, indexed.symbol);
  }
  const files = new Set((legacy.annotationIndex || []).map((a) => a.file));
  if (files.size) {
    for (const file of files) {
      const full = path.join(base, file);
      if (!fs.existsSync(full)) continue;
      const source = fs.readFileSync(full, 'utf8');
      for (const a of parseAnnotations(source, file)) {
        if (a.syntax === 'legacy') {
          annotationDrafts.push({ legacy: a.id, kind: a.kind, file, line: a.line, binding: a.binding, formal: a.formal });
          if (a.binding) addBindingStage(a.id, file, a.binding.split(/\s+/).pop(), a.formal);
        }
      }
    }
  }

  return {
    apiVersion: 'psil.dev/v0.5-draft',
    migration: {
      status: 'needs-human-review',
      source: path.basename(sourcePath),
      createdAt: new Date().toISOString(),
      neverAutoApply: true,
      requiresHumanReview: ['scenario.trigger', 'scenario.context', 'outcome.kind', 'outcome.externalOutput', 'feature.actors', 'feature.channels', 'feature.input'],
      unresolved,
    },
    project: {
      id: legacy.project?.id || 'project:unknown',
      name: legacy.project?.name || legacy.project?.id,
      root: legacy.project?.root || '.',
      tsconfig: legacy.project?.tsconfig || 'tsconfig.psil.json',
      trackedGlobs: legacy.project?.trackedGlobs || [],
    },
    actors: [{ id: 'actor:unspecified', name: '待确认外部参与者' }],
    channels: [{ id: 'channel:unspecified', name: '待确认入口通道' }],
    contracts: [{ id: 'contract:legacy/Unspecified@0', name: '待确认输入契约', fields: [] }],
    resources: resources.map((e) => ({ ...e, migratedFrom: e.id })),
    effects: events.map((e) => ({ id: `effect:${parts(e.id).ns}/${kebab(parts(e.id).name)}`, migratedFrom: e.id })),
    features, scenarios, stages, outcomes, annotationDrafts,
  };
}
