import { existsSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { classifyFile, isPreviewableRemoteDocument } from '@shared/files'
import type { DocumentPreview } from '@shared/types'
import { compileLatexPreview, type LatexPreviewOptions } from './latex-preview'

export type DocumentPreviewOptions = {
  latex?: LatexPreviewOptions
}

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown'])
const HTML_EXTENSIONS = new Set(['.html', '.htm'])
const SPREADSHEET_EXTENSIONS = new Set(['.csv', '.tsv'])
const MAX_TEXT_BYTES = 2_000_000
const MAX_VIEWER_BYTES = 20_000_000

export function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export async function resolveDocumentFile(workspacePath: string, value: string): Promise<string> {
  const workspaceRoot = await realpath(workspacePath)
  let resolved: string
  try {
    resolved = await realpath(path.resolve(workspacePath, value))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('文档不存在。')
    throw error
  }
  if (!isPathInside(workspaceRoot, resolved)) throw new Error('只能预览当前工作区内的文档。')
  const info = await stat(resolved)
  if (!info.isFile()) throw new Error('目标不是文件。')
  return resolved
}

function previewKind(file: string): DocumentPreview['kind'] | null {
  const extension = path.extname(file).toLowerCase()
  const definition = classifyFile(file)
  if (!definition) return null
  if (definition.kind === 'archive') return 'text'
  if (extension === '.tex') return 'latex'
  if (definition.kind !== 'text' || SPREADSHEET_EXTENSIONS.has(extension)) return 'viewer'
  if (MARKDOWN_EXTENSIONS.has(extension)) return 'markdown'
  if (HTML_EXTENSIONS.has(extension)) return 'html'
  return 'text'
}

export function supportsDocumentPreview(file: string, size: number): boolean {
  if (classifyFile(file)?.kind === 'archive') return size <= MAX_VIEWER_BYTES && existsSync(`${file}.contents.txt`)
  const kind = previewKind(file)
  return kind !== null && size <= (kind === 'viewer' ? MAX_VIEWER_BYTES : MAX_TEXT_BYTES)
}

async function readArchiveManifest(workspacePath: string, archivePath: string): Promise<string> {
  let manifestPath: string
  try {
    manifestPath = await resolveDocumentFile(workspacePath, `${archivePath}.contents.txt`)
  } catch (error) {
    if (error instanceof Error && error.message === '文档不存在。') throw new Error('压缩包目录清单不存在，请重新上传后再预览。')
    throw error
  }
  const info = await stat(manifestPath)
  if (info.size > MAX_TEXT_BYTES) throw new Error('压缩包目录清单超过 2 MB，暂不支持内嵌预览。')
  return readFile(manifestPath, 'utf8')
}

export async function readDocumentPreview(workspacePath: string, value: string, options: DocumentPreviewOptions = {}): Promise<DocumentPreview> {
  const resolved = await resolveDocumentFile(workspacePath, value)
  const info = await stat(resolved)
  const kind = previewKind(resolved)
  if (!kind) throw new Error('该文件类型暂不支持内嵌预览。')
  const definition = classifyFile(resolved)!
  if (definition.kind === 'archive') {
    if (info.size > MAX_VIEWER_BYTES) throw new Error('压缩包超过 20 MB，暂不支持内嵌预览。')
    const content = await readArchiveManifest(workspacePath, resolved)
    return { name: path.basename(resolved), path: resolved, content, kind: 'text', truncated: false, mimeType: 'text/plain' }
  }
  const maxBytes = kind === 'viewer' ? MAX_VIEWER_BYTES : MAX_TEXT_BYTES
  if (info.size > maxBytes) {
    const limit = kind === 'viewer' ? '20 MB' : '2 MB'
    throw new Error(`文档超过 ${limit}，暂不支持内嵌预览。`)
  }
  if (kind === 'viewer') {
    const buffer = await readFile(resolved)
    return {
      name: path.basename(resolved),
      path: resolved,
      content: '',
      kind,
      truncated: false,
      dataUrl: `data:${definition.mimeType};base64,${buffer.toString('base64')}`,
      mimeType: definition.mimeType,
    }
  }
  const content = await readFile(resolved, 'utf8')
  const latex = kind === 'latex' && options.latex
    ? await compileLatexPreview(resolved, options.latex)
    : undefined
  return {
    name: path.basename(resolved),
    path: resolved,
    content,
    kind,
    truncated: false,
    mimeType: definition.mimeType,
    ...latex,
  }
}

function documentSizeError(maxBytes: number): Error {
  return new Error(`文档超过 ${maxBytes === MAX_VIEWER_BYTES ? '20 MB' : '2 MB'}，暂不支持内嵌预览。`)
}

async function readRemoteDocumentBytes(url: URL, maxBytes: number): Promise<Buffer> {
  let response: Response
  try {
    response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new Error('远程文档加载失败，请检查链接或网络后重试。')
  }
  if (!response.ok) throw new Error(`远程文档加载失败（HTTP ${response.status}）。`)
  if (Number(response.headers.get('content-length') || 0) > maxBytes) throw documentSizeError(maxBytes)
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > maxBytes) throw documentSizeError(maxBytes)
    return buffer
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw documentSizeError(maxBytes)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks, size)
}

export async function readRemoteDocumentPreview(value: string): Promise<DocumentPreview> {
  if (!isPreviewableRemoteDocument(value)) throw new Error('该链接不是支持内嵌预览的文档。')
  const url = new URL(value)
  const name = path.posix.basename(decodeURIComponent(url.pathname))
  const kind = previewKind(name)
  if (!kind) throw new Error('该文件类型暂不支持内嵌预览。')
  const definition = classifyFile(name)!
  const maxBytes = kind === 'viewer' ? MAX_VIEWER_BYTES : MAX_TEXT_BYTES
  const buffer = await readRemoteDocumentBytes(url, maxBytes)
  if (kind === 'viewer') {
    return {
      name,
      path: url.href,
      content: '',
      kind,
      truncated: false,
      dataUrl: `data:${definition.mimeType};base64,${buffer.toString('base64')}`,
      mimeType: definition.mimeType,
    }
  }
  return { name, path: url.href, content: buffer.toString('utf8'), kind, truncated: false, mimeType: definition.mimeType }
}

export function documentPreviewBytes(document: DocumentPreview): Buffer {
  if (document.dataUrl) {
    const separator = document.dataUrl.indexOf(',')
    if (separator >= 0) return Buffer.from(document.dataUrl.slice(separator + 1), 'base64')
  }
  return Buffer.from(document.content, 'utf8')
}
