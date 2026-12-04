import { describe, expect, it } from 'vitest'
import { conversationMentionAt } from '../src/renderer/conversation-mentions'

describe('composer conversation mentions', () => {
  const atEnd = (value: string) => conversationMentionAt(value, value.length, value.length)

  it('opens on an isolated marker and finds a query at the caret', () => {
    expect(atEnd('@')).toEqual({ start: 0, end: 1, query: '' })
    expect(atEnd('请接续 ＠导入测试')).toEqual({ start: 4, end: 9, query: '导入测试' })
    expect(conversationMentionAt('@build report\nKeep this', 13, 13)).toEqual({ start: 0, end: 13, query: 'build report' })
  })

  it('does not trigger inside email addresses or URLs, or while selecting text', () => {
    expect(atEnd('foo@example.com')).toBeNull()
    expect(atEnd('https://example.com/@alice')).toBeNull()
    expect(conversationMentionAt('@test', 1, 4)).toBeNull()
  })
})
