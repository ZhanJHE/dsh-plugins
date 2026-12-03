#!/usr/bin/env node
/**
 * Validate the checked-in `skills/` pack.
 *
 * Fails on: unparsable frontmatter, a duplicate or non-kebab skill name, a name
 * that disagrees with its directory, an absolute pool path, a dangling
 * `../pool/<leaf>/SKILL.md` link, and a pool directory without SKILL.md.
 * Unused pool leaves are reported as warnings only.
 */
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanSkillRoot } from '../plugins/skill-pack/skill-source.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS = join(ROOT, 'skills')
const POOL = join(SKILLS, 'pool')
const POOL_LINK = /\.\.\/pool\/([^/)\s]+)\/SKILL\.md/gu
const FORBIDDEN = [
  ['absolute pool path', /research-plugins-pool/u],
  ['absolute Windows link', /\]\(\s*(?:[A-Za-z]:[\\/]|file:)/u],
  ['home-relative link', /\]\(~[\\/]/u],
]

const errors = []
const warnings = []

const { skills, errors: scanErrors, complete } = await scanSkillRoot(SKILLS)
if (!complete) errors.push('discovery was incomplete; a skill file could not be read')
for (const failure of scanErrors) errors.push(`${relative(ROOT, failure.file)}: ${failure.message}`)

if (skills.length === 0) errors.push('no skills found under skills/')

const leafNames = new Set()
const referenced = new Set()
for (const skill of skills) {
  const rel = relative(ROOT, skill.file).replaceAll('\\', '/')
  const expected = rel.endsWith('/SKILL.md') ? rel.split('/').at(-2) : rel.split('/').at(-1).replace(/\.md$/u, '')
  if (skill.name !== expected) errors.push(`${rel}: name ${skill.name} does not match its path`)

  const text = await readFile(skill.file, 'utf8')
  for (const [label, pattern] of FORBIDDEN) {
    if (pattern.test(text)) errors.push(`${rel}: ${label}`)
  }
  for (const match of text.matchAll(POOL_LINK)) {
    referenced.add(match[1])
    if (!existsSync(join(POOL, match[1], 'SKILL.md'))) errors.push(`${rel}: dangling pool link ${match[1]}`)
  }
}

if (existsSync(POOL)) {
  const { readdirSync } = await import('node:fs')
  for (const entry of readdirSync(POOL, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    leafNames.add(entry.name)
    if (!existsSync(join(POOL, entry.name, 'SKILL.md'))) errors.push(`skills/pool/${entry.name}: missing SKILL.md`)
  }
  for (const name of leafNames) if (!referenced.has(name)) warnings.push(`skills/pool/${name}: not referenced by any skill`)
  for (const name of referenced) if (!leafNames.has(name)) errors.push(`skills/pool/${name}: linked but not present`)
} else {
  errors.push('skills/pool is missing')
}

for (const warning of warnings) console.warn(`warn: ${warning}`)
for (const error of errors) console.error(`error: ${error}`)

if (errors.length > 0) {
  console.error(`\nFAILED — ${errors.length} error(s), ${warnings.length} warning(s)`)
  process.exitCode = 1
} else {
  const enabled = skills.filter(skill => skill.invocation.modelInvocable || skill.invocation.userInvocable).length
  console.log(`OK — ${skills.length} skills (${enabled} enabled), ${leafNames.size} pool leaves, ${referenced.size} linked, ${warnings.length} warning(s)`)
}
