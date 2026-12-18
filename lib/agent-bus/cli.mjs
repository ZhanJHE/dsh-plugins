/** Command-line front end for the standalone local agent bus. */
import { readFileSync } from 'node:fs'
import {
  BusError, DEFAULT_TIMEOUT_MS, MAX_MESSAGE_BYTES, formatError, normalizeFrom, parseAfter, parseDurationMs,
  validateChannel, validateMessageText,
} from './common.mjs'
import { requestBus } from './client.mjs'

const QUICK_HELP = `agent-bus — local command-line message bus for agents

Use this command when asked to send, wait for, or reply to another local Agent.

  agent-bus send   [--channel <name>] [--from <label>] "<text>"
  agent-bus listen [--channel <name>] [--timeout 30s]
  agent-bus reply  <message-id> [--from <label>] "<text>"

Common flow:
  Send:      agent-bus send --channel build "question"
  Wait once: agent-bus listen --channel build --timeout 30s
             Prints one JSON message line and exits. No message: silent, exit 124.
  Answer:    agent-bus reply <message-id> "answer"
  Continue:  agent-bus listen --channel build --after <seq> --timeout 30s
  Expecting a reply after send: remember send's seq, then listen --after <seq>.

Channel defaults to "default"; text "-" reads stdin verbatim. send/reply return
immediately. listen never polls, follows, or loops. A bounded timeout is always
enforced (30s default, 5m maximum).

Run "agent-bus help --full" for all options, output fields, exit codes and limits.
`

const FULL_HELP = `agent-bus — local broadcast bus for command-line agents

Usage:
  agent-bus send   [--channel <name>] [--from <label>] [--reply-to <id>] <text>
  agent-bus listen [--channel <name>] [--after <seq>] [--timeout <duration>]
  agent-bus reply  <message-id> [--from <label>] <text>

Commands:
  send     Append one broadcast to a channel and return immediately.
  listen   Wait for exactly one message and print it as one JSON line.
           The process exits after that message. It never streams or polls.
  reply    Append a reply to the original message's channel with replyTo set.

Options:
  --channel <name>       Channel name; defaults to "default".
  --from <label>         Sender label; defaults to AGENT_BUS_NAME or agent-<pid>.
  --after <seq>          Listen after this sequence number (explicit catch-up).
                          Without it, listen starts at the current channel tail.
  --timeout <duration>   One listen call only; e.g. 30s, 500ms, 2m.
                          Default 30s, minimum 50ms, maximum 5m. Never infinite.
  --reply-to <id>        send this text as a reply to a retained message.
  -h, --help             Show help; bare "agent-bus" prints the short guide.
  help --full            Show this full option reference.
  -v, --version          Show the package version.

Use "-" as the text (or reply text) to read stdin. Text is preserved verbatim.

Output:
  send/reply  one JSON line: {"ok":true,"id":"...","seq":1,"channel":"default","listeners":1}
  listen      one JSON line: {"type":"message","id":"...","seq":1,...}
  timeout     no stdout or stderr, exit code 124

Exit codes:
  0    message received, or send/reply accepted by the local broker
  124  listen timed out (bounded wait; no polling, no output)
  2    invalid arguments, expired cursor, expired reply target, or protocol error
  1    local broker unavailable or internal failure

Environment:
  AGENT_BUS_HOME          Per-user runtime directory (default ~/.agent-bus)
  AGENT_BUS_NAME          Default --from label
  AGENT_BUS_MAX_TEXT_BYTES, AGENT_BUS_MAX_MESSAGES,
  AGENT_BUS_RETENTION_MS, AGENT_BUS_IDLE_MS

No DSH tool, Skill, session, or profile registration is involved. Any local
process that can run this command can participate.
`

const ALLOWED = {
  send: new Set(['channel', 'from', 'reply-to']),
  listen: new Set(['channel', 'after', 'timeout']),
  reply: new Set(['from']),
}

function parseTokens(tokens, command) {
  const flags = Object.create(null)
  const positionals = []
  let literal = false
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!literal && token === '--') {
      literal = true
      continue
    }
    if (!literal && (token === '-h' || token === '--help')) {
      flags.help = true
      continue
    }
    if (!literal && token.startsWith('--') && token.length > 2) {
      const equals = token.indexOf('=')
      const name = equals < 0 ? token.slice(2) : token.slice(2, equals)
      if (!ALLOWED[command].has(name)) throw new BusError('INVALID_ARGUMENT', `unknown option --${name} for ${command}`)
      let value = equals < 0 ? undefined : token.slice(equals + 1)
      if (value === undefined) {
        index += 1
        if (index >= tokens.length) throw new BusError('INVALID_ARGUMENT', `--${name} needs a value`)
        value = tokens[index]
      }
      flags[name] = value
      continue
    }
    if (!literal && token.startsWith('-') && token !== '-') {
      throw new BusError('INVALID_ARGUMENT', `unknown option ${token}`)
    }
    positionals.push(token)
  }
  return { flags, positionals }
}

