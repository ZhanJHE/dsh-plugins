/**
 * Injection policy check: the root row waits only for the carriers every
 * feature needs, feature-specific services stay on their sub-plugin, and the
 * diagnostics value is published through `ctx.provide()` instead of `inject`.
 * Run: node test/inject.mjs
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const readText = file => readFileSync(join(root, file), 'utf8')

const { ROOT_REQUIRED_SERVICES, CONTEXT_VALUES } = await import(
  pathToFileURL(join(root, 'architecture', 'contract.mjs')).href
)

const rootSource = readText('index.js')
const declared = /export const inject = \[([^\]]*)\]/u.exec(rootSource)
check(declared !== null, 'index.js declares a literal inject array')
const actual = [...(declared?.[1] ?? '').matchAll(/['"]([^'"]+)['"]/gu)].map(match => match[1])
check(
  JSON.stringify([...actual].sort()) === JSON.stringify([...ROOT_REQUIRED_SERVICES].sort()),
  `root inject is ${actual.join(',') || 'none'}, contract says ${ROOT_REQUIRED_SERVICES.join(',')}`,
)

// Every service the root waits for must be used by at least one feature; the
// root must not wait for something no sub-plugin asks for.
const featureServices = new Set()
for (const entry of readdirSync(join(root, 'plugins'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const source = readText(`plugins/${entry.name}/index.js`)
  for (const match of source.matchAll(/export const inject = \[([^\]]*)\]/gu)) {
    for (const token of match[1].match(/['"]([^'"]+)['"]/gu) ?? []) featureServices.add(token.slice(1, -1))
  }
}
for (const name of ROOT_REQUIRED_SERVICES) {
  check(featureServices.has(name), `root service ${name} is requested by at least one feature`)
}

// Diagnostics travel as context values, published by the root and read with
// the non-throwing form so a missing value never gates activation.
for (const name of CONTEXT_VALUES) {
  check(rootSource.includes(`ctx.provide('${name}'`), `index.js publishes the ${name} context value`)
  check(!declared?.[1]?.includes(name), `root inject must not carry the ${name} context value`)
}
const controlSource = readText('plugins/ck-control/index.js')
for (const name of CONTEXT_VALUES) {
  check(controlSource.includes(`ctx.get('${name}', false)`), `ck-control reads ${name} without throwing`)
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — root inject (${actual.join(', ')}) matches the contract; ${CONTEXT_VALUES.length} context value(s) wired`)
