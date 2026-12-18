/**
 * Host-only lifecycle owner for the agent-bus CLI.
 *
 * When the DSH component row is active it writes a small PATH shim that
 * launches the bundle's CLI with the running DSH Node runtime. Its Cordis
 * effect disposer removes that exact shim when the row is disabled or the
 * bundle is unloaded. No model tool, Skill, or system prompt is registered.
 */
import {
  chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const SHIM_MARKER = 'agent-bus-managed-shim:v1'
const DEFAULT_CLI_PATH = fileURLToPath(new URL('../../bin/agent-bus.mjs', import.meta.url))

function samePath(left, right, platform) {
  const normalize = value => {
    const trimmed = value.trim().replace(/[\\/]+$/u, '')
    return platform === 'win32' ? trimmed.toLowerCase() : trimmed
  }
  return normalize(left) === normalize(right)
}

function pathKeyOf(env, platform) {
  if (platform !== 'win32') return 'PATH'
  return Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH'
}

function batchQuote(value) {
  // Keep literal percent signs from being expanded by cmd.exe.
  return `"${value.replace(/%/gu, '%%')}"`
}

function shellQuote(value) {
  return `'${value.replace(/'/gu, `'\\''`)}'`
}

export function shimContents({ platform = process.platform, nodePath = process.execPath, cliPath = DEFAULT_CLI_PATH } = {}) {
  if (platform === 'win32') {
    return [
      '@echo off',
      `rem ${SHIM_MARKER}`,
      'setlocal',
      'set "ELECTRON_RUN_AS_NODE=1"',
      `${batchQuote(nodePath)} ${batchQuote(cliPath)} %*`,
      'exit /b %ERRORLEVEL%',
      '',
    ].join('\r\n')
  }
  return [
    '#!/bin/sh',
    `# ${SHIM_MARKER}`,
    'export ELECTRON_RUN_AS_NODE=1',
    `exec ${shellQuote(nodePath)} ${shellQuote(cliPath)} "$@"`,
    '',
  ].join('\n')
}

function defaultBinDir() {
  const configured = process.env.AGENT_BUS_HOME?.trim()
  return join(configured !== undefined && configured !== '' ? resolve(configured) : join(homedir(), '.agent-bus'), 'bin')
}

function writeShim(binDir, file, contents, platform) {
  mkdirSync(binDir, { recursive: true, mode: 0o700 })
  if (existsSync(file)) {
    const existing = readFileSync(file, 'utf8')
    if (!existing.includes(SHIM_MARKER)) {
      throw new Error(`agent-bus refuses to overwrite unmanaged shim: ${file}`)
    }
  }
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, contents, { encoding: 'utf8', mode: platform === 'win32' ? 0o644 : 0o755 })
  renameSync(temporary, file)
  if (platform !== 'win32') chmodSync(file, 0o755)
}

function removeOwnedShim(file) {
  try {
    const content = readFileSync(file, 'utf8')
    if (content.includes(SHIM_MARKER)) unlinkSync(file)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
}

function prependPath(env, binDir, platform) {
  const key = pathKeyOf(env, platform)
  const original = env[key] ?? ''
  const entries = original.split(delimiter).filter(Boolean)
  if (entries.some(entry => samePath(entry, binDir, platform))) return () => {}
  env[key] = original === '' ? binDir : `${binDir}${delimiter}${original}`
  return () => {
    const parts = (env[key] ?? '').split(delimiter)
    const index = parts.findIndex(part => part !== '' && samePath(part, binDir, platform))
    if (index >= 0) {
      parts.splice(index, 1)
      env[key] = parts.join(delimiter)
    }
  }
}

/**
 * Register one Cordis effect that owns the PATH shim file and the current
 * process's PATH entry. Options are injectable for tests; normal plugin use
 * needs no configuration.
 */
export function installAgentBus(ctx, options = {}) {
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const binDir = options.binDir ?? defaultBinDir()
  const nodePath = options.nodePath ?? process.execPath
  const cliPath = options.cliPath ?? DEFAULT_CLI_PATH
  const shimName = platform === 'win32' ? 'agent-bus.cmd' : 'agent-bus'
  const shimFile = join(binDir, shimName)
  const contents = shimContents({ platform, nodePath, cliPath })

  ctx.effect(() => {
    writeShim(binDir, shimFile, contents, platform)
    const restorePath = prependPath(env, binDir, platform)
    return () => {
      try { removeOwnedShim(shimFile) } finally { restorePath() }
    }
  }, 'agent-bus: managed PATH command shim')
}
