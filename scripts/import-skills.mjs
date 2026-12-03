#!/usr/bin/env node
/**
 * One-shot import of the local DSH skill directories into this repository.
 *
 * Copies `$DSH_HOME/skills/*` to `skills/` and `$DSH_HOME/research-plugins-pool`
 * to `skills/pool/`, then rewrites every absolute pool link to the relative
 * form `../pool/<leaf>/SKILL.md` that the pack resolves from each skill's base
 * directory. Re-running with --force refreshes the copies.
 *
 * Kept in the repo so a later re-sync is one command instead of a manual copy.
 */
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEST = join(ROOT, 'skills')
const DSH_HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')

const EN_SENTENCE_OLD = "Select the skill matching the user's need, then read its `SKILL.md` via the absolute link below. The pool directory is not registered as skills, so always load a leaf by its full path."
const EN_SENTENCE_NEW = "Select the skill matching the user's need, then read its `SKILL.md` through the relative link below, resolved from this skill's directory. The pool directory is not registered as a skill, so load a leaf by that path."
const CN_SENTENCE = /需要具体叶子技能时，先加载对应的 `\*-skills` 汇总技能，里面用绝对路径链接到 `~\/\.dsh\/research-plugins-pool` 的 \d+ 个叶子技能。/u

function parseArgs(argv) {
  const options = { force: false, from: join(DSH_HOME, 'skills'), pool: join(DSH_HOME, 'research-plugins-pool') }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--force') options.force = true
    else if (arg === '--from') options.from = resolve(argv[++index] ?? '')
    else if (arg === '--pool') options.pool = resolve(argv[++index] ?? '')
    else throw new Error(`unknown argument: ${arg}`)
  }
  return options
}

function copyEntry(source, target, force) {
  if (existsSync(target) && !force) return false
  cpSync(source, target, { recursive: true, force: true })
  return true
}

/** Absolute pool prefixes in both slash styles, longest first. */
function poolPrefixes(pool) {
  const normalized = pool.replaceAll('\\', '/')
  return [
    `${pool}\\`,
    `${normalized}/`,
    '~/.dsh/research-plugins-pool/',
    '.dsh/research-plugins-pool/',
  ]
}

function rewriteFile(file, prefixes, leafCount) {
  const before = readFileSync(file, 'utf8')
  let after = before
  let links = 0
  for (const prefix of prefixes) {
    const parts = after.split(prefix)
    links += parts.length - 1
    after = parts.join('../pool/')
  }
  if (after.includes(EN_SENTENCE_OLD)) after = after.split(EN_SENTENCE_OLD).join(EN_SENTENCE_NEW)
  after = after.replace(CN_SENTENCE, `需要具体叶子技能时，先加载对应的 \`*-skills\` 汇总技能，里面用相对路径链接到本仓库 \`skills/pool\` 的 ${leafCount} 个叶子技能。`)
  if (after !== before) writeFileSync(file, after, 'utf8')
  return links
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!existsSync(options.from)) throw new Error(`skill source not found: ${options.from}`)
  if (!existsSync(options.pool)) throw new Error(`leaf pool not found: ${options.pool}`)

  let copied = 0
  for (const name of readdirSync(options.from)) {
    const source = join(options.from, name)
    if (!statSync(source).isDirectory() && !name.endsWith('.md')) continue
    if (copyEntry(source, join(DEST, name), options.force)) copied += 1
  }

  const poolCopied = copyEntry(options.pool, join(DEST, 'pool'), options.force)
  const leafCount = readdirSync(join(DEST, 'pool'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(DEST, 'pool', entry.name, 'SKILL.md'))).length

  const prefixes = poolPrefixes(options.pool)
  let files = 0
  let links = 0
  for (const name of readdirSync(DEST)) {
    const file = join(DEST, name, 'SKILL.md')
    if (!existsSync(file)) continue
    files += 1
    links += rewriteFile(file, prefixes, leafCount)
  }

  console.log(`imported ${copied} skill entries, pool ${poolCopied ? 'copied' : 'kept'} (${leafCount} leaves)`)
  console.log(`rewrote ${links} pool links across ${files} SKILL.md files`)
  const leftover = readdirSync(DEST).filter(name => existsSync(join(DEST, name, 'SKILL.md')))
    .filter(name => readFileSync(join(DEST, name, 'SKILL.md'), 'utf8').includes('research-plugins-pool'))
  if (leftover.length > 0) {
    console.error(`still referencing the old pool path: ${leftover.join(', ')}`)
    process.exitCode = 1
  }
}

try {
  main()
} catch (error) {
  console.error(`import-skills: ${error.message}`)
  process.exitCode = 1
}
