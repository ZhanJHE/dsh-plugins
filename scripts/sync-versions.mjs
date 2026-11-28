#!/usr/bin/env node
/**
 * Align every subpackage version with the root bundle version.
 * Run from any directory: node scripts/sync-versions.mjs
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const pluginsDir = join(root, 'plugins')
let changed = 0

for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const file = join(pluginsDir, entry.name, 'package.json')
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  if (pkg.version === manifest.version) continue
  pkg.version = manifest.version
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`)
  changed += 1
}

console.log(`OK — aligned ${changed} subpackages to ${manifest.version}`)
