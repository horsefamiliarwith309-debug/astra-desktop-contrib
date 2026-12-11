import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../src/shared/types'
import { activeMessageNavigationItem, buildMessageNavigationItems } from '../src/renderer/message-navigation'

function message(id: string, role: ChatMessage['role'], text = id): ChatMessage {
  return { id, role, text, createdAt: '2026-12-08T10:00:00.000Z', status: 'completed', tools: [] }
}

describe('message navigation items', () => {
  it('uses only user messages as stable, consecutively numbered anchors', () => {
    const items = buildMessageNavigationItems([
      message('system', 'system'),
      message('one', 'user', '  First\nmessage  '),
      message('answer', 'assistant'),
      message('two', 'user', 'Second message'),
    ])
    expect(items).toEqual([
      { id: 'one', index: 1, label: 'First message' },
      { id: 'two', index: 2, label: 'Second message' },
    ])
  })

  it('truncates long summaries by visible characters and preserves empty text', () => {
    const items = buildMessageNavigationItems([
      message('long', 'user', `🙂${'界'.repeat(40)}`),
      message('attachment', 'user', '   '),
    ])
    expect(Array.from(items[0].label)).toHaveLength(29)
    expect(items[0].label.endsWith('…')).toBe(true)
    expect(items[0].label.startsWith('🙂'))
    expect(items[1].label).toBe('')
  })

  it('returns no navigation for a conversation without user messages', () => {
    expect(buildMessageNavigationItems([message('answer', 'assistant')])).toEqual([])
  })
})

describe('active message navigation item', () => {
  const items = buildMessageNavigationItems([
    message('one', 'user'), message('two', 'user'), message('three', 'user'),
  ])

  it('tracks the last user message at or above the reading offset', () => {
    const positions = new Map([['one', -300], ['two', 48], ['three', 240]])
    expect(activeMessageNavigationItem(items, positions)).toBe('two')
  })

  it('keeps the first item current before the first anchor and after navigation', () => {
    expect(activeMessageNavigationItem(items, new Map([['one', 180], ['two', 400], ['three', 700]]))).toBe('one')
    expect(activeMessageNavigationItem(items, new Map([['one', -500], ['two', -220], ['three', 80]]))).toBe('three')
  })

  it('selects the last item at the scroll boundary even when it cannot align to the top', () => {
    const positions = new Map([['one', -500], ['two', -220], ['three', 240]])
    expect(activeMessageNavigationItem(items, positions, 96, true)).toBe('three')
  })

  it('handles empty items and missing DOM positions without selecting a stale message', () => {
    expect(activeMessageNavigationItem([], new Map())).toBeUndefined()
    expect(activeMessageNavigationItem(items, new Map([['one', -100]]))).toBe('one')
  })

  it('tracks the first mounted message when earlier history is outside the render window', () => {
    expect(activeMessageNavigationItem(items, new Map([['two', 240], ['three', 480]]))).toBe('two')
  })
})