async function readStdin(maxBytes = MAX_MESSAGE_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > maxBytes) {
      // Stop reading as soon as the accepted size is exceeded instead of
      // buffering an arbitrarily large stdin before validation.
      throw new BusError('MESSAGE_TOO_LONG', `message text exceeds ${maxBytes} UTF-8 bytes`)
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function textFrom(positionals) {
  if (positionals.length === 0) {
    throw new BusError('INVALID_ARGUMENT', 'message text is required; pass text or "-" to read stdin')
  }
  if (positionals.length === 1 && positionals[0] === '-') return await readStdin()
  return positionals.join(' ')
}

function packageVersion() {
  try {
    return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

function emitError(error) {
  if (error?.code === 'TIMEOUT') return 124
  const formatted = formatError(error)
  const internal = new Set(['BROKER_UNAVAILABLE', 'BROKER_TIMEOUT', 'BROKER_SHUTDOWN', 'INTERNAL', 'INVALID_RESPONSE'])
  if (!internal.has(error?.code)) {
    formatted.error.hint = 'Run "agent-bus" for a short usage guide or "agent-bus help --full" for all options.'
  }
  process.stderr.write(`${JSON.stringify(formatted)}\n`)
  return internal.has(error?.code) ? 1 : 2
}

function emitResponse(response) {
  if (response?.ok !== true) return emitError(response?.error ?? { code: 'INVALID_RESPONSE', message: 'missing broker response' })
  process.stdout.write(`${JSON.stringify(response)}\n`)
  return 0
}

/** @returns {Promise<number>} process exit code */
export async function runCli(argv) {
  try {
    if (argv.length === 0 || ['-h', '--help', 'help'].includes(argv[0])) {
      process.stdout.write(argv.includes('--full') ? FULL_HELP : QUICK_HELP)
      return 0
    }
    if (['-v', '--version', 'version'].includes(argv[0])) {
      process.stdout.write(`${packageVersion()}\n`)
      return 0
    }
    const command = argv[0]
    if (!Object.hasOwn(ALLOWED, command)) {
      throw new BusError('INVALID_ARGUMENT', `unknown command ${JSON.stringify(command)}; expected send, listen, or reply`)
    }
    const { flags, positionals } = parseTokens(argv.slice(1), command)
    if (flags.help === true) {
      process.stdout.write(FULL_HELP)
      return 0
    }

    if (command === 'send') {
      const channel = validateChannel(flags.channel)
      const from = normalizeFrom(flags.from)
      const text = validateMessageText(await textFrom(positionals))
      let replyTo
      if (flags['reply-to'] !== undefined) {
        replyTo = flags['reply-to'].trim()
        if (replyTo === '') throw new BusError('INVALID_ARGUMENT', '--reply-to must not be empty')
      }
      const response = await requestBus({
        op: 'send', channel, from, text, ...(replyTo === undefined ? {} : { replyTo }),
      })
      return emitResponse(response)
    }

    if (command === 'reply') {
      const id = positionals[0]
      if (id === undefined || id === '') throw new BusError('INVALID_ARGUMENT', 'reply needs a message id')
      const from = normalizeFrom(flags.from)
      const text = validateMessageText(await textFrom(positionals.slice(1)))
      const response = await requestBus({ op: 'reply', messageId: id, from, text })
      return emitResponse(response)
    }

    if (positionals.length > 0) throw new BusError('INVALID_ARGUMENT', 'listen takes options only')
    const channel = validateChannel(flags.channel)
    const timeoutMs = flags.timeout === undefined ? DEFAULT_TIMEOUT_MS : parseDurationMs(flags.timeout)
    const after = parseAfter(flags.after)
    const response = await requestBus({
      op: 'listen', channel, timeoutMs, ...(after === undefined ? {} : { after }),
    })
    if (response?.ok === true) {
      process.stdout.write(`${JSON.stringify(response.message)}\n`)
      return 0
    }
    return emitError(response?.error ?? { code: 'INVALID_RESPONSE', message: 'missing broker response' })
  } catch (error) {
    return emitError(error)
  }
}
