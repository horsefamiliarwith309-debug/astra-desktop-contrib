import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import * as tar from 'tar-stream'
import * as yauzl from 'yauzl'
import {
  MAX_ARCHIVE_ANALYSIS_CHARS,
  MAX_ARCHIVE_ANALYSIS_FILES,
  MAX_ARCHIVE_COMPRESSION_RATIO,
  MAX_ARCHIVE_ENTRIES,
  MAX_ARCHIVE_ENTRY_BYTES,
  MAX_ARCHIVE_TOTAL_BYTES,
} from '@shared/constants'
import { classifyFile, formatFileSize } from '@shared/files'
import type { ArchiveAttachment } from '@shared/types'
import { analyzeDocument } from './document-analysis'

export type ArchiveSafetyLimits = {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
  maxCompressionRatio: number
  maxAnalysisFiles: number
  maxAnalysisChars: number
}

type ExtractedEntry = {
  relativePath: string
  absolutePath: string
  size: number
}

type ExtractionResult = {
  entries: ExtractedEntry[]
  totalBytes: number
}

export type ArchiveAnalysis = {
  extractedText: string
  archive: ArchiveAttachment
}

const DEFAULT_LIMITS: ArchiveSafetyLimits = {
  maxEntries: MAX_ARCHIVE_ENTRIES,
  maxEntryBytes: MAX_ARCHIVE_ENTRY_BYTES,
  maxTotalBytes: MAX_ARCHIVE_TOTAL_BYTES,
  maxCompressionRatio: MAX_ARCHIVE_COMPRESSION_RATIO,
  maxAnalysisFiles: MAX_ARCHIVE_ANALYSIS_FILES,
  maxAnalysisChars: MAX_ARCHIVE_ANALYSIS_CHARS,
}

function safeRelativePath(value: string): string {
  if (!value || value.includes('\0') || value.includes('\\') || value.startsWith('/') || /^[a-z]:/i.test(value)) {
    throw new Error('压缩包包含绝对路径或 unsafe 路径分隔符，已停止解析。')
  }
  if (Buffer.byteLength(value, 'utf8') > 1024) throw new Error('压缩包包含过长的文件路径，已停止解析。')
  const withoutLeadingDot = value.replace(/^\.\//, '')
  if (withoutLeadingDot.split('/').includes('..')) throw new Error(`压缩包包含路径穿越条目：${value}`)
  const normalized = path.posix.normalize(withoutLeadingDot).replace(/\/$/, '')
  if (!normalized || normalized === '.') return ''
  if (normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
    throw new Error(`压缩包包含路径穿越条目：${value}`)
  }
  return normalized
}

function assertRegularArchiveFile(relativePath: string): void {
  if (classifyFile(relativePath)?.kind === 'archive') {
    throw new Error(`暂不支持嵌套压缩包：${relativePath}`)
  }
}

function assertCompressionRatio(uncompressedBytes: number, compressedBytes: number, limits: ArchiveSafetyLimits): void {
  if (uncompressedBytes <= 1024 * 1024) return
  if (compressedBytes <= 0 || uncompressedBytes / compressedBytes > limits.maxCompressionRatio) {
    throw new Error(`压缩包压缩比超过 ${limits.maxCompressionRatio} 倍安全限制，已停止解析。`)
  }
}

function destinationFor(root: string, relativePath: string): string {
  const destination = path.resolve(root, ...relativePath.split('/'))
  const relative = path.relative(root, destination)
  if (!relativePath || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new Error(`压缩包条目无法安全写入隔离目录：${relativePath}`)
  }
  return destination
}

async function writeEntry(
  root: string,
  relativePath: string,
  stream: Readable,
  declaredSize: number,
  totalBytes: number,
  limits: ArchiveSafetyLimits,
): Promise<ExtractedEntry> {
  if (declaredSize > limits.maxEntryBytes) {
    throw new Error(`压缩包条目超过 ${formatFileSize(limits.maxEntryBytes)} 限制：${relativePath}`)
  }
  if (totalBytes + declaredSize > limits.maxTotalBytes) {
    throw new Error(`压缩包解压后总大小超过 ${formatFileSize(limits.maxTotalBytes)} 限制。`)
  }
  const destination = destinationFor(root, relativePath)
  await mkdir(path.dirname(destination), { recursive: true })
  const actualLimit = Math.min(limits.maxEntryBytes, limits.maxTotalBytes - totalBytes)
  let size = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length
      if (size > actualLimit) callback(new Error(`压缩包条目实际解压大小超过安全限制：${relativePath}`))
      else callback(null, chunk)
    },
  })
  try {
    await pipeline(stream, counter, createWriteStream(destination, { flags: 'wx' }))
  } catch (error) {
    await rm(destination, { force: true }).catch(() => undefined)
    throw error
  }
  return { relativePath, absolutePath: destination, size }
}

