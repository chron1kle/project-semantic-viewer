const STAGE_TAGS = {
  '@psil.stage': 'stage',
  '@psil.scenario': 'scenario',
  '@psil.implements': 'implements',
  '@psil.symbol': 'symbol',
  '@psil.input': 'inputs',
  '@psil.output': 'outputs',
  '@psil.reads': 'reads',
  '@psil.writes': 'writes',
  '@psil.effect': 'effects',
  '@psil.precondition': 'preconditions',
  '@psil.postcondition': 'postconditions',
};

function blankAnnotation(file, line) {
  return {
    syntax: 'stage', file, line, endLine: line, stage: null, scenario: null,
    implements: null, symbol: null, inputs: [], outputs: [], reads: [], writes: [],
    effects: [], preconditions: [], postconditions: [], failures: [], branches: [], explain: null,
  };
}

function blankModule(file, line) {
  return {
    syntax: 'module', file, line, endLine: line, module: null, symbols: [], conditions: [],
    inputs: [], outputs: [], consumers: [], contracts: [], state: [], implements: [], explain: null,
  };
}

function blankLegacy(file, line) {
  return {
    syntax: 'legacy', file, line, endLine: line, id: null, kind: null, category: null,
    binding: null, formal: [], explain: {},
  };
}

function strip(line) {
  return line.replace(/^\s*\/\*\*?\s?/, '').replace(/^\s*\*\s?/, '').replace(/\*\/$/, '').trim();
}

function* eachComment(source) {
  const re = /\/\*\*[\s\S]*?\*\//g;
  let m;
  while ((m = re.exec(source))) {
    const line = source.slice(0, m.index).split('\n').length;
    const lines = m[0].split('\n').slice(1, -1).map(strip);
    yield { line, endLine: line + m[0].split('\n').length - 1, lines };
  }
}

export function parseAnnotations(source, file, offsetLine = 0) {
  const out = [];
  for (const comment of eachComment(source)) {
    const line = offsetLine + comment.line;
    const endLine = offsetLine + comment.endLine;
    let stage = null;
    let legacy = null;
    let mod = null;
    for (const raw of comment.lines) {
      if (!raw) continue;
      let m;
      if ((m = /^@psil\.module\s+(\S+)/.exec(raw))) {
        mod = mod || blankModule(file, line);
        mod.module = m[1];
      } else if (mod && (m = /^@psil\.when\s+(.+)$/.exec(raw))) {
        mod.conditions.push(m[1].trim());
      } else if (mod && (m = /^@psil\.from\s+(.+)$/.exec(raw))) {
        mod.inputs.push({ source: m[1].trim() });
      } else if (mod && (m = /^@psil\.to\s+(.+)$/.exec(raw))) {
        mod.outputs.push({ destination: m[1].trim() });
      } else if (mod && (m = /^@psil\.contract\s+(\S+)/.exec(raw))) {
        mod.contracts.push(m[1]);
      } else if (mod && (m = /^@psil\.consumer\s+(\S+)/.exec(raw))) {
        mod.consumers.push(m[1]);
      } else if (mod && (m = /^@psil\.state\s+(\S+)\s+(read|write|read-write)/.exec(raw))) {
        mod.state.push({ resource: m[1], mode: m[2] });
      } else if (mod && (m = /^@psil\.implements\s+(\S+)/.exec(raw))) {
        mod.implements.push(m[1]);
      } else if (mod && (m = /^@psil\.explain\s+(.+)/.exec(raw))) {
        mod.explain = m[1].trim();
      } else if (mod && (m = /^@psil\.symbol\s+(\S+)/.exec(raw))) {
        mod.symbols.push(m[1]);
      } else if ((m = /^@psil\.begin\s+(\S+)\s+kind=(\S+)(?:\s+category=(\S+))?/.exec(raw))) {
        legacy = legacy || blankLegacy(file, line);
        legacy.id = m[1]; legacy.kind = m[2]; legacy.category = m[3] || null;
      } else if ((m = /^@psil\.stage\s+(\S+)/.exec(raw))) {
        stage = stage || blankAnnotation(file, line);
        stage.stage = m[1];
      } else if ((m = /^@psil\.(scenario|implements|symbol)\s+(\S+)/.exec(raw))) {
        stage = stage || blankAnnotation(file, line);
        stage[m[1]] = m[2];
        continue;
      } else if (legacy && (m = /^@psil\.bind\s+(.+)$/.exec(raw))) {
        legacy.binding = m[1].trim();
      } else if (legacy && raw === '@psil.formal') {
        legacy.formal.push('@psil.formal');
      } else if (legacy && (m = /^@psil\.explain\s+(\S+)\s*(.*)$/.exec(raw))) {
        legacy.explain[m[1]] = m[2] || '';
      } else if (legacy && (m = /^@psil\.(owner|modality|severity|verify)\s+(.+)$/.exec(raw))) {
        legacy[m[1]] = m[2].trim();
      } else if (legacy) {
        legacy.formal.push(raw);
      }
      if (!stage) continue;
      const tag = raw.split(/\s+/, 1)[0];
      if ((m = /^@psil\.failure\s+(\S+)\s*->\s*(\S+)/.exec(raw))) {
        stage.failures.push({ condition: m[1], mapsTo: m[2] });
      } else if ((m = /^@psil\.branch\s+(.+?)\s*->\s*(\S+)(?:\s+compensation=(\S+))?\s*$/.exec(raw))) {
        stage.branches.push({ condition: m[1].trim(), mapsTo: m[2], ...(m[3] ? { compensation: m[3] } : {}) });
      } else if ((m = /^@psil\.branch\s+(.+)$/.exec(raw))) {
        stage.branches.push({ condition: m[1].trim() });
      } else if ((m = /^@psil\.explain\s+(.+)/.exec(raw))) {
        stage.explain = m[1].trim();
      } else if (STAGE_TAGS[tag] && tag !== '@psil.stage') {
        const rest = raw.slice(tag.length).trim();
        if (rest) stage[STAGE_TAGS[tag]].push(rest);
      }
    }
    if (stage) {
      stage.endLine = endLine;
      out.push(stage);
    }
    if (mod) {
      mod.endLine = endLine;
      out.push(mod);
    }
    if (legacy) {
      legacy.endLine = endLine;
      out.push(legacy);
    }
  }
  return out;
}

export function parseStageAnnotations(source, file, offsetLine = 0) {
  return parseAnnotations(source, file, offsetLine).filter((a) => a.syntax === 'stage');
}

export function parseModuleAnnotations(source, file, offsetLine = 0) {
  return parseAnnotations(source, file, offsetLine).filter((a) => a.syntax === 'module');
}

export function resolveStageRef(annotation, stages) {
  const ref = annotation.stage;
  if (!ref) return null;
  if (stages[ref]) return ref;
  if (ref.includes('#')) {
    const [scenarioRef, local] = ref.split('#');
    const inScenario = Object.values(stages).filter((s) => s.scenario === scenarioRef || s.scenario?.endsWith(`/${scenarioRef.split(':').pop()}`));
    const hit = inScenario.find((s) => s.id === local || s.id.endsWith(`/${local}`));
    if (hit) return hit.id;
  }
  const tail = ref.replace(/^stage:/, '').split('/').pop();
  const matches = Object.values(stages).filter((s) => s.id === ref || s.id.endsWith(`/${tail}`));
  return matches.length === 1 ? matches[0].id : null;
}
