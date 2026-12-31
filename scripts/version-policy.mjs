import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const SEMVER_RE = /^\d+\.\d+\.\d+$/u

export function loadLocalVersionFiles(rootDir) {
  const manifest = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(join(rootDir, 'package-lock.json'), 'utf8'))
  const subpackages = []
  for (const entry of readdirSync(join(rootDir, 'plugins'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = join(rootDir, 'plugins', entry.name, 'package.json')
    let pkg = null
    let error = null
    try {
      pkg = JSON.parse(readFileSync(file, 'utf8'))
    } catch (cause) {
      error = cause?.message ?? String(cause)
    }
    subpackages.push({ dir: entry.name, file, pkg, error })
  }
  return { manifest, lock, subpackages }
}

export function validateLocalVersionFiles({ manifest, lock, subpackages }) {
  const failures = []
  const version = manifest?.version
  if (typeof version !== 'string' || !SEMVER_RE.test(version)) {
    failures.push(`root version is SemVer: ${String(version)}`)
  }
  for (const entry of subpackages) {
    if (entry.error !== null || entry.pkg === null) {
      failures.push(`${entry.dir} package.json is readable: ${entry.error ?? 'invalid manifest'}`)
      continue
    }
    if (entry.pkg.version !== version) {
      failures.push(`${entry.dir} version follows root: got ${entry.pkg.version}, expected ${version}`)
    }
  }
  if (lock?.version !== version) {
    failures.push(`package-lock.json root version follows root: got ${String(lock?.version)}, expected ${version}`)
  }
  const lockedRoot = lock?.packages?.['']
  if (!lockedRoot || lockedRoot.version !== version) {
    failures.push(`package-lock.json packages[""].version follows root: got ${String(lockedRoot?.version)}, expected ${version}`)
  }
  return { version, failures }
}
