import { describe, expect, it } from 'vitest'
import { isExternalLink, resolveDocumentPath, resolveDocumentPreviewTarget } from '../src/renderer/links'

describe('chat links', () => {
  it('recognizes HTTP links', () => {
    expect(isExternalLink('https://example.com/docs')).toBe(true)
    expect(isExternalLink('http://example.com')).toBe(true)
    expect(isExternalLink('docs/验收清单.md')).toBe(false)
  })

  it('resolves workspace-relative document links', () => {
    expect(resolveDocumentPath('docs/验收清单.md', '/workspace')).toBe('/workspace/docs/验收清单.md')
    expect(resolveDocumentPath('docs/%E9%AA%8C%E6%94%B6%E6%B8%85%E5%8D%95.md', '/workspace')).toBe('/workspace/docs/验收清单.md')
    expect(resolveDocumentPath('./验收清单.md', '/workspace/')).toBe('/workspace/验收清单.md')
  })

  it('resolves absolute and file URL document links', () => {
    expect(resolveDocumentPath('/workspace/验收清单.md', '/other')).toBe('/workspace/验收清单.md')
    expect(resolveDocumentPath('file:///workspace/%E9%AA%8C%E6%94%B6%E6%B8%85%E5%8D%95.md', '/other')).toBe('/workspace/验收清单.md')
  })

  it('ignores anchors and external links for document preview', () => {
    expect(resolveDocumentPath('#section', '/workspace')).toBeNull()
    expect(resolveDocumentPath('https://example.com', '/workspace')).toBeNull()
  })

  it('routes remote documents to the right-hand preview', () => {
    for (const extension of ['html', 'md', 'csv', 'json', 'js', 'pdf', 'png']) {
      const href = `https://example.com/generated/report.${extension}?download=1#preview`
      expect(resolveDocumentPreviewTarget(href, '/workspace'), extension).toBe(href)
    }
    expect(resolveDocumentPreviewTarget('https://example.com/docs/%E9%AA%8C%E6%94%B6.md', '/workspace')).toBe('https://example.com/docs/%E9%AA%8C%E6%94%B6.md')
  })

  it('keeps ordinary web pages and credentialed URLs on the external-link path', () => {
    expect(resolveDocumentPreviewTarget('https://example.com/docs', '/workspace')).toBeNull()
    expect(resolveDocumentPreviewTarget('https://example.com/download', '/workspace')).toBeNull()
    expect(resolveDocumentPreviewTarget('https://user:secret@example.com/report.md', '/workspace')).toBeNull()
    expect(resolveDocumentPreviewTarget('docs/local.md', '/workspace')).toBe('/workspace/docs/local.md')
  })
})
