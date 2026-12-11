export interface PendingConversationSelection {
  id: string
  request: number
  completed: boolean
}

export function beginPendingConversationSelection(id: string, request: number): PendingConversationSelection {
  return { id, request, completed: false }
}

export function completePendingConversationSelection(
  current: PendingConversationSelection | null,
  request: number,
): PendingConversationSelection | null {
  return current?.request === request ? { ...current, completed: true } : current
}

export function failPendingConversationSelection(
  current: PendingConversationSelection | null,
  request: number,
): PendingConversationSelection | null {
  return current?.request === request ? null : current
}

export function clearAcknowledgedConversationSelection(
  current: PendingConversationSelection | null,
  activeConversationId: string | null,
): PendingConversationSelection | null {
  return current?.completed && current.id === activeConversationId ? null : current
}
