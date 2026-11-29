/**
 * local-cli-bridge guard must never echo internal error text.
 * Run: node test/bridge-guard.mjs
 */
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { guard } = await import(pathToFileURL(join(root, 'plugins/local-cli-bridge/index.js')).href)
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

function capture() {
  const result = { body: undefined }
  const response = {
    headersSent: false,
    _statusCode: undefined,
    // Both styles are accepted: the local helper used writeHead(status), while
    // shared/http.js sendJson sets statusCode + setHeader. A real Node response
    // supports both, so the mock records either.
    get statusCode() { return this._statusCode },
    set statusCode(value) { result.status = value; this._statusCode = value },
    writeHead(status) { result.status = status; this._statusCode = status },
    end(text) {
      result.body = text === undefined ? undefined : JSON.parse(text)
    },
    setHeader() {},
  }
  return { result, response }
}

for (const [error, expectedStatus, expectedBody] of [
  [Object.assign(new Error('internal detail'), { code: 'session/not-found' }), 404, 'Session not found.'],
  [new Error('internal detail'), 400, 'Request could not be completed.'],
]) {
  const { result, response } = capture()
  guard(response, () => Promise.reject(error))
  await new Promise(done => setImmediate(done))
  check(result.status === expectedStatus, `status for ${error.code ?? 'generic'}`)
  check(result.body?.error === expectedBody, `public message for ${error.code ?? 'generic'}`)
}

if (failures.length) {
  for (const message of failures) console.error(`FAIL ${message}`)
  process.exit(1)
}
console.log('OK — bridge guard redacts internal error text')
