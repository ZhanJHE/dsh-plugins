/**
 * Host API behavior regressions for @local/skills-manager.
 * No DSH Host is started: a fake skills registry reads the real temporary
 * files and the real override table, and the exported route functions run.
 *
 * Run: node plugins/skills-manager/test/api.mjs
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scratch = await mkdtemp(join(tmpdir(), 'skills-manager-api-'))
const previousHome = process.env.DSH_HOME
process.env.DSH_HOME = join(scratch, 'home')
try {
  const PLUGIN = new URL('../index.js', import.meta.url).href
  const SHARED = new URL('../../../shared/skill-overrides.js', import.meta.url).href
  const manager = await import(PLUGIN)
  const shared = await import(SHARED)
  const {
    listSkillView, setInvocation, dispatchPost, resolveSkillView, readInvocationPolicy, rewriteInvocation,
  } = manager

  let failures = 0
  const passed = []
  function check(name, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected)
    if (!ok) {
      failures += 1
      console.error(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`)
      return
    }
    passed.push(name)
  }
  async function rejects(name, operation, fragment, status) {
    try {
      await operation()
    } catch (error) {
      const ok = String(error?.message ?? '').includes(fragment)
        && (status === undefined || error?.status === status)
      if (!ok) {
        failures += 1
        console.error(`FAIL ${name}: unexpected error ${JSON.stringify({ status: error?.status, message: error?.message })}`)
        return
      }
      passed.push(name)
      return
    }
    failures += 1
    console.error(`FAIL ${name}: did not reject`)
  }
  const sha256 = text => createHash('sha256').update(text).digest('hex')

  // ---- real temporary skill files ------------------------------------------------
  const localFile = join(scratch, 'skills', 'local-bundled', 'SKILL.md')
  const baseFile = join(scratch, 'skills', 'global-shared', 'SKILL.md')
  const projectFile = join(scratch, 'work', '.agents', 'skills', 'shared-name', 'SKILL.md')
  const projectOnlyFile = join(scratch, 'work', '.agents', 'skills', 'project-only', 'SKILL.md')
  const missingFile = join(scratch, 'missing', 'readonly', 'SKILL.md')
  const packFile = fileURLToPath(new URL('../../../skills/arxiv-mcp/SKILL.md', import.meta.url))
  for (const [file, name] of [
    [baseFile, 'shared-name'],
    [projectFile, 'shared-name'],
    [projectOnlyFile, 'project-only'],
  ]) {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, ['---', `name: ${name}`, 'description: Fixture', '---', '', '# Body', ''].join('\n'), 'utf8')
  }
  const localOriginal = [
    '---',
    'name: local-bundled',
    'description: Local bundled skill',
    'disable-model-invocation: false   # model comment stays',
    'user-invocable: true',
    'metadata:',
    '  disable-model-invocation: true   # nested stays verbatim',
    '  owner: demo',
    '---',
    '',
    '# Body stays',
    '',
  ].join('\n')
  await mkdir(dirname(localFile), { recursive: true })
  await writeFile(localFile, localOriginal, 'utf8')
  const packBefore = await readFile(packFile, 'utf8')
  const packBeforeHash = sha256(packBefore)

  // ---- fake DSH registry backed by the real files/override store ------------------
  const localDef = { name: 'local-bundled', description: 'Local bundled skill', provider: 'filesystem', source: 'bundled', path: localFile, dynamic: true }
  const globalDefs = [
    localDef,
    { name: 'arxiv-mcp', description: 'arXiv workflow', provider: 'ck-pack', source: 'bundled', path: packFile, pack: true },
    { name: 'runtime-only', description: 'Runtime only', provider: 'runtime', source: 'runtime' },
    { name: 'readonly-file', description: 'Missing target', provider: 'filesystem', source: 'bundled', path: missingFile },
    { name: 'custom-skill', description: 'Custom root skill', provider: 'filesystem', source: 'custom', path: missingFile },
    { name: 'shared-name', description: 'Global shared baseline', provider: 'filesystem', source: 'user-dsh', path: baseFile, dynamic: true },
  ]
  const projectDefs = [
    { name: 'shared-name', description: 'Project winner', provider: 'filesystem', source: 'project-dsh', path: projectFile, dynamic: true },
    { name: 'project-only', description: 'Project only', provider: 'filesystem', source: 'project-agents', path: projectOnlyFile, dynamic: true },
  ]
  async function buildRow(def) {
    let invocation
    if (def.pack) {
      const base = readInvocationPolicy(await readFile(def.path, 'utf8'))
      const document = await shared.readSkillOverrides(shared.skillOverridesPath())
      const key = shared.skillOverrideKeyForFile({ provider: 'ck-pack', name: def.name, root: fileURLToPath(new URL('../../../skills/', import.meta.url)), file: def.path })
      invocation = shared.invocationOverride(document.overrides, key) ?? base
    } else if (def.dynamic) {
      invocation = readInvocationPolicy(await readFile(def.path, 'utf8'))
    } else {
      invocation = { modelInvocable: true, userInvocable: true }
    }
    return {
      name: def.name,
      description: def.description,
      ...(def.path === undefined ? {} : { path: def.path }),
      invocation: { ...invocation },
      source: def.source,
      provider: def.provider,
    }
  }
  const calls = []
  async function list(...args) {
    calls.push(args.length === 0 ? { argCount: 0 } : { argCount: args.length, options: args[0] })
    const options = args[0]
    const defs = options && options.cwd !== undefined
      ? [...globalDefs.filter(def => def.name !== 'shared-name'), ...projectDefs]
      : globalDefs
    const rows = []
    for (const def of defs) rows.push(await buildRow(def))
    return rows
  }
  async function get(name, options) {
    const defs = options && options.cwd !== undefined
      ? [...globalDefs.filter(def => def.name !== 'shared-name'), ...projectDefs]
      : globalDefs
    const def = defs.find(item => item.name === name)
    if (def === undefined) return undefined
    return { ...(await buildRow(def)), content: `# Preview for ${name}\nline two` }
  }
  const events = []
  const disposed = []
  const sessionQuery = {
    async observeSession(id) {
      if (id === 'missing') {
        const error = new Error('session missing')
        error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
        throw error
      }
      if (id === 'cold') {
        return {
          header: { id, cwd: 'C:/cold/project' },
          [Symbol.dispose]() { disposed.push(id) },
        }
      }
      if (id === 'projected') {
        return {
          header: { id, cwd: 'C:/old/project' },
          projections: { values: { workingDirectory: 'C:/new/project' } },
          [Symbol.dispose]() { disposed.push(id) },
        }
      }
      const error = new Error('session missing')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    },
    async readSession(id) {
      if (id === 'cold') return { session: { id, cwd: 'C:/cold/project' }, events: [] }
      const error = new Error('session missing')
      error.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
      throw error
    },
  }
  function makeContext(query = sessionQuery) {
    return {
      skills: { list, get },
      settings: {
        describe: () => [{ ns: 'skill-filesystem', value: { customSkillDirs: ['C:/custom-skills'] }, revision: 9 }],
      },
      get(name) {
        if (name === 'sessionQuery') return query
        return undefined
      },
      emit(name, detail) {
        events.push({ name, detail })
        return undefined
      },
      logger: { warn() {}, error() {} },
    }
  }
  const ctx = makeContext()
  const pick = (row, keys) => Object.fromEntries(keys.map(key => [key, row[key]]))
  const byName = (rows, name) => rows.find(row => row.name === name)

  // 1. Global GET: no arguments to registry, ranges and read-only truth from the path.
  calls.length = 0
  const globalView = await listSkillView(ctx)
  check('global GET calls ctx.skills.list() with no cwd argument', calls, [{ argCount: 0 }])
  check('global view mode and cwd', pick(globalView.view, ['mode', 'cwd', 'sessionId']),
    { mode: 'global', cwd: null, sessionId: null })
  check('global view returns the exact roots with names', globalView.roots,
    { ns: 'skill-filesystem', customSkillDirs: ['C:/custom-skills'], revision: 9 })
  check('a writable bundled file is not called read-only', pick(byName(globalView.skills, 'local-bundled'),
    ['source', 'writable', 'overrideSupported', 'writeMode', 'readOnly', 'readOnlyReason', 'bucket']),
  { source: 'bundled', writable: true, overrideSupported: false, writeMode: 'frontmatter', readOnly: false, readOnlyReason: null, bucket: 'global' })
  check('a runtime skill without a path reports no-path read-only',
    pick(byName(globalView.skills, 'runtime-only'),
      ['writable', 'overrideSupported', 'writeMode', 'readOnly', 'readOnlyReason']),
    { writable: false, overrideSupported: false, writeMode: 'read-only', readOnly: true, readOnlyReason: 'no-path' })
  check('a skill whose real file cannot be written reports not-writable read-only',
    pick(byName(globalView.skills, 'readonly-file'),
      ['writable', 'writeMode', 'readOnly', 'readOnlyReason']),
    { writable: false, writeMode: 'read-only', readOnly: true, readOnlyReason: 'not-writable' })
  check('a ck-pack skill is override-supported and not read-only',
    pick(byName(globalView.skills, 'arxiv-mcp'),
      ['provider', 'source', 'overrideSupported', 'writeMode', 'readOnly', 'readOnlyReason']),
    { provider: 'ck-pack', source: 'bundled', overrideSupported: true, writeMode: 'override', readOnly: false, readOnlyReason: null })
  check('custom source is its own bucket', pick(byName(globalView.skills, 'custom-skill'), ['bucket', 'writeMode']),
    { bucket: 'custom', writeMode: 'read-only' })
  check('global view returns customSkills', globalView.customSkills.map(row => row.name), ['custom-skill'])
  check('global view has no projectSkills', globalView.projectSkills, [])
  check('global view has no shadows', globalView.shadows, [])
  check('globalSkills is the same baseline in global mode', globalView.globalSkills.map(row => row.name),
    globalView.skills.map(row => row.name))
  check('global baseline rows carry a null shadowedBy', globalView.globalSkills.every(row => row.shadowedBy === null), true)
  check('mapped flat invocation truth is boolean', pick(byName(globalView.skills, 'local-bundled'),
    ['modelInvocable', 'userInvocable', 'invocation']),
  { modelInvocable: true, userInvocable: true, invocation: { modelInvocable: true, userInvocable: true } })

  // 2. Workspace GET: passes cwd to the registry, also reads global baseline, reports shadows.
  calls.length = 0
  const workView = await listSkillView(ctx, { cwd: 'C:/work/demo' })
  check('workspace GET passes { cwd } to ctx.skills.list', calls, [
    { argCount: 1, options: { cwd: 'C:/work/demo' } },
    { argCount: 0 },
  ])
  check('workspace view records requested cwd and mode', pick(workView.view, ['mode', 'cwd', 'sessionId', 'resolvedFrom']),
    { mode: 'workspace', cwd: 'C:/work/demo', sessionId: null, resolvedFrom: 'cwd' })
  check('workspace winner replaces the global same-name row', pick(byName(workView.skills, 'shared-name'),
    ['source', 'provider', 'path', 'bucket', 'shadowedGlobal']),
  { source: 'project-dsh', provider: 'filesystem', path: projectFile, bucket: 'project', shadowedGlobal: true })
  check('project-only row is marked project', pick(byName(workView.skills, 'project-only'), ['bucket', 'shadowedGlobal']),
    { bucket: 'project', shadowedGlobal: false })
  check('projectSkills contains both project winners', workView.projectSkills.map(row => row.name).sort(),
    ['project-only', 'shared-name'])
  check('workspace view still returns the global baseline', byName(workView.globalSkills, 'shared-name').source, 'user-dsh')
  check('shadowed global baseline row names its winner', byName(workView.globalSkills, 'shared-name').shadowedBy,
    { name: 'shared-name', source: 'project-dsh', provider: 'filesystem', path: projectFile, bucket: 'project' })
  check('workspace shadows report winner and shadowed baseline', workView.shadows, [{
    name: 'shared-name',
    winner: { name: 'shared-name', source: 'project-dsh', provider: 'filesystem', path: projectFile, bucket: 'project' },
    shadowed: { name: 'shared-name', source: 'user-dsh', provider: 'filesystem', path: baseFile, bucket: 'global' },
  }])
  check('unchanged global baseline row is not marked shadowed', byName(workView.globalSkills, 'local-bundled').shadowedBy, null)

  // 3. sessionId resolution through observeSession (projection wins), disposal, readSession fallback, errors.
  calls.length = 0
  const coldView = await listSkillView(ctx, { sessionId: 'cold' })
  check('cold session resolves header cwd and lists with it', pick(coldView.view, ['mode', 'cwd', 'sessionId', 'resolvedFrom']),
    { mode: 'workspace', cwd: 'C:/cold/project', sessionId: 'cold', resolvedFrom: 'session' })
  check('session listing passes the resolved cwd', calls[0], { argCount: 1, options: { cwd: 'C:/cold/project' } })
  check('cold observation is disposed', disposed, ['cold'])
  const projectedView = await listSkillView(ctx, { sessionId: 'projected' })
  check('projected live working directory wins over the old header cwd', projectedView.view.cwd, 'C:/new/project')
  check('projected observation is disposed', disposed, ['cold', 'projected'])
  const readOnlyQuery = { async readSession(id) { return sessionQuery.readSession(id) } }
  const fallbackView = await listSkillView(makeContext(readOnlyQuery), { session: 'cold' })
  check('session alias and readSession-only fallback resolve the header cwd', fallbackView.view.cwd, 'C:/cold/project')
  await rejects('missing session is a readable bad request',
    () => listSkillView(ctx, { sessionId: 'missing' }), '找不到会话', 400)
  await rejects('cwd and sessionId together are rejected',
    () => listSkillView(ctx, { cwd: 'C:/x', sessionId: 'cold' }), '只能提供其中一个', 400)
  await rejects('workspace scope without cwd/sessionId is rejected',
    () => listSkillView(ctx, { scope: 'workspace' }), '需要 cwd 或 sessionId', 400)
  await rejects('invalid scope is rejected', () => listSkillView(ctx, { scope: 'everything' }), '只能是 global 或 workspace', 400)
  check('explicit global scope resolves without a registry cwd',
    (await resolveSkillView(ctx, { scope: 'global' })).mode, 'global')

  // 4. Normal frontmatter writes: single flag at a time, no optimistic result, file truth.
  events.length = 0
  calls.length = 0
  const modelOff = await setInvocation(ctx, { name: 'local-bundled', path: localFile, modelInvocable: false })
  check('model switch returns registry effective policy', modelOff.invocation,
    { modelInvocable: false, userInvocable: true })
  check('model switch reports frontmatter mode and refreshed registry', pick(modelOff, ['writeMode', 'registryRefreshed']),
    { writeMode: 'frontmatter', registryRefreshed: true })
  check('model switch performed a pre-write and post-write registry read', calls.length >= 2, true)
  const afterModel = await readFile(localFile, 'utf8')
  check('only the target scalar changed; comments, nested metadata and body stay verbatim', afterModel,
    localOriginal.replace('disable-model-invocation: false   # model comment stays', 'disable-model-invocation: true   # model comment stays'))
  const userOff = await setInvocation(ctx, { name: 'local-bundled', path: localFile, userInvocable: false })
  check('user switch is independent of the model switch', userOff.invocation,
    { modelInvocable: false, userInvocable: false })
  const modelOn = await setInvocation(ctx, { name: 'local-bundled', path: localFile, modelInvocable: true })
  check('re-enabling the model keeps the manual switch off', modelOn.invocation,
    { modelInvocable: true, userInvocable: false })
  const userOn = await setInvocation(ctx, { name: 'local-bundled', path: localFile, userInvocable: true })
  check('re-enabling the manual switch restores both true', userOn.invocation,
    { modelInvocable: true, userInvocable: true })
  check('the four writes end with valid frontmatter', readInvocationPolicy(await readFile(localFile, 'utf8')),
    { modelInvocable: true, userInvocable: true })
  check('the written file still contains the nested same-name mapping untouched',
    (await readFile(localFile, 'utf8')).includes('  disable-model-invocation: true   # nested stays verbatim'), true)
  check('normal frontmatter writes do not emit override events', events, [])

  // 5. Legacy enabled compatibility acts on both flags but is not used by the new client.
  const legacyOff = await dispatchPost(ctx, { action: 'setEnabled', name: 'local-bundled', path: localFile, enabled: false })
  check('legacy setEnabled still maps enabled to both switches', pick(legacyOff, ['enabled', 'invocation']),
    { enabled: false, invocation: { modelInvocable: false, userInvocable: false } })
  const legacyOn = await setInvocation(ctx, { name: 'local-bundled', path: localFile, enabled: true })
  check('legacy enabled also accepted by setInvocation', legacyOn.invocation,
    { modelInvocable: true, userInvocable: true })
  await rejects('enabled conflicting with independent switches is rejected',
    () => setInvocation(ctx, { name: 'local-bundled', path: localFile, enabled: false, modelInvocable: true }), '冲突', 400)

  // 6. Read-only skills are rejected before any write.
  await rejects('runtime skill without a path cannot be written',
    () => setInvocation(ctx, { name: 'runtime-only', modelInvocable: false }), '没有文件路径', 400)
  await rejects('a skill whose file is not writable cannot be written',
    () => setInvocation(ctx, { name: 'readonly-file', modelInvocable: false }), '文件不可写', 400)
  await rejects('a stale path no longer in the current catalog is rejected',
    () => setInvocation(ctx, { name: 'local-bundled', path: join(scratch, 'other.md'), modelInvocable: false }), '找不到技能', 400)
  await rejects('an invocation patch without any switch is rejected',
    () => setInvocation(ctx, { name: 'local-bundled', path: localFile }), '至少需要设置', 400)
  await rejects('a non-boolean independent switch is rejected',
    () => setInvocation(ctx, { name: 'local-bundled', path: localFile, modelInvocable: 'yes' }), '必须是布尔值', 400)

  // 7. Target selection uses path so a project winner and global baseline do not collide.
  const globalSharedBefore = await readFile(baseFile, 'utf8')
  const projectResult = await setInvocation(ctx, {
    name: 'shared-name', path: projectFile, modelInvocable: false, scope: 'workspace', cwd: 'C:/work/demo',
  })
  check('workspace edit targets the project winner by path', projectResult.invocation,
    { modelInvocable: false, userInvocable: true })
  check('project winner file changed', readInvocationPolicy(await readFile(projectFile, 'utf8')),
    { modelInvocable: false, userInvocable: true })
  check('global same-name file stayed untouched during the workspace edit',
    await readFile(baseFile, 'utf8'), globalSharedBefore)
  const globalResult = await setInvocation(ctx, { name: 'shared-name', path: baseFile, userInvocable: false })
  check('global edit targets the global baseline by path', globalResult.invocation,
    { modelInvocable: true, userInvocable: false })
  check('global baseline file changed', readInvocationPolicy(await readFile(baseFile, 'utf8')),
    { modelInvocable: true, userInvocable: false })
  check('project winner stayed at its own value during the global edit',
    readInvocationPolicy(await readFile(projectFile, 'utf8')),
    { modelInvocable: false, userInvocable: true })

  // 8. Repository-pack edits write only the override table, never skills/ files.
  check('override table starts absent in the temporary DSH home',
    await shared.readSkillOverrides(shared.skillOverridesPath()),
    { version: 1, overrides: {} })
  events.length = 0
  const packOff = await setInvocation(ctx, { name: 'arxiv-mcp', path: packFile, modelInvocable: false })
  check('pack edit returns registry effective invocation', packOff.invocation,
    { modelInvocable: false, userInvocable: false })
  check('pack edit uses override mode and is registry-refreshed', pick(packOff, ['writeMode', 'registryRefreshed']),
    { writeMode: 'override', registryRefreshed: true })
  check('pack edit emitted the shared invalidation event',
    events.length === 1 && events[0].name === shared.SKILL_OVERRIDES_CHANGED_EVENT, true)
  check('pack instruction file bytes are unchanged after the panel write', sha256(await readFile(packFile, 'utf8')), packBeforeHash)
  const packKey = shared.skillOverrideKeyForFile({
    provider: 'ck-pack', name: 'arxiv-mcp', root: fileURLToPath(new URL('../../../skills/', import.meta.url)), file: packFile,
  })
  const packDoc1 = await shared.readSkillOverrides(shared.skillOverridesPath())
  check('pack edit stored the full merged entry under the stable key', packDoc1.overrides[packKey],
    { modelInvocable: false, userInvocable: false })
  check('override file has version 1', packDoc1.version, 1)
  const packManual = await setInvocation(ctx, { name: 'arxiv-mcp', path: packFile, userInvocable: true })
  check('pack user switch merges with the stored model flag', packManual.invocation,
    { modelInvocable: false, userInvocable: true })
  check('model-off, user-manual-on combination persists', (await shared.readSkillOverrides(shared.skillOverridesPath())).overrides[packKey],
    { modelInvocable: false, userInvocable: true })
  check('pack instruction file bytes are still unchanged', sha256(await readFile(packFile, 'utf8')), packBeforeHash)
  const packBoth = await setInvocation(ctx, { name: 'arxiv-mcp', path: packFile, modelInvocable: true, userInvocable: true })
  check('two-field pack patch updates both values', packBoth.invocation, { modelInvocable: true, userInvocable: true })

  // 9. Concurrent in-process requests on one ordinary skill do not lose either flag.
  const concurrencyOriginal = ['---', 'name: local-bundled', 'description: Local bundled skill',
    'disable-model-invocation: false', 'user-invocable: true', '---', 'body', ''].join('\n')
  await writeFile(localFile, concurrencyOriginal, 'utf8')
  const concurrent = await Promise.all([
    setInvocation(ctx, { name: 'local-bundled', path: localFile, modelInvocable: false }),
    setInvocation(ctx, { name: 'local-bundled', path: localFile, userInvocable: false }),
  ])
  check('both concurrent frontmatter requests succeed', concurrent.every(result => result.ok === true), true)
  check('concurrent frontmatter writes keep both independent changes',
    readInvocationPolicy(await readFile(localFile, 'utf8')),
    { modelInvocable: false, userInvocable: false })

  // 10. Concurrent pack requests use the override table lock and keep both flags.
  process.env.DSH_HOME = join(scratch, 'home-concurrent-pack')
  const packConcurrent = await Promise.all([
    setInvocation(ctx, { name: 'arxiv-mcp', path: packFile, modelInvocable: false }),
    setInvocation(ctx, { name: 'arxiv-mcp', path: packFile, userInvocable: true }),
  ])
  check('both concurrent pack requests succeed', packConcurrent.every(result => result.ok === true), true)
  check('concurrent pack writes keep both independent changes',
    (await shared.readSkillOverrides(shared.skillOverridesPath())).overrides[packKey],
    { modelInvocable: false, userInvocable: true })
  check('repository skills file still matches its original bytes after concurrent writes',
    sha256(await readFile(packFile, 'utf8')), packBeforeHash)

  // 11. Preview/open/read scope is forwarded to the registry and validation stays in the route.
  const readProject = await dispatchPost(ctx, { action: 'read', name: 'shared-name', scope: 'workspace', cwd: 'C:/work/demo' })
  check('read forwards workspace scope to ctx.skills.get', readProject,
    { ok: true, name: 'shared-name', content: '# Preview for shared-name\nline two', truncated: false })
  await rejects('read still requires a known name', () => dispatchPost(ctx, { action: 'read', name: 'not-a-skill' }), '没有可预览的正文', 400)
  const opened = await dispatchPost(ctx, { action: 'open', path: projectFile, scope: 'workspace', cwd: 'C:/work/demo' })
  check('open validates the path against the requested workspace list', opened, { ok: true, path: projectFile })
  await rejects('open rejects a path outside the current list',
    () => dispatchPost(ctx, { action: 'open', path: join(scratch, 'outside.md') }), '不是当前列出的技能文件', 400)
  check('refresh remains supported', await dispatchPost(ctx, { action: 'refresh' }), { ok: true })
  await rejects('unknown actions remain readable bad requests', () => dispatchPost(ctx, { action: 'enable-everything' }), '未知操作', 400)

  // 12. rewriteInvocation and setInvocation agree on the same resulting bytes.
  await writeFile(localFile, concurrencyOriginal, 'utf8')
  const direct = rewriteInvocation(concurrencyOriginal, { modelInvocable: false })
  const throughRoute = await setInvocation(ctx, { name: 'local-bundled', path: localFile, modelInvocable: false })
  check('setInvocation writes exactly the safe-rewrite helper result', throughRoute.writeMode, 'frontmatter')
  check('direct helper and route produce the same bytes', await readFile(localFile, 'utf8'), direct)
  check('direct helper and route produce the same effective policy',
    readInvocationPolicy(direct), readInvocationPolicy(await readFile(localFile, 'utf8')))

  if (failures > 0) {
    console.error(`\nFAILED — ${failures} check(s)`)
    process.exitCode = 1
  } else {
    console.log(`OK — skills-manager API checks passed (${passed.length} checks)`)
    for (const name of passed) console.log(`ok   ${name}`)
  }
} finally {
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(scratch, { recursive: true, force: true })
}
