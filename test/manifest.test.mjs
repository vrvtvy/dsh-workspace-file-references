import test from 'node:test'
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))

test('manifest carries publish metadata and bundle declaration', () => {
  assert.equal(manifest.name, 'dsh-workspace-file-references')
  assert.match(manifest.version, /^\d+\.\d+\.\d+/)
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.license, 'MIT')
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.repository?.url, 'git+https://github.com/vrvtvy/dsh-workspace-file-references.git')
  assert.equal(manifest.publishConfig?.registry, 'https://registry.npmjs.org/')
  assert.equal(manifest.publishConfig?.access, 'public')
  assert.ok(manifest.engines?.dsh?.includes('0.4.1-alpha.1'))
})

test('every file named by the manifest exists', async () => {
  const required = ['index.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'README.md', 'README.en.md', 'CHANGELOG.md', 'LICENSE', 'docs/assets/at-mention.png', 'docs/assets/fuzzy-search.png']
  for (const relative of required) {
    await fs.access(path.join(root, relative))
  }
})

test('localized metadata is complete', async () => {
  for (const locale of ['en', 'zh']) {
    const meta = JSON.parse(await fs.readFile(path.join(root, 'locale', `${locale}.json`), 'utf8')).meta
    assert.ok(meta.title.length > 0)
    assert.ok(meta.description.length > 0)
  }
})
