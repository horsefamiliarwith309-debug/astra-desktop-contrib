import type { ChatMessage } from '@shared/types'

export interface MessageNavigationItem {
  id: string
  index: number
  label: string
}

const MAX_LABEL_CHARACTERS = 28

export function buildMessageNavigationItems(messages: ChatMessage[]): MessageNavigationItem[] {
  return messages
    .filter((message) => message.role === 'user')
    .map((message, index) => {
      const characters = Array.from(message.text.replace(/\s+/g, ' ').trim())
      const summary = characters.length > MAX_LABEL_CHARACTERS
        ? `${characters.slice(0, MAX_LABEL_CHARACTERS).join('')}…`
        : characters.join('')
      return { id: message.id, index: index + 1, label: summary }
    })
}

export function activeMessageNavigationItem(
  items: MessageNavigationItem[],
  positions: ReadonlyMap<string, number>,
  readingOffset = 96,
  atLatest = false,
): string | undefined {
  if (atLatest && items.length > 0) return items[items.length - 1].id
  let active = items.find((item) => positions.has(item.id))?.id ?? items[0]?.id
  for (const item of items) {
    const top = positions.get(item.id)
    if (top === undefined || top > readingOffset) break
    active = item.id
  }
  return active
}
