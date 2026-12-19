/**
 * Disposable DSH Host probe for the token-usage parity gate.
 *
 * This module is copied to a scratch plugin bundle and loaded by a real Web
 * Host in an isolated DSH_HOME. It creates deterministic Sessions only through
 * the public sessionData service (create / append / flush / close and fork),
 * closes every write handle, then reads each Session back through the public
 * sessionPersistence.open(id, 'read') handle. It writes raw observations to a
 * single JSON file; the test process owns folding and comparisons.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const inject = ['sessionData', 'sessionPersistence']

function dshVersion() {
  try {
    const dir = process.env.DSH_INSTALL_DIR
    if (!dir) return null
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    return typeof manifest?.version === 'string' ? manifest.version : null
  } catch {
    return null
  }
}

function errorRecord(error) {
  if (!error || typeof error !== 'object') return { name: 'Error', message: String(error) }
  return {
    name: typeof error.name === 'string' ? error.name : 'Error',
    code: typeof error.code === 'string' ? error.code : undefined,
    message: typeof error.message === 'string' ? error.message : String(error),
    stack: typeof error.stack === 'string' ? error.stack.slice(0, 4000) : undefined,
  }
}

export function apply(ctx) {
  const out = process.env.DSH_PARITY_PROBE_OUT
  ctx.effect(() => {
    let stopped = false
    const writeResult = (value) => {
      if (stopped || !out) return
      const temporary = `${out}.${process.pid}.tmp`
      writeFileSync(temporary, JSON.stringify(value, null, 2), 'utf8')
      renameSync(temporary, out)
    }

    const run = async () => {
      let stage = 'import-fixtures'
      const opened = []
      try {
        const fixturesUrl = process.env.DSH_PARITY_FIXTURES_URL
        const cwd = process.env.DSH_PARITY_CWD
        if (!fixturesUrl || !cwd) throw new Error('missing parity probe environment')
        const fixtures = await import(fixturesUrl)
        const { FIXTURES, buildChildEvents, FIXTURE_IDS } = fixtures
        const persistence = ctx.sessionPersistence
        const sessionData = ctx.sessionData
        if (!sessionData || !persistence) throw new Error('sessionData / sessionPersistence unavailable')

        const created = {}
        const keep = (data) => {
          opened.push(data)
          return data
        }
        const metaFor = (fixture) => ({
          createdAt: fixture.createdAt,
          cwd,
          delegationDepth: 0,
        })

        for (const fixture of FIXTURES) {
          if (fixture.kind !== 'plain') continue
          stage = `create:${fixture.id}`
          const data = keep(await sessionData.create(fixture.id, metaFor(fixture)))
          data.append(fixture.events)
          await data.flush()
          await data.close()
          created[fixture.id] = { seedLength: 0 }
        }

        const parentFixture = FIXTURES.find(fixture => fixture.kind === 'fork-parent')
        const childFixture = FIXTURES.find(fixture => fixture.kind === 'fork-child')
        if (!parentFixture || !childFixture) throw new Error('fork fixtures missing')

        stage = `create:${parentFixture.id}`
        const parent = keep(await sessionData.create(parentFixture.id, metaFor(parentFixture)))
        parent.append(parentFixture.events)
        await parent.flush()
        created[parentFixture.id] = { seedLength: 0 }

        stage = `fork:${childFixture.id}`
        const child = keep(await parent.fork(childFixture.id, {
          at: childFixture.forkAt,
          meta: { createdAt: childFixture.createdAt, delegationDepth: 0 },
        }))
        const startSeq = Number(child.seq)
        const childSeed = {
          startSeq,
          expectedStartSeq: childFixture.startSeq,
          seedLength: child.snapshotEvents().length,
          inheritedEventCount: Number(child.inheritedEventCount),
          parentId: child.header.parentSession ?? null,
          isSeeded: child.header.isSeeded,
        }
        if (startSeq !== childFixture.startSeq) {
          throw new Error(`fork seed length drift: got ${startSeq}, expected ${childFixture.startSeq}`)
        }
        child.append(buildChildEvents(startSeq))
        await child.flush()
        await child.close()
        await parent.close()
        created[childFixture.id] = childSeed

        stage = 'list'
        const listed = await persistence.list()
        if (!Array.isArray(listed)) throw new Error('sessionPersistence.list() did not return an array')
        const listedById = new Map(listed.map(snapshot => [snapshot?.header?.id, snapshot]))

        stage = 'read'
        const readings = {}
        for (const fixture of FIXTURES) {
          const id = fixture.id
          stage = `open:${id}`
          const listedSnapshot = listedById.get(id)
          if (!listedSnapshot) throw new Error(`sessionPersistence.list() omitted fixture ${id}`)
          const handle = await persistence.open(id, 'read')
          let result
          let inheritedEventCount
          let access
          let header
          try {
            if (handle.access !== 'read') throw new Error(`open(${id}, 'read') returned access ${String(handle.access)}`)
            access = handle.access
            inheritedEventCount = Number(handle.inheritedEventCount)
            header = handle.header
            result = await handle.read(0)
          } finally {
            try {
              await handle.close()
            } catch {
              // A close failure does not alter the row slice already read.
            }
          }
          if (!result || !Array.isArray(result.events)) throw new Error(`handle.read(0) returned no event array for ${id}`)
          const stat = await persistence.stat(id)
          const location = stat?.location ?? listedSnapshot.location
          readings[id] = {
            id,
            title: fixture.title,
            kind: fixture.kind,
            access,
            inheritedEventCount,
            header,
            events: result.events,
            eventCount: result.events.length,
            listed: listedSnapshot !== undefined,
            listedSizeBytes: Number.isFinite(listedSnapshot.sizeBytes) ? listedSnapshot.sizeBytes : null,
            statEventCount: Number.isFinite(stat?.eventCount) ? stat.eventCount : null,
            sizeBytes: Number.isFinite(stat?.sizeBytes) ? stat.sizeBytes : null,
            locationKind: typeof location?.kind === 'string' ? location.kind : null,
            physicalPath: typeof location?.path === 'string' ? location.path : null,
            creation: created[id] ?? null,
          }
        }

        stage = 'done'
        writeResult({
          ok: true,
          host: {
            pid: process.pid,
            node: process.versions.node,
            electron: process.versions.electron ?? null,
            dshVersion: dshVersion(),
            cwd,
          },
          listedCount: listed.length,
          readings,
        })
      } catch (error) {
        writeResult({ ok: false, stage, error: errorRecord(error) })
      } finally {
        for (const data of opened.reverse()) {
          try {
            await data.close()
          } catch {
            // Probe disposal is best-effort; the Host is terminated after the result.
          }
        }
      }
    }

    void run()
    return () => {
      stopped = true
    }
  })
}
