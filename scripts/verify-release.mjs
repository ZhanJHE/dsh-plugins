#!/usr/bin/env node
/**
 * Release metadata gate. Run after the release commit T is tagged and the
 * follow-up metadata commit M has written T's SHA into market/index.json.
 *
 * Checks for every market version entry:
 *   - the recorded commit exists and matches the tag `v<version>`
 *   - the package.json inside that commit declares the same version
 *   - the commit is reachable from HEAD
 *
 * Run: npm run verify:release
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const index = JSON.parse(readFileSync(resolve(root, 'market/index.json'), 'utf8'))
const plugin = (index.plugins ?? []).find(item => item?.name === manifest.name)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

check(plugin !== undefined, `market index has no entry for ${manifest.name}`)
const versions = Array.isArray(plugin?.versions) ? plugin.versions : []
const yanked = Array.isArray(plugin?.yanked) ? plugin.yanked : []
check(plugin?.yanked === undefined || Array.isArray(plugin.yanked), 'market yanked list must be an array when present')
const all = [
  ...versions.map(item => ({ item, state: 'active' })),
  ...yanked.map(item => ({ item, state: 'yanked' })),
]
check(versions.length > 0, 'market index lists no active versions')
check(all.some(({ item }) => String(item?.version ?? '') === manifest.version),
  `market index does not contain the current package version ${manifest.version}; publish T/tag and metadata commit M first`)
const seen = new Set()
for (const { item, state } of all) {
  const version = String(item?.version ?? '')
  const commit = item?.source?.commit
  check(!seen.has(version), `market ${version}: version appears more than once across active and yanked lists`)
  seen.add(version)
  check(item?.source?.type === 'git' && item?.source?.url === 'https://github.com/ZhanJHE/dsh-plugins.git',
    `market ${version}: source must be the official pinned Git repository`)
  if (state === 'yanked') {
    check(typeof item?.reason === 'string' && item.reason.trim() !== '', `market ${version}: yanked entry needs a reason`)
  }
  check(/^[a-f0-9]{40}$/u.test(commit ?? ''), `market ${version}: source.commit is not a full 40-character SHA`)
  if (!/^[a-f0-9]{40}$/u.test(commit ?? '')) continue
  let exists = true
  try { git(['cat-file', '-e', `${commit}^{commit}`]) } catch { exists = false }
  check(exists, `market ${version}: commit ${commit} does not exist`)
  if (!exists) continue
  try {
    git(['merge-base', '--is-ancestor', commit, 'HEAD'])
  } catch {
    check(false, `market ${version}: commit ${commit} is not reachable from HEAD`)
  }
  try {
    const tagged = git(['rev-parse', `v${version}^{commit}`])
    check(tagged === commit, `market ${version}: tag v${version} points to ${tagged}, not ${commit}`)
  } catch {
    check(false, `market ${version}: tag v${version} does not exist (release commit T should be tagged before the metadata commit)`)
  }
  try {
    const packaged = JSON.parse(git(['show', `${commit}:package.json`]))
    check(packaged.version === version, `market ${version}: package.json at ${commit.slice(0, 12)} declares ${packaged.version}`)
  } catch {
    check(false, `market ${version}: cannot read package.json at ${commit}`)
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
const activeText = versions.map(item => item.version).join(', ')
const yankedText = yanked.length === 0 ? 'none' : yanked.map(item => item.version).join(', ')
console.log(`OK — market active [${activeText}] and yanked [${yankedText}] commit(s) match tag and package.json`)
