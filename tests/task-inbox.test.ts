import { describe, expect, it } from 'vitest'
import type { Approval, Conversation, Workspace } from '../src/shared/types'
import { buildTaskInbox, markTaskInboxResultsRead } from '../src/main/task-inbox'

const now = '2026-12-22T00:00:00.000Z'

function conversation(id: string, status: 'completed' | 'failed' | 'interrupted' = 'completed', overrides: Partial<Conversation> = {}): Conversation {
  return {
    id,
    workspaceId: 'workspace-a',
    title: id,
    model: 'test-model',
    source: 'astra',
    unread: true,
    messages: [{
      id: `message-${id}`,
      role: status === 'completed' ? 'assistant' : 'system',
      status,
      text: 'task result',
      tools: [],
      createdAt: now,
    }],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

describe('markTaskInboxResultsRead', () => {
  it('marks visible result rows read without clearing unrelated unread state or approvals', () => {
    const completed = conversation('completed')
    const failed = conversation('failed', 'failed', { workspaceId: 'workspace-b' })
    const interrupted = conversation('interrupted', 'interrupted')
    const archived = conversation('archived', 'completed', { archivedAt: now })
    const unreadable = conversation('unreadable', 'completed', { snapshotReadError: 'broken snapshot' })
    const alreadyRead = conversation('already-read', 'completed', { unread: false })
    const approvalConversation = conversation('approval', 'completed', { messages: [] })
    const conversations = [completed, failed, interrupted, archived, unreadable, alreadyRead, approvalConversation]
    const workspaces: Workspace[] = [
      { id: 'workspace-a', name: 'Workspace A', path: '/a' },
      { id: 'workspace-b', name: 'Workspace B', path: '/b' },
    ]
    const approval = {
      id: 'approval-1',
      conversationId: approvalConversation.id,
      header: 'Approval required',
      tool: 'shell',
    } as Approval

    expect(markTaskInboxResultsRead(conversations, workspaces, [approval])).toBe(true)
    expect(Object.fromEntries(conversations.map((item) => [item.id, item.unread]))).toEqual({
      completed: false,
      failed: false,
      interrupted: true,
      archived: true,
      unreadable: true,
      'already-read': false,
      approval: true,
    })
    expect(buildTaskInbox(conversations, workspaces, [approval]).map((item) => item.kind)).toEqual(['approval'])
    expect(markTaskInboxResultsRead(conversations, workspaces, [approval])).toBe(false)
  })
})
