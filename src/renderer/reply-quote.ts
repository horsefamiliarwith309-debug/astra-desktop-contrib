const SOURCE_PATTERN = /^\[Astra quote: ([^\]\s]+)\]$/gm

export function formatReplyQuote(messageId: string, text: string): string {
  const quoted = text.replace(/\r\n?/g, '\n').split('\n').map((line) => '> ' + line).join('\n')
  return '[Astra quote: ' + encodeURIComponent(messageId) + ']\n' + quoted
}

export function replyQuoteSources(text: string): string[] {
  const sources = new Set<string>()
  for (const [, id] of text.matchAll(SOURCE_PATTERN)) {
    try {
      sources.add(decodeURIComponent(id))
    } catch {
      // The source marker is editable along with the rest of the draft.
    }
  }
  return [...sources]
}
