import type { CodexDetection, CodexResourceKey } from '@shared/types'

export type CodexImportGroup = 'workspaces' | 'conversations' | CodexResourceKey
export type CodexImportChosen = Partial<Record<CodexImportGroup, string[]>>

export function codexWorkspaceConversations(detection: CodexDetection, workspacePath: string) {
  return (detection.conversationItems || []).filter((item) => item.workspacePath === workspacePath)
}

export function setCodexWorkspaceSelected(
  chosen: CodexImportChosen,
  detection: CodexDetection,
  workspacePath: string,
  checked: boolean,
): CodexImportChosen {
  const workspaces = new Set(chosen.workspaces || [])
  const conversations = new Set(chosen.conversations || [])
  const relatedConversationIds = codexWorkspaceConversations(detection, workspacePath).map((item) => item.id)
  if (checked) workspaces.add(workspacePath)
  else workspaces.delete(workspacePath)
  for (const id of relatedConversationIds) {
    if (checked) conversations.add(id)
    else conversations.delete(id)
  }
  return { ...chosen, workspaces: [...workspaces], conversations: [...conversations] }
}
