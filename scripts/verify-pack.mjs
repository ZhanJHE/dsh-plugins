/**
 * Pack check: the published file list must carry every file the runtime reads.
 * A missing locale, icon, detail document or patch silently breaks the Plugin
 * Manager display while installation still succeeds.
 *
 * Run: node scripts/verify-pack.mjs
 */
import { execSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Windows needs the shell for npm.cmd; the command string is fixed, no user input.
const raw = execSync('npm pack --dry-run --json', {
  cwd: repo,
  encoding: 'utf8',
  timeout: 120000,
})
const parsed = JSON.parse(raw)
const files = (parsed[0]?.files ?? []).map(entry => entry.path)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

const required = [
  'package.json',
  'cordis.patch.yml',
  'icon.svg',
  'README.md',
]
for (const file of required) check(files.includes(file), `packed files include ${file}`)

const prefixes = ['locale/', 'docs/', 'plugins/', 'presets/', 'skills/', 'shared/', 'architecture/', 'audit/', 'test/', '开发文档/', 'scripts/']
for (const prefix of prefixes) {
  check(files.some(file => file.startsWith(prefix)), `packed files include ${prefix}`)
}

check(files.some(file => /^locale\/[^/]+\.json$/u.test(file)), 'packed files include a locale JSON')
check(files.some(file => entryPath(file, 'docs/DETAIL.md')), 'packed files include docs/DETAIL.md')
check(files.some(file => entryPath(file, 'docs/DETAIL.zh.md')), 'packed files include docs/DETAIL.zh.md')
check(files.some(file => entryPath(file, 'docs/preview.svg')), 'packed files include docs/preview.svg')
for (const file of [
  'shared/terminal-text.js',
  'shared/file-store.js',
  'shared/timers.js',
  'shared/skill-overrides.js',
  'test/compat.mjs',
  'test/verify-runtime.mjs',
  'test/verify-gates.mjs',
  'test/doc-counts.mjs',
  'test/test-runner.mjs',
  'test/boundary-inputs.mjs',
  'test/http.mjs',
  'scripts/verify-common.mjs',
  'scripts/doc-counts.mjs',
  'scripts/sync-doc-counts.mjs',
  'scripts/test-manifest.mjs',
  'scripts/run-tests.mjs',
  'scripts/verify-runtime.mjs',
  'scripts/verify-browser.mjs',
  'scripts/verify-release.mjs',
  'scripts/market-validation.mjs',
  'scripts/version-policy.mjs',
  'docs/REAL-HOST-CI.md',
  'plugins/remote-relay/store.js',
  'plugins/token-usage/scanner.js',
  'plugins/token-usage/revision.js',
  'plugins/token-usage/test/windows.mjs',
  'plugins/token-usage/test/migration.mjs',
  'plugins/token-usage/test/client-clock.mjs',
  'plugins/token-usage/test/timers.mjs',
  'plugins/remote-relay/test/client.mjs',
  'plugins/btw/README.md',
  'plugins/project-memory/store.js',
  'plugins/project-memory/extract.js',
  'plugins/project-memory/indexer.js',
  'plugins/project-memory/prompt.js',
  'plugins/project-memory/README.md',
  'plugins/project-memory/test/store.mjs',
  'plugins/project-memory/test/extract.mjs',
  'plugins/project-memory/test/indexer.mjs',
  'plugins/project-memory/test/prompt.mjs',
  'plugins/project-memory/test/host.mjs',
  'plugins/project-memory/test/client.mjs',
  'shared/llm.js',
  'test/llm.mjs',
  'plugins/follow-up/store.js',
  'plugins/follow-up/suggest.js',
  'plugins/follow-up/README.md',
  'plugins/follow-up/test/suggest.mjs',
  'plugins/follow-up/test/store.mjs',
  'plugins/follow-up/test/host.mjs',
  'plugins/follow-up/test/client.mjs',
  'plugins/generative-ui/store.js',
  'plugins/generative-ui/schema.js',
  'plugins/generative-ui/README.md',
  'plugins/generative-ui/test/schema.mjs',
  'plugins/generative-ui/test/store.mjs',
  'plugins/generative-ui/test/host.mjs',
  'plugins/generative-ui/test/client.mjs',
  'plugins/skill-pack/README.md',
]) {
  check(files.includes(file), `packed files include ${file}`)
}
for (const retired of ['index.js', 'client.js']) {
  check(!files.includes(retired), `packed files omit retired root ${retired}`)
}
const { PRESETS, SUBPACKAGES } = await import('../architecture/contract.mjs')
for (const preset of PRESETS) {
  if (preset.skillFile !== undefined) {
    check(files.includes(preset.skillFile), `packed files include preset skill ${preset.skillFile}`)
  }
  if (preset.referencesDir !== undefined) {
    check(files.some(file => file.startsWith(`${preset.referencesDir}/`)),
      `packed files include reference documents for ${preset.id}`)
  }
}
for (const entry of SUBPACKAGES) {
  const prefix = `plugins/${entry.dir}/`
  for (const name of ['package.json', 'index.js', 'icon.svg', 'locale/en.json', 'locale/zh.json']) {
    check(files.includes(prefix + name), `packed files include ${prefix}${name}`)
  }
  if (entry.client) check(files.includes(prefix + 'client.js'), `packed files include ${prefix}client.js`)
}

function entryPath(file, target) {
  return file === target
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log(`OK — npm pack carries ${files.length} files including the runtime, display and audit assets`)
