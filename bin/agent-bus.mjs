#!/usr/bin/env node
/** Standalone local agent bus CLI; see docs/AGENT-BUS.md. */
import { runCli } from '../lib/agent-bus/cli.mjs'

process.exitCode = await runCli(process.argv.slice(2))
