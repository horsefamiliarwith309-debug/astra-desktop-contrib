import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import JSZip from 'jszip'
import * as tar from 'tar-stream'
import { afterEach, describe, expect, it } from 'vitest'
import { analyzeArchive, type ArchiveSafetyLimits } from '../src/main/archive-analysis'

const roots: string[] = []

async function temporaryRoot() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'astra-archive-analysis-'))
  roots.push(root)
  return root
}

async function zipBuffer(entries: Record<string, string | Buffer>, platform: 'DOS' | 'UNIX' = 'DOS') {
  const zip = new JSZip()
  for (const [name, content] of Object.entries(entries)) zip.file(name, content)
  return zip.generateAsync({ type: 'nodebuffer', platform, compression: 'DEFLATE' })
}

async function tarBuffer(entries: { name: string; content?: string; type?: 'file' | 'directory' | 'symlink' | 'link'; linkname?: string }[], compressed = false) {
  const pack = tar.pack()
  for (const entry of entries) {
    pack.entry({ name: entry.name, type: entry.type || 'file', linkname: entry.linkname }, Buffer.from(entry.content || ''))
  }
  pack.finalize()
  const chunks: Buffer[] = []
  for await (const chunk of pack) chunks.push(chunk)
  const buffer = Buffer.concat(chunks)
  return compressed ? gzipSync(buffer) : buffer
}

async function analyze(name: string, buffer: Buffer, overrides: Partial<ArchiveSafetyLimits> = {}) {
  const root = await temporaryRoot()
  const archivePath = path.join(root, name)
  const extractionRoot = path.join(root, 'extracted')
  const manifestPath = path.join(root, 'manifest.txt')
  await writeFile(archivePath, buffer)
  const analysis = await analyzeArchive(archivePath, name.endsWith('.tar.gz') ? 'tar.gz' : path.extname(name).slice(1), extractionRoot, manifestPath, overrides)
  return { root, archivePath, extractionRoot, manifestPath, analysis }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('archive analysis', () => {
  it('extracts ZIP directories and analyzes multiple supported file types', async () => {
    const result = await analyze('sample.zip', await zipBuffer({
      'docs/readme.txt': 'ARCHIVE_TEXT_OK',
      'data/table.csv': 'name,value\nalpha,1\n',
    }))
    expect(result.analysis.archive).toMatchObject({ fileCount: 2, totalBytes: 34 })
    expect(await readFile(path.join(result.extractionRoot, 'docs', 'readme.txt'), 'utf8')).toBe('ARCHIVE_TEXT_OK')
    expect(result.analysis.extractedText).toContain('ARCHIVE_TEXT_OK')
    expect(result.analysis.extractedText).toContain('alpha,1')
    expect(await readFile(result.manifestPath, 'utf8')).toContain('docs/readme.txt')
    expect(await readFile(result.manifestPath, 'utf8')).toContain('data/table.csv')
  })

  it.each([
    ['sample.tar', false],
    ['sample.tgz', true],
    ['sample.tar.gz', true],
  ])('extracts %s without external commands', async (name, compressed) => {
    const buffer = await tarBuffer([{ name: './', type: 'directory' }, { name: './src/index.ts', content: 'export const ARCHIVE_TAR_OK = true\n' }], compressed)
    const result = await analyze(name, buffer)
    expect(result.analysis.archive.fileCount).toBe(1)
    expect(await readFile(path.join(result.extractionRoot, 'src', 'index.ts'), 'utf8')).toContain('ARCHIVE_TAR_OK')
    expect(result.analysis.extractedText).toContain('ARCHIVE_TAR_OK')
  })

  it('rejects ZIP path traversal and cleans partial output', async () => {
    const root = await temporaryRoot()
    const archivePath = path.join(root, 'traversal.zip')
    const extractionRoot = path.join(root, 'extracted')
    const manifestPath = path.join(root, 'manifest.txt')
    await writeFile(archivePath, await zipBuffer({ 'safe/../../escape.txt': 'blocked' }))
    await expect(analyzeArchive(archivePath, 'zip', extractionRoot, manifestPath)).rejects.toThrow('路径穿越')
    expect(existsSync(path.join(root, 'escape.txt'))).toBe(false)
    expect(existsSync(extractionRoot)).toBe(false)
    expect(existsSync(manifestPath)).toBe(false)
  })

  it('rejects TAR links without writing their targets', async () => {
    const buffer = await tarBuffer([{ name: 'docs/link', type: 'symlink', linkname: '../../outside' }])
    const root = await temporaryRoot()
    const archivePath = path.join(root, 'link.tar')
    const extractionRoot = path.join(root, 'extracted')
    await writeFile(archivePath, buffer)
    await expect(analyzeArchive(archivePath, 'tar', extractionRoot, path.join(root, 'manifest.txt'))).rejects.toThrow('符号链接或硬链接')
    expect(existsSync(path.join(root, 'outside'))).toBe(false)
    expect(existsSync(extractionRoot)).toBe(false)
  })

  it('rejects nested archives, corrupt files and empty archives', async () => {
    await expect(analyze('nested.zip', await zipBuffer({ 'inside.zip': 'nested' }))).rejects.toThrow('嵌套压缩包')
    await expect(analyze('broken.zip', Buffer.from('not a zip'))).rejects.toThrow('无法解析')
    await expect(analyze('empty.zip', await zipBuffer({}))).rejects.toThrow('没有可读取的文件')
  })

  it('enforces entry count, individual size and total size before extraction', async () => {
    await expect(analyze('count.zip', await zipBuffer({ 'a.txt': 'a', 'b.txt': 'b' }), { maxEntries: 1 })).rejects.toThrow('条目数')
    await expect(analyze('entry.zip', await zipBuffer({ 'large.txt': '12345' }), { maxEntryBytes: 4 })).rejects.toThrow('条目超过')
    await expect(analyze('total.zip', await zipBuffer({ 'a.txt': '1234', 'b.txt': '5678' }), { maxTotalBytes: 6 })).rejects.toThrow('总大小')
  })

  it('rejects compression bombs using the configured ratio', async () => {
    const buffer = await zipBuffer({ 'zeros.txt': Buffer.alloc(1024 * 1024 + 1) })
    await expect(analyze('bomb.zip', buffer, { maxCompressionRatio: 2 })).rejects.toThrow('压缩比')
  })

  it('counts empty documents toward the analysis attempt budget', async () => {
    const result = await analyze('attempts.zip', await zipBuffer({ 'empty.txt': '', 'later.txt': 'SHOULD_NOT_BE_ANALYZED' }), { maxAnalysisFiles: 1 })
    expect(result.analysis.extractedText).not.toContain('SHOULD_NOT_BE_ANALYZED')
    expect(result.analysis.extractedText).toContain('later.txt')
  })

  it('limits inline analysis while retaining the full directory listing', async () => {
    const result = await analyze('budget.zip', await zipBuffer({ 'a.txt': 'A'.repeat(100), 'b.txt': 'B'.repeat(100) }), { maxAnalysisChars: 40 })
    expect(result.analysis.extractedText).toContain('A'.repeat(40))
    expect(result.analysis.extractedText).toContain('[内容较长，已截断]')
    expect(result.analysis.extractedText).not.toContain('B'.repeat(100))
    expect(result.analysis.extractedText).toContain('b.txt')
  })
})
