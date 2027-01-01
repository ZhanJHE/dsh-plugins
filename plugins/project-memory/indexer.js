/**
 * Rebuildable workspace text index for Project + Memory.
 *
 * The index is local, read-only input derived from the workspace; it never
 * replaces workspace files. It intentionally indexes UTF-8 text only and
 * caps file count, file size, directory depth and total chunks. Binary,
 * Office and PDF files are listed as skipped and remain available to DSH's
 * normal file tools.
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { atomicWriteFile, jsonText } from '../../shared/file-store.js'

export const INDEX_VERSION = 1
export const INDEX_CHUNK_CHARS = 900
const IGNORE_DIRS = new Set([
  '.git', '.hg', '.svn', '.pnpm', '.next', '.nuxt', '.cache', '.venv', '.idea', '.vscode',
  'node_modules', 'vendor', 'dist', 'build', 'out', 'coverage', 'target', 'venv', '__pycache__',
])
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.pdf', '.zip', '.gz', '.tgz',
  '.7z', '.rar', '.bz2', '.xz', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt',
  '.ods', '.odp', '.mp3', '.mp4', '.wav', '.ogg', '.flac', '.avi', '.mov', '.mkv', '.woff',
  '.woff2', '.ttf', '.otf', '.eot', '.exe', '.dll', '.so', '.dylib', '.node', '.asar', '.bin',
  '.class', '.jar', '.pyc', '.sqlite', '.db', '.lock',
])

function hashId(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 24)
}

function toPosix(path) {
  return path.replace(/\\/gu, '/')
}

function extOf(name) {
  const at = name.lastIndexOf('.')
  return at <= 0 ? '' : name.slice(at).toLowerCase()
}

function probablyText(buffer) {
  const length = Math.min(buffer.length, 4096)
  for (let index = 0; index < length; index += 1) {
    if (buffer[index] === 0) return false
  }
  return true
}

function decodeUtf8(buffer) {
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true })
    const text = decoder.decode(buffer)
    const replacement = (text.match(/\uFFFD/gu) ?? []).length
    return replacement / Math.max(1, text.length) > 0.05 ? null : text
  } catch {
    return null
  }
}

export function chunkText(text, maxChars = INDEX_CHUNK_CHARS) {
  const lines = String(text).replace(/\r\n?/gu, '\n').split('\n')
  const chunks = []
  let current = []
  let startLine = 1
  let chars = 0
  const push = endLine => {
    const value = current.join('\n').trim()
    if (value !== '') chunks.push({ startLine, endLine, text: value })
  }
  for (let index = 0; index < lines.length; index += 1) {
    const lineNo = index + 1
    let line = lines[index]
    if (line.length > maxChars) {
      if (current.length > 0) {
        push(lineNo - 1)
        current = []
        chars = 0
      }
      for (let at = 0; at < line.length; at += maxChars) {
        chunks.push({ startLine: lineNo, endLine: lineNo, text: line.slice(at, at + maxChars) })
      }
      startLine = lineNo + 1
      continue
    }
    if (current.length > 0 && chars + line.length + 1 > maxChars) {
      push(lineNo - 1)
      const overlap = line.length <= 240 ? [line] : []
      const last = current[current.length - 1]
      current = last && last.length <= 240 && overlap.length === 0 ? [last] : overlap
      startLine = lineNo - current.length + 1
      chars = current.reduce((sum, value) => sum + value.length + 1, 0)
    } else if (current.length === 0) {
      startLine = lineNo
      chars = 0
    }
    current.push(line)
    chars += line.length + 1
  }
  if (current.length > 0) push(lines.length)
  return chunks.filter(chunk => chunk.text !== '')
}

export function termsOf(text) {
  const source = String(text ?? '').toLowerCase()
  const terms = new Set(source.match(/[a-z0-9_]{2,}/gu) ?? [])
  for (const run of source.match(/[\u3400-\u9fff]+/gu) ?? []) {
    if (run.length === 1) terms.add(run)
    for (let index = 0; index < run.length - 1; index += 1) terms.add(run.slice(index, index + 2))
  }
  return [...terms].slice(0, 80)
}

export function scoreText(text, terms) {
  if (!text || !Array.isArray(terms) || terms.length === 0) return 0
  const lower = String(text).toLowerCase()
  let score = 0
  for (const term of terms) {
    let at = 0
    while ((at = lower.indexOf(term, at)) >= 0) {
      score += 1
      at += Math.max(1, term.length)
    }
  }
  return score
}

function snippetOf(text, terms, limit = 700) {
  if (!text) return ''
  const lower = text.toLowerCase()
  let best = -1
  for (const term of terms ?? []) {
    const at = lower.indexOf(term)
    if (at >= 0 && (best < 0 || at < best)) best = at
  }
  const start = Math.max(0, (best < 0 ? 0 : best) - 100)
  const value = text.slice(start, start + limit)
  return `${start > 0 ? '…' : ''}${value}${start + limit < text.length ? '…' : ''}`
}

export function createProjectIndexer({
  directory,
  staleMs = 60_000,
  maxFiles = 500,
  maxFileBytes = 512 * 1024,
  maxTotalBytes = 12 * 1024 * 1024,
  maxChunks = 2000,
  maxDepth = 12,
} = {}) {
  if (typeof directory !== 'string' || directory === '') throw new TypeError('directory is required')
  const cache = new Map()
  const inFlight = new Map()

  function indexPath(workspaceId) {
    return join(directory, `${hashId(workspaceId)}.json`)
  }

  function normalizeIndex(value, workspaceId) {
    if (value === undefined) return null
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    if (value.version !== INDEX_VERSION) return null
    if (typeof value.workspaceId !== 'string' || value.workspaceId !== workspaceId) return null
    if (!Array.isArray(value.files) || !value.stats || typeof value.stats !== 'object') return null
    const files = []
    for (const file of value.files) {
      if (!file || typeof file.path !== 'string' || !Array.isArray(file.chunks)) continue
      const chunks = file.chunks
        .filter(chunk => chunk && typeof chunk.text === 'string')
        .map(chunk => ({
          startLine: Number.isInteger(chunk.startLine) ? chunk.startLine : 1,
          endLine: Number.isInteger(chunk.endLine) ? chunk.endLine : 1,
          text: chunk.text,
        }))
      if (chunks.length > 0) files.push({ path: file.path, chunks })
    }
    return {
      version: INDEX_VERSION, workspaceId, root: typeof value.root === 'string' ? value.root : '',
      indexedAt: Number(value.indexedAt) || 0, files, stats: value.stats,
    }
  }

  async function load(workspaceId) {
    if (cache.has(workspaceId)) return cache.get(workspaceId)
    try {
      const value = JSON.parse(await readFile(indexPath(workspaceId), 'utf8'))
      const index = normalizeIndex(value, workspaceId)
      if (index !== null) cache.set(workspaceId, index)
      return index
    } catch {
      return null
    }
  }

  async function build(workspaceId, root) {
    const started = Date.now()
    const stats = {
      rootAvailable: false,
      filesIndexed: 0,
      filesSkipped: 0,
      chunks: 0,
      bytesIndexed: 0,
      truncated: false,
    }
    const files = []
    const entries = []
    const queue = [{ dir: root, depth: 0, base: '' }]
    while (queue.length > 0) {
      const item = queue.shift()
      if (item.depth > maxDepth) {
        stats.truncated = true
        continue
      }
      let dirEntries
      try {
        dirEntries = await readdir(item.dir, { withFileTypes: true })
      } catch {
        continue
      }
      if (item.depth === 0) stats.rootAvailable = true
      dirEntries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of dirEntries) {
        if (entry.isSymbolicLink()) {
          stats.filesSkipped += 1
          continue
        }
        if (entry.name.startsWith('.')) {
          if (entry.isDirectory()) continue
          stats.filesSkipped += 1
          continue
        }
        const relative = item.base === '' ? entry.name : `${item.base}/${entry.name}`
        const absolute = join(item.dir, entry.name)
        if (entry.isDirectory()) {
          if (IGNORE_DIRS.has(entry.name.toLowerCase())) {
            stats.filesSkipped += 1
            continue
          }
          queue.push({ dir: absolute, depth: item.depth + 1, base: relative })
          continue
        }
        if (!entry.isFile()) {
          stats.filesSkipped += 1
          continue
        }
        if (BINARY_EXTENSIONS.has(extOf(entry.name)) || entry.name.endsWith('.min.js')) {
          stats.filesSkipped += 1
          continue
        }
        if (entries.length >= maxFiles) {
          stats.truncated = true
          break
        }
        let info
        try {
          info = await stat(absolute)
        } catch {
          stats.filesSkipped += 1
          continue
        }
        if (info.size > maxFileBytes || stats.bytesIndexed + info.size > maxTotalBytes) {
          stats.filesSkipped += 1
          continue
        }
        entries.push({ path: toPosix(relative), absolute, size: info.size })
      }
    }
    for (const file of entries) {
      let buffer
      try {
        buffer = await readFile(file.absolute)
      } catch {
        stats.filesSkipped += 1
        continue
      }
      if (!probablyText(buffer)) {
        stats.filesSkipped += 1
        continue
      }
      const text = decodeUtf8(buffer)
      if (text === null) {
        stats.filesSkipped += 1
        continue
      }
      let chunks = chunkText(text)
      if (chunks.length === 0) {
        stats.filesSkipped += 1
        continue
      }
      const remaining = maxChunks - stats.chunks
      if (remaining <= 0) {
        stats.truncated = true
        stats.filesSkipped += 1
        continue
      }
      if (chunks.length > remaining) {
        chunks = chunks.slice(0, remaining)
        stats.truncated = true
      }
      stats.filesIndexed += 1
      stats.chunks += chunks.length
      stats.bytesIndexed += file.size
      files.push({ path: file.path, chunks })
    }
    const index = {
      version: INDEX_VERSION,
      workspaceId,
      root,
      indexedAt: started,
      files,
      stats,
    }
    cache.set(workspaceId, index)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    await atomicWriteFile(indexPath(workspaceId), jsonText(index), { mode: 0o600 })
    return index
  }

  async function ensure(workspaceId, root, { force = false } = {}) {
    const existing = await load(workspaceId)
    if (!force && existing !== null && existing.root === root && Date.now() - existing.indexedAt < staleMs) {
      return existing
    }
    if (inFlight.has(workspaceId)) return inFlight.get(workspaceId)
    const work = build(workspaceId, root).finally(() => inFlight.delete(workspaceId))
    inFlight.set(workspaceId, work)
    return work
  }

  async function refresh(workspaceId, root) {
    return ensure(workspaceId, root, { force: true })
  }

  function search(workspaceId, query, limit = 3) {
    const index = cache.get(workspaceId)
    if (!index) return []
    const terms = termsOf(query)
    if (terms.length === 0) return []
    const results = []
    for (const file of index.files) {
      for (const chunk of file.chunks) {
        const score = scoreText(chunk.text, terms)
        if (score <= 0) continue
        results.push({
          path: file.path,
          startLine: chunk.startLine,
          endLine: chunk.endLine,
          score,
          text: snippetOf(chunk.text, terms),
        })
      }
    }
    results.sort((left, right) => right.score - left.score
      || left.path.localeCompare(right.path)
      || left.startLine - right.startLine)
    return results.slice(0, limit)
  }

  function summary(workspaceId) {
    const index = cache.get(workspaceId)
    if (!index) return null
    return { indexedAt: index.indexedAt, stats: index.stats, root: index.root }
  }

  return {
    directory,
    indexPath,
    load,
    ensure,
    refresh,
    search,
    summary,
  }
}

export function workspaceLabel(path) {
  return basename(path) || path
}
