import { describe, expect, it } from 'vitest'
import {
  beginPendingConversationSelection,
  clearAcknowledgedConversationSelection,
  completePendingConversationSelection,
  failPendingConversationSelection,
} from '../src/renderer/conversation-selection'

describe('conversation selection pending state', () => {
  it('keeps A protected when A is reselected while an earlier B switch is in flight', () => {
    beginPendingConversationSelection('b', 1)
    const reselectedA = beginPendingConversationSelection('a', 2)

    expect(clearAcknowledgedConversationSelection(reselectedA, 'a')).toBe(reselectedA)
    expect(completePendingConversationSelection(reselectedA, 1)).toBe(reselectedA)
    expect(clearAcknowledgedConversationSelection(reselectedA, 'b')).toBe(reselectedA)

    const completedA = completePendingConversationSelection(reselectedA, 2)
    expect(completedA).toEqual({ id: 'a', request: 2, completed: true })
    expect(clearAcknowledgedConversationSelection(completedA, 'b')).toBe(completedA)
    expect(clearAcknowledgedConversationSelection(completedA, 'a')).toBeNull()
  })

  it('clears failure only for the exact pending request', () => {
    const pending = beginPendingConversationSelection('b', 2)
    expect(failPendingConversationSelection(pending, 1)).toBe(pending)
    expect(failPendingConversationSelection(pending, 2)).toBeNull()
  })
})
