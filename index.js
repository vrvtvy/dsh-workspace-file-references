/**
 * Workspace multi-directory @ file references.
 *
 * The shipped `file-reference-local` provider only indexes the session's main working
 * directory. A session that follows a saved workspace environment (see
 * `@deepseek-ai/dsh-session-environment`) is also granted the environment's other
 * directories, so this plugin wraps the active `ctx.fileReferences.list` provider and
 * merges candidates discovered under those other directories.
 *
 * Other directories are reported as absolute forward-slash paths, because relative
 * mentions resolve from the session's working directory. The wrapper is installed on
 * the service instance and removed when the plugin unloads.
 *
 * @module dsh-workspace-file-references
 */
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export const name = 'workspace-file-references'
export const inject = ['fileReferences', 'agents', 'workingDirectory']

export const DEFAULT_MAX_RESULTS = 20
export const DEFAULT_MAX_ENTRIES = 50_000
export const DEFAULT_EXCLUDED_DIRECTORIES = Object.freeze([
  '.git', 'node_modules', 'dist', 'build', 'out', 'coverage', 'target',
  '.next', '.nuxt', '.turbo', '.venv', '__pycache__', '.pytest_cache',
  '.mypy_cache', '.gradle',
])

const IS_WINDOWS = process.platform === 'win32'

function positiveInteger(value, fallback) {
  return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function normalizeConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const excludedDirectories = Array.isArray(raw.excludedDirectories)
    ? raw.excludedDirectories.filter(item => typeof item === 'string' && item.length > 0 && !item.includes('/') && !item.includes('\\'))
    : [...DEFAULT_EXCLUDED_DIRECTORIES]
  return {
    maxResults: positiveInteger(raw.maxResults, DEFAULT_MAX_RESULTS),
    maxEntries: positiveInteger(raw.maxEntries, DEFAULT_MAX_ENTRIES),
    excludedDirectories,
  }
}

/** Normalize a Windows or POSIX path to the `/`-separated spelling mentions use. */
export function toPosix(value) {
  return String(value).replaceAll('\\', '/')
}

/** Whether a query is an absolute host path (Windows drive/UNC or POSIX). */
export function isAbsoluteQuery(query) {
  return /^[A-Za-z]:\//.test(query) || query.startsWith('/')
}

function normalizePath(value) {
  const resolved = path.resolve(value)
  const trimmed = resolved.length > 1 ? resolved.replace(/[\\/]+$/, '') : resolved
  return IS_WINDOWS ? trimmed.toLowerCase() : trimmed
}

function samePath(left, right) {
  return normalizePath(left) === normalizePath(right)
}

/** Whether native path `child` is `root` itself or lies below it. */
function within(root, child) {
  const rest = path.relative(root, child)
  return rest === '' || (rest !== '..' && !rest.startsWith('..' + path.sep) && !path.isAbsolute(rest))
}

async function physicalOr(value) {
  try { return await fs.realpath(value) } catch { return value }
}

/** Hidden-directory filter for paths relative to a root. */
function hiddenInRelative(relative, query) {
  if (query.startsWith('.') || query.includes('/.')) return false
  return relative.split('/').some(segment => segment.startsWith('.'))
}

