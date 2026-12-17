import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ComposerPreviewReference } from '@shared/types'
import { ComposerDraftStore } from '../src/main/composer-drafts'

const roots: string[] = []
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const image: ComposerPreviewReference = {
  id: 'image', kind: 'image', path: '/workspace/chart.png', name: 'chart.png',
  region: { x: 0.2, y: 0.25, width: 0.45, height: 0.5 },
  file: { name: 'chart-region.png', mimeType: 'image/png', size: PNG.length, dataUrl: `data:image/png;base64,${PNG.toString('base64')}` },
}
const text: ComposerPreviewReference = { id: 'text', kind: 'text', path: '/workspace/plan.md', name: 'plan.md', text: 'Selected text', viewMode: 'source' }

async function database() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'astra-composer-drafts-'))
  roots.push(root)
  return path.join(root, 'drafts.sqlite')
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('ComposerDraftStore preview references', () => {
  it('persists text and cropped image references across partial updates', async () => {
    const store = new ComposerDraftStore(await database())
    try {
      store.save('owner', 'target', { text: 'Question', previewReferences: [text, image] })
      store.save('owner', 'target', { text: 'Updated question' })
      expect(store.list('owner')).toEqual([expect.objectContaining({
        target: 'target', unavailableFiles: [],
        draft: { text: 'Updated question', files: [], references: [], previewReferences: [text, image] },
      })])
      store.save('owner', 'target', { text: '', files: [], references: [], previewReferences: [] })
      expect(store.list('owner')).toEqual([])
    } finally {
      store.close()
    }
  })

  it('migrates an existing drafts table without losing its content', async () => {
    const file = await database()
    const legacy = new DatabaseSync(file)
    legacy.exec("CREATE TABLE drafts (owner TEXT NOT NULL, target TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', files TEXT NOT NULL DEFAULT '[]', refs TEXT NOT NULL DEFAULT '[]', attempt TEXT, PRIMARY KEY(owner,target))")
    legacy.prepare("INSERT INTO drafts(owner,target,text) VALUES('owner','target','Legacy draft')").run()
    legacy.close()

    const store = new ComposerDraftStore(file)
    try {
      expect(store.list('owner')[0].draft).toEqual({ text: 'Legacy draft', files: [], references: [], previewReferences: [] })
      store.save('owner', 'target', { previewReferences: [text] })
      expect(store.list('owner')[0].draft.previewReferences).toEqual([text])
    } finally {
      store.close()
    }
  })

  it('rejects invalid references and reports an unreadable cropped image on recovery', async () => {
    const file = await database()
    const store = new ComposerDraftStore(file)
    try {
      expect(() => store.save('owner', 'target', { previewReferences: [text, text] })).toThrow('草稿数据无效')
      expect(() => store.save('owner', 'target', { previewReferences: [{ ...text, text: ' ' }] })).toThrow('草稿数据无效')
      expect(() => store.save('owner', 'target', { previewReferences: [{ ...text, viewMode: 'invalid' as 'source' }] })).toThrow('草稿数据无效')
      expect(() => store.save('owner', 'target', { previewReferences: [{ ...image, region: { ...image.region, x: 0.9 } }] })).toThrow('草稿数据无效')
      store.save('owner', 'target', { previewReferences: [image] })
      store.close()
      const raw = new DatabaseSync(file)
      raw.prepare('UPDATE drafts SET preview_refs=? WHERE owner=? AND target=?').run(JSON.stringify([{ ...image, file: { ...image.file, dataUrl: 'broken' } }]), 'owner', 'target')
      raw.close()
      const recovered = new ComposerDraftStore(file)
      expect(recovered.list('owner')[0]).toMatchObject({ unavailableFiles: ['chart-region.png'], draft: { previewReferences: [] } })
      recovered.close()
    } finally {
      try { store.close() } catch { /* already closed for the recovery scenario */ }
    }
  })
})
