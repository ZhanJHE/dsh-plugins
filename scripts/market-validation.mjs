export const OFFICIAL_SOURCE_URL = 'https://github.com/ZhanJHE/dsh-plugins.git'
const SEMVER_RE = /^\d+\.\d+\.\d+$/u
const FULL_SHA_RE = /^[0-9a-f]{40}$/u

/**
 * Validate every active and yanked market entry for every listed plugin.
 * `git` is injected so tests can exercise failure paths without mutating a repository.
 */
export function validateMarketMetadata({ index, manifest = null, git, requireCurrent = false }) {
  const failures = []
  const check = (ok, message) => { if (!ok) failures.push(message) }
  const plugins = Array.isArray(index?.plugins) ? index.plugins : []
  check(plugins.length > 0, 'market index lists at least one plugin')
  let currentEntryFound = false

  for (const plugin of plugins) {
    const name = typeof plugin?.name === 'string' && plugin.name.trim() !== ''
      ? plugin.name
      : '<unnamed>'
    check(name !== '<unnamed>', 'market plugin entry needs a non-empty name')
    const versions = Array.isArray(plugin?.versions) ? plugin.versions : []
    check(Array.isArray(plugin?.versions), `${name}: market versions list must be an array`)
    check(plugin?.yanked === undefined || Array.isArray(plugin.yanked), `${name}: market yanked list must be an array when present`)
    const yanked = Array.isArray(plugin?.yanked) ? plugin.yanked : []
    const all = [
      ...versions.map(item => ({ item, state: 'active' })),
      ...yanked.map(item => ({ item, state: 'yanked' })),
    ]
    check(all.length > 0, `${name}: market index lists at least one active or yanked version`)
    const seen = new Set()
    for (const { item, state } of all) {
      const rawVersion = item?.version
      const version = typeof rawVersion === 'string' ? rawVersion : String(rawVersion ?? '')
      const label = `${name}@${version || '<empty>'}`
      check(SEMVER_RE.test(version), `market ${label}: version is SemVer`)
      check(!seen.has(version), `market ${label}: version appears more than once across active and yanked lists`)
      seen.add(version)
      check(item?.source?.type === 'git' && item?.source?.url === OFFICIAL_SOURCE_URL,
        `market ${label}: source must be the official pinned Git repository`)
      if (state === 'yanked') {
        check(typeof item?.reason === 'string' && item.reason.trim() !== '',
          `market ${label}: yanked entry needs a non-empty reason`)
      }
      const commit = item?.source?.commit
      const fullSha = typeof commit === 'string' && FULL_SHA_RE.test(commit)
      check(fullSha, `market ${label}: source.commit is not a full 40-character SHA`)
      if (!fullSha) continue

      let exists = true
      try {
        git(['cat-file', '-e', `${commit}^{commit}`])
      } catch {
        exists = false
      }
      check(exists, `market ${label}: commit ${commit} does not exist`)
      if (!exists) continue

      try {
        git(['merge-base', '--is-ancestor', commit, 'HEAD'])
      } catch {
        check(false, `market ${label}: commit ${commit} is not reachable from HEAD`)
      }
      try {
        const tagged = git(['rev-parse', `v${version}^{commit}`]).trim()
        check(tagged === commit,
          `market ${label}: tag v${version} points to ${tagged}, not ${commit}`)
      } catch {
        check(false, `market ${label}: tag v${version} does not exist (release commit T should be tagged before the metadata commit)`)
      }
      try {
        const packaged = JSON.parse(git(['show', `${commit}:package.json`]))
        check(packaged?.name === plugin.name,
          `market ${label}: package at ${commit.slice(0, 12)} names ${String(packaged?.name)}, expected ${plugin.name}`)
        check(packaged?.version === version,
          `market ${label}: package.json at ${commit.slice(0, 12)} declares ${String(packaged?.version)}`)
      } catch {
        check(false, `market ${label}: cannot read package.json at ${commit}`)
      }
    }

    if (manifest?.name === plugin.name && versions.some(item => item?.version === manifest?.version)) {
      currentEntryFound = true
    }
    if (requireCurrent && manifest?.name === plugin.name) {
      const inActive = versions.some(item => item?.version === manifest?.version)
      const inYanked = yanked.some(item => item?.version === manifest?.version)
      currentEntryFound = inActive || inYanked
    }
  }

  if (requireCurrent) {
    if (manifest?.name === undefined) {
      failures.push('current package manifest has no name')
    } else if (!plugins.some(plugin => plugin?.name === manifest.name)) {
      failures.push(`market index has no entry for ${manifest.name}`)
    } else {
      check(currentEntryFound,
        `market index does not contain the current package version ${manifest.version}; publish T/tag and metadata commit M first`)
    }
  }
  return failures
}
