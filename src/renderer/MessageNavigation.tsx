import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type RefObject } from 'react'
import { Tooltip } from 'antd'
import { ui } from '@shared/ui-language'
import type { ChatMessage } from '@shared/types'
import { activeMessageNavigationItem, buildMessageNavigationItems } from './message-navigation'

const NAVIGATION_SCROLL_OFFSET = 24

export const MessageNavigation = memo(function MessageNavigation({
  conversationId,
  messages,
  scrollRef,
  onNavigate,
  onRequireMessage,
}: {
  conversationId: string
  messages: ChatMessage[]
  scrollRef: RefObject<HTMLDivElement | null>
  onNavigate: () => void
  onRequireMessage: (messageId: string) => void
}) {
  const items = useMemo(() => buildMessageNavigationItems(messages), [messages])
  const [activeId, setActiveId] = useState<string>()
  const frameRef = useRef<number | undefined>(undefined)

  const updateActive = useCallback(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const scrollTop = scroll.getBoundingClientRect().top
    const positions = new Map<string, number>()
    for (const item of items) {
      const target = document.getElementById(`message-${item.id}`)
      if (target) positions.set(item.id, target.getBoundingClientRect().top - scrollTop)
    }
    const atLatest = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 72
    setActiveId(activeMessageNavigationItem(items, positions, 96, atLatest))
  }, [items, scrollRef])

  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || items.length === 0) return
    const scheduleUpdate = () => {
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
      frameRef.current = requestAnimationFrame(updateActive)
    }
    setActiveId(items[0]?.id)
    scheduleUpdate()
    scroll.addEventListener('scroll', scheduleUpdate, { passive: true })
    const observer = new ResizeObserver(scheduleUpdate)
    observer.observe(scroll)
    const list = scroll.querySelector('.message-list')
    if (list) observer.observe(list)
    return () => {
      scroll.removeEventListener('scroll', scheduleUpdate)
      observer.disconnect()
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
      frameRef.current = undefined
    }
  }, [conversationId, items, scrollRef, updateActive])

  if (items.length === 0) return null

  const navigate = (event: MouseEvent<HTMLAnchorElement>, messageId: string) => {
    event.preventDefault()
    const scroll = scrollRef.current
    if (!scroll) return
    onNavigate()
    setActiveId(messageId)
    const target = document.getElementById(`message-${messageId}`)
    if (!target) {
      onRequireMessage(messageId)
      return
    }
    const top = scroll.scrollTop + target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - NAVIGATION_SCROLL_OFFSET
    scroll.scrollTo({ top: Math.max(0, top), behavior: document.visibilityState === 'visible' ? 'smooth' : 'auto' })
  }

  return (
    <nav className="message-navigation" aria-label={ui("消息导航")}>
      <div className="message-navigation-items">
        {items.map((item) => {
          const label = item.label || ui("无文字消息")
          return (
            <Tooltip key={item.id} title={label} placement="right" trigger={['hover', 'focus']}>
              <a
                href={`#message-${item.id}`}
                className={`message-navigation-item ${activeId === item.id ? 'is-active' : ''}`}
                aria-label={`${ui("跳转到消息")} ${item.index}: ${label}`}
                aria-current={activeId === item.id ? 'location' : undefined}
                onClick={(event) => navigate(event, item.id)}
              >
                <span className="message-navigation-marker" aria-hidden="true" />
              </a>
            </Tooltip>
          )
        })}
      </div>
    </nav>
  )
})
