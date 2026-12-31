/**
 * Wiring regressions for @local/skill-pack against the real repository pack.
 *
 * A stub `skills` registry records the provider; the provider is then read
 * exactly as DSH reads it. No Host required.
 *
 * Run: node plugins/skill-pack/test/wiring.mjs
 */
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SKILL_ROOT, apply, inject } from '../index.js'

let failures = 0
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  if (ok) {
    console.log(`ok   ${name}`)
  } else {
    failures += 1
    console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
  }
}

const previousHome = process.env.DSH_HOME
const tempHome = await mkdtemp(join(tmpdir(), 'skill-pack-wiring-'))
process.env.DSH_HOME = tempHome

const warnings = []
let provider = null
const providerAbort = new AbortController()
const ctx = {
  logger: { warn: message => warnings.push(message) },
  skills: {
    registerProvider: factory => {
      provider = factory({ signal: providerAbort.signal, invalidate: () => {} })
      return () => {}
    },
  },
}

apply(ctx)
check('inject asks only for the skills service', inject, ['skills'])
check('provider registered', provider !== null, true)
check('provider name', provider?.name, 'ck-pack')
check('pack root points at the repository', SKILL_ROOT.replaceAll('\\', '/').endsWith('/skills/'), true)

const observation = await provider.list({})
check('every checked-in skill is advertised', observation.candidates.length, 31)
check('discovery is complete', observation.complete, true)
check('no warnings on a clean pack', warnings, [])
check('every candidate is bundled rank 600 from ck-pack', observation.candidates.every(candidate =>
  candidate.provider === 'ck-pack' && candidate.source === 'bundled' && candidate.rank === 600), true)
check('every candidate carries a real instruction path',
  observation.candidates.every(candidate => typeof candidate.path === 'string' && existsSync(candidate.path)), true)
check('resource base is a directory', observation.candidates.every(candidate => candidate.resourceBase?.kind === 'directory'), true)

const arxiv = observation.candidates.find(candidate => candidate.name === 'arxiv-mcp')
check('arxiv-mcp is model-visible and user-invocable', arxiv?.invocation, { modelInvocable: true, userInvocable: false })
check('a group skill stays disabled', observation.candidates.find(candidate => candidate.name === 'search-skills')?.invocation,
  { modelInvocable: false, userInvocable: false })

const definition = await provider.get(arxiv, {})
check('get() returns the body', definition.content.includes('# arXiv 论文工作流'), true)
check('get() strips the frontmatter', definition.content.startsWith('---'), false)
check('get() keeps the name', definition.name, 'arxiv-mcp')

const missing = await provider.get({ ...arxiv, locator: 'C:/definitely/missing/SKILL.md' }, {})
check('a removed file stops being loadable', missing, undefined)

providerAbort.abort()
if (previousHome === undefined) delete process.env.DSH_HOME
else process.env.DSH_HOME = previousHome
await rm(tempHome, { recursive: true, force: true })

if (failures > 0) {
  console.error(`\nFAILED — ${failures} check(s)`)
  process.exitCode = 1
} else {
  console.log('\nOK — skill-pack wiring checks passed')
}
