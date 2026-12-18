/** Host half of the terminal-cli feature. */
import { applyTerminalCli } from './host.js'

export const inject = [
  'webServer',
  'sessionController',
  'sessionQuery',
  'workspaceRegistry',
  'commands',
  'approval',
  'userQuestions',
  'agents',
  'modelController',
  'permissionPresets',
  'attachments',
  'skills',
  'sandboxPolicy',
]

export function apply(ctx) {
  applyTerminalCli(ctx)
}
