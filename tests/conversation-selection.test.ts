import { describe, expect, it } from 'vitest'
import {
  beginPendingConversationSelection,
  clearAcknowledgedConversationSelection,
  completePendingConversationSelection,
  failPendingConversationSelection,
} from '../src/renderer/conversation-selection'

describe('conversation selection pending state', () => {
  it('keeps A protected until the newer request and its snapshot are both acknowledged', () => {
    const reselectedA = beginPendingConversationSelection('a', 2)

    expect(clearAcknowledgedConversationSelection(reselectedA, 10)).toBe(reselectedA)
    expect(completePendingConversationSelection(reselectedA, 1, 11)).toBe(reselectedA)

    const completedA = completePendingConversationSelection(reselectedA, 2, 12)
    expect(clearAcknowledgedConversationSelection(completedA, 11)).toBe(completedA)
    expect(clearAcknowledgedConversationSelection(completedA, 12)).toBeNull()
  })

  it('clears loading when a newer snapshot supersedes the selection', () => {
    const selected = beginPendingConversationSelection('a', 1)
    const completed = completePendingConversationSelection(selected, 1, 11)

    expect(clearAcknowledgedConversationSelection(completed, 13)).toBeNull()
  })

  it('clears failure only for the exact pending request', () => {
    const pending = beginPendingConversationSelection('b', 2)
    expect(failPendingConversationSelection(pending, 1)).toBe(pending)
    expect(failPendingConversationSelection(pending, 2)).toBeNull()
  })
})
