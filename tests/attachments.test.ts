import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'

const state = vi.hoisted(() => ({
  userData: '',
  decodeEmpty: false,
  closeDecoder: vi.fn(),
  handler: (request: Request) => Promise.resolve(new Response()),
}))
vi.mock('electron', () => ({
  app: { getPath: () => state.userData },
  WebContentsView: class {
    webContents = {
      loadURL: async () => undefined,
      executeJavaScript: async () => !state.decodeEmpty,
      isDestroyed: () => false,
      close: state.closeDecoder,
    }
  },
  protocol: { handle: (_scheme: string, handler: (request: Request) => Promise<Response>) => { state.handler = handler } },
}))
vi.mock('../src/main/image-ocr', () => ({ analyzeImage: vi.fn().mockResolvedValue({ extractedText: '' }) }))

import { publishFileAttachment, registerAttachmentProtocol, saveFileAttachments } from '../src/main/attachments'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const roots: string[] = []

async function temporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'astra-attachments-'))
  roots.push(root)
  return root
}

beforeEach(() => {
  state.userData = ''
  state.decodeEmpty = false
  state.closeDecoder.mockClear()
})

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('attachment protocol', () => {
  it('serves JPEG attachments with either common extension', async () => {
    const root = await temporaryRoot()
    state.userData = root
    await mkdir(path.join(root, 'attachments'), { recursive: true })
    registerAttachmentProtocol()
    for (const extension of ['jpg', 'jpeg']) {
      const file = `image.${extension}`
      await writeFile(path.join(root, 'attachments', file), Buffer.from([0xff, 0xd8, 0xff]))
      const response = await state.handler(new Request(`astra-attachment://image/${file}`))
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('image/jpeg')
    }
  })
})

describe('saveFileAttachments', () => {
  const input = (name: string, content: string) => ({
    name,
    mimeType: 'text/plain',
    size: Buffer.byteLength(content),
    dataUrl: `data:text/plain;base64,${Buffer.from(content).toString('base64')}`,
  })

  it('persists five attachments in one message', async () => {
    state.userData = await temporaryRoot()
    const files = Array.from({ length: 5 }, (_, index) => input(`note-${index + 1}.txt`, `ATTACHMENT_${index + 1}`))
    const attachments = await saveFileAttachments(files)
    expect(attachments).toHaveLength(5)
    expect(attachments.map((attachment) => attachment.name)).toEqual(files.map((file) => file.name))
    for (const [index, attachment] of attachments.entries()) {
      expect(await readFile(attachment.path, 'utf8')).toBe(`ATTACHMENT_${index + 1}`)
    }
  })

  it('rejects more than the configured count with a dynamic message', async () => {
    state.userData = await temporaryRoot()
    const files = Array.from({ length: 21 }, (_, index) => input(`note-${index}.txt`, 'x'))
    await expect(saveFileAttachments(files)).rejects.toThrow('每条消息最多添加 20 个文件')
  })

  it('rejects an excessive declared aggregate size before decoding', async () => {
    state.userData = await temporaryRoot()
    const files = [
      { ...input('a.txt', 'a'), size: 30 * 1024 * 1024 },
      { ...input('b.txt', 'b'), size: 30 * 1024 * 1024 },
    ]
    await expect(saveFileAttachments(files)).rejects.toThrow('总大小不能超过 50 MB')
  })

  it('persists a ZIP with its manifest and isolated extraction directory', async () => {
    state.userData = await temporaryRoot()
    const zip = new JSZip()
    zip.file('docs/readme.txt', 'ZIP_ATTACHMENT_OK')
    zip.file('data/value.json', '{"ok":true}')
    const buffer = await zip.generateAsync({ type: 'nodebuffer' })
    const [attachment] = await saveFileAttachments([{
      name: 'source.zip', mimeType: 'application/zip', size: buffer.length,
      dataUrl: `data:application/zip;base64,${buffer.toString('base64')}`,
    }])
    expect(attachment).toMatchObject({ kind: 'archive', archive: { fileCount: 2 } })
    expect(await readFile(`${attachment.path}.contents.txt`, 'utf8')).toContain('docs/readme.txt')
    expect(await readFile(path.join(attachment.archive!.extractionRoot, 'docs', 'readme.txt'), 'utf8')).toBe('ZIP_ATTACHMENT_OK')
    expect(attachment.extractedText).toContain('ZIP_ATTACHMENT_OK')
  })
})

describe('publishFileAttachment', () => {
  it('publishes an automation PNG with spaces and Chinese characters into a previewable attachment', async () => {
    const root = await temporaryRoot()
    state.userData = path.join(root, 'Application Support')
    const workspace = path.join(root, '工作 区')
    const source = path.join(state.userData, 'automation', 'screenshots', '回归 结果.png')
    await mkdir(path.dirname(source), { recursive: true })
    await mkdir(workspace, { recursive: true })
    await writeFile(source, PNG)
    registerAttachmentProtocol()

    const attachment = await publishFileAttachment(workspace, source)

    expect(attachment).toMatchObject({ name: '回归 结果.png', mimeType: 'image/png', size: PNG.length, kind: 'image' })
    expect(path.dirname(attachment.path)).toBe(path.join(state.userData, 'attachments'))
    expect(await readFile(attachment.path)).toEqual(PNG)
    const response = await state.handler(new Request(attachment.url!))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG)
  })

  it('accepts workspace-relative images and rejects missing, invalid, outside, and symlink-escaped paths', async () => {
    const root = await temporaryRoot()
    state.userData = path.join(root, 'user-data')
    const workspace = path.join(root, 'workspace')
    const outside = path.join(root, 'outside')
    await mkdir(workspace, { recursive: true })
    await mkdir(outside, { recursive: true })
    await writeFile(path.join(workspace, 'inside.png'), PNG)
    const published = await publishFileAttachment(workspace, 'inside.png')
    expect(published.name).toBe('inside.png')

    await expect(publishFileAttachment(workspace, 'missing.png')).rejects.toThrow('文件不存在')
    await writeFile(path.join(workspace, 'invalid.png'), 'not a png')
    await expect(publishFileAttachment(workspace, 'invalid.png')).rejects.toThrow('图片内容与格式不匹配')
    await writeFile(path.join(workspace, 'undecodable.png'), PNG)
    state.decodeEmpty = true
    await expect(publishFileAttachment(workspace, 'undecodable.png')).rejects.toThrow('图片无法解码')
    expect(state.closeDecoder).toHaveBeenCalledTimes(2)
    state.decodeEmpty = false

    await writeFile(path.join(outside, 'outside.png'), PNG)
    await expect(publishFileAttachment(workspace, path.join(outside, 'outside.png'))).rejects.toThrow('只能发布当前工作区或 Astra Desktop 自动化目录中的文件')
    const links = path.join(state.userData, 'automation', 'screenshots')
    await mkdir(links, { recursive: true })
    await symlink(path.join(outside, 'outside.png'), path.join(links, 'escape.png'))
    await expect(publishFileAttachment(workspace, path.join(links, 'escape.png'))).rejects.toThrow('只能发布当前工作区或 Astra Desktop 自动化目录中的文件')
  })
})
