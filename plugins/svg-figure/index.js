/**
 * Host half of `@local/dsh-svg-figure`.
 *
 * Registers the `svg_figure` tool: the model hands over SVG source (or an
 * existing `.svg` path), the Host validates it, archives it under the Session
 * workspace, and returns a short structured acknowledgement. The Client half
 * reads the call arguments back from the Session log and renders the figure
 * card with its image/source toggle.
 *
 * The canonical result never carries the SVG body. For path mode, a bounded
 * preview is projected into tool/result.meta for the card; large files are
 * archived only and the card shows the archive path.
 */

import { realpathSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { sanitizeSvg } from '../../shared/svg.js'

/** Section order sits between the subagent and report tool sections. */
const SECTION_ORDER = 2960

const PROMPT_TEXT = [
  '需要图示结构、流程、层级或少量类别对比时，调用 `svg_figure` 内联渲染 SVG：传 `svg` 源码，或传已有 `.svg` 文件的 `path`。',
  '用户在卡片上可在图形与源码之间切换。',
  '带坐标轴刻度的统计图先用脚本生成 SVG 再传入，不要手写刻度。',
].join('')

const TOOL_DESCRIPTION = [
  'Render an SVG figure inline in the conversation, with a toggle between the picture and its source.',
  'Pass either `svg` (complete SVG markup) or `path` (a .svg file inside the workspace).',
  'Use it for structure, flow, hierarchy, and few-category comparison diagrams.',
  'Generate axis-and-scale charts with a script first and pass the resulting SVG instead of hand-writing ticks.',
].join(' ')

const MAX_SOURCE_BYTES = 1_000_000
/** Bounded card preview projected into result.meta; never part of model-visible text. */
const MAX_META_SOURCE_BYTES = 64_000

const FIGURES_DIR = '.figures'

export const inject = ['tools', 'systemPrompt', 'workingDirectory']

/**
 * Expected failure with a stable, machine-routable code. A profile-local
 * plugin cannot import DSH's HarnessError, so the code is also prefixed into
 * the message; the Client reads either form.
 */
class SvgFigureError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.code = code
    this.name = new.target.name
  }
}

function fail(code, message, options) {
  throw new SvgFigureError(code, `[${code}] ${message}`, options)
}

/** Two-digit zero padding. */
function pad(value) {
  return String(value).padStart(2, '0')
}

/** Archive file name carrying the local creation time. */
function figureFileName(now) {
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const salt = Math.random().toString(36).slice(2, 6)
  return `fig-${stamp}-${salt}.svg`
}

/** UTF-8 byte length: every size limit is measured in bytes, not code units. */
function byteLength(value) {
  return Buffer.byteLength(value, 'utf8')
}

/** Human-readable size for the acknowledgement line. */
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
}

/**
 * Honour tool cancellation. A cancelled call must not start or continue file I/O.
 * Keep the registry's AbortError vocabulary so it records TOOL_ABORTED.
 */
function ensureActive(exec) {
  const signal = exec === undefined || exec === null ? undefined : exec.signal
  if (signal === undefined || signal.aborted !== true) return
  const reason = signal.reason
  const error = new Error(reason instanceof Error ? reason.message : 'svg_figure 已取消')
  error.name = 'AbortError'
  if (reason !== undefined) error.cause = reason
  throw error
}

/**
 * Resolve the Session working directory: the tool writes next to the documents
 * the Session is already working on.
 * @param ctx - the plugin context.
 * @param exec - the tool execution context.
 * @returns an absolute directory.
 */
function resolveCwd(ctx, exec) {
  const agent = exec === undefined ? undefined : exec.agent
  const session = agent === undefined ? undefined : agent.session
  const workingDirectory = ctx.get('workingDirectory')
  if (session !== undefined && workingDirectory !== undefined) {
    try {
      const cwd = workingDirectory.get(session)
      if (typeof cwd === 'string' && cwd !== '') return cwd
    } catch {
      // Fall through to the service default, then the process directory.
    }
  }
  if (workingDirectory !== undefined && typeof workingDirectory.defaultDirectory === 'string'
      && workingDirectory.defaultDirectory !== '') {
    return workingDirectory.defaultDirectory
  }
  return process.cwd()
}

/** Validate the mutually exclusive arguments before any I/O. */
function readArgs(args) {
  const value = args !== null && typeof args === 'object' ? args : {}
  if (value.title !== undefined && typeof value.title !== 'string') {
    fail('ARGS_CONFLICT', 'title 必须是字符串。')
  }
  const svg = typeof value.svg === 'string' ? value.svg.trim() : ''
  const path = typeof value.path === 'string' ? value.path.trim() : ''
  if (svg !== '' && path !== '') fail('ARGS_CONFLICT', 'svg 与 path 只能给一个。')
  if (svg === '' && path === '') fail('ARGS_CONFLICT', '需要给出 svg 源码或 path 路径，二者选一个。')
  return { svg, path }
}

/**
 * True when `target` is a strict descendant of `root`, both already real paths.
 */
function isContained(root, target) {
  const inside = relative(root, target)
  return inside !== '' && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside)
}

/**
 * Resolve a path argument to an absolute file inside the working directory.
 * Absolute paths and `..` traversal are rejected first; `realpathSync` then
 * resolves both sides so a symlink inside the workspace that points outside is
 * rejected too. A missing file is left to `readFile` to report.
 * @param rawPath - the tool argument.
 * @param cwd - the Session working directory.
 * @returns an absolute path contained by `cwd`.
 */
