import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentPreviewBytes, isPathInside, readDocumentPreview, readRemoteDocumentPreview, supportsDocumentPreview } from '../src/main/document-preview'

const roots: string[] = []

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'astra-document-preview-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('document preview', () => {
  it('reads markdown inside the workspace', async () => {
    const root = await workspace()
    await mkdir(path.join(root, 'docs'))
    await writeFile(path.join(root, 'docs', '验收清单.md'), '# 验收清单\n\n- 双机联机')
    await expect(readDocumentPreview(root, 'docs/验收清单.md')).resolves.toMatchObject({
      name: '验收清单.md',
      kind: 'markdown',
      content: '# 验收清单\n\n- 双机联机',
    })
  })

  it('keeps HTML source separate from rendered preview', async () => {
    const root = await workspace()
    await writeFile(path.join(root, 'report.html'), '<h1>Report</h1><script>alert(1)</script>')
    await expect(readDocumentPreview(root, 'report.html')).resolves.toMatchObject({
      kind: 'html',
      mimeType: 'text/html',
      content: '<h1>Report</h1><script>alert(1)</script>',
    })
  })

  it('passes Office and image bytes to the local viewer without external conversion', async () => {
    const root = await workspace()
    const file = path.join(root, 'slides.pptx')
    await writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    await expect(readDocumentPreview(root, file)).resolves.toMatchObject({
      kind: 'viewer',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      dataUrl: 'data:application/vnd.openxmlformats-officedocument.presentationml.presentation;base64,UEsDBA==',
    })
  })

  it('routes delimited data to the spreadsheet viewer', async () => {
    const root = await workspace()
    await writeFile(path.join(root, 'data.csv'), 'name,value\nalpha,1\n')
    await expect(readDocumentPreview(root, 'data.csv')).resolves.toMatchObject({
      kind: 'viewer',
      mimeType: 'text/csv',
      dataUrl: `data:text/csv;base64,${Buffer.from('name,value\nalpha,1\n').toString('base64')}`,
    })
  })

  it('supports the accepted legacy Office, data and LaTeX formats', () => {
    for (const file of ['legacy.doc', 'legacy.ppt', 'legacy.xls', 'macro.xlsm', 'source.tex']) {
      expect(supportsDocumentPreview(file, 100), file).toBe(true)
    }
    expect(supportsDocumentPreview('large.pptx', 20_000_001)).toBe(false)
  })

  it('rejects paths outside the workspace', async () => {
    const root = await workspace()
    const outside = await workspace()
    const file = path.join(outside, 'secret.md')
    await writeFile(file, 'secret')
    await expect(readDocumentPreview(root, file)).rejects.toThrow('只能预览当前工作区内的文档')
  })

  it('rejects symlink escapes', async () => {
    const root = await workspace()
    const outside = await workspace()
    await writeFile(path.join(outside, 'secret.md'), 'secret')
    await symlink(path.join(outside, 'secret.md'), path.join(root, 'linked.md'))
    await expect(readDocumentPreview(root, path.join(root, 'linked.md'))).rejects.toThrow('只能预览当前工作区内的文档')
  })

  it('reports missing documents clearly', async () => {
    const root = await workspace()
    await expect(readDocumentPreview(root, 'docs/missing.md')).rejects.toThrow('文档不存在')
  })

  it('reads an archive manifest instead of treating binary content as text', async () => {
    const root = await workspace()
    const file = path.join(root, 'archive.zip')
    await writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    expect(supportsDocumentPreview(file, 4)).toBe(false)
    await writeFile(`${file}.contents.txt`, '目录清单：\ndocs/readme.txt')
    expect(supportsDocumentPreview(file, 4)).toBe(true)
    await expect(readDocumentPreview(root, file)).resolves.toMatchObject({
      kind: 'text',
      mimeType: 'text/plain',
      content: '目录清单：\ndocs/readme.txt',
    })
  })

  it('accepts an archive above the text limit but within the archive limit', async () => {
    const root = await workspace()
    const file = path.join(root, 'large.zip')
    await writeFile(file, Buffer.alloc(2_000_001))
    await writeFile(`${file}.contents.txt`, '目录清单：\nlarge.txt')
    await expect(readDocumentPreview(root, file)).resolves.toMatchObject({ kind: 'text', content: '目录清单：\nlarge.txt' })
  })

  it('rejects a manifest symlink that escapes the workspace', async () => {
    const root = await workspace()
    const outside = await workspace()
    const secret = path.join(outside, 'secret.txt')
    const file = path.join(root, 'linked.zip')
    await writeFile(secret, 'OUTSIDE_MANIFEST_SECRET')
    await writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    await symlink(secret, `${file}.contents.txt`)
    await expect(readDocumentPreview(root, file)).rejects.toThrow('只能预览当前工作区内的文档')
  })

  it('rejects an oversized manifest before reading it', async () => {
    const root = await workspace()
    const file = path.join(root, 'oversized.zip')
    await writeFile(file, Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    await writeFile(`${file}.contents.txt`, 'x'.repeat(2_000_001))
    await expect(readDocumentPreview(root, file)).rejects.toThrow('目录清单超过 2 MB')
  })

  it('rejects unsupported file types', async () => {
    const root = await workspace()
    const file = path.join(root, 'archive.rar')
    await writeFile(file, 'rar')
    await expect(readDocumentPreview(root, file)).rejects.toThrow('暂不支持内嵌预览')
  })

  it('checks path boundaries without prefix false positives', () => {
    expect(isPathInside('/workspace', '/workspace/docs/file.md')).toBe(true)
    expect(isPathInside('/workspace', '/workspace-other/file.md')).toBe(false)
  })

  it('reads a remote markdown document and preserves its decoded name', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('# 远程验收\n'))
    vi.stubGlobal('fetch', fetchMock)
    const href = 'https://example.com/generated/%E9%AA%8C%E6%94%B6.md?download=1'
    const document = await readRemoteDocumentPreview(href)
    expect(document).toMatchObject({
      name: '验收.md',
      path: href,
      kind: 'markdown',
      content: '# 远程验收\n',
      mimeType: 'text/markdown',
    })
    expect(documentPreviewBytes(document).toString('utf8')).toBe('# 远程验收\n')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0][0]).toEqual(new URL(href))
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'follow' })
  })

  it('reads remote CSV bytes for the spreadsheet viewer and save-as', async () => {
    const csv = 'name,value\nalpha,1\n'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(csv)))
    const document = await readRemoteDocumentPreview('https://example.com/generated/data.csv')
    expect(document).toMatchObject({ name: 'data.csv', kind: 'viewer', mimeType: 'text/csv' })
    expect(documentPreviewBytes(document)).toEqual(Buffer.from(csv))
  })

  it('rejects an oversized remote document from its declared length', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('ignored', {
      headers: { 'content-length': '2000001' },
    })))
    await expect(readRemoteDocumentPreview('https://example.com/generated/large.json')).rejects.toThrow('文档超过 2 MB')
  })

  it('stops reading a streamed remote document once it exceeds the limit', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(2_000_001))
        controller.close()
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
    await expect(readRemoteDocumentPreview('https://example.com/generated/large.js')).rejects.toThrow('文档超过 2 MB')
  })

  it('surfaces remote HTTP failures for the right-hand error state', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('missing', { status: 404 })))
    await expect(readRemoteDocumentPreview('https://example.com/generated/missing.html')).rejects.toThrow('HTTP 404')
  })
})
