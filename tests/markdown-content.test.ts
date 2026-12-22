import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownContent } from '../src/renderer/MarkdownContent'

function renderMarkdown(content: string): string {
  return renderToStaticMarkup(createElement(MarkdownContent, { content, onOpenLink: vi.fn() }))
}

describe('MarkdownContent links', () => {
  it('preserves handled local file links without relaxing default URL safety', () => {
    const markup = renderMarkdown([
      '[HTML report](file:///tmp/report.html)',
      '[Web report](https://example.com/report.html)',
      '[Unsafe](javascript:alert(1))',
    ].join('\n\n'))

    expect(markup).toContain('href="file:///tmp/report.html"')
    expect(markup).toContain('href="https://example.com/report.html"')
    expect(markup).not.toContain('href="javascript:alert(1)"')
  })
})
