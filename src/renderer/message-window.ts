export const MESSAGE_PAGE_SIZE = 40

export function messageWindowStart(total: number, visibleCount: number): number {
  return Math.max(0, total - Math.max(MESSAGE_PAGE_SIZE, visibleCount))
}

export function messagePageEnd(total: number, index: number): number | null {
  if (index < 0 || index >= total) return null
  return Math.min(total, (Math.floor(index / MESSAGE_PAGE_SIZE) + 1) * MESSAGE_PAGE_SIZE)
}

export function nextVisibleMessageCount(total: number, visibleCount: number): number {
  return Math.min(total, Math.max(MESSAGE_PAGE_SIZE, visibleCount) + MESSAGE_PAGE_SIZE)
}