function kindRank(kind) {
  return kind === 'directory' ? 0 : 1
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function subsequenceScore(target, query) {
  let targetIndex = 0
  let gap = 0
  for (const character of query) {
    const found = target.indexOf(character, targetIndex)
    if (found < 0) return undefined
    gap += found - targetIndex
    targetIndex = found + 1
  }
  return Math.max(0, 100 - gap)
}

function scoreCandidate(candidate, query) {
  if (query === '') return 0
  const candidatePath = candidate.path.toLowerCase()
  const name = candidatePath.slice(candidatePath.lastIndexOf('/') + 1)
  const needle = query.toLowerCase()
  const directoryBonus = candidate.kind === 'directory' ? 25 : 0
  if (name === needle) return 1_000 + directoryBonus
  if (name.startsWith(needle)) return 900 + directoryBonus
  if (name.includes(needle)) return 700 + directoryBonus
  if (candidatePath.includes(needle)) return 500 + directoryBonus
  const subsequence = subsequenceScore(candidatePath, needle)
  return subsequence === undefined ? undefined : 300 + subsequence + directoryBonus
}

/** Deterministic ranking shared with the shipped local provider's ordering. */
export function rankCandidates(candidates, query, limit) {
  const ranked = []
  for (const candidate of candidates) {
    const score = scoreCandidate(candidate, query)
    if (score !== undefined) ranked.push({ candidate, score })
  }
  ranked.sort((left, right) =>
    right.score - left.score
    || kindRank(left.candidate.kind) - kindRank(right.candidate.kind)
    || (query === '' ? 0 : left.candidate.path.length - right.candidate.path.length)
    || compareText(left.candidate.path, right.candidate.path))
  return ranked.slice(0, limit).map(entry => entry.candidate)
}

function abortReason(signal) {
  return signal?.reason instanceof Error ? signal.reason : new Error('file reference query aborted')
}

function waitWithSignal(promise, signal) {
  if (signal === undefined || signal === null) return promise
  if (signal.aborted) return Promise.reject(abortReason(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => { reject(abortReason(signal)) }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value) },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error) },
    )
  })
}

/**
 * Bounded breadth-first traversal of one other directory. Symlinks and special
 * entries are skipped; the returned paths are absolute and `/`-separated.
 * @returns entries with `path` and `kind`.
 */
export async function scanTree(root, skipPosix, excludedSet, maxEntries, signal) {
  const rootPosix = toPosix(root).replace(/\/+$/, '')
  const skip = skipPosix === undefined || skipPosix === null ? null : skipPosix.replace(/\/+$/, '')
  const skipLower = skip !== null && IS_WINDOWS ? skip.toLowerCase() : skip
  const entries = []
  const directories = [{ absolute: root, display: '' }]
  for (let cursor = 0; cursor < directories.length && entries.length < maxEntries; cursor++) {
    if (signal?.aborted) throw abortReason(signal)
    const directory = directories[cursor]
    let listed
    try {
      listed = await fs.readdir(directory.absolute, { withFileTypes: true })
    } catch (error) {
      if (directory.display === '') throw error
      continue
    }
    if (signal?.aborted) throw abortReason(signal)
    listed.sort((left, right) => compareText(left.name, right.name))
    for (const entry of listed) {
      if (signal?.aborted) throw abortReason(signal)
      const isDirectory = entry.isDirectory()
      if (isDirectory && excludedSet.has(entry.name)) continue
      if (!isDirectory && !entry.isFile()) continue
      const relative = directory.display === '' ? entry.name : `${directory.display}/${entry.name}`
      const absolute = `${rootPosix}/${relative}`
      if (skipLower !== null) {
        const candidate = IS_WINDOWS ? absolute.toLowerCase() : absolute
        if (candidate === skipLower || candidate.startsWith(`${skipLower}/`)) continue
      }
      entries.push({ path: absolute, kind: isDirectory ? 'directory' : 'file' })
      if (entries.length >= maxEntries) break
      if (isDirectory) {
        directories.push({ absolute: path.join(directory.absolute, entry.name), display: relative })
      }
    }
  }
  return entries
}

/**
 * Mount the wrapper on the active `ctx.fileReferences` service.
 * @param ctx - plugin context providing `fileReferences`, `agents`, and `workingDirectory`.
 * @param config - optional `maxResults`, `maxEntries`, `excludedDirectories`.
 */
