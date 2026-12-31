#!/usr/bin/env node
/**
 * Release metadata gate. Run after the release commit T is tagged and the
 * follow-up metadata commit M has written T's SHA into market/index.json.
 *
 * Checks every active and yanked market entry:
 *   - active/yanked lists are mutually exclusive
 *   - versions are SemVer and source is the official pinned Git repository
 *   - the recorded commit is a full 40-character SHA that exists and is reachable
 *   - tag `v<version>` points at the recorded commit
 *   - package.json inside that commit declares the same package name and version
 *   - yanked entries include a non-empty reason
 *   - the current package version appears in the market index
 *
 * Run: npm run verify:release
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateMarketMetadata } from './market-validation.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const index = JSON.parse(readFileSync(resolve(root, 'market/index.json'), 'utf8'))
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const failures = validateMarketMetadata({ index, manifest, git, requireCurrent: true })

// Also require every committed subpackage manifest to name the same version as
// the root package at the published commit. The git fixture tests cover the
// per-commit package name/version checks themselves.
for (const plugin of index.plugins ?? []) {
  for (const item of [...(plugin.versions ?? []), ...(plugin.yanked ?? [])]) {
    const commit = item?.source?.commit
    if (!/^[0-9a-f]{40}$/u.test(commit ?? '')) continue
    try {
      const pluginsTree = git(['ls-tree', '--name-only', `${commit}:plugins`])
      if (pluginsTree.trim() !== '') {
        for (const dir of pluginsTree.split(/\r?\n/u).filter(Boolean)) {
          try {
            const sub = JSON.parse(git(['show', `${commit}:plugins/${dir}/package.json`]))
            if (sub.version !== item.version) {
              failures.push(`market ${plugin.name}@${item.version}: plugins/${dir}/package.json at ${commit.slice(0, 12)} declares ${sub.version}`)
            }
          } catch {
            // Not every directory under plugins/ needs to be a subpackage manifest.
          }
        }
      }
    } catch {
      // Existing commits may predate the plugins/ tree; the root manifest is still required.
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
const plugin = (index.plugins ?? []).find(item => item?.name === manifest.name)
const activeText = (plugin?.versions ?? []).map(item => item.version).join(', ')
const yankedText = (plugin?.yanked ?? []).length === 0 ? 'none' : plugin.yanked.map(item => item.version).join(', ')
console.log(`OK — market active [${activeText}] and yanked [${yankedText}] metadata matches tags, package names and package versions`)
