import { readBundle, saveBundle, findInterface } from './bundle.mjs';

const [file, id, ref] = process.argv.slice(2);
if (!file || !id || !ref) throw new Error('usage: node link.mjs <bundle> <interface-id> <case-path>');
const { bundle, protocol } = readBundle(file);
const target = findInterface(protocol, id);
if (!target) throw new Error('接口不存在: ' + id);
target.testRef = ref;
delete target.verification;
saveBundle(file, bundle);
console.log(JSON.stringify({ ok: true, id: target.id, testRef: ref }, null, 2));
