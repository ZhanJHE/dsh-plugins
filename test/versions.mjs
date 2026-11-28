/**
 * Version policy check: every subpackage and the market index follow the root.
 * Run: node test/versions.mjs
 */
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
  }
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log(`OK — all subpackages and market entries use ${version}`)
