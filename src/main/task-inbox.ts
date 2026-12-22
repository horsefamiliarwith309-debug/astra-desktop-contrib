import type { Approval, ChatMessage, Conversation, TaskInboxItem, TaskInboxResult, Workspace } from '@shared/types'

function previousTaskResult(messages: ChatMessage[]): TaskInboxResult | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role === 'system' && (message.status === 'failed' || message.status === 'interrupted')) {
      return { status: message.status, messageId: message.id, createdAt: message.createdAt }
    }
    if (message.role === 'assistant' && message.status === 'completed' && !message.attachments?.length) {
      return { status: 'completed', messageId: message.id, createdAt: message.createdAt }
    }
  }
}

export function resolveTaskInboxResult(conversation: Conversation): TaskInboxResult | undefined {
  return conversation.taskInboxResult ?? previousTaskResult(conversation.messages)
}

export function buildTaskInbox(conversations: Conversation[], workspaces: Workspace[], approvals: Approval[]): TaskInboxItem[] {
  const byId = new Map(conversations.map((conversation) => [conversation.id, conversation]))
  const names = new Map(workspaces.map(({ id, name }) => [id, name]))
  const items: TaskInboxItem[] = []
  for (const approval of approvals) {
    const conversation = byId.get(approval.conversationId)
    if (!conversation) continue
    items.push({
      id: 'approval:' + approval.id,
      kind: 'approval',
      conversationId: conversation.id,
      approvalId: approval.id,
      scheduledTaskId: approval.scheduledTaskId,
      scheduledRunId: approval.scheduledRunId,
      title: conversation.title,
      workspaceName: names.get(conversation.workspaceId) ?? '',
      detail: approval.header || approval.tool,
      createdAt: conversation.updatedAt,
    })
  }
  const results: TaskInboxItem[] = []
  for (const conversation of conversations) {
    if (!conversation.unread || conversation.archivedAt || conversation.snapshotReadError) continue
    const result = resolveTaskInboxResult(conversation)
    if (!result || result.status === 'interrupted') continue
    results.push({
      id: 'result:' + conversation.id + ':' + (result.messageId ?? result.createdAt),
      kind: result.status,
      conversationId: conversation.id,
      messageId: result.messageId,
      title: conversation.title,
      workspaceName: names.get(conversation.workspaceId) ?? '',
      createdAt: result.createdAt,
    })
  }
  return [...items.sort(byLatest), ...results.sort(byLatest)]
}

export function markTaskInboxResultsRead(conversations: Conversation[], workspaces: Workspace[], approvals: Approval[]): boolean {
  const resultConversationIds = new Set(
    buildTaskInbox(conversations, workspaces, approvals)
      .filter((item) => item.kind !== 'approval')
      .map((item) => item.conversationId),
  )
  let changed = false
  for (const conversation of conversations) {
    if (!conversation.unread || !resultConversationIds.has(conversation.id)) continue
    conversation.unread = false
    changed = true
  }
  return changed
}

function byLatest(a: TaskInboxItem, b: TaskInboxItem): number {
  return b.createdAt.localeCompare(a.createdAt)
}
