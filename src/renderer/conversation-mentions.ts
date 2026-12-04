export type ConversationMention = { start: number; end: number; query: string }

export function conversationMentionAt(text: string, start: number, end: number): ConversationMention | null {
  if (start < 0 || start !== end || start > text.length) return null
  const left = text.slice(0, start)
  const match = /(?:^|[\s（【("“：:，,。！？])[@＠]([^@＠\r\n。！？]{0,48})$/u.exec(left)
  if (!match) return null
  const query = match[1].trim()
  // Leave literal URLs and address-like tokens in the draft.
  if (/[/\\]|`|\.[\p{L}\p{N}]+$/u.test(query)) return null
  return { start: start - match[1].length - 1, end, query }
}
