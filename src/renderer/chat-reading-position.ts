export type ChatReadingPosition = {
  messageId: string
  offset: number
  messageCount: number
}

export function captureChatReadingPosition(scroll: HTMLElement, messageCount: number): ChatReadingPosition | undefined {
  const viewport = scroll.getBoundingClientRect()
  const messages = scroll.querySelectorAll<HTMLElement>('.message-list > [data-message-id]')
  // The rendered message window is ordered from top to bottom.
  let first = 0
  let end = messages.length
  while (first < end) {
    const middle = Math.floor((first + end) / 2)
    if (messages[middle].getBoundingClientRect().bottom <= viewport.top) first = middle + 1
    else end = middle
  }
  const message = messages[first]
  const messageId = message?.dataset.messageId
  if (!messageId) return
  const { top } = message.getBoundingClientRect()
  if (top >= viewport.bottom) return
  return { messageId, offset: top - viewport.top, messageCount }
}
