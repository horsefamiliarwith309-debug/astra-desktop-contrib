import type { Conversation } from '@shared/types'

type WorkspaceConversationData = {
  conversations: Conversation[]
  deletedConversationIds: string[]
}

export function removeWorkspaceConversations(data: WorkspaceConversationData, workspaceId: string): Conversation[] {
  const removed = data.conversations.filter((conversation) => conversation.workspaceId === workspaceId)
  // Retained Codex snapshots must not recreate a workspace the user explicitly removed.
  data.deletedConversationIds = [...new Set([
    ...data.deletedConversationIds,
    ...removed.filter((conversation) => conversation.source === 'codex').map((conversation) => conversation.id),
  ])]
  data.conversations = data.conversations.filter((conversation) => conversation.workspaceId !== workspaceId)
  return removed
}
