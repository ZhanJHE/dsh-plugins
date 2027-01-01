/**
 * Workspace text index checks: bounded scan, binary/ignored skips, stable
 * chunks, keyword search and persistence as a rebuildable cache.
 * Run: node plugins/project-memory/test/indexer.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chunkText, createProjectIndexer, scoreText, termsOf } from '../indexer.js'

const root = mkdtempSync(join(tmpdir(), 'project-memory-index-root-'))
const cache = mkdtempSync(join(tmpdir(), 'project-memory-index-cache-'))
const failures = []
const check = (ok, message) => { if (!ok) failures.push(message) }

try {
  mkdirSync(join(root, 'sub'), { recursive: true })
  mkdirSync(join(root, 'node_modules'), { recursive: true })
  writeFileSync(join(root, 'a.md'), 'project memory\nsecond line\n', 'utf8')
  writeFileSync(join(root, 'sub', 'code.js'), 'const needle = 42\nconst other = 7\n', 'utf8')
  writeFileSync(join(root, 'zh.md'), '项目记忆会自动保存。\n避免记住不需要的内容。\n', 'utf8')
  writeFileSync(join(root, 'node_modules', 'ignored.md'), 'needle should not be indexed\n', 'utf8')
  writeFileSync(join(root, 'image.png'), '\x89PNG\x00needle', 'utf8')
  writeFileSync(join(root, '.hidden.md'), 'needle hidden\n', 'utf8')
  writeFileSync(join(root, 'large.txt'), 'x'.repeat(1200), 'utf8')

  const chunks = chunkText('one\ntwo\nthree\nfour', 10)
  check(chunks.length >= 2 && chunks[0].startLine === 1 && chunks[0].endLine >= 2, 'chunkText keeps line ranges')
  check(typeof termsOf('自动保存 project memory') === 'object' && termsOf('自动保存').length > 0, 'terms include CJK bigrams')
  check(scoreText('project memory', termsOf('memory')) > 0, 'score finds matching terms')

  const indexer = createProjectIndexer({
    directory: cache, staleMs: 60_000, maxFiles: 20, maxFileBytes: 500,
    maxTotalBytes: 10_000, maxChunks: 20, maxDepth: 4,
  })
  const index = await indexer.ensure('ws-test', root)
  check(index.stats.rootAvailable === true, 'index marks available root')
  check(index.stats.filesIndexed === 3, `index indexes the three text files (got ${index.stats.filesIndexed})`)
  check(index.stats.filesSkipped >= 4, 'index skips ignored, hidden, binary and oversized files')
  check(index.stats.chunks >= 3 && index.stats.bytesIndexed > 0, 'index reports chunks and bytes')
  const needle = indexer.search('ws-test', 'needle')
  check(needle.length > 0 && needle[0].path === 'sub/code.js', 'search ranks the matching source path')
  check(indexer.search('ws-test', 'needle').every(item => item.path !== 'node_modules/ignored.md'), 'ignored files never enter search')
  const zh = indexer.search('ws-test', '自动保存')
  check(zh.length > 0 && zh[0].path === 'zh.md', 'search matches Chinese bigrams')
  check(indexer.summary('ws-test')?.stats.filesIndexed === 3, 'summary exposes bounded stats')

  const reloaded = createProjectIndexer({ directory: cache })
  const loaded = await reloaded.load('ws-test')
  check(loaded !== null && loaded.stats.filesIndexed === 3 && loaded.root === root, 'index cache reloads from disk')

  const emptyRoot = join(root, 'missing')
  const empty = await indexer.ensure('ws-empty', emptyRoot)
  check(empty.stats.rootAvailable === false && empty.stats.filesIndexed === 0, 'missing root builds an empty index')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  rmSync(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`)
  process.exit(1)
}
console.log('OK — project-memory workspace text index boundaries, search and cache reload passed')
