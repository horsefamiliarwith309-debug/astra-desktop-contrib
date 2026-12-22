import { beforeEach, describe, expect, it, vi } from 'vitest'

type MockNativeNotification = {
  options: { title: string; body: string }
  listeners: Map<string, () => void>
  show: ReturnType<typeof vi.fn>
  click: () => void
}

type MockTray = {
  title: string
  tooltip: string
  menu: unknown
  destroyed: boolean
}

const state = vi.hoisted(() => ({
  notifications: [] as MockNativeNotification[],
  trays: [] as MockTray[],
  badge: '',
  badgeCount: 0,
}))

vi.mock('electron', () => {
  class MockNotification {
    options: { title: string; body: string }
    listeners = new Map<string, () => void>()
    show = vi.fn()

    constructor(options: { title: string; body: string }) {
      this.options = options
      state.notifications.push(this)
    }

    static isSupported() { return true }

    on(event: string, listener: () => void) {
      this.listeners.set(event, listener)
      return this
    }

    click() { this.listeners.get('click')?.() }
  }

  class Tray {
    title = ''
    tooltip = ''
    menu: unknown = null
    destroyed = false

    constructor() { state.trays.push(this) }
    on() { return this }
    setTitle(value: string) { this.title = value }
    setToolTip(value: string) { this.tooltip = value }
    setContextMenu(value: unknown) { this.menu = value }
    destroy() { this.destroyed = true }
  }

  return {
    app: {
      dock: { setBadge: (value: string) => { state.badge = value } },
      setBadgeCount: (value: number) => { state.badgeCount = value },
    },
    Menu: { buildFromTemplate: (template: unknown) => template },
    Notification: MockNotification,
    Tray,
    nativeImage: { createEmpty: () => ({}) },
  }
})

import { DesktopNotificationCenter } from '../src/main/notification-center'
import { notificationBadgeLabel, normalizeNotificationPreferences } from '../src/shared/notifications'

function input(id: string, conversationId = 'conversation') {
  return {
    id,
    kind: 'completed' as const,
    title: 'Release checks',
    body: '任务已完成，点击查看回答。',
    conversationId,
    messageId: `message-${id}`,
  }
}

function setup() {
  const onNavigate = vi.fn()
  const onMarkAllRead = vi.fn()
  const onChange = vi.fn()
  const center = new DesktopNotificationCenter({
    onNavigate,
    onMarkAllRead,
    onChange,
    onActivate: vi.fn(),
    onToggleDoNotDisturb: vi.fn(),
  })
  center.start()
  return { center, onNavigate, onMarkAllRead, onChange }
}

describe('DesktopNotificationCenter', () => {
  beforeEach(() => {
    state.notifications.length = 0
    state.trays.length = 0
    state.badge = ''
    state.badgeCount = 0
  })

  it('deduplicates events, updates the menu bar and Dock, and navigates on click', async () => {
    const { center, onNavigate } = setup()
    const preferences = { notificationsEnabled: true, notificationDoNotDisturb: false }
    center.notify(input('turn-1'), preferences)
    center.notify(input('turn-1'), preferences)

    expect(state.notifications).toHaveLength(1)
    expect(state.notifications[0].show).toHaveBeenCalledOnce()
    expect(center.snapshot().unreadCount).toBe(1)
    expect(state.trays[0].title).toBe('Astra 1')
    expect(state.badge).toBe('1')

    state.notifications[0].click()
    await vi.waitFor(() => expect(onNavigate).toHaveBeenCalledWith({
      conversationId: 'conversation',
      messageId: 'message-turn-1',
      approvalId: undefined,
    }))
    expect(center.snapshot().unreadCount).toBe(0)
    expect(state.badge).toBe('')
  })

  it('keeps unread badges during do not disturb without showing a native banner', () => {
    const { center } = setup()
    center.notify(input('quiet'), { notificationsEnabled: true, notificationDoNotDisturb: true })

    expect(state.notifications).toHaveLength(0)
    expect(center.snapshot().unreadCount).toBe(1)
    expect(state.badge).toBe('1')
    center.clear()
    expect(state.badge).toBe('')
  })

  it('does not create notifications or badges while smart notifications are disabled', () => {
    const { center } = setup()
    center.notify(input('disabled'), { notificationsEnabled: false, notificationDoNotDisturb: false })

    expect(state.notifications).toHaveLength(0)
    expect(center.snapshot()).toEqual({ unreadCount: 0, items: [] })
    expect(state.badge).toBe('')
  })

  it('clears only the selected conversation and dismisses answered approvals', () => {
    const { center } = setup()
    const preferences = { notificationsEnabled: true, notificationDoNotDisturb: true }
    center.notify(input('one', 'workspace-a'), preferences)
    center.notify(input('two', 'workspace-b'), preferences)
    center.markConversationRead('workspace-a')
    expect(center.snapshot().items.map((item) => item.id)).toEqual(['two'])
    center.dismiss('two')
    expect(center.snapshot().unreadCount).toBe(0)
  })

  it('returns every retained item beyond twenty while preserving the fifty-item cap', () => {
    const { center } = setup()
    const preferences = { notificationsEnabled: true, notificationDoNotDisturb: true }
    for (let index = 0; index < 51; index += 1) center.notify(input(`turn-${index}`, `conversation-${index}`), preferences)

    const snapshot = center.snapshot()
    expect(snapshot.unreadCount).toBe(50)
    expect(snapshot.items).toHaveLength(50)
    expect(snapshot.items[0].id).toBe('turn-50')
    expect(snapshot.items.at(-1)?.id).toBe('turn-1')
  })

  it('routes tray mark-all through the shared owner instead of only clearing native items', () => {
    const { center, onMarkAllRead } = setup()
    center.notify(input('turn-1'), { notificationsEnabled: true, notificationDoNotDisturb: true })
    const menu = state.trays[0].menu as Array<{ label?: string; click?: () => void }>
    menu.find((item) => item.label === '全部标为已读')?.click?.()

    expect(onMarkAllRead).toHaveBeenCalledOnce()
    expect(center.snapshot().unreadCount).toBe(1)
  })
})

describe('notification preferences', () => {
  it('normalizes legacy settings and caps visible badge labels', () => {
    expect(normalizeNotificationPreferences({})).toEqual({ notificationsEnabled: true, notificationDoNotDisturb: false })
    expect(normalizeNotificationPreferences({ notificationsEnabled: false, notificationDoNotDisturb: true })).toEqual({ notificationsEnabled: false, notificationDoNotDisturb: true })
    expect(notificationBadgeLabel(0)).toBe('')
    expect(notificationBadgeLabel(99)).toBe('99')
    expect(notificationBadgeLabel(100)).toBe('99+')
  })
})
