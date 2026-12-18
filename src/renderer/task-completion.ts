import type { DesktopSnapshot } from '@shared/types'

export interface TaskCompletionState {
  authRevision: number
  runningConversationIds: ReadonlySet<string>
}

function initialState(snapshot: DesktopSnapshot): TaskCompletionState {
  return {
    authRevision: snapshot.authRevision,
    runningConversationIds: new Set(snapshot.runningConversationIds),
  }
}

export function observeTaskCompletions(
  previous: TaskCompletionState | null,
  snapshot: DesktopSnapshot,
): { state: TaskCompletionState; completedConversationIds: string[] } {
  if (!previous || previous.authRevision !== snapshot.authRevision) {
    return { state: initialState(snapshot), completedConversationIds: [] }
  }

  const runningConversationIds = new Set(snapshot.runningConversationIds)
  const completedConversationIds = [...previous.runningConversationIds]
    .filter((conversationId) => !runningConversationIds.has(conversationId))
    .filter((conversationId) => snapshot.conversations.some((conversation) => (
      conversation.id === conversationId && conversation.taskInboxResult?.status === 'completed'
    )))
  return {
    state: {
      authRevision: snapshot.authRevision,
      runningConversationIds,
    },
    completedConversationIds,
  }
}
