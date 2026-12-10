import type { Conversation } from '@shared/types'

export const SUBAGENT_TONE_COUNT = 8

export function directSubagents(subagents: Conversation[], parentConversationId: string): Conversation[] {
  return subagents
    .filter((conversation) => conversation.parentId === parentConversationId)
    .sort((left, right) => {
      if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1
      if (left.id === right.id) return 0
      return left.id < right.id ? -1 : 1
    })
}

export function subagentTone(conversationId: string): number {
  let hash = 0
  for (let index = 0; index < conversationId.length; index += 1) {
    hash = (Math.imul(hash, 31) + conversationId.charCodeAt(index)) >>> 0
  }
  return hash % SUBAGENT_TONE_COUNT
}
