import type { DesktopSnapshot } from '@shared/types'

export interface MessageCompletionState {
  authRevision: number
  statuses: ReadonlyMap<string, string | undefined>
  completed: ReadonlySet<string>
  runningConversationIds: ReadonlySet<string>
}

export function messageCompletionKey(conversationId: string, messageId: string): string {
  return JSON.stringify([conversationId, messageId])
}

function initialState(snapshot: DesktopSnapshot): MessageCompletionState {
  const statuses = new Map<string, string | undefined>()
  const completed = new Set<string>()
  for (const conversation of snapshot.conversations) {
    for (const message of conversation.messages) {
      if (message.role !== 'assistant') continue
      const key = messageCompletionKey(conversation.id, message.id)
      statuses.set(key, message.status)
      if (message.status === 'completed') completed.add(key)
    }
  }
  return {
    authRevision: snapshot.authRevision,
    statuses,
    completed,
    runningConversationIds: new Set(snapshot.runningConversationIds),
  }
}

export function observeMessageCompletions(
  previous: MessageCompletionState | null,
  snapshot: DesktopSnapshot,
): { state: MessageCompletionState; completedMessageKeys: string[] } {
  if (!previous || previous.authRevision !== snapshot.authRevision) {
    return { state: initialState(snapshot), completedMessageKeys: [] }
  }

  const statuses = new Map(previous.statuses)
  const completed = new Set(previous.completed)
  const completedMessageKeys: string[] = []
  for (const conversation of snapshot.conversations) {
    for (const message of conversation.messages) {
      if (message.role !== 'assistant') continue
      const key = messageCompletionKey(conversation.id, message.id)
      const previousStatus = previous.statuses.get(key)
      if (
        message.status === 'completed'
        && !previous.completed.has(key)
        && (previousStatus === 'streaming' || previous.runningConversationIds.has(conversation.id))
      ) {
        completedMessageKeys.push(key)
      }
      statuses.set(key, message.status)
      if (message.status === 'completed') completed.add(key)
    }
  }

  return {
    state: {
      authRevision: snapshot.authRevision,
      statuses,
      completed,
      runningConversationIds: new Set(snapshot.runningConversationIds),
    },
    completedMessageKeys,
  }
}
