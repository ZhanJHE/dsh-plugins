/**
 * Version policy check: local subpackages, both package-lock root version
 * fields, and every active/yanked published market entry agree on package
 * identity, full commit SHA, reachability, tag target and manifest version.
 * An unpublished root version may be ahead of the last stable market entry.
 * Also exercises failure paths with isolated fixtures.
 * Run: node test/versions.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateMarketMetadata } from '../scripts/market-validation.mjs'
import { syncVersions } from '../scripts/sync-versions.mjs'
import { loadLocalVersionFiles, validateLocalVersionFiles } from '../scripts/version-policy.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = file => JSON.parse(readFileSync(join(root, file), 'utf8'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const local = loadLocalVersionFiles(root)
const version = local.manifest.version
const localResult = validateLocalVersionFiles(local)
for (const failure of localResult.failures) check(false, failure)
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

const index = readJson('market/index.json')
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
for (const plugin of index.plugins ?? []) {
  for (const item of [...(plugin.versions ?? []), ...(plugin.yanked ?? [])]) {
    check(semver(item.version) !== null && atMostRoot(item.version),
      `market index version is valid and not ahead of root: got ${item.version}, root ${version}`)
  }
}
for (const failure of validateMarketMetadata({ index, manifest: local.manifest, git, requireCurrent: false })) {
  check(false, failure)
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

// Regression fixtures: valid metadata passes; each mutated failure is rejected.
const pluginName = '@test/plugin'
const activeCommit = 'a'.repeat(40)
const oldCommit = 'b'.repeat(40)
const makeRepo = () => {
  const repo = {
    activeCommit,
    packageName: pluginName,
    packages: new Map([
      [activeCommit, { name: pluginName, version: '1.0.0' }],
      [oldCommit, { name: pluginName, version: '0.9.0' }],
    ]),
    tags: new Map([
      ['v1.0.0', activeCommit],
      ['v0.9.0', oldCommit],
    ]),
    commits: new Set([activeCommit, oldCommit]),
    reachable: new Set([activeCommit, oldCommit]),
  }
  repo.git = args => {
    const command = args[0]
    if (command === 'cat-file') {
      const commit = args[2].replace(/\^\{commit\}$/u, '')
      if (!repo.commits.has(commit)) throw new Error('missing commit')
      return ''
    }
    if (command === 'merge-base') {
      const commit = args[2]
      if (!repo.reachable.has(commit)) throw new Error('unreachable commit')
      return ''
    }
    if (command === 'rev-parse') {
      const tag = args[1].replace(/\^\{commit\}$/u, '')
      const commit = repo.tags.get(tag)
      if (!commit) throw new Error('missing tag')
      return `${commit}\n`
    }
    if (command === 'show') {
      const commit = args[1].replace(/:package\.json$/u, '')
      const pkg = repo.packages.get(commit)
      if (!pkg) throw new Error('missing package')
      return JSON.stringify(pkg)
    }
    throw new Error(`unexpected git command: ${args.join(' ')}`)
  }
  return repo
}
const makeMetadata = () => ({
  manifest: { name: pluginName, version: '1.0.0' },
  index: {
    plugins: [{
      name: pluginName,
      versions: [{
        version: '1.0.0',
        source: { type: 'git', url: 'https://github.com/ZhanJHE/dsh-plugins.git', commit: activeCommit },
      }],
      yanked: [{
        version: '0.9.0',
        source: { type: 'git', url: 'https://github.com/ZhanJHE/dsh-plugins.git', commit: oldCommit },
        yankedAt: 1797602117,
        reason: 'replaced',
      }],
    }],
  },
})
const validate = (metadata, repo, requireCurrent = true) => validateMarketMetadata({
  index: metadata.index,
  manifest: metadata.manifest,
  git: repo.git,
  requireCurrent,
})
const expectFailure = (label, pattern, mutate, repoMutation = null) => {
  const metadata = makeMetadata()
  const repo = makeRepo()
  if (mutate) mutate(metadata)
  if (repoMutation) repoMutation(repo)
  const reasons = validate(metadata, repo)
  check(reasons.length > 0 && reasons.some(reason => pattern.test(reason)),
    `fixture rejects ${label}: ${reasons.join(' | ') || 'no failure produced'}`)
}

check(validate(makeMetadata(), makeRepo()).length === 0, 'fixture accepts matching active and yanked metadata')
check(validate(makeMetadata(), makeRepo(), false).length === 0, 'fixture accepts published metadata without current-version requirement')
expectFailure('duplicate active/yanked version', /appears more than once/u, metadata => {
  metadata.index.plugins[0].yanked[0].version = '1.0.0'
})
expectFailure('yanked entry without reason', /yanked entry needs a non-empty reason/u, metadata => {
  metadata.index.plugins[0].yanked[0].reason = '   '
})
expectFailure('non-official source URL', /official pinned Git repository/u, metadata => {
  metadata.index.plugins[0].versions[0].source.url = 'https://example.invalid/repo.git'
})
expectFailure('short commit SHA', /full 40-character SHA/u, metadata => {
  metadata.index.plugins[0].versions[0].source.commit = 'abc123'
})
expectFailure('missing commit', /does not exist/u, null, repo => repo.commits.delete(activeCommit))
expectFailure('unreachable commit', /not reachable from HEAD/u, null, repo => repo.reachable.delete(activeCommit))
expectFailure('tag pointing to another commit', /tag v1\.0\.0 points to/u, null, repo => repo.tags.set('v1.0.0', oldCommit))
expectFailure('wrong package name inside commit', /names @wrong\/plugin/u, null, repo => {
  repo.packages.set(activeCommit, { name: '@wrong/plugin', version: '1.0.0' })
})
expectFailure('wrong package version inside commit', /declares 0\.5\.0/u, null, repo => {
  repo.packages.set(activeCommit, { name: pluginName, version: '0.5.0' })
})
expectFailure('current version absent from market', /does not contain the current package version/u, metadata => {
  metadata.index.plugins[0].versions[0].version = '0.8.0'
})

// Sync fixture: subpackage plus both lockfile version fields change; dependency
// resolution is preserved, and a mismatched lock version is rejected.
const fixtureRoot = mkdtempSync(join(tmpdir(), 'dsh-version-policy-'))
try {
  mkdirSync(join(fixtureRoot, 'plugins', 'alpha'), { recursive: true })
  const baseLock = {
    name: pluginName,
    version: '0.1.0',
    lockfileVersion: 3,
    requires: true,
    packages: {
      '': {
        name: pluginName,
        version: '0.1.0',
        dependencies: { alpha: '^1.2.3' },
      },
      'node_modules/alpha': {
        version: '1.2.3',
        resolved: 'https://registry.example.invalid/alpha-1.2.3.tgz',
      },
    },
  }
  writeFileSync(join(fixtureRoot, 'package.json'), `${JSON.stringify({
    name: pluginName,
    version: '1.2.3',
    dependencies: { alpha: '^1.2.3' },
  }, null, 2)}\n`)
  writeFileSync(join(fixtureRoot, 'plugins', 'alpha', 'package.json'), `${JSON.stringify({ name: '@local/alpha', version: '0.1.0' }, null, 2)}\n`)
  writeFileSync(join(fixtureRoot, 'package-lock.json'), `${JSON.stringify(baseLock, null, 2)}\n`)
  const synced = syncVersions(fixtureRoot)
  check(synced.version === '1.2.3' && synced.changedSubpackages === 1 && synced.lockChanged === true,
    'fixture sync updates one subpackage and lockfile')
  const afterSync = loadLocalVersionFiles(fixtureRoot)
  check(validateLocalVersionFiles(afterSync).failures.length === 0, 'fixture passes version validation after sync')
  check(afterSync.lock.version === '1.2.3' && afterSync.lock.packages[''].version === '1.2.3',
    'fixture sync aligns package-lock root version and packages[""].version')
  check(JSON.stringify(afterSync.lock.packages['node_modules/alpha']) === JSON.stringify(baseLock.packages['node_modules/alpha']),
    'fixture sync preserves dependency lock entries')
  check(JSON.stringify(afterSync.lock.packages[''].dependencies) === JSON.stringify(baseLock.packages[''].dependencies),
    'fixture sync preserves root dependency declarations')
  check(syncVersions(fixtureRoot).changedSubpackages === 0 && syncVersions(fixtureRoot).lockChanged === false,
    'fixture sync is idempotent')
  afterSync.lock.version = '0.0.0'
  check(validateLocalVersionFiles(afterSync).failures.some(reason => /package-lock\.json root version/u.test(reason)),
    'fixture rejects package-lock root version mismatch')
  afterSync.lock.version = '1.2.3'
  afterSync.lock.packages[''].version = '0.0.0'
  check(validateLocalVersionFiles(afterSync).failures.some(reason => /packages\[""\]\.version/u.test(reason)),
    'fixture rejects package-lock packages[""].version mismatch')
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true })
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
const published = (index.plugins ?? []).flatMap(plugin => [
  ...(plugin.versions ?? []).map(item => `${plugin.name}@${item.version}`),
  ...(plugin.yanked ?? []).map(item => `${plugin.name}@${item.version} (yanked)`),
])
console.log(`OK — all subpackages and package-lock use ${version}; active/yanked market metadata verified: ${published.join(', ')}`)
