import type { Conversation } from '@shared/types'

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
      messages: conversation.id === activeConversationId || include(conversation) ? conversation.messages : [],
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
