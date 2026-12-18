import assert from 'node:assert/strict'
import { LeaseManager } from '../leases.js'

const ID_A = 'cli-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const ID_B = 'cli-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const UI_A = 'ui-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const UI_B = 'ui-bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'

const manager = new LeaseManager()
let events = []
manager.subscribe((lease, reason) => events.push({ lease, reason }))

let result = manager.acquire('s1', { kind: 'ui', id: UI_A, takeover: true })
assert.equal(result.ownerKind, 'ui')
assert.equal(manager.acquire('s1', { kind: 'ui', id: UI_B, takeover: true }).granted, true)
assert.deepEqual(manager.snapshot('s1').ownerIds.sort(), [UI_A, UI_B].sort())

result = manager.acquire('s1', { kind: 'cli', id: ID_A, takeover: true })
assert.equal(result.granted, true)
assert.equal(result.ownerKind, 'cli')
assert.equal(manager.isOwner('s1', 'cli', ID_A), true)
assert.equal(manager.isOwner('s1', 'ui', UI_A), false)
assert.equal(result.waiters.some(item => item.kind === 'ui' && item.id === UI_A), true)

// A pending decision is a barrier: an explicit UI takeover queues.
manager.pending('s1', 1)
result = manager.acquire('s1', { kind: 'ui', id: UI_A, takeover: true })
assert.equal(result.granted, false)
assert.equal(result.blockedByPending, true)
assert.equal(manager.isOwner('s1', 'cli', ID_A), true)
assert.equal(manager.snapshot('s1').waiters.find(item => item.id === UI_A).seeking, true)
// Same desktop surface still shares ownership; a different terminal does not.
assert.equal(manager.acquire('s1', { kind: 'cli', id: ID_B, takeover: false }).granted, false)
manager.disconnect('cli', ID_B) // a passive non-owner leaves before the handoff
manager.pending('s1', -1)
assert.equal(manager.isOwner('s1', 'ui', UI_A), true)
assert.equal(manager.isOwner('s1', 'ui', UI_B), true, 'waiting desktop tabs should be promoted together')
assert.equal(manager.isOwner('s1', 'cli', ID_A), false)
assert.equal(manager.snapshot('s1').waiters.some(item => item.kind === 'cli' && item.id === ID_A), true)

// Releasing the desktop owner promotes the displaced terminal.
manager.release('s1', { kind: 'ui', id: UI_A })
assert.equal(manager.ownerOf('s1').kind, 'ui')
manager.release('s1', { kind: 'ui', id: UI_B })
assert.equal(manager.isOwner('s1', 'cli', ID_A), true)

// Disconnect releases immediately and promotes the next waiter.
manager.acquire('s1', { kind: 'cli', id: ID_B, takeover: true })
assert.equal(manager.isOwner('s1', 'cli', ID_B), true)
assert.equal(manager.snapshot('s1').waiters.some(item => item.id === ID_A), true)
manager.disconnect('cli', ID_B)
assert.equal(manager.isOwner('s1', 'cli', ID_A), true)

// An expired heartbeat cannot keep a lease alive.
manager.touch('cli', ID_A)
manager.ttlMs = 0
await new Promise(resolve => setTimeout(resolve, 2))
const expired = manager.sweep(Date.now() + 1)
assert.equal(expired.includes(`cli:${ID_A}`), true)
assert.equal(manager.ownerOf('s1'), null)

// An in-flight mutation blocks takeover until its handle ends, then promotes
// the explicit waiter without allowing the old owner to write after transfer.
manager.acquire('s2', { kind: 'cli', id: ID_A, takeover: true })
const operation = manager.beginOperation('s2', { kind: 'cli', id: ID_A })
assert.equal(Boolean(operation), true)
assert.equal(manager.snapshot('s2').operations, 1)
result = manager.acquire('s2', { kind: 'ui', id: UI_A, takeover: true })
assert.equal(result.granted, false)
assert.equal(result.blockedByOperations, true)
assert.equal(result.blockedByPending, false)
assert.equal(manager.isOwner('s2', 'cli', ID_A), true)
operation.end()
assert.equal(manager.snapshot('s2').operations, 0)
assert.equal(manager.isOwner('s2', 'ui', UI_A), true, 'opening waiter is promoted after the mutation settles')
assert.equal(operation.isValid(), false, 'the completed operation handle is no longer valid')

// Release/disconnect aborts an owned operation signal immediately.
manager.acquire('s3', { kind: 'cli', id: ID_B, takeover: true })
const aborted = manager.beginOperation('s3', { kind: 'cli', id: ID_B })
assert.equal(aborted.signal.aborted, false)
manager.disconnect('cli', ID_B)
assert.equal(aborted.signal.aborted, true)
assert.equal(aborted.isValid(), false)
aborted.end()
assert.equal(manager.snapshot('s3').operations, 0)

console.log('OK — terminal-cli leases: preemption, desktop tabs, pending barrier, release, disconnect, TTL')
