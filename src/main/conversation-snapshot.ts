import type { ChatMessage, Conversation, RunStep } from '@shared/types'

export function visibleRunSteps(steps: RunStep[] | undefined): RunStep[] | undefined {
  if (!steps?.some((step) => step.kind === 'thinking' && step.detail !== undefined)) return steps
  return steps.map((step) => step.kind === 'thinking' ? { ...step, detail: undefined } : step)
}

function visibleMessage(message: ChatMessage): ChatMessage {
  const steps = visibleRunSteps(message.steps)
  return steps === message.steps ? message : { ...message, steps }
}

export function snapshotConversations(
  conversations: Conversation[],
  activeConversationId: string | null,
  include: (conversation: Conversation) => boolean = () => false,
): Conversation[] {
  return conversations.map((conversation) => {
    const firstMessage = conversation.messages.find((message) => message.role === 'user') || conversation.messages[0]
    let lastUserMessageAt: string | undefined
    let lastUserTimestamp = -Infinity
    for (const message of conversation.messages) {
      if (message.role !== 'user') continue
      const timestamp = Date.parse(message.createdAt)
      if (!(timestamp > lastUserTimestamp)) continue
      lastUserMessageAt = message.createdAt
      lastUserTimestamp = timestamp
    }
    const summary: Conversation = {
      ...conversation,
      messages: conversation.id === activeConversationId || include(conversation) ? conversation.messages.map(visibleMessage) : [],
      checkpoints: conversation.checkpoints?.map((checkpoint) => checkpoint.messageSnapshot
        ? { ...checkpoint, messageSnapshot: visibleMessage(checkpoint.messageSnapshot) } : checkpoint),
      messageCount: conversation.messages.length,
      lastUserMessageAt,
      preview: firstMessage?.text.replace(/\s+/g, ' ').slice(0, 180) || '',
      collaborationNoticeIds: conversation.messages
        .filter((message) => message.role === 'system' && message.status === 'completed' && message.text.startsWith('协作回传'))
        .map((message) => message.id),
    }
    return summary
  })
}
