import { getUiLanguage, productText, ui } from '@shared/ui-language'
import { Badge, Button, Dropdown, Switch, Tooltip, type MenuProps } from 'antd'
import { BellOutlined, CheckOutlined, InboxOutlined } from '@ant-design/icons'
import type { DesktopSnapshot } from '@shared/types'

type NotificationSettings = Pick<DesktopSnapshot['settings'], 'notificationsEnabled' | 'notificationDoNotDisturb'>

export function NotificationButton({
  snapshot,
  onOpen,
  onClear,
  onOpenInbox,
}: {
  snapshot: DesktopSnapshot
  onOpen: (id: string) => void
  onClear: () => void
  onOpenInbox: () => void
}) {
  const notifications = snapshot.notifications
  const taskCount = snapshot.taskInbox?.length ?? 0
  const notificationItems: MenuProps['items'] = notifications.items.length > 0 ? [
    ...notifications.items.map((item) => ({
      key: item.id,
      label: (
        <span className="notification-menu-item">
          <strong>{item.title}</strong>
          <span>{productText(item.body)}</span>
          <small>{new Date(item.createdAt).toLocaleTimeString(getUiLanguage(), { hour: '2-digit', minute: '2-digit' })}</small>
        </span>
      ),
    })),
    { type: 'divider' },
    { key: 'clear-all', label: ui("全部标为已读"), icon: <CheckOutlined /> },
  ] : [{ key: 'empty', label: ui("没有未读通知"), disabled: true }]
  const items: MenuProps['items'] = [
    { key: 'task-inbox', label: <span className="notification-inbox-entry">{ui("待我处理")} <Badge count={taskCount} size="small" /></span>, icon: <InboxOutlined /> },
    { type: 'divider' },
    ...notificationItems,
  ]
  return (
    <Dropdown
      trigger={['click']}
      placement="bottomRight"
      classNames={{ root: 'notification-menu-overlay' }}
      menu={{
        items,
        onClick: ({ key }) => {
          if (key === 'task-inbox') onOpenInbox()
          else if (key === 'clear-all') onClear()
          else if (key !== 'empty') onOpen(key)
        },
      }}
    >
      <Badge count={notifications.unreadCount} overflowCount={99} size="small" className="header-notification-badge">
        <Tooltip title={ui("通知")}>
          <Button type="text" icon={<BellOutlined />} aria-label={ui`通知${notifications.unreadCount ? ui`，${notifications.unreadCount} 条未读` : ''}`} />
        </Tooltip>
      </Badge>
    </Dropdown>
  )
}

export function NotificationSettings({
  value,
  onChange,
}: {
  value: NotificationSettings
  onChange: (patch: NotificationSettings) => void
}) {
  return (
    <div className="notification-settings">
      <div>
        <span>{ui("智能通知")}</span>
        <Switch
          aria-label={ui("智能通知")}
          checked={value.notificationsEnabled !== false}
          onChange={(notificationsEnabled) => onChange({ notificationsEnabled })}
        />
      </div>
      <div>
        <span>{ui("免打扰")}</span>
        <Switch
          aria-label={ui("免打扰")}
          checked={value.notificationDoNotDisturb === true}
          onChange={(notificationDoNotDisturb) => onChange({ notificationDoNotDisturb })}
        />
      </div>
    </div>
  )
}
