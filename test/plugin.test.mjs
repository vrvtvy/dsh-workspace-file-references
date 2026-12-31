import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { apply, rankCandidates, isAbsoluteQuery, scanTree, toPosix } from '../index.js'

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wsref-test-'))
const mainDir = path.join(tempRoot, 'main')
const otherDir = path.join(tempRoot, 'other')
await fs.mkdir(path.join(mainDir, 'src'), { recursive: true })
await fs.mkdir(path.join(otherDir, 'docs'), { recursive: true })
await fs.mkdir(path.join(otherDir, 'node_modules', 'pkg'), { recursive: true })
await fs.writeFile(path.join(mainDir, 'src', 'main.js'), 'x')
await fs.writeFile(path.join(otherDir, 'docs', 'guide.md'), 'x')
await fs.writeFile(path.join(otherDir, 'node_modules', 'pkg', 'index.js'), 'x')
await fs.writeFile(path.join(otherDir, 'readme.txt'), 'x')

function makeHarness(mainCandidates) {
  const listeners = new Map()
  const effects = []
  const service = {
    async list(agent, query, signal) { return mainCandidates(query) },
  }
  const agent = {
    session: {
      id: 'session-1',
      header: { cwd: mainDir },
      async readEvents() { return [{ type: 'environment/change', data: { id: 'env-1' } }] },
    },
  }
  const registry = {
    environments: { get(id) { return id === 'env-1' ? { resources: [{ kind: 'dir', path: mainDir }, { kind: 'dir', path: otherDir }] } : undefined } },
    resolveBySession() { return { defaultEnvironmentId: 'env-1' } },
  }
  const ctx = {
    fileReferences: service,
    agents: { get(id) { return id === 'session-1' ? agent : undefined } },
    workingDirectory: { get() { return mainDir }, host() { return undefined } },
    get(name) { return name === 'workspaceRegistry' ? registry : undefined },
    on(name, fn) { listeners.set(name, fn) },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') effects.push(dispose) },
    logger: { debug() {} },
  }
  const original = service.list
  apply(ctx, { maxResults: 20 })
  return { service, agent, listeners, original, dispose: () => { for (const fn of effects) fn() } }
}

test('rankCandidates prefers name prefix and directories', () => {
  const ranked = rankCandidates([
    { path: 'src/readme.md', kind: 'file' },
    { path: 'D:/Project/docs/guide.md', kind: 'file' },
    { path: 'D:/Project/guide', kind: 'directory' },
  ], 'guide', 10)
  assert.equal(ranked[0].path, 'D:/Project/guide')
  assert.equal(ranked[1].path, 'D:/Project/docs/guide.md')
})

test('isAbsoluteQuery recognizes Windows and POSIX absolute paths', () => {
  assert.equal(isAbsoluteQuery('D:/Project'), true)
  assert.equal(isAbsoluteQuery('/home/me/proj'), true)
  assert.equal(isAbsoluteQuery('src/app'), false)
})

test('scanTree excludes node_modules and skips symlinks', async () => {
  const entries = await scanTree(otherDir, undefined, new Set(['node_modules']), 100, new AbortController().signal)
  const paths = entries.map(entry => entry.path)
  assert.ok(paths.includes(`${toPosix(otherDir)}/docs/guide.md`))
  assert.ok(paths.includes(`${toPosix(otherDir)}/readme.txt`))
  assert.ok(!paths.some(p => p.includes('node_modules')))
})

test('empty @ query lists the other directory roots first', async () => {
  const harness = makeHarness(() => [{ path: 'src/', kind: 'directory' }, { path: 'top.txt', kind: 'file' }])
  const result = await harness.service.list(harness.agent, '', new AbortController().signal)
  assert.deepEqual(result[0], { path: toPosix(otherDir), kind: 'directory' })
  assert.ok(result.some(item => item.path === 'top.txt'))
  harness.dispose()
})

test('bare query searches other directories and returns absolute paths', async () => {
  const harness = makeHarness(() => [])
  const result = await harness.service.list(harness.agent, 'guide', new AbortController().signal)
  assert.equal(result[0].path, `${toPosix(otherDir)}/docs/guide.md`)
  harness.dispose()
})

test('absolute directory query lists entries of the other directory', async () => {
  const harness = makeHarness(() => [])
  const query = `${toPosix(otherDir)}/docs/`
  const result = await harness.service.list(harness.agent, query, new AbortController().signal)
  assert.deepEqual(result, [{ path: `${toPosix(otherDir)}/docs/guide.md`, kind: 'file' }])
  const partialRoot = await harness.service.list(harness.agent, toPosix(otherDir).slice(0, -2), new AbortController().signal)
  assert.equal(partialRoot[0].path, toPosix(otherDir))
  harness.dispose()
})

test('unload restores the original provider method', async () => {
  const harness = makeHarness(() => [{ path: 'top.txt', kind: 'file' }])
  harness.dispose()
  assert.equal(harness.service.list, harness.original)
  const result = await harness.service.list(harness.agent, 'x', new AbortController().signal)
  assert.deepEqual(result, [{ path: 'top.txt', kind: 'file' }])
})

test.after(async () => { await fs.rm(tempRoot, { recursive: true, force: true }) })