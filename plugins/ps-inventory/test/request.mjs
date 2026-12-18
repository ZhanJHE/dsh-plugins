/**
 * Forced refresh must carry the JSON POST shape expected by shared/http.js.
 * Run: node plugins/ps-inventory/test/request.mjs
 */
import { EventEmitter } from 'node:events'
import { registerSecureRoute, sendJson } from '../../../shared/http.js'

let definition
globalThis.window = { __ModuleLoader__: { load: value => { definition = value } } }
await import('../client.js')
const stubReact = { createElement() {}, useCallback() {}, useEffect() {}, useMemo() {}, useState() {} }
const module = definition.factory(name => {
  if (name !== 'react') throw new Error(`unexpected import ${name}`)
  return stubReact
})
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }
const getOptions = module.__test.refreshRequest(false)
const postOptions = module.__test.refreshRequest(true)
check(getOptions.method === 'GET' && getOptions.headers === undefined, 'normal load is a plain GET')
check(postOptions.method === 'POST' && postOptions.body === '{}', 'forced refresh is a JSON POST')
check(postOptions.headers?.['content-type'] === 'application/json', 'forced refresh declares application/json')

let registered
const ctx = {
  get(name) {
    if (name !== 'webServer') return undefined
    return { register(route) { registered = route; return () => {} } }
  },
  effect(fn) { return fn() },
}
let accepted = 0
registerSecureRoute(ctx, {
  path: '/ps-inventory/test',
  handler(_req, res) { accepted += 1; sendJson(res, 200, { ok: true }) },
})
const req = new EventEmitter()
req.method = postOptions.method
req.url = '/ps-inventory/test?refresh=1'
req.headers = { ...postOptions.headers }
const res = { headers: {}, statusCode: 0, setHeader(key, value) { this.headers[key] = value }, end(value) { this.body = value } }
const done = registered.handler(req, res)
req.emit('data', postOptions.body)
req.emit('end')
await done
check(registered.auth === 'required', 'route keeps DSH required authentication')
check(res.statusCode === 200 && accepted === 1, 'the shared route wrapper accepts the forced-refresh request')

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — ps-inventory forced refresh sends an authenticated JSON POST')
