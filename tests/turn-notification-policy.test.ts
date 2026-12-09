import { describe, expect, it } from 'vitest'
import { shouldNotifyTurnResult } from '../src/shared/notifications'

const completed = {
  status: 'completed',
  conversationVisible: true,
  conversationId: 'conversation-a',
  displayedConversationId: 'conversation-a',
  windowFocused: false,
} as const

describe('turn result notification policy', () => {
  it('does not notify for a completed result already visible in the foreground', () => {
    expect(shouldNotifyTurnResult({ ...completed, windowFocused: true })).toBe(false)
  })

  it('notifies when the active conversation completes behind another application', () => {
    expect(shouldNotifyTurnResult(completed)).toBe(true)
  })

  it('notifies when another conversation completes in the foreground', () => {
    expect(shouldNotifyTurnResult({
      ...completed,
      displayedConversationId: 'conversation-b',
      windowFocused: true,
    })).toBe(true)
  })

  it('notifies when a non-chat view hides the selected conversation', () => {
    expect(shouldNotifyTurnResult({ ...completed, displayedConversationId: null, windowFocused: true })).toBe(true)
  })

  it('preserves failure notifications and existing terminal-event filters', () => {
    expect(shouldNotifyTurnResult({ ...completed, status: 'failed', windowFocused: true })).toBe(true)
    expect(shouldNotifyTurnResult({ ...completed, status: 'interrupted' })).toBe(false)
    expect(shouldNotifyTurnResult({ ...completed, collaborationTaskId: 'collaboration-1' })).toBe(false)
    expect(shouldNotifyTurnResult({ ...completed, conversationVisible: false })).toBe(false)
  })
})
