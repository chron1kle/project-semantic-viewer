import fs from 'node:fs';
import path from 'node:path';

const specDir = path.resolve(import.meta.dirname, '..', '..', 'protocol');

export function loadSchema(name) {
  return JSON.parse(fs.readFileSync(path.join(specDir, name), 'utf8'));
}

const typeOf = (v) => {
  if (Array.isArray(v)) return 'array';
  if (v === null) return 'null';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
};

function matchesType(value, type) {
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'array') return Array.isArray(value);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number';
  return typeOf(value) === type;
}

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) return null;
  return ref.slice(2).split('/').reduce((node, key) => node?.[key], root);
}

export function validateSchema(root, schema, value, at = '$', seen = new Set()) {
  const errors = [];
  if (!schema || typeof schema !== 'object') return errors;
  if (schema.$ref) {
    const target = resolveRef(root, schema.$ref);
    if (!target) return [`${at}: unresolved schema ref ${schema.$ref}`];
    if (seen.has(schema.$ref)) return errors;
    return validateSchema(root, target, value, at, new Set([...seen, schema.$ref]));
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) return [`${at}: expected ${types.join('|')}, got ${typeOf(value)}`];
  }
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) errors.push(`${at}: expected constant ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((x) => JSON.stringify(x) === JSON.stringify(value))) errors.push(`${at}: value not in enum ${JSON.stringify(schema.enum)}`);
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) errors.push(`${at}: pattern mismatch ${schema.pattern}`);
  if (schema.oneOf) {
    const hits = schema.oneOf.filter((sub) => validateSchema(root, sub, value, at).length === 0).length;
    if (hits !== 1) errors.push(`${at}: expected exactly one oneOf branch, got ${hits}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${at}: expected at least ${schema.minItems} items`);
    if (schema.items) value.forEach((item, i) => errors.push(...validateSchema(root, schema.items, item, `${at}[${i}]`, seen)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of schema.required || []) if (!(key in value)) errors.push(`${at}: missing required ${key}`);
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (key in value) errors.push(...validateSchema(root, sub, value[key], `${at}.${key}`, seen));
    }
    if (typeof schema.additionalProperties === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (!(key in (schema.properties || {}))) errors.push(...validateSchema(root, schema.additionalProperties, item, `${at}.${key}`, seen));
      }
    }
  }
  return errors;
}

export function checkProtocol(protocol) {
  const schema = loadSchema('protocol-0.5.schema.json');
  return validateSchema(schema, schema, protocol);
}

export function checkTwin(twin) {
  const schema = loadSchema('twin-0.5.schema.json');
  return validateSchema(schema, schema, twin);
}