function resolveWorkspacePath(rawPath, cwd) {
  if (isAbsolute(rawPath)) {
    fail('PATH_OUTSIDE_WORKSPACE', `只接受工作区内的相对路径：${rawPath}`)
  }
  const absolute = resolve(cwd, rawPath)
  const inside = relative(cwd, absolute)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    fail('PATH_OUTSIDE_WORKSPACE', `路径超出工作区：${rawPath}`)
  }

  let cwdReal
  try {
    cwdReal = realpathSync(cwd)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    fail('PATH_OUTSIDE_WORKSPACE', `无法解析工作区路径：${reason}`)
  }
  let targetReal = null
  try {
    targetReal = realpathSync(absolute)
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      const reason = error instanceof Error ? error.message : String(error)
      fail('PATH_OUTSIDE_WORKSPACE', `路径校验失败：${rawPath}（${reason}）`)
    }
  }
  if (targetReal !== null && !isContained(cwdReal, targetReal)) {
    fail('PATH_OUTSIDE_WORKSPACE', `路径超出工作区：${rawPath}`)
  }
  return absolute
}

/**
 * Read and sanitize the SVG markup for this call.
 * @param args - validated `{ svg, path }` arguments.
 * @param cwd - the Session working directory.
 * @returns the sanitized markup, the original path, and a bounded preview.
 */
async function loadSource({ svg, path }, cwd) {
  if (svg !== '') {
    if (byteLength(svg) > MAX_SOURCE_BYTES) {
      fail('SVG_TOO_LARGE', `SVG 源码超过 ${formatSize(MAX_SOURCE_BYTES)}，请拆分成多张图。`)
    }
    if (!svg.includes('<svg')) fail('SVG_REJECTED', 'svg 参数里没有找到 <svg 根元素。')
    const clean = sanitizeSvg(svg)
    if (clean === '') fail('SVG_REJECTED', 'SVG 净化后为空或含有不允许的元素，已拒绝。')
    return { source: clean, path: '', preview: '' }
  }

  if (!path.toLowerCase().endsWith('.svg')) {
    fail('SVG_REJECTED', `只接受 .svg 文件：${path}`)
  }
  const absolute = resolveWorkspacePath(path, cwd)
  let source
  try {
    source = await readFile(absolute, 'utf8')
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    fail('SVG_NOT_FOUND', `读取 SVG 文件失败：${path}（${reason}）`)
  }
  if (byteLength(source) > MAX_SOURCE_BYTES) {
    fail('SVG_TOO_LARGE', `SVG 文件超过 ${formatSize(MAX_SOURCE_BYTES)}，请拆分成多张图。`)
  }
  if (!source.includes('<svg')) fail('SVG_REJECTED', `文件里没有找到 <svg 根元素：${path}`)
  // Sanitize before the archive write: the file on disk must never carry
  // scripts, external references or unknown elements from the supplied source.
  const clean = sanitizeSvg(source)
  if (clean === '') fail('SVG_REJECTED', `SVG 净化后为空或含有不允许的元素，已拒绝：${path}`)
  return {
    source: clean,
    path,
    preview: byteLength(clean) <= MAX_META_SOURCE_BYTES ? clean : '',
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'svg-figure',
    order: SECTION_ORDER,
    text: PROMPT_TEXT,
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'svg_figure',
    description: TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        svg: {
          type: 'string',
          description: 'Complete SVG markup starting with <svg. Use this or path, not both.',
        },
        path: {
          type: 'string',
          description: 'A .svg file inside the workspace, relative to the workspace root.',
        },
        title: {
          type: 'string',
          description: 'Optional caption shown in the card header.',
        },
      },
      required: [],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Original .svg argument, or empty for inline source.' },
          archived: { type: 'string', description: 'Archive path relative to the workspace.' },
          bytes: { type: 'integer', description: 'Archived SVG size in UTF-8 bytes.' },
          source: {
            type: 'string',
            description: 'Bounded sanitized preview for the card only; not shown to the model.',
          },
        },
        required: ['path', 'archived', 'bytes'],
        additionalProperties: false,
      },
      render(_args, value) {
        const result = value !== null && typeof value === 'object' ? value : {}
        const bytes = Number.isInteger(result.bytes) ? result.bytes : 0
        return [{ type: 'text', text: `图已渲染：${result.archived || ''}（${formatSize(bytes)}）。` }]
      },
      presentationMeta(_args, value) {
        const result = value !== null && typeof value === 'object' ? value : {}
        return {
          archived: typeof result.archived === 'string' ? result.archived : '',
          bytes: Number.isInteger(result.bytes) ? result.bytes : 0,
          source: typeof result.source === 'string' ? result.source : '',
        }
      },
    },
    async execute(args, exec) {
      ensureActive(exec)
      const cwd = resolveCwd(ctx, exec)
      const { source, path, preview } = await loadSource(readArgs(args), cwd)
      ensureActive(exec)

      const directory = join(cwd, FIGURES_DIR)
      const fileName = figureFileName(new Date())
      try {
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, fileName), source, 'utf8')
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        fail('SVG_ARCHIVE_FAILED', `写入 ${FIGURES_DIR}/ 失败：${reason}`)
      }

      return {
        path,
        archived: `${FIGURES_DIR}/${fileName}`,
        bytes: byteLength(source),
        source: preview,
      }
    },
  }))
}
