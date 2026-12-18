import { app, protocol, WebContentsView } from 'electron'
import { mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MAX_ATTACHMENT_TOTAL_BYTES, MAX_FILE_ATTACHMENTS, MAX_FILE_BYTES, MAX_IMAGE_BYTES } from '@shared/constants'
import { classifyFile } from '@shared/files'
import type { FileAttachment, FileAttachmentInput } from '@shared/types'
import { analyzeArchive } from './archive-analysis'
import { analyzeDocument } from './document-analysis'
import { attachmentProtocolUrl, parseFileDataUrl, parseImageDataUrl, sanitizeAttachmentName } from './file-policy'
import { analyzeImage } from './image-ocr'
import { automationRoot } from './automation-paths'
import { isPathInside } from './document-preview'

const ATTACHMENT_SCHEME = 'astra-attachment'
const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

export function attachmentRoot(): string {
  return path.join(app.getPath('userData'), 'attachments')
}

export function isAttachmentPath(filePath: string): boolean {
  return path.dirname(path.resolve(filePath)) === attachmentRoot()
}

export function registerAttachmentProtocol(): void {
  protocol.handle(ATTACHMENT_SCHEME, async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405 })
    const url = new URL(request.url)
    if (url.hostname !== 'image') return new Response(null, { status: 404 })
    let fileName: string
    try {
      fileName = decodeURIComponent(url.pathname.slice(1))
    } catch {
      return new Response(null, { status: 400 })
    }
    const root = attachmentRoot()
    const filePath = path.resolve(root, fileName)
    if (path.dirname(filePath) !== root || !MIME_TYPES[path.extname(fileName).slice(1).toLowerCase()]) {
      return new Response(null, { status: 404 })
    }
    try {
      const body = await readFile(filePath)
      return new Response(body, {
        headers: { 'Content-Type': MIME_TYPES[path.extname(fileName).slice(1).toLowerCase()], 'Cache-Control': 'private, max-age=31536000, immutable' },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}

export async function saveFileAttachments(files: FileAttachmentInput[]): Promise<FileAttachment[]> {
  if (!Array.isArray(files)) throw new Error('文件附件格式无效。')
  if (files.length > MAX_FILE_ATTACHMENTS) throw new Error(`每条消息最多添加 ${MAX_FILE_ATTACHMENTS} 个文件。`)
  const declaredTotal = files.reduce((total, file) => total + Math.max(0, Number(file?.size) || 0), 0)
  if (declaredTotal > MAX_ATTACHMENT_TOTAL_BYTES) {
    throw new Error(`每条消息附件总大小不能超过 ${MAX_ATTACHMENT_TOTAL_BYTES / 1024 / 1024} MB。`)
  }
  const prepared = files.map((file) => ({ ...parseFileDataUrl(file), name: sanitizeAttachmentName(String(file.name || 'file')) }))
  if (prepared.reduce((total, file) => total + file.buffer.length, 0) > MAX_ATTACHMENT_TOTAL_BYTES) {
    throw new Error(`每条消息附件总大小不能超过 ${MAX_ATTACHMENT_TOTAL_BYTES / 1024 / 1024} MB。`)
  }
  if (prepared.length === 0) return []
  const root = attachmentRoot()
  await mkdir(root, { recursive: true })
  const created: string[] = []
  try {
    const attachments: FileAttachment[] = []
    for (const file of prepared) {
      const id = crypto.randomUUID()
      const fileName = `${id}.${file.extension}`
      const filePath = path.join(root, fileName)
      const extractionRoot = path.join(root, `${id}.files`)
      const manifestPath = `${filePath}.contents.txt`
      await writeFile(filePath, file.buffer, { flag: 'wx' })
      created.push(filePath)
      const analysis = file.kind === 'image'
        ? await analyzeImage(filePath)
        : file.kind === 'archive'
          ? await analyzeArchive(filePath, file.extension, extractionRoot, manifestPath)
          : await analyzeDocument(filePath, file.extension)
      if (file.kind === 'archive') created.push(extractionRoot, manifestPath)
      attachments.push({
        id,
        name: file.name,
        mimeType: file.mimeType,
        size: file.buffer.length,
        path: filePath,
        kind: file.kind,
        ...(file.kind === 'image' ? { url: attachmentProtocolUrl(fileName) } : {}),
        extractedText: analysis.extractedText,
        ...('imageLabels' in analysis ? { imageLabels: analysis.imageLabels } : {}),
        ...('pageCount' in analysis ? { pageCount: analysis.pageCount } : {}),
        ...('archive' in analysis ? { archive: analysis.archive } : {}),
      })
    }
    return attachments
  } catch (error) {
    await Promise.all(created.map((filePath) => rm(filePath, { recursive: true, force: true }).catch(() => undefined)))
    throw error
  }
}

async function canDecodeImage(dataUrl: string): Promise<boolean> {
  // Use the same Chromium codecs as the preview. nativeImage is limited to PNG and JPEG.
  const { webContents } = new WebContentsView({
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  try {
    await webContents.loadURL('about:blank')
    return await webContents.executeJavaScript(`(async () => {
      try {
        const data = await (await fetch(${JSON.stringify(dataUrl)})).blob();
        const bitmap = await createImageBitmap(data);
        const valid = bitmap.width > 0 && bitmap.height > 0;
        bitmap.close();
        return valid;
      } catch {
        return false;
      }
    })()`)
  } finally {
    if (!webContents.isDestroyed()) webContents.close()
  }
}

/** Copy an authorized output into the conversation attachment store. */
export async function publishFileAttachment(workspacePath: string, sourcePath: string): Promise<FileAttachment> {
  if (!sourcePath.trim()) throw new Error('请提供要发布的文件路径。')
  let resolved: string
  try {
    resolved = await realpath(path.resolve(workspacePath, sourcePath))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(`文件不存在：${sourcePath}`)
    throw error
  }
  const file = classifyFile(resolved)
  const allowedRoots = await Promise.all([workspacePath, automationRoot()].map(async (root) => {
    try {
      return await realpath(root)
    } catch {
      return ''
    }
  }))
  if (!allowedRoots.some((root) => root && isPathInside(root, resolved))) {
    throw new Error('只能发布当前工作区或 Astra Desktop 自动化目录中的文件。')
  }
  const info = await stat(resolved)
  if (!info.isFile()) throw new Error('发布目标不是文件。')
  if (!file) throw new Error('此文件类型暂不支持发布。')
  const maxBytes = file.kind === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES
  if (info.size > maxBytes) throw new Error(`发布文件超过 ${maxBytes / 1024 / 1024} MB。`)
  const { mimeType } = file
  const buffer = await readFile(resolved)
  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`
  if (file.kind === 'image') {
    parseImageDataUrl(dataUrl)
    if (!await canDecodeImage(dataUrl)) {
      throw new Error('图片无法解码，请提供有效的 PNG、JPEG、WebP 或 GIF 文件。')
    }
  }
  const [attachment] = await saveFileAttachments([{
    name: path.basename(resolved),
    mimeType,
    size: buffer.length,
    dataUrl,
  }])
  return attachment
}
