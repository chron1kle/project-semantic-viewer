import { readBundle, listInterfaces } from './bundle.mjs';

const file = process.argv[2];
const { protocol } = readBundle(file);
const all = listInterfaces(protocol);
const pending = all.filter((i) => !i.testRef);
console.log(JSON.stringify({ total: all.length, linked: all.length - pending.length, pending: pending.map((i) => ({ id: i.id, name: i.name, language: i.language || (i.links || [])[0]?.language || 'unknown', stages: i.stages || [] })) }, null, 2));
