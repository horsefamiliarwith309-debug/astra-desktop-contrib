import type { Conversation, ConversationArtifactResult, Workspace } from '@shared/types'

function normalizeName(text: string): string {
  return text.normalize('NFKC').trim().toLowerCase()
}

export function findConversationArtifacts(conversations: Conversation[], workspaces: Workspace[], query: string): ConversationArtifactResult[] {
  const search = normalizeName(query)
  if (!search) return []
  const words = search.split(/\s+/)
  const names = new Map(workspaces.map(({ id, name }) => [id, name]))
  const results: Array<{ result: ConversationArtifactResult; rank: number }> = []
  for (const conversation of conversations) {
    const workspaceName = names.get(conversation.workspaceId)
    if (workspaceName === undefined || conversation.snapshotReadError) continue
    for (const message of conversation.messages) {
      if (message.role !== 'assistant') continue
      const seen = new Set<string>()
      for (const file of message.attachments ?? []) {
        if (seen.has(file.id)) continue
        seen.add(file.id)
        const name = normalizeName(file.name)
        if (!words.every((word) => name.includes(word))) continue
        results.push({
          result: {
            conversationId: conversation.id,
            messageId: message.id,
            attachmentId: file.id,
            conversationTitle: conversation.title,
            workspaceName,
            name: file.name,
            createdAt: message.createdAt,
          },
          rank: name === search ? 0 : name.startsWith(search) ? 1 : 2,
        })
      }
    }
  }
  return results.sort((a, b) => a.rank - b.rank || b.result.createdAt.localeCompare(a.result.createdAt))
    .slice(0, 12).map(({ result }) => result)
}
