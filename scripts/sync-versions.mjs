#!/usr/bin/env node
/**
 * Align every subpackage version and both root package-lock version fields with
 * the root bundle version. Dependency versions and lock resolution stay untouched.
 * Run from any directory: node scripts/sync-versions.mjs
 */
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadLocalVersionFiles } from './version-policy.mjs'

export function syncVersions(rootDir) {
  const { manifest, lock, subpackages } = loadLocalVersionFiles(rootDir)
  const version = manifest.version
  let changedSubpackages = 0
  let lockChanged = false
  for (const entry of subpackages) {
    if (entry.pkg === null) {
      throw new Error(`Cannot sync ${entry.dir}: ${entry.error ?? 'invalid package.json'}`)
    }
    if (entry.pkg.version === version) continue
    entry.pkg.version = version
    writeFileSync(entry.file, `${JSON.stringify(entry.pkg, null, 2)}\n`)
    changedSubpackages += 1
  }
  if (lock.version !== version) {
    lock.version = version
    lockChanged = true
  }
  const lockedRoot = lock.packages?.['']
  if (!lockedRoot || typeof lockedRoot !== 'object') {
    throw new Error('Cannot sync package-lock.json: packages[""] entry is missing')
  }
  if (lockedRoot.version !== version) {
    lockedRoot.version = version
    lockChanged = true
  }
  if (lockChanged) {
    writeFileSync(join(rootDir, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`)
  }
  return { version, changedSubpackages, lockChanged }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (invokedPath === import.meta.url) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  const result = syncVersions(root)
  console.log(`OK — aligned ${result.changedSubpackages} subpackages and package-lock root versions (${result.lockChanged ? 'updated' : 'unchanged'}) to ${result.version}`)
}
