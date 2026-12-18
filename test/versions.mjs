/**
 * Version policy check: local subpackages follow the root; published market
 * entries point at commits whose own manifest declares the same version.
 * An unpublished root version may be ahead of the last stable market entry.
 * Run: node test/versions.mjs
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const version = readJson('package.json').version
check(/^\d+\.\d+\.\d+$/.test(version), `root version is SemVer: ${version}`)
const semver = value => {
  if (typeof value !== 'string' || !/^\d+\.\d+\.\d+$/u.test(value)) return null
  return value.split('.').map(Number)
}
const rootParts = semver(version)
const atMostRoot = candidate => {
  const parts = semver(candidate)
  if (rootParts === null || parts === null) return false
  for (let index = 0; index < 3; index += 1) {
    if (parts[index] < rootParts[index]) return true
    if (parts[index] > rootParts[index]) return false
  }
  return true
}

for (const entry of readdirSync(join(root, 'plugins'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const pkg = readJson(`plugins/${entry.name}/package.json`)
  check(pkg.version === version, `${entry.name} version follows root: got ${pkg.version}, expected ${version}`)
}

const index = readJson('market/index.json')
for (const plugin of index.plugins ?? []) {
  for (const item of plugin.versions ?? []) {
    check(semver(item.version) !== null && atMostRoot(item.version),
      `market index version is valid and not ahead of root: got ${item.version}, root ${version}`)
    const commit = item.source?.commit
    check(/^[0-9a-f]{40}$/u.test(commit ?? ''), `market index commit is a full SHA: ${commit}`)
    if (/^[0-9a-f]{40}$/u.test(commit ?? '')) {
      let exists = false
      try {
        // `git rev-parse <40 hex>` echoes any syntactically valid SHA even when
        // the object does not exist. Ask Git for the object itself instead.
        execFileSync('git', ['cat-file', '-e', `${commit}^{commit}`], { cwd: root, encoding: 'utf8' })
        exists = true
      } catch {
        check(false, `market index commit exists as a Git commit: ${commit}`)
      }
      if (exists) {
        try {
          execFileSync('git', ['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: root, encoding: 'utf8' })
        } catch {
          check(false, `market index commit is reachable from HEAD: ${commit}`)
        }
        try {
          const published = JSON.parse(execFileSync('git', ['show', `${commit}:package.json`], { cwd: root, encoding: 'utf8' }))
          check(published.name === plugin.name,
            `market ${item.version}: package at ${commit.slice(0, 12)} names ${published.name}, expected ${plugin.name}`)
          check(published.version === item.version,
            `market ${item.version}: package.json at ${commit.slice(0, 12)} declares ${published.version}`)
        } catch {
          check(false, `market ${item.version}: cannot read package.json at ${commit}`)
        }
      }
    }
  }
}

// Copy that states a plugin count must follow the contract, not a stale number.
const { PRESETS, SUBPACKAGES, TOGGLABLE_IDS } = await import(new URL('../architecture/contract.mjs', import.meta.url).href)
const expectedCounts = {
  features: SUBPACKAGES.length,
  switchable: TOGGLABLE_IDS.length,
  presets: PRESETS.length,
}
const countPatterns = {
  features: [
    /(\d+)\s*(?:项|个)?\s*(?:DSH\s*)?(?:功能|独立组件|组件)(?!\s*预设)/gu,
    /(\d+)\s+(?:DSH\s+)?(?:features?|components?|independent components?)\b/giu,
  ],
  switchable: [
    /(\d+)\s*(?:项|个)?\s*(?:可独立开关|可独立切换|独立开关)/gu,
    /(\d+)\s+(?:independently switchable|switchable independently)\b/giu,
  ],
  presets: [
    /(\d+)\s*(?:项|个)?\s*(?:Agent\s*)?预设/gu,
    /(\d+)\s+(?:Agent\s+)?presets?\b/giu,
  ],
}
const texts = [
  // The market description belongs to the published release. While the root is
  // an unpublished next version, only check descriptions for the same version;
  // the release commit M puts the new description and version in place together.
  ...(index.plugins ?? []).filter(plugin => (plugin.versions ?? []).some(item => item.version === version))
    .flatMap(plugin => Object.entries(plugin.description ?? {}).map(([locale, description]) =>
      [`market/index.json[${plugin.name}].description.${locale}`, description])),
  ...['zh', 'en'].map(locale => [`locale/${locale}.json meta.description`, readJson(`locale/${locale}.json`).meta?.description ?? '']),
  ['package.json description', readJson('package.json').description ?? ''],
]
for (const [label, text] of texts) {
  for (const [kind, patterns] of Object.entries(countPatterns)) {
    const matches = patterns.flatMap(pattern => [...text.matchAll(pattern)])
    check(matches.length > 0, `${label} states the ${kind} count`)
    for (const match of matches) {
      check(Number(match[1]) === expectedCounts[kind],
        `${label} states "${match[0].trim()}" (${match[1]} ${kind}), contract expects ${expectedCounts[kind]}`)
    }
  }
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
const published = (index.plugins ?? []).flatMap(plugin => (plugin.versions ?? []).map(item => `${plugin.name}@${item.version}`))
console.log(`OK — all subpackages use ${version}; published market metadata verified: ${published.join(', ')}`)
