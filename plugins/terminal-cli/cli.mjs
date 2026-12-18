#!/usr/bin/env node
/** Entry point generated launchers call. All implementation lives in tui.js. */
import process from 'node:process'
import { runCli } from './tui.js'

const code = await runCli(process.argv.slice(2))
process.exitCode = code
