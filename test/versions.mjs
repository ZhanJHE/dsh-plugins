/**
 * Version policy check: every subpackage and the market index follow the root.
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

for (const entry of readdirSync(join(root, 'plugins'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const pkg = readJson(`plugins/${entry.name}/package.json`)
  check(pkg.version === version, `${entry.name} version follows root: got ${pkg.version}, expected ${version}`)
}

const index = readJson('market/index.json')
for (const plugin of index.plugins ?? []) {
  for (const item of plugin.versions ?? []) {
    check(item.version === version, `market index version follows root: got ${item.version}, expected ${version}`)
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
      }
    }
  }
}

// Copy that states a plugin count must follow the contract, not a stale number.
const { FEATURES } = await import(new URL('../architecture/contract.mjs', import.meta.url).href)
const count = FEATURES.length
const texts = [
  ['market/index.json', JSON.stringify(index)],
  ...['zh', 'en'].map(locale => [`locale/${locale}.json`, readJson(`locale/${locale}.json`).meta?.description ?? '']),
]
for (const [label, text] of texts) {
  for (const match of text.matchAll(/(\d+)\s*(?:个|local plugins)/gu)) {
    check(Number(match[1]) === count, `${label} states ${match[1]} plugins, contract has ${count}`)
  }
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log(`OK — all subpackages and market entries use ${version}`)
