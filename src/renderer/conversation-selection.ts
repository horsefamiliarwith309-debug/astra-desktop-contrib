export interface PendingConversationSelection {
  id: string
  request: number
  acknowledgedRevision?: number
}

export function beginPendingConversationSelection(id: string, request: number): PendingConversationSelection {
  return { id, request }
}

export function completePendingConversationSelection(
  current: PendingConversationSelection | null,
  request: number,
  revision: number,
): PendingConversationSelection | null {
  return current?.request === request ? { ...current, acknowledgedRevision: revision } : current
}

export function failPendingConversationSelection(
  current: PendingConversationSelection | null,
  request: number,
): PendingConversationSelection | null {
  return current?.request === request ? null : current
}

export function clearAcknowledgedConversationSelection(
  current: PendingConversationSelection | null,
  snapshotRevision: number,
): PendingConversationSelection | null {
  // A newer navigation may already have superseded the requested conversation.
  return current?.acknowledgedRevision !== undefined && snapshotRevision >= current.acknowledgedRevision
    ? null : current
}
