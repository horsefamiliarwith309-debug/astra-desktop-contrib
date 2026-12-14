import { ui } from '@shared/ui-language'
import { Switch } from 'antd'
import type { DesktopSnapshot } from '@shared/types'

type NotificationSettings = Pick<DesktopSnapshot['settings'], 'notificationsEnabled' | 'notificationDoNotDisturb'>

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
