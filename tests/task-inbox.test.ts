import { describe, expect, it } from 'vitest'
import type { Approval, Conversation, DesktopNotificationItem, TaskInboxItem, Workspace } from '../src/shared/types'
import { buildTaskInbox, markTaskInboxResultsRead, resolveTaskInboxResult } from '../src/main/task-inbox'
import { taskInboxBadgeCount } from '../src/renderer/TaskInbox'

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

describe('taskInboxBadgeCount', () => {
  it('counts every native item without double-counting a matching task result', () => {
    const notifications: DesktopNotificationItem[] = Array.from({ length: 21 }, (_, index) => ({
      id: `native-${index}`,
      kind: 'completed',
      conversationId: `conversation-${index}`,
      messageId: `message-${index}`,
      title: `Task ${index}`,
      body: 'done',
      createdAt: now,
    }))
    const duplicateTask: TaskInboxItem = {
      id: 'result:conversation-0:message-0',
      kind: 'completed',
      conversationId: 'conversation-0',
      messageId: 'message-0',
      title: 'Task 0',
      workspaceName: 'Workspace A',
      createdAt: now,
    }
    const snapshot = { taskInbox: [duplicateTask], notifications: { unreadCount: 21, items: notifications } }

    expect(taskInboxBadgeCount(snapshot)).toBe(21)
    expect(taskInboxBadgeCount({ ...snapshot, taskInbox: [] })).toBe(21)
  })
})

describe('resolveTaskInboxResult', () => {
  it('prefers stored results and falls back to legacy messages only when needed', () => {
    const storedResult = { status: 'completed' as const, messageId: 'stored-message', createdAt: '2026-12-22T01:00:00.000Z' }
    const stored = conversation('stored', 'failed', { taskInboxResult: storedResult })
    const legacy = conversation('legacy')
    const failed = conversation('legacy-failed', 'failed')
    const interrupted = conversation('interrupted', 'interrupted')
    const empty = conversation('empty', 'completed', { messages: [] })

    expect(resolveTaskInboxResult(stored)).toBe(storedResult)
    expect(resolveTaskInboxResult(legacy)).toEqual({ status: 'completed', messageId: 'message-legacy', createdAt: now })
    expect(resolveTaskInboxResult(failed)).toEqual({ status: 'failed', messageId: 'message-legacy-failed', createdAt: now })
    expect(resolveTaskInboxResult(interrupted)?.status).toBe('interrupted')
    expect(resolveTaskInboxResult(empty)).toBeUndefined()
  })
})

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
