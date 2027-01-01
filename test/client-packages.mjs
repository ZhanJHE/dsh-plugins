/**
 * Each client-capable subpackage is its own DSH Loader component and registers
 * its own browser factory. Execute every factory with stubs and verify the
 * manifest promises the same package id, ./client export and dsh.client row.
 * Run: node test/client-packages.mjs
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const { CLIENT_SUBPACKAGES, SUBPACKAGES, packageNameOf } = await import(
  pathToFileURL(join(root, 'architecture', 'contract.mjs')).href
)
const React = {
  Component: class {}, createElement: () => ({}), useState: () => [], useEffect: () => {},
  useMemo: () => ({}), useCallback: fn => fn, useRef: () => ({ current: null }),
  memo: fn => fn, Fragment: 'Fragment',
}
const requiredDeps = [
  '@deepseek-ai/dsh-client-ui-conversation',
  '@deepseek-ai/dsh-client-locale',
  '@deepseek-ai/dsh-client-ui-layout',
  '@deepseek-ai/dsh-client-ui-sidebar',
]
const turnTailDeps = ['@deepseek-ai/dsh-client-ui-chat']
const requiredDepsByDir = {
  'follow-up': turnTailDeps,
  'generative-ui': turnTailDeps,
  'project-memory': ['@deepseek-ai/dsh-client-ui-plugin-manager'],
}
const previousWindow = globalThis.window

try {
  for (const entry of SUBPACKAGES) {
    const dir = `plugins/${entry.dir}`
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'))
    const packageName = packageNameOf(entry.dir)
    check(manifest.name === packageName, `${dir} manifest name is ${packageName}`)
    check(manifest.exports?.['.'] === './index.js', `${dir} exports its Host entry`)
    check(manifest.exports?.['./locale/*.json'] === './locale/*.json', `${dir} exports locale metadata`)
    check(manifest.exports?.['./icon'] === './icon.svg', `${dir} exports an icon`)
    check(existsSync(join(root, dir, 'icon.svg')), `${dir} icon.svg exists`)
    check(existsSync(join(root, dir, 'locale', 'zh.json')), `${dir} zh locale exists`)
    check(existsSync(join(root, dir, 'locale', 'en.json')), `${dir} en locale exists`)
    if (!entry.client) {
      check(manifest.dsh?.client === undefined, `${dir} host-only package declares no dsh.client`)
      check(manifest.exports?.['./client'] === undefined, `${dir} host-only package exports no client`)
      continue
    }
    check(manifest.exports?.['./client'] === './client.js', `${dir} exports ./client`)
    check(manifest.dsh?.client?.platform === 'web', `${dir} declares a web dsh.client`)
    check(manifest.dsh?.client?.immediately === true, `${dir} dsh.client is stage-one prefetch`)
    for (const dep of [...requiredDeps, ...(requiredDepsByDir[entry.dir] ?? [])]) {
      check(manifest.dsh?.client?.inject?.includes(dep), `${dir} dsh.client.inject includes ${dep}`)
    }
    const source = readFileSync(join(root, dir, 'client.js'), 'utf8')
    const captured = {}
    globalThis.window = {
      __ModuleLoader__: { load(entry) { captured.id = entry.id; captured.factory = entry.factory } },
      localStorage: { getItem: () => null, setItem() {} },
      setTimeout, clearTimeout,
    }
    try {
      eval(source)
      check(captured.id === packageName, `${dir} factory id is ${captured.id}, expected ${packageName}`)
      check(typeof captured.factory === 'function', `${dir} factory registered`)
      if (typeof captured.factory === 'function') {
        let mod
        try {
          mod = captured.factory(name => name === 'react' ? React : {})
          check(true, `${dir} factory executes without throwing`)
        } catch (error) {
          check(false, `${dir} factory executes without throwing — ${error.message}`)
        }
        if (mod !== undefined) {
          check(typeof mod.apply === 'function', `${dir} factory exports apply`)
          check(Array.isArray(mod.inject), `${dir} factory exports an inject array`)
        }
      }
    } catch (error) {
      check(false, `${dir} client.js evaluates — ${error.message}`)
    } finally {
      globalThis.window = previousWindow
    }
  }

  const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  check(rootManifest.dsh?.client === undefined, 'root bundle no longer declares dsh.client')
  check(rootManifest.exports?.['./client'] === undefined, 'root bundle no longer exports ./client')
  check(!rootManifest.files?.includes('client.js'), 'root package files omit the retired merged client.js')
  check(existsSync(join(root, 'client.js')) === false, 'root merged client.js is removed')
  check(CLIENT_SUBPACKAGES.length === 9, `expected 9 client subpackages, got ${CLIENT_SUBPACKAGES.length}`)
} finally {
  globalThis.window = previousWindow
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — ${CLIENT_SUBPACKAGES.length} standalone client packages register their own factories`)
