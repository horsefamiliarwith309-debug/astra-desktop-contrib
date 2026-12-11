import { describe, expect, it } from 'vitest'
import { MESSAGE_PAGE_SIZE, messageCountThroughIndex, messageWindowStart, nextVisibleMessageCount } from '../src/renderer/message-window'

describe('message window', () => {
  it('keeps the initial mount bounded to the latest page', () => {
    expect(messageWindowStart(200, MESSAGE_PAGE_SIZE)).toBe(160)
    expect(messageWindowStart(MESSAGE_PAGE_SIZE, MESSAGE_PAGE_SIZE)).toBe(0)
    expect(messageWindowStart(0, MESSAGE_PAGE_SIZE)).toBe(0)
  })

  it('loads one earlier page without exceeding the conversation', () => {
    expect(nextVisibleMessageCount(200, MESSAGE_PAGE_SIZE)).toBe(80)
    expect(nextVisibleMessageCount(45, MESSAGE_PAGE_SIZE)).toBe(45)
    expect(nextVisibleMessageCount(20, MESSAGE_PAGE_SIZE)).toBe(20)
  })

  it('expands far enough to reveal a navigation target and rejects stale ids', () => {
    expect(messageCountThroughIndex(200, 159)).toBe(41)
    expect(messageCountThroughIndex(200, 160)).toBe(MESSAGE_PAGE_SIZE)
    expect(messageCountThroughIndex(200, 0)).toBe(200)
    expect(messageCountThroughIndex(200, -1)).toBeNull()
    expect(messageCountThroughIndex(200, 200)).toBeNull()
  })
})
