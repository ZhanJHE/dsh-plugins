/**
 * Legacy sidecar migration checks: user-controlled record keys must survive as
 * own data properties rather than colliding with Object.prototype.
 * Run: node test/compat.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importLegacySidecar, readPolicyRecords } from '../shared/compat.js'

const dir = mkdtempSync(join(tmpdir(), 'dsh-compat-proto-'))
try {
  const file = join(dir, 'legacy-policy.json')
  // JSON.stringify would normally omit the literal __proto__ assignment, so
  // build the source text explicitly to mimic an attacker-controlled file.
  const source = '{"__proto__":{"session":"proto"},"constructor":{"session":"constructor"},'
    + '"toString":{"session":"toString"},"safe":{"session":"safe"}}\n'
  writeFileSync(file, source, 'utf8')
  assert.equal(Object.getPrototypeOf(readPolicyRecords(file)), null)
  const records = readPolicyRecords(file)
  assert.equal(Object.hasOwn(records, '__proto__'), true)
  assert.equal(records.__proto__.session, 'proto')
  assert.equal(records.constructor.session, 'constructor')
  assert.equal(records.toString.session, 'toString')
  assert.equal(records.safe.session, 'safe')
  assert.equal(({}).session, undefined)

  const rows = new Map()
  const result = await importLegacySidecar({
    file,
    domain: { table: () => ({ size: rows.size, get: key => rows.get(key), put: async (key, value) => { rows.set(key, value) } }) },
    table: 'policy',
  })
  assert.deepEqual(result, { imported: 4, skipped: 0, archived: true })
  assert.equal(rows.get('__proto__').session, 'proto')
  assert.equal(rows.get('constructor').session, 'constructor')
  assert.equal(rows.get('toString').session, 'toString')
  assert.equal(rows.get('safe').session, 'safe')
  assert.equal(JSON.parse(readFileSync(`${file}.imported`, 'utf8')).constructor.session, 'constructor')
  assert.equal(({}).session, undefined)
  console.log('OK — legacy policy sidecar keeps prototype-named keys as own records')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
