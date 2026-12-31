/**
 * Shared helpers for release verification scripts.
 *
 * The DSH gates install the packed tarball rather than the repository
 * directory, so package `files` drift is caught by installation. Missing DSH
 * still prints SKIP by default for local convenience; scheduled or release
 * runs pass `--require-dsh` or `VERIFY_REQUIRE_DSH=1` and turn SKIP into FAIL.
 */
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on'])

/** @param {string[]} [argv] @param {NodeJS.ProcessEnv} [env] @returns {boolean} */
export function requireDshRequested(argv = process.argv.slice(2), env = process.env) {
  return argv.includes('--require-dsh')
    || TRUE_VALUES.has(String(env.VERIFY_REQUIRE_DSH ?? '').trim().toLowerCase())
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ nodeExe: string | undefined, cliBin: string | null, available: boolean }}
 */
export function dshEnvironment(env = process.env) {
  const nodeExe = env.DSH_NODE_EXECUTABLE
  const cliBin = env.DSH_INSTALL_DIR ? join(env.DSH_INSTALL_DIR, 'lib', 'bin.js') : null
  return {
    nodeExe,
    cliBin,
    available: Boolean(nodeExe && cliBin && existsSync(nodeExe)),
  }
}

export const MISSING_DSH_MESSAGE = 'no DSH installation in this environment (DSH_INSTALL_DIR / DSH_NODE_EXECUTABLE absent)'

/**
 * Print SKIP for an optional local run, or FAIL for a required run.
 * Returns the exit code the caller should use.
 */
/** @param {boolean} required @param {string} [label] @returns {number} */
export function missingDshExitCode(required, label = 'DSH verification') {
  if (required) {
    console.error(`FAIL — ${label} requires a real DSH installation; ${MISSING_DSH_MESSAGE}`)
    return 1
  }
  console.log(`SKIP — ${MISSING_DSH_MESSAGE}`)
  return 0
}

/** @param {string} repo @param {string} destination @returns {string} */
export function packBundle(repo, destination) {
  mkdirSync(destination, { recursive: true })
  // Windows needs the shell for npm.cmd; the command string is fixed and the
  // destination is an OS temp directory created by the caller.
  const raw = execSync(`npm pack --pack-destination "${destination}" --json`, {
    cwd: repo,
    encoding: 'utf8',
    timeout: 120000,
  })
  const parsed = JSON.parse(raw)
  const filename = parsed[0]?.filename
  if (typeof filename !== 'string' || filename === '') {
    throw new Error('npm pack did not report a tarball filename')
  }
  const tarball = join(destination, filename)
  if (!existsSync(tarball)) throw new Error(`npm pack did not create ${filename}`)
  return tarball
}
