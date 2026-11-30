import { readBundle, listInterfaces } from './bundle.mjs';

const { protocol } = readBundle(process.argv[2]);
const all = listInterfaces(protocol);
const linked = all.filter((i) => i.testRef);
console.log(JSON.stringify({ total: all.length, linked: linked.length, coverage: all.length ? Number((linked.length / all.length).toFixed(3)) : 0, unlinked: all.filter((i) => !i.testRef).map((i) => i.id) }, null, 2));
