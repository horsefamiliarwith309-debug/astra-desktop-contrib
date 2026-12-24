import type { ChatMessage, Conversation } from '@shared/types'

export const UPDATE_RECOVERY_PROMPT = [
  'Astra Desktop 在应用更新前暂停了这次任务。请根据当前会话、已有回复和工具结果继续完成原任务。',
  '不要重复已经完成的工具操作或副作用；如果无法安全确定下一步，请说明原因并停止，等待用户确认。',
].join('\n')

export interface UpdateRecoveryTurn {
  conversationId: string
  turnId: string
  userMessageId: string
  collaborationTaskId?: string
  scheduledRunId?: string
  terminalOutcome?: 'completed' | 'failed' | 'interrupted'
}

/** Reuse the admitted user message as a durable resume point instead of adding a duplicate request. */
export function queueUpdateRecovery(
  conversation: Conversation,
  turn: UpdateRecoveryTurn,
  moiGeneration?: string,
): boolean {
  if (turn.terminalOutcome !== 'interrupted' || turn.collaborationTaskId || turn.scheduledRunId
    || conversation.archivedAt || conversation.resumeUnavailable || conversation.snapshotReadError) return false
  const messageIndex = conversation.messages.findIndex((item) => item.id === turn.userMessageId)
  const message = conversation.messages[messageIndex]
  if (!message || message.role !== 'user' || message.status !== 'completed'
    || message.interjection || message.guidance || message.collaborationTaskId
    || message.continuationOfTaskId || message.replaceActiveTask
    || conversation.messages.slice(messageIndex + 1).some((item) => item.role === 'assistant' && item.status === 'completed')) return false
  message.status = 'queued'
  message.updateRecoveryTurnId = turn.turnId
  message.moiGeneration = moiGeneration
  return true
}

export function isQueuedUpdateRecovery(message: ChatMessage): boolean {
  return message.role === 'user' && message.status === 'queued' && Boolean(message.updateRecoveryTurnId)
}

export function updateRecoveryConversationIds(conversations: readonly Conversation[]): string[] {
  return conversations.filter((conversation) => conversation.messages.some(isQueuedUpdateRecovery))
    .map((conversation) => conversation.id)
}
