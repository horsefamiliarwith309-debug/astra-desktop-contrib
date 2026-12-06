import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

import { publishImageAttachment, registerAttachmentProtocol } from '../src/main/attachments'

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

describe('publishImageAttachment', () => {
  it('publishes an automation PNG with spaces and Chinese characters into a previewable attachment', async () => {
    const root = await temporaryRoot()
    state.userData = path.join(root, 'Application Support')
    const workspace = path.join(root, '工作 区')
    const source = path.join(state.userData, 'automation', 'screenshots', '回归 结果.png')
    await mkdir(path.dirname(source), { recursive: true })
    await mkdir(workspace, { recursive: true })
    await writeFile(source, PNG)
    registerAttachmentProtocol()

    const attachment = await publishImageAttachment(workspace, source)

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
    const published = await publishImageAttachment(workspace, 'inside.png')
    expect(published.name).toBe('inside.png')

    await expect(publishImageAttachment(workspace, 'missing.png')).rejects.toThrow('图片不存在')
    await writeFile(path.join(workspace, 'invalid.png'), 'not a png')
    await expect(publishImageAttachment(workspace, 'invalid.png')).rejects.toThrow('图片内容与格式不匹配')
    await writeFile(path.join(workspace, 'undecodable.png'), PNG)
    state.decodeEmpty = true
    await expect(publishImageAttachment(workspace, 'undecodable.png')).rejects.toThrow('图片无法解码')
    expect(state.closeDecoder).toHaveBeenCalledTimes(2)
    state.decodeEmpty = false

    await writeFile(path.join(outside, 'outside.png'), PNG)
    await expect(publishImageAttachment(workspace, path.join(outside, 'outside.png'))).rejects.toThrow('只能发布当前工作区或 Astra Desktop 自动化目录中的图片')
    const links = path.join(state.userData, 'automation', 'screenshots')
    await mkdir(links, { recursive: true })
    await symlink(path.join(outside, 'outside.png'), path.join(links, 'escape.png'))
    await expect(publishImageAttachment(workspace, path.join(links, 'escape.png'))).rejects.toThrow('只能发布当前工作区或 Astra Desktop 自动化目录中的图片')
  })
})
