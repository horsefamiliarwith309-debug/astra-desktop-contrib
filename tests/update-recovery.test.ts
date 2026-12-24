import { describe, expect, it } from 'vitest'
import type { Conversation } from '../src/shared/types'
import {
  isQueuedUpdateRecovery,
  queueUpdateRecovery,
  UPDATE_RECOVERY_PROMPT,
  updateRecoveryConversationIds,
  type UpdateRecoveryTurn,
} from '../src/main/update-recovery'

function conversation(): Conversation {
  return {
    id: 'conversation-1',
    workspaceId: 'workspace-1',
    title: 'Update recovery',
    model: 'test-model',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    messages: [
      { id: 'user-1', role: 'user', text: 'continue this task', createdAt: '2026-01-01T00:00:00.000Z', status: 'completed', tools: [] },
      { id: 'assistant-1', role: 'assistant', text: 'partial result', createdAt: '2026-01-01T00:00:01.000Z', status: 'interrupted', tools: [] },
    ],
  }
}

function turn(patch: Partial<UpdateRecoveryTurn> = {}): UpdateRecoveryTurn {
  return {
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    userMessageId: 'user-1',
    terminalOutcome: 'interrupted',
    ...patch,
  }
}

describe('update recovery', () => {
  it('reuses the admitted user message as one durable recovery point', () => {
    const current = conversation()
    const before = current.messages.length

    expect(queueUpdateRecovery(current, turn(), 'generation-1')).toBe(true)
    expect(current.messages).toHaveLength(before)
    expect(current.messages[0]).toMatchObject({
      id: 'user-1', status: 'queued', updateRecoveryTurnId: 'turn-1', moiGeneration: 'generation-1',
    })
    expect(isQueuedUpdateRecovery(current.messages[0])).toBe(true)
    expect(updateRecoveryConversationIds([current])).toEqual(['conversation-1'])
    expect(UPDATE_RECOVERY_PROMPT).toContain('不要重复已经完成的工具操作或副作用')
  })

  it('does not dispatch a recovery point again after it is claimed', () => {
    const current = conversation()
    expect(queueUpdateRecovery(current, turn())).toBe(true)
    expect(queueUpdateRecovery(current, turn())).toBe(false)

    current.messages[0].status = 'completed'
    expect(isQueuedUpdateRecovery(current.messages[0])).toBe(false)
    expect(updateRecoveryConversationIds([current])).toEqual([])
  })

  it.each([undefined, 'completed', 'failed'] as const)('does not replay a turn with terminal outcome %s', (terminalOutcome) => {
    const current = conversation()
    expect(queueUpdateRecovery(current, turn({ terminalOutcome }))).toBe(false)
    expect(current.messages[0].status).toBe('completed')
  })

  it('does not continue when the interrupted turn already produced a completed answer', () => {
    const current = conversation()
    current.messages[1].status = 'completed'
    expect(queueUpdateRecovery(current, turn())).toBe(false)
    expect(current.messages[0].status).toBe('completed')
  })

  it('leaves collaboration, scheduled and guided turns to their existing recovery flows', () => {
    for (const patch of [
      { collaborationTaskId: 'collaboration-1' },
      { scheduledRunId: 'scheduled-1' },
    ]) {
      const current = conversation()
      expect(queueUpdateRecovery(current, turn(patch))).toBe(false)
      expect(current.messages[0].status).toBe('completed')
    }

    const guided = conversation()
    guided.messages[0].guidance = { turnId: 'turn-1', status: 'applied' }
    expect(queueUpdateRecovery(guided, turn())).toBe(false)
    expect(guided.messages[0].status).toBe('completed')
  })
})
