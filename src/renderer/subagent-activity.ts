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

export function subagentToneAssignments(subagents: Conversation[]): Map<string, number> {
  const assignments = new Map<string, number>()
  const usedTones = new Set<number>()
  for (const subagent of subagents) {
    if (assignments.has(subagent.id)) continue
    const preferredTone = subagentTone(subagent.id)
    let tone = preferredTone
    for (let offset = 0; offset < SUBAGENT_TONE_COUNT; offset += 1) {
      const candidate = (preferredTone + offset) % SUBAGENT_TONE_COUNT
      if (!usedTones.has(candidate)) {
        tone = candidate
        break
      }
    }
    assignments.set(subagent.id, tone)
    usedTones.add(tone)
  }
  return assignments
}