export function apply(ctx, config = {}) {
  const settings = normalizeConfig(config)
  const excludedSet = new Set(settings.excludedDirectories)
  const service = ctx.fileReferences
  const ownBefore = Object.getOwnPropertyDescriptor(service, 'list')
  const originalList = service.list
  let active = true
  /** @type {Map<object, { envId: string | null | undefined, roots: Map<string, any> }>} */
  const states = new Map()

  const stateFor = (agent) => {
    let state = states.get(agent)
    if (state === undefined) {
      state = { envId: undefined, roots: new Map() }
      states.set(agent, state)
    }
    return state
  }

  const environmentIdOf = async (agent, state) => {
    if (state.envId !== undefined) return state.envId
    let found = null
    try {
      const events = await agent.session.readEvents()
      for (const event of events) {
        if (event.type === 'environment/change' && typeof event.data?.id === 'string') found = event.data.id
      }
    } catch {
      return null
    }
    state.envId = found
    return found
  }

  const resolveOtherRoots = async (agent, state, cwd, signal) => {
    const session = agent.session
    const registry = ctx.get('workspaceRegistry')
    let environmentId = await environmentIdOf(agent, state)
    if (environmentId === null) {
      environmentId = registry?.resolveBySession?.(session.id)?.defaultEnvironmentId ?? null
      if (environmentId === null && session.header?.origin === 'subagent' && session.header.parentSession !== undefined) {
        const creator = ctx.agents.get(session.header.parentSession)
        if (creator !== undefined) {
          const recorded = await environmentIdOf(creator, stateFor(creator))
          environmentId = recorded ?? registry?.resolveBySession?.(creator.session.id)?.defaultEnvironmentId ?? null
        }
      }
    }
    if (environmentId === null || registry === undefined) return []
    const environment = registry.environments.get(environmentId)
    if (environment === undefined) return []
    const headerCwd = session.header?.cwd
    const listed = environment.resources
      .map(resource => resource.path)
      .filter(candidate => typeof candidate === 'string' && candidate !== headerCwd && path.isAbsolute(candidate))
    if (listed.length === 0) return []
    signal?.throwIfAborted?.()
    const mainPhysical = headerCwd === undefined ? undefined : await physicalOr(headerCwd)
    const cwdPhysical = await physicalOr(cwd)
    const present = []
    for (const candidate of [...new Set(listed)]) {
      let physical
      try {
        physical = await fs.realpath(candidate)
        const info = await fs.stat(physical)
        if (!info.isDirectory()) continue
      } catch {
        continue
      }
      if (!samePath(physical, candidate)) continue
      if (mainPhysical !== undefined && within(mainPhysical, candidate)) continue
      if (samePath(candidate, cwdPhysical) || within(cwdPhysical, candidate)) continue
      present.push(candidate)
    }
    return present.filter(candidate => !present.some(other => other !== candidate && within(other, candidate)))
  }

  const ensureIndex = (index) => {
    if (index.building !== null) return index.building
    const startedAt = index.invalidations
    const building = scanTree(index.root, index.skipPosix, excludedSet, settings.maxEntries, index.controller.signal).then(
      (entries) => {
        if (index.controller.signal.aborted) return entries
        index.entries = entries
        index.startedAt = startedAt
        if (index.building === building) index.building = null
        return entries
      },
      (error) => {
        if (index.building === building) index.building = null
        throw error
      },
    )
    index.building = building
    return building
  }

  const waitForIndex = async (index, signal) => {
    signal?.throwIfAborted?.()
    if (index.entries !== null) {
      if (index.startedAt < index.invalidations) {
        ensureIndex(index).catch(() => {})
      }
      return index.entries
    }
    return waitWithSignal(ensureIndex(index), signal)
  }

  const indexFor = (state, root, cwd) => {
    const skipPosix = toPosix(cwd).replace(/\/+$/, '')
    let index = state.roots.get(root)
    if (index !== undefined && index.skipPosix === skipPosix) return index
    if (index !== undefined) index.controller.abort(new Error('workspace file reference index moved'))
    index = {
      root,
      skipPosix,
      controller: new AbortController(),
      entries: null,
      startedAt: -1,
      invalidations: 0,
      building: null,
    }
    state.roots.set(root, index)
    return index
  }

  const pruneRoots = (state, otherRoots) => {
    const wanted = new Set(otherRoots)
    for (const [root, index] of state.roots) {
      if (wanted.has(root)) continue
      index.controller.abort(new Error('workspace directory left the environment'))
      state.roots.delete(root)
    }
  }

  const listAbsoluteQuery = async (query, cwd, otherRoots, signal) => {
    const allowed = []
    const seen = new Set()
    for (const root of [...otherRoots, cwd]) {
      const posix = toPosix(root).replace(/\/+$/, '')
      const key = IS_WINDOWS ? posix.toLowerCase() : posix
      if (seen.has(key)) continue
      seen.add(key)
      allowed.push({ native: root, posix, key })
    }
    const queryKey = IS_WINDOWS ? query.toLowerCase() : query
    let match = null
    for (const root of allowed) {
      if (queryKey === root.key || queryKey.startsWith(`${root.key}/`)) {
        if (match === null || root.key.length > match.key.length) match = root
      }
    }
    if (match === null) {
      const prefixMatches = allowed.filter(root => root.key.startsWith(queryKey))
      if (prefixMatches.length === 0) return []
      const fragment = query.slice(query.lastIndexOf('/') + 1)
      return rankCandidates(prefixMatches.map(root => ({ path: root.posix, kind: 'directory' })), fragment, settings.maxResults)
    }
    const rest = query.slice(match.key.length)
    const slash = rest.lastIndexOf('/')
    const directoryPart = slash < 0 ? '' : rest.slice(0, slash)
    const fragment = slash < 0 ? rest : rest.slice(slash + 1)
    const segments = directoryPart.split('/').filter(Boolean)
    if (segments.some(segment => segment === '.' || segment === '..')) return []
    let target = match.native
    for (const segment of segments) {
      target = path.join(target, segment)
      let info
      try { info = await fs.lstat(target) } catch { return [] }
      if (info.isSymbolicLink() || !info.isDirectory()) return []
    }
    signal?.throwIfAborted?.()
    let listed
    try { listed = await fs.readdir(target, { withFileTypes: true }) } catch { return [] }
    const showHidden = fragment.startsWith('.')
    const basePosix = match.posix + (segments.length > 0 ? `/${segments.join('/')}` : '')
    const candidates = []
    for (const entry of listed) {
      const isDirectory = entry.isDirectory()
      if (isDirectory && excludedSet.has(entry.name)) continue
      if (!isDirectory && !entry.isFile()) continue
      if (!showHidden && entry.name.startsWith('.')) continue
      candidates.push({ path: `${basePosix}/${entry.name}`, kind: isDirectory ? 'directory' : 'file' })
    }
    return rankCandidates(candidates, fragment, settings.maxResults)
  }

  const listExtras = async (agent, rawQuery, signal) => {
    signal?.throwIfAborted?.()
    const session = agent.session
    const cwd = ctx.workingDirectory.get(session)
    const state = stateFor(agent)
    const otherRoots = await resolveOtherRoots(agent, state, cwd, signal)
    pruneRoots(state, otherRoots)
    if (otherRoots.length === 0) return []
    const query = String(rawQuery ?? '').replaceAll('\\', '/')
    if (query === '') {
      return otherRoots.map(root => ({ path: toPosix(root), kind: 'directory' }))
    }
    if (isAbsoluteQuery(query)) return listAbsoluteQuery(query, cwd, otherRoots, signal)
    if (query.includes('/')) return []
    const roots = otherRoots.map(root => ({ root, index: indexFor(state, root, cwd) }))
    const rootCandidates = otherRoots.map(root => ({ path: toPosix(root), kind: 'directory' }))
    const lists = await Promise.all(roots.map(({ index }) => waitForIndex(index, signal)))
    const all = [...rootCandidates]
    for (const list of lists) for (const entry of list) all.push(entry)
    const visible = all.filter((candidate) => {
      if (query.startsWith('.') || query.includes('/.')) return true
      for (const { root } of roots) {
        const prefix = `${toPosix(root).replace(/\/+$/, '')}/`
        const head = candidate.path.slice(0, prefix.length)
        const matchesPrefix = IS_WINDOWS ? head.toLowerCase() === prefix.toLowerCase() : head === prefix
        if (matchesPrefix) return !hiddenInRelative(candidate.path.slice(prefix.length), query)
      }
      return true
    })
    return rankCandidates(visible, query, settings.maxResults)
  }

  const mergeCandidates = (main, extra, rawQuery) => {
    if (extra.length === 0) return main
    if (main.length === 0) return extra.slice(0, settings.maxResults)
    const query = String(rawQuery ?? '').replaceAll('\\', '/')
    const seen = new Set()
    const merged = []
    const ordered = query === '' ? [...extra, ...main] : [...main, ...extra]
    for (const candidate of ordered) {
      if (seen.has(candidate.path)) continue
      seen.add(candidate.path)
      merged.push(candidate)
    }
    if (query === '' || query.includes('/')) return merged.slice(0, settings.maxResults + extra.length)
    return rankCandidates(merged, query, settings.maxResults)
  }

  const wrapped = async function listWorkspaceReferences(agent, query, signal) {
    if (!active) return originalList.call(service, agent, query, signal)
    const mainPromise = originalList.call(service, agent, query, signal)
    let extraPromise
    if (ctx.workingDirectory.host(agent.session) === undefined) {
      extraPromise = listExtras(agent, query, signal).catch((error) => {
        if (signal?.aborted) throw error
        try { ctx.logger?.debug?.(`workspace-file-references: ${error instanceof Error ? error.message : String(error)}`) } catch {}
        return []
      })
    } else {
      extraPromise = Promise.resolve([])
    }
    const [mainResult, extraResult] = await Promise.allSettled([mainPromise, extraPromise])
    if (mainResult.status === 'rejected') throw mainResult.reason
    const main = mainResult.value
    const extra = extraResult.status === 'fulfilled' ? extraResult.value : []
    if (extra.length === 0) return main
    return mergeCandidates(main, extra, query)
  }

  service.list = wrapped
  let rawTarget = null
  if (Object.getOwnPropertyDescriptor(service, 'list')?.value !== wrapped) {
    rawTarget = ctx.reflect?._getImpl?.('fileReferences')?.value ?? null
    if (rawTarget !== null) rawTarget.list = wrapped
  }

  ctx.on('session/event', (session, event) => {
    const agent = ctx.agents.get(session.id)
    if (agent === undefined) return
    if (event.type === 'environment/change') {
      stateFor(agent).envId = typeof event.data?.id === 'string' ? event.data.id : null
    } else if (event.type === 'tool/result') {
      const state = states.get(agent)
      if (state !== undefined) for (const index of state.roots.values()) index.invalidations += 1
    }
  })

  ctx.on('agent/disposed', ({ agent }) => {
    const state = states.get(agent)
    if (state === undefined) return
    for (const index of state.roots.values()) index.controller.abort(new Error('agent disposed'))
    states.delete(agent)
  })

  ctx.effect(() => () => {
    active = false
    for (const state of states.values()) {
      for (const index of state.roots.values()) index.controller.abort(new Error('workspace file references unloaded'))
    }
    states.clear()
    if (rawTarget !== null) {
      if (rawTarget.list === wrapped) delete rawTarget.list
    }
    const current = Object.getOwnPropertyDescriptor(service, 'list')
    if (current !== undefined && current.value === wrapped) {
      if (ownBefore !== undefined) Object.defineProperty(service, 'list', ownBefore)
      else delete service.list
    }
  }, 'workspace-file-references: provider wrapper')
}

export default { name, inject, apply }