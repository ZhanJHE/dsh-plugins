/**
 * model-atlas data consistency checks.
 *
 * The Client half embeds a copy of snapshot.json as a JSON literal, so a data
 * update that forgets client.js would silently serve stale models. This test
 * locks the copy, the curation exclusions and the locale dictionaries.
 *
 * Run: node plugins/model-atlas/test/snapshot.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
const json = (name) => JSON.parse(read(name));

const client = read('client.js');
const match = client.match(/const SNAPSHOT = ([\s\S]*?);\n/);
assert.ok(match, 'client.js must declare const SNAPSHOT = {...};');
const inline = JSON.parse(match[1]);
const snapshot = json('snapshot.json');
const apiModels = json('api-models.json');

// 1. The embedded snapshot and the on-disk snapshot must be identical.
assert.deepEqual(inline, snapshot, 'client.js SNAPSHOT differs from snapshot.json');

// 2. Basic data integrity.
const required = ['id', 'name', 'company', 'series', 'tier', 'params', 'paramsB',
  'activeB', 'architecture', 'context', 'modality', 'license', 'released',
  'positioning', 'benchmarks', 'tags', 'source', 'apiProvider', 'apiSource', 'page'];
const ids = new Set();
for (const model of snapshot.models) {
  for (const field of required) assert.ok(field in model, `${model.id}: missing ${field}`);
  assert.ok(!ids.has(model.id), `duplicate id: ${model.id}`);
  ids.add(model.id);
  assert.ok(['cloud', 'local'].includes(model.page), `${model.id}: bad page ${model.page}`);
  assert.ok(['大模型', '小模型'].includes(model.tier), `${model.id}: bad tier ${model.tier}`);
  assert.ok(Array.isArray(model.benchmarks), `${model.id}: benchmarks must be an array`);
  assert.ok(Array.isArray(model.tags), `${model.id}: tags must be an array`);
  assert.ok(/^https:\/\//.test(model.source), `${model.id}: bad source URL`);
  assert.ok(/^https:\/\//.test(model.apiSource), `${model.id}: bad apiSource URL`);
  assert.ok(!/（(?:Anthropic|OpenAI|Cohere|Mistral AI|xAI)）/.test(model.company),
    `${model.id}: redundant company gloss`);
}

// 3. Documented exclusions from the raw data set.
const apiIds = new Set(apiModels.models.map((m) => m.id));
for (const id of ids) assert.ok(apiIds.has(id), `${id}: in snapshot but not in api-models.json`);
const excluded = [...apiIds].filter((id) => !ids.has(id)).sort();
assert.deepEqual(excluded, [
  'doubao-seedance-2-5-flash',
  'doubao-seedream-5-5',
  'gpt-6.1-terra',
  'nova-2-sonic',
  'qwen3.8-omni-flash',
], 'api-models.json exclusions changed; update README and this test');

// 4. Locale dictionaries: key parity and no orphan t() calls.
function dictionaryKeys(name) {
  const start = client.indexOf(`const ${name} = {`);
  assert.ok(start >= 0, `missing ${name} dictionary`);
  const end = client.indexOf('\n};', start);
  const body = client.slice(start, end);
  return [...body.matchAll(/^\s*'([\w]+)':/gm)].map((m) => m[1]);
}
const zhKeys = dictionaryKeys('ZH');
const enKeys = dictionaryKeys('EN');
assert.deepEqual([...zhKeys].sort(), [...enKeys].sort(), 'ZH/EN keys differ');
const used = [...new Set([...client.matchAll(/\bt\('([\w]+)'\)/g)].map((m) => m[1]))];
for (const key of used) assert.ok(zhKeys.includes(key), `t('${key}') has no dictionary entry`);
assert.equal(zhKeys.length, used.length, 'dictionary has unused keys');

// 5. The two tab labels are the agreed classification wording.
function valueOf(name, key) {
  const start = client.indexOf(`const ${name} = {`);
  const end = client.indexOf('\n};', start);
  const line = client.slice(start, end).split('\n').find((row) => row.includes(`'${key}':`));
  assert.ok(line, `${name}.${key} missing`);
  return line.split(':').slice(1).join(':').trim().replace(/,$/, '').replace(/^'|'$/g, '');
}
assert.equal(valueOf('ZH', 'tabCloud'), '云端在售');
assert.equal(valueOf('ZH', 'tabLocal'), '开放权重可部署');
assert.equal(valueOf('EN', 'tabCloud'), 'Cloud API');
assert.equal(valueOf('EN', 'tabLocal'), 'Open weights');

console.log(`OK — ${snapshot.models.length} models, ${excluded.length} documented exclusions, ${zhKeys.length} locale keys`);
