import { Badge, Button, Drawer, Empty, Tooltip } from 'antd'
import { InboxOutlined, RightOutlined } from '@ant-design/icons'
import type { TaskInboxItem } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

export function TaskInboxButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <Badge count={count} size="small" className="header-task-inbox-badge">
      <Tooltip title={ui("待我处理")}>
        <Button type="text" icon={<InboxOutlined />} aria-label={ui("待我处理")} onClick={onClick} />
      </Tooltip>
    </Badge>
  )
}

export function TaskInbox({ items, onClose, onOpen }: {
  items: TaskInboxItem[]
  onClose: () => void
  onOpen: (id: string) => void
}) {
  const sections = [
    { kind: 'approval', name: ui("等待审批") },
    { kind: 'failed', name: ui("执行失败") },
    { kind: 'completed', name: ui("已完成未读") },
  ] as const
  return (
    <Drawer open title={ui("待我处理")} onClose={onClose} size={440} className="task-inbox-drawer">
      {items.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有待处理的任务")} />}
      {sections.map(({ kind, name }) => {
        const matches = items.filter((item) => item.kind === kind)
        if (!matches.length) return null
        return (
          <section className="task-inbox-group" key={kind}>
            <h3>{name} <span>{matches.length}</span></h3>
            <ul>
              {matches.map((item) => (
                <li key={item.id}>
                  <button type="button" className="task-inbox-item" onClick={() => onOpen(item.id)}>
                    <span>
                      <strong>{item.title}</strong>
                      <small>{[item.workspaceName, productText(item.detail)].filter(Boolean).join(' · ')}</small>
                    </span>
                    <RightOutlined aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </Drawer>
  )
}
