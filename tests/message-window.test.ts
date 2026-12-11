import { describe, expect, it } from 'vitest'
import { MESSAGE_PAGE_SIZE, messagePageEnd, messageWindowStart, nextVisibleMessageCount } from '../src/renderer/message-window'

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

  it('bounds jumps to a page containing the navigation target', () => {
    expect(messagePageEnd(600, 0)).toBe(MESSAGE_PAGE_SIZE)
    expect(messagePageEnd(600, 40)).toBe(80)
    expect(messagePageEnd(601, 600)).toBe(601)
    expect(messagePageEnd(600, -1)).toBeNull()
    expect(messagePageEnd(600, 600)).toBeNull()
  })
})
