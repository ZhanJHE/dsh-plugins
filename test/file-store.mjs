/**
 * Checks for the Host-only lock and atomic JSON store helper.
 * Run: node test/file-store.mjs
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  atomicWriteFile,
  assertUnchanged,
  fileFingerprint,
  jsonText,
  readJsonFile,
  StoreError,
  withStoreLock,
} from '../shared/file-store.js'

const scratch = await mkdtemp(join(tmpdir(), 'ck-file-store-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

async function rejectsWithCode(operation, code) {
  try {
    await operation()
    return false
  } catch (error) {
    return error instanceof StoreError && error.code === code
  }
}

try {
  const file = join(scratch, 'state.json')
  check((await fileFingerprint(file)) === null, 'missing file has no fingerprint')
  await withStoreLock(file, async () => {
    await atomicWriteFile(file, jsonText({ count: 0 }), { mode: 0o600 })
  })
  const helperUrl = pathToFileURL(join(process.cwd(), 'shared', 'file-store.js')).href
  const code = [
    `import { withStoreLock, readJsonFile, atomicWriteFile, jsonText } from ${JSON.stringify(helperUrl)}`,
    `const file = ${JSON.stringify(file)}`,
    'for (let i = 0; i < 25; i += 1) {',
    '  await withStoreLock(file, async () => {',
    '    const { value } = await readJsonFile(file)',
    '    value.count += 1',
    '    await atomicWriteFile(file, jsonText(value))',
    '  })',
    '}',
  ].join('\n')
  const exit = child => new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', codeValue => resolve(codeValue))
  })
  const children = [0, 1, 2].map(() => spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' }))
  const codes = await Promise.all(children.map(exit))
  check(codes.every(value => value === 0), 'three processes exit cleanly')
  const after = JSON.parse(await readFile(file, 'utf8'))
  check(after.count === 75, `concurrent increments are all retained (got ${after.count})`)

  const observed = await fileFingerprint(file)
  check((await fileFingerprint(file)).sha256 === observed.sha256, 'fingerprint is stable')
  await writeFile(file, jsonText({ count: -1 }), 'utf8')
  check(await rejectsWithCode(() => assertUnchanged(file, observed), 'store-conflict'),
    'changed file fails the optimistic pre-commit check')

  const corrupt = join(scratch, 'corrupt.json')
  await writeFile(corrupt, '{ nope', 'utf8')
  check(await rejectsWithCode(() => withStoreLock(corrupt, () => readJsonFile(corrupt)), 'store-corrupt'),
    'invalid JSON is reported as store-corrupt')
  check(await readFile(corrupt, 'utf8') === '{ nope', 'corrupt file remains untouched')

  let releaseFirst
  let entered
  const ready = new Promise(resolve => { entered = resolve })
  const holding = withStoreLock(file, async () => {
    entered()
    await new Promise(resolve => { releaseFirst = resolve })
  })
  await ready
  check(await rejectsWithCode(() => withStoreLock(file, async () => undefined, { retries: 0 }), 'store-locked'),
    'a held lock rejects a second writer without retries')
  releaseFirst()
  await holding
  await withStoreLock(file, async () => undefined, { retries: 0 })
} finally {
  await rm(scratch, { recursive: true, force: true })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — file store locks, conflict fingerprints and atomic writes passed')
