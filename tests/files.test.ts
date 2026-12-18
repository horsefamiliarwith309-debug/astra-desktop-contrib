import { describe, expect, it } from 'vitest'
import { classifyFile, FILE_ACCEPT, formatFileSize, maxBytesForFile } from '../src/shared/files'

describe('shared file classification', () => {
  it('classifies common documents, code, images and archives', () => {
    expect(classifyFile('report.pdf', '')?.kind).toBe('document')
    expect(classifyFile('table.xlsx', 'application/octet-stream')?.kind).toBe('document')
    expect(classifyFile('main.ts', '')?.kind).toBe('text')
    expect(classifyFile('photo.jpeg', '')?.kind).toBe('image')
    expect(classifyFile('archive.zip', 'application/zip')?.kind).toBe('archive')
    expect(classifyFile('source.tar.gz', 'application/gzip')).toMatchObject({ kind: 'archive', extension: 'tar.gz' })
    expect(FILE_ACCEPT).toContain('.tar.gz')
  })

  it('applies image and document size limits', () => {
    expect(maxBytesForFile('photo.png')).toBe(5 * 1024 * 1024)
    expect(maxBytesForFile('report.pdf')).toBe(20 * 1024 * 1024)
    expect(formatFileSize(1536)).toBe('1.5 KB')
  })
})
