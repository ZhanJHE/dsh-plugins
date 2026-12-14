/**
 * DSH version gate checks: one exact supported version, read from the DSH
 * install directory when available. No network or DSH runtime required.
 * Run: node test/dsh-version.mjs
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const { DSH_VERSION_AT_CREATION } = await import(pathToFileURL(join(root, 'shared', 'catalog.js')).href)
const { installedDshVersion, dshVersionStatus } = await import(pathToFileURL(join(root, 'shared', 'compat.js')).href)

const original = process.env.DSH_INSTALL_DIR
const temp = mkdtempSync(join(tmpdir(), 'ck-dsh-version-'))
try {
  const matching = join(temp, 'matching')
  const other = join(temp, 'other')
  const broken = join(temp, 'broken')
  for (const dir of [matching, other, broken]) mkdirSync(dir)
  writeFileSync(join(matching, 'package.json'), JSON.stringify({ version: DSH_VERSION_AT_CREATION }))
  writeFileSync(join(other, 'package.json'), JSON.stringify({ version: '0.3.1' }))
  writeFileSync(join(broken, 'package.json'), '{ not json')

  process.env.DSH_INSTALL_DIR = matching
  check(installedDshVersion() === DSH_VERSION_AT_CREATION, 'reads the version from the DSH install manifest')
  const match = dshVersionStatus(DSH_VERSION_AT_CREATION)
  check(match.current === DSH_VERSION_AT_CREATION && match.compatible === true, 'exact version is compatible')

  process.env.DSH_INSTALL_DIR = other
  const mismatch = dshVersionStatus(DSH_VERSION_AT_CREATION)
  check(mismatch.compatible === false && mismatch.current === '0.3.1', 'a different DSH version is rejected')

  // The host-integrated path is profileContext.installAnchor, not the shell-tool
  // DSH_INSTALL_DIR env overlay. It must win when both are present.
  const anchorCtx = {
    get(name) {
      return name === 'profileContext' ? { installAnchor: join(matching, 'package.json') } : undefined
    },
  }
  process.env.DSH_INSTALL_DIR = other
  check(installedDshVersion(anchorCtx) === DSH_VERSION_AT_CREATION,
    'profileContext.installAnchor is preferred over the shell environment')
  check(dshVersionStatus(DSH_VERSION_AT_CREATION, anchorCtx).compatible === true,
    'profileContext anchor gives a compatible result')

  // The root guard must fail before touching the rest of the ctx when the
  // profileContext anchor reports a different DSH version.
  delete process.env.DSH_INSTALL_DIR
  const mismatchCtx = {
    get(name) {
      return name === 'profileContext' ? { installAnchor: join(other, 'package.json') } : undefined
    },
  }
  const { apply } = await import(`${pathToFileURL(join(root, 'index.js')).href}?dsh-version-test=${Date.now()}-${Math.random()}`)
  let guard
  try { apply(mismatchCtx) } catch (error) { guard = error }
  check(guard instanceof Error && guard.message.includes('supports only DSH'), 'root apply rejects a mismatched DSH version')

  process.env.DSH_INSTALL_DIR = broken
  check(installedDshVersion() === null, 'malformed install manifest is reported as unknown')
  delete process.env.DSH_INSTALL_DIR
  check(installedDshVersion() === null, 'missing install directory is reported as unknown')
  check(dshVersionStatus(DSH_VERSION_AT_CREATION).compatible === null, 'unknown runtime is not claimed compatible')
} finally {
  if (original === undefined) delete process.env.DSH_INSTALL_DIR
  else process.env.DSH_INSTALL_DIR = original
  try { rmSync(temp, { recursive: true, force: true }) } catch {}
}

if (failures.length > 0) {
  console.error(`FAIL (${failures.length})`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`OK — exact DSH version gate checks passed (${DSH_VERSION_AT_CREATION})`)
