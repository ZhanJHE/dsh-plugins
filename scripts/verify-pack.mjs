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

const prefixes = ['locale/', 'docs/', 'bin/', 'lib/', 'plugins/', 'presets/', 'skills/', 'shared/', 'architecture/', 'audit/', 'test/', '开发文档/', 'scripts/']
for (const prefix of prefixes) {
  check(files.some(file => file.startsWith(prefix)), `packed files include ${prefix}`)
}

check(files.some(file => /^locale\/[^/]+\.json$/u.test(file)), 'packed files include a locale JSON')
check(files.some(file => entryPath(file, 'docs/DETAIL.md')), 'packed files include docs/DETAIL.md')
check(files.some(file => entryPath(file, 'docs/DETAIL.zh.md')), 'packed files include docs/DETAIL.zh.md')
check(files.some(file => entryPath(file, 'docs/preview.svg')), 'packed files include docs/preview.svg')
for (const file of [
  'bin/agent-bus.mjs',
  'bin/agent-bus.cmd',
  'bin/agent-bus',
  'lib/agent-bus/cli.mjs',
  'lib/agent-bus/client.mjs',
  'lib/agent-bus/broker.mjs',
  'lib/agent-bus/common.mjs',
  'lib/agent-bus/host.mjs',
  'shared/terminal-text.js',
  'shared/file-store.js',
  'shared/skill-overrides.js',
  'docs/AGENT-BUS.md',
  'test/agent-bus.mjs',
  'test/agent-bus-host.mjs',
  'test/http.mjs',
  'scripts/verify-runtime.mjs',
  'scripts/verify-browser.mjs',
  'scripts/export-legacy-memory.mjs',
  'scripts/verify-release.mjs',
  'plugins/terminal-cli/index.js',
  'plugins/terminal-cli/host.js',
  'plugins/terminal-cli/leases.js',
  'plugins/terminal-cli/cli.mjs',
  'plugins/terminal-cli/cli-lib.js',
  'plugins/terminal-cli/options.js',
  'plugins/terminal-cli/render.js',
  'plugins/terminal-cli/tui.js',
  'plugins/terminal-cli/exec-events.js',
  'plugins/terminal-cli/README.md',
  'plugins/terminal-cli/test/leases.mjs',
  'plugins/terminal-cli/test/host.mjs',
  'plugins/terminal-cli/test/cli.mjs',
  'plugins/agent-memory/index.js',
  'plugins/agent-memory/store.js',
  'plugins/agent-memory/model.js',
  'plugins/agent-memory/prompt.js',
  'plugins/agent-memory/scope.js',
  'plugins/agent-memory/legacy.js',
  'plugins/remote-relay/store.js',
  'plugins/token-usage/scanner.js',
  'plugins/token-usage/revision.js',
  'plugins/ck-control/update-state.js',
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