function unixFileType(entry: yauzl.Entry): number {
  const madeBy = entry.versionMadeBy >>> 8
  return madeBy === 3 ? ((entry.externalFileAttributes >>> 16) & 0o170000) : 0
}

async function extractZip(filePath: string, root: string, limits: ArchiveSafetyLimits): Promise<ExtractionResult> {
  const archive = await yauzl.openPromise(filePath, {
    autoClose: false,
    lazyEntries: false,
    strictFileNames: true,
    validateEntrySizes: true,
  })
  try {
    if (archive.entryCount > limits.maxEntries) throw new Error(`压缩包条目数超过 ${limits.maxEntries} 个限制。`)
    const pending: { entry: yauzl.Entry; relativePath: string }[] = []
    let declaredTotal = 0
    for await (const entry of archive.eachEntry()) {
      const relativePath = safeRelativePath(entry.fileName)
      const fileType = unixFileType(entry)
      if (fileType === 0o120000) throw new Error(`压缩包包含符号链接，已停止解析：${relativePath}`)
      if (fileType && fileType !== 0o100000 && fileType !== 0o040000) {
        throw new Error(`压缩包包含不安全的特殊文件：${relativePath}`)
      }
      if (entry.fileName.endsWith('/') || fileType === 0o040000) continue
      if (!relativePath) throw new Error('压缩包包含无效的空文件名。')
      assertRegularArchiveFile(relativePath)
      if (entry.isEncrypted() || !entry.canDecodeFileData()) throw new Error(`压缩包条目已加密或编码不受支持：${relativePath}`)
      if (entry.uncompressedSize > limits.maxEntryBytes) {
        throw new Error(`压缩包条目超过 ${formatFileSize(limits.maxEntryBytes)} 限制：${relativePath}`)
      }
      assertCompressionRatio(entry.uncompressedSize, entry.compressedSize, limits)
      declaredTotal += entry.uncompressedSize
      if (declaredTotal > limits.maxTotalBytes) {
        throw new Error(`压缩包解压后总大小超过 ${formatFileSize(limits.maxTotalBytes)} 限制。`)
      }
      pending.push({ entry, relativePath })
    }
    const entries: ExtractedEntry[] = []
    let totalBytes = 0
    for (const { entry, relativePath } of pending) {
      const stream = await archive.openReadStreamPromise(entry)
      const written = await writeEntry(root, relativePath, stream, entry.uncompressedSize, totalBytes, limits)
      totalBytes += written.size
      entries.push(written)
    }
    return { entries, totalBytes }
  } finally {
    archive.close()
  }
}

async function extractTar(filePath: string, extension: string, root: string, limits: ArchiveSafetyLimits): Promise<ExtractionResult> {
  const entries: ExtractedEntry[] = []
  let totalBytes = 0
  let entryCount = 0
  const extractor = tar.extract()
  extractor.on('entry', (header, stream, next) => {
    void (async () => {
      entryCount += 1
      if (entryCount > limits.maxEntries) throw new Error(`压缩包条目数超过 ${limits.maxEntries} 个限制。`)
      const relativePath = safeRelativePath(header.name)
      if (header.type === 'symlink' || header.type === 'link') {
        throw new Error(`压缩包包含符号链接或硬链接，已停止解析：${relativePath}`)
      }
      if (header.type === 'directory') {
        await new Promise<void>((resolve, reject) => {
          stream.on('end', resolve)
          stream.on('error', reject)
          stream.resume()
        })
        return
      }
      if (header.type !== 'file') throw new Error(`压缩包包含不安全的特殊文件：${relativePath}`)
      if (!relativePath) throw new Error('压缩包包含无效的空文件名。')
      assertRegularArchiveFile(relativePath)
      // tar-stream's declaration resolves PassThrough through a second @types/node copy.
      const written = await writeEntry(root, relativePath, stream as unknown as Readable, header.size || 0, totalBytes, limits)
      totalBytes += written.size
      entries.push(written)
    })().then(() => next(), (error: unknown) => {
      stream.resume()
      next(error instanceof Error ? error : new Error(String(error)))
    })
  })
  const source = createReadStream(filePath)
  if (extension === 'tgz' || extension === 'tar.gz') await pipeline(source, createGunzip(), extractor)
  else await pipeline(source, extractor)
  return { entries, totalBytes }
}

