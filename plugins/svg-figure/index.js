/**
 * Host half of `@local/dsh-svg-figure`.
 *
 * Registers the `svg_figure` tool: the model hands over SVG source (or an
 * existing `.svg` path), the Host validates it, archives it under the Session
 * workspace, and returns a short acknowledgement. The Client half reads the
 * call arguments back from the Session log and renders the figure card with its
 * image/source toggle, so the returned text stays small.
 *
 * The tool result carries the source only in path mode — that is the one case
 * where the Client cannot recover it from the arguments alone.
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
/** Path mode echoes the source back for the Client to render; keep that bounded. */
const MAX_ECHO_BYTES = 200_000

const FIGURES_DIR = '.figures'

export const inject = ['tools', 'systemPrompt', 'workingDirectory']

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

/** Human-readable size for the acknowledgement line. */
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  return `${(bytes / 1024).toFixed(1)} KB`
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
      // Fall through to the process directory.
    }
  }
  return process.cwd()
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
  if (isAbsolute(rawPath)) throw new Error(`只接受工作区内的相对路径：${rawPath}`)
  const absolute = resolve(cwd, rawPath)
  const inside = relative(cwd, absolute)
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`路径超出工作区：${rawPath}`)
  }

  let cwdReal
  try {
    cwdReal = realpathSync(cwd)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`无法解析工作区路径：${reason}`)
  }
  let targetReal = null
  try {
    targetReal = realpathSync(absolute)
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`路径校验失败：${rawPath}（${reason}）`)
    }
  }
  if (targetReal !== null && !isContained(cwdReal, targetReal)) {
    throw new Error(`路径超出工作区：${rawPath}`)
  }
  return absolute
}

/**
 * Read the SVG markup for this call.
 * @param args - validated tool arguments.
 * @param cwd - the Session working directory.
 * @returns the markup and, in path mode, its echoed copy for the Client.
 */
async function loadSource(args, cwd) {
  const inline = typeof args.svg === 'string' ? args.svg.trim() : ''
  if (inline !== '') {
    if (inline.length > MAX_SOURCE_BYTES) {
      throw new Error(`SVG 源码超过 ${formatSize(MAX_SOURCE_BYTES)}，请拆分成多张图。`)
    }
    if (!inline.includes('<svg')) throw new Error('svg 参数里没有找到 <svg 根元素。')
    const clean = sanitizeSvg(inline)
    if (clean === '') throw new Error('SVG 净化后为空或含有不允许的元素，已拒绝。')
    return { source: clean, echoed: '' }
  }

  const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
  if (rawPath === '') throw new Error('需要给出 svg 源码或 path 路径，二者选一个。')

  const absolute = resolveWorkspacePath(rawPath, cwd)
  let source
  try {
    source = await readFile(absolute, 'utf8')
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`读取 SVG 文件失败：${rawPath}（${reason}）`)
  }
  if (source.length > MAX_SOURCE_BYTES) {
    throw new Error(`SVG 文件超过 ${formatSize(MAX_SOURCE_BYTES)}，请拆分成多张图。`)
  }
  if (!source.includes('<svg')) throw new Error(`文件里没有找到 <svg 根元素：${rawPath}`)
  // Sanitize before the archive write: the file on disk must never carry
  // scripts, external references or unknown elements from the supplied source.
  const clean = sanitizeSvg(source)
  if (clean === '') throw new Error(`SVG 净化后为空或含有不允许的元素，已拒绝：${rawPath}`)
  return { source: clean, echoed: clean.length <= MAX_ECHO_BYTES ? clean : '' }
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
      schema: { type: 'string' },
      render(_args, value) {
        return [{ type: 'text', text: typeof value === 'string' ? value : '' }]
      },
    },
    async execute(args, exec) {
      const cwd = resolveCwd(ctx, exec)
      const { source, echoed } = await loadSource(args, cwd)

      const directory = join(cwd, FIGURES_DIR)
      const fileName = figureFileName(new Date())
      try {
        await mkdir(directory, { recursive: true })
        await writeFile(join(directory, fileName), source, 'utf8')
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`写入 ${FIGURES_DIR}/ 失败：${reason}`)
      }

      const bytes = Buffer.byteLength(source, 'utf8')
      const archiveRelative = `${FIGURES_DIR}/${fileName}`
      const header = `图已渲染：${archiveRelative}（${formatSize(bytes)}）。`
      if (echoed !== '') return `${header}\n${echoed}`
      if (typeof args.path === 'string' && args.path.trim() !== '' && echoed === '') {
        return `${header}文件超过 ${formatSize(MAX_ECHO_BYTES)}，卡片里只显示路径，不内联渲染。`
      }
      return header
    },
  }))
}