import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const PROTOCOL_DIR = path.join(ROOT, 'protocol');
export const DOCS_DIR = path.resolve(import.meta.dirname, '../docs');

const TOPICS = {
  skill: path.join(DOCS_DIR, 'GLOBAL-SKILL.md'),
  onboarding: path.join(DOCS_DIR, 'ONBOARDING.md'),
  bundle: path.join(DOCS_DIR, 'BUNDLE-GUIDE.md'),
  annotations: path.join(DOCS_DIR, 'ANNOTATION-COOKBOOK.md'),
  operations: path.join(DOCS_DIR, 'OPERATIONS.md'),
  testing: fs.existsSync(path.join(ROOT, 'testing', 'GUIDE.md')) ? path.join(ROOT, 'testing', 'GUIDE.md') : path.join(path.dirname(ROOT), 'testing', 'GUIDE.md'),
  protocol: path.join(PROTOCOL_DIR, 'PSIL-Feature-Protocol-0.5.md'),
  'stage-annotations': path.join(PROTOCOL_DIR, 'PSIL-Stage-Annotations-0.5.md'),
  'runtime-modules': path.join(PROTOCOL_DIR, 'PSIL-Runtime-Modules-0.5.md'),
  interfaces: path.join(PROTOCOL_DIR, 'PSIL-Interface-Skeleton-0.5.md'),
  hierarchy: path.join(PROTOCOL_DIR, 'PSIL-Bundle-Hierarchy-0.5.md'),
  granularity: path.join(PROTOCOL_DIR, 'PSIL-Implementation-Details-0.5.md'),
  behavior: path.join(PROTOCOL_DIR, 'PSIL-Behavior-Declaration-0.5.md'),
  draft: fs.existsSync(path.join(ROOT, 'compiler', 'docs', 'DRAFT-AND-VERIFY.md')) ? path.join(ROOT, 'compiler', 'docs', 'DRAFT-AND-VERIFY.md') : path.join(path.dirname(ROOT), 'compiler', 'docs', 'DRAFT-AND-VERIFY.md'),
  diagnostics: path.join(PROTOCOL_DIR, 'PSIL-Diagnostics-0.5.md'),
  artifact: path.join(PROTOCOL_DIR, 'PSIL-Artifact-0.5.md'),
  schema: path.join(PROTOCOL_DIR, 'protocol-0.5.schema.json'),
  'twin-schema': path.join(PROTOCOL_DIR, 'twin-0.5.schema.json'),
};

export function listDocs() {
  const out = [];
  for (const [topic, file] of Object.entries(TOPICS)) {
    out.push({ topic, file: path.relative(ROOT, file).split(path.sep).join('/'), exists: fs.existsSync(file), bytes: fs.existsSync(file) ? fs.statSync(file).size : 0 });
  }
  return out;
}

export function readDoc(topic) {
  if (topic === 'all' || topic === 'index') return { topic: topic, docs: listDocs(), hint: 'get_guidance 传入具体 topic 获取全文；首次使用或需要完整全局 Skill 与 A/B/C/D 工作流规范时优先传 topic="skill"' };
  const file = TOPICS[topic];
  if (!file) throw new Error('unknown guidance topic: ' + topic + '; available: ' + Object.keys(TOPICS).join(', ') + ', all');
  if (!fs.existsSync(file)) throw new Error('guidance file missing: ' + file);
  return { topic, file: path.relative(ROOT, file).split(path.sep).join('/'), content: fs.readFileSync(file, 'utf8') };
}