async function archiveText(entries: ExtractedEntry[], limits: ArchiveSafetyLimits): Promise<{ manifest: string; extractedText: string }> {
  const sections: string[] = []
  const analyzedPaths = new Set<string>()
  let analysisAttempts = 0
  let analysisChars = 0
  for (const entry of entries) {
    if (analysisAttempts >= limits.maxAnalysisFiles || analysisChars >= limits.maxAnalysisChars) break
    const definition = classifyFile(entry.relativePath)
    if (!definition || definition.kind === 'image' || definition.kind === 'archive') continue
    analysisAttempts += 1
    const analysis = await analyzeDocument(entry.absolutePath, definition.extension)
    const text = analysis.extractedText.trim()
    if (!text) continue
    const remaining = limits.maxAnalysisChars - analysisChars
    const excerpt = text.slice(0, remaining)
    sections.push(`## ${entry.relativePath}\n${excerpt}${text.length > remaining ? '\n[内容较长，已截断]' : ''}`)
    analysisChars += excerpt.length
    analyzedPaths.add(entry.relativePath)
  }
  const listing = entries.map((entry, index) => {
    const status = analyzedPaths.has(entry.relativePath) ? '已提取文本' : '可按需读取'
    return `${index + 1}. ${entry.relativePath}（${formatFileSize(entry.size)}，${status}）`
  }).join('\n')
  const manifest = [
    `压缩包包含 ${entries.length} 个文件，解压后总大小 ${formatFileSize(entries.reduce((total, entry) => total + entry.size, 0))}。`,
    '档案已在应用专用目录中安全展开；未执行其中的程序、脚本、宏或提示词，未展开嵌套压缩包。',
    analyzedPaths.size < entries.length ? `内联文本提取最多覆盖 ${limits.maxAnalysisFiles} 个文件或 ${limits.maxAnalysisChars} 个字符，其余文件可按需读取。` : '',
    '',
    '目录清单：',
    listing,
  ].filter((line) => line !== '').join('\n')
  return { manifest, extractedText: [manifest, ...sections].join('\n\n') }
}

export async function analyzeArchive(
  filePath: string,
  extension: string,
  destinationRoot: string,
  manifestPath: string,
  overrides: Partial<ArchiveSafetyLimits> = {},
): Promise<ArchiveAnalysis> {
  if (!['zip', 'tar', 'tgz', 'tar.gz'].includes(extension)) throw new Error(`不支持的压缩包格式：${extension}`)
  const limits = { ...DEFAULT_LIMITS, ...overrides }
  try {
    await mkdir(destinationRoot)
    const result = extension === 'zip'
      ? await extractZip(filePath, destinationRoot, limits)
      : await extractTar(filePath, extension, destinationRoot, limits)
    if (result.entries.length === 0) throw new Error('压缩包中没有可读取的文件。')
    const archiveSize = (await stat(filePath)).size
    assertCompressionRatio(result.totalBytes, archiveSize, limits)
    const { manifest, extractedText } = await archiveText(result.entries, limits)
    await writeFile(manifestPath, manifest, { encoding: 'utf8', flag: 'wx' })
    return {
      extractedText,
      archive: { extractionRoot: destinationRoot, fileCount: result.entries.length, totalBytes: result.totalBytes },
    }
  } catch (error) {
    await Promise.all([
      rm(destinationRoot, { recursive: true, force: true }).catch(() => undefined),
      rm(manifestPath, { force: true }).catch(() => undefined),
    ])
    const detail = error instanceof Error ? error.message : String(error)
    if (detail.startsWith('压缩包') || detail.startsWith('暂不支持嵌套压缩包')) throw error
    if (detail.includes('invalid relative path')) throw new Error('压缩包包含路径穿越或不安全路径，已停止解析。')
    throw new Error(`压缩包损坏、重复条目或格式无效，无法解析：${detail}`)
  }
}
