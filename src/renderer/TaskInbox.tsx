import { Badge, Button, Drawer, Empty, Tooltip } from 'antd'
import { BellOutlined, RightOutlined } from '@ant-design/icons'
import type { DesktopNotificationItem, DesktopSnapshot, TaskInboxItem } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

type InboxSnapshot = Pick<DesktopSnapshot, 'taskInbox' | 'notifications'>

function extraNotifications(snapshot: InboxSnapshot): DesktopNotificationItem[] {
  const tasks = snapshot.taskInbox ?? []
  return snapshot.notifications.items.filter((notification) => !tasks.some((task) => {
    if (task.kind !== notification.kind || task.conversationId !== notification.conversationId) return false
    if (task.kind === 'approval') return task.approvalId === notification.approvalId
    return task.messageId === notification.messageId
  }))
}

export function taskInboxBadgeCount(snapshot: InboxSnapshot): number {
  return (snapshot.taskInbox?.length ?? 0) + extraNotifications(snapshot).length
}

export function TaskInboxButton({ snapshot, onClick }: { snapshot: InboxSnapshot; onClick: () => void }) {
  const count = taskInboxBadgeCount(snapshot)
  return (
    <Badge count={count} size="small" className="header-task-inbox-badge">
      <Tooltip title={ui("待我处理")}>
        <Button type="text" icon={<BellOutlined />} aria-label={ui("待我处理")} onClick={onClick} />
      </Tooltip>
    </Badge>
  )
}

export function TaskInbox({ snapshot, onClose, onOpen, onOpenNotification, onClear }: {
  snapshot: InboxSnapshot
  onClose: () => void
  onOpen: (id: string) => void
  onOpenNotification: (id: string) => void
  onClear: () => void
}) {
  const tasks = snapshot.taskInbox ?? []
  const notifications = extraNotifications(snapshot)
  const sections = [
    { kind: 'approval', name: ui("等待审批") },
    { kind: 'failed', name: ui("执行失败") },
    { kind: 'completed', name: ui("已完成未读") },
    { kind: 'collaboration', name: ui("其他通知") },
  ] as const
  return (
    <Drawer open title={ui("待我处理")} onClose={onClose} size={440} className="task-inbox-drawer"
      extra={(snapshot.notifications.unreadCount > 0 || tasks.some((item) => item.kind !== 'approval')) &&
        <Button type="text" onClick={onClear}>{ui("通知全部已读")}</Button>}>
      {!tasks.length && !notifications.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有待处理的任务")} />}
      {sections.map(({ kind, name }) => {
        const matches: (TaskInboxItem | DesktopNotificationItem)[] = [
          ...tasks.filter((item) => item.kind === kind),
          ...notifications.filter((item) => item.kind === kind),
        ].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        if (!matches.length) return null
        return (
          <section className="task-inbox-group" key={kind} data-kind={kind}>
            <h3>{name} <span>{matches.length}</span></h3>
            <ul>
              {matches.map((item) => {
                const task = 'workspaceName' in item
                return (
                  <li key={item.id}>
                    <button type="button" className="task-inbox-item" data-target={item.approvalId ?? item.messageId ?? item.conversationId}
                      onClick={() => task ? onOpen(item.id) : onOpenNotification(item.id)}>
                      <span>
                        <strong>{item.title}</strong>
                        <small>{task ? [item.workspaceName, productText(item.detail)].filter(Boolean).join(' · ') : productText(item.body)}</small>
                      </span>
                      <RightOutlined aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </Drawer>
  )
}
