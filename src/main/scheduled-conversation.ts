import type { Conversation, ScheduledTask } from '@shared/types'

/** An explicit missing anchor means the user removed it; do not resurrect an older chat. */
export function findScheduledConversation(task: ScheduledTask, conversations: Conversation[]): Conversation | undefined {
  const candidates = conversations.filter((conversation) => conversation.workspaceId === task.workspaceId
    && conversation.scheduledTaskId === task.id && conversation.source === 'astra'
    && conversation.moiOwner === task.moiOwner)
  if (task.conversationId) return candidates.find((conversation) => conversation.id === task.conversationId)
  return candidates.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]
}
