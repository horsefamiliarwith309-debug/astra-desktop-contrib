import { useState } from 'react'
import { Alert, Button, Card, Descriptions, Modal } from 'antd'
import { BranchesOutlined, HistoryOutlined } from '@ant-design/icons'
import { getUiLanguage, ui } from '@shared/ui-language'
import type { Conversation, SideTaskContextSummary } from '@shared/types'

function formatDateTime(value: string | undefined): string {
  if (!value) return '--'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '--' : date.toLocaleString(getUiLanguage(), {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

function truncationText(context: SideTaskContextSummary): string {
  if (context.eligibleMessageCount === 0) return ui("父会话没有可注入的有效消息。")
  const details: string[] = []
  if (context.omittedMessageCount > 0) details.push(ui`已省略较早的 ${context.omittedMessageCount} 条有效消息`)
  if (context.firstMessagePartial) details.push(ui`最早继承的第 ${context.firstIncludedMessageIndex} 条会话消息仅保留末尾内容`)
  return details.length > 0 ? `${details.join('；')}。` : ui("完整继承，未发生截断。")
}

function rangeText(context: SideTaskContextSummary): string {
  const first = context.firstIncludedMessageIndex
  const last = context.lastIncludedMessageIndex
  if (first === undefined || last === undefined) return ui("无有效上下文消息")
  return first === last ? ui`第 ${first} 条会话消息` : ui`第 ${first}–${last} 条会话消息`
}

function timeRangeText(context: SideTaskContextSummary): string {
  if (!context.firstIncludedAt || !context.lastIncludedAt) return '--'
  const first = formatDateTime(context.firstIncludedAt)
  const last = formatDateTime(context.lastIncludedAt)
  return first === last ? first : `${first} – ${last}`
}

export function SideTaskContextCard({ conversation }: { conversation: Conversation }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const context = conversation.sideTaskContext
  if (!conversation.sideTask || conversation.subagent || conversation.branchSeed) return null

  if (!context) {
    return (
      <Card size="small" className="side-task-context-card" data-testid="side-task-context-card">
        <div className="side-task-context-summary">
          <BranchesOutlined className="side-task-context-icon" />
          <div className="side-task-context-copy">
            <strong>{ui("父会话上下文继承详情未记录")}</strong>
            <span>{ui("该会话由旧版本创建，未保存可展示的继承范围与截断信息。")}</span>
          </div>
        </div>
      </Card>
    )
  }

  const empty = context.eligibleMessageCount === 0
  const truncated = context.omittedMessageCount > 0 || context.firstMessagePartial
  const title = empty ? ui("父会话暂无可继承的上下文") : ui("已继承父会话上下文")
  const description = empty
    ? ui("创建时没有可注入的历史消息，可在详情中核对。")
    : truncated
      ? ui("较早历史存在截断，可查看实际继承范围与详情。")
      : ui("已完整继承父会话的有效消息，未发生截断。")
  const numberFormat = new Intl.NumberFormat(getUiLanguage())

  return (
    <>
      <Card size="small" className="side-task-context-card" data-testid="side-task-context-card" aria-label={title}>
        <div className="side-task-context-summary">
          <BranchesOutlined className="side-task-context-icon" />
          <div className="side-task-context-copy">
            <strong>{title}</strong>
            <span>{description}</span>
          </div>
          <Button
            type="text"
            size="small"
            className="side-task-context-details-button"
            icon={<HistoryOutlined />}
            onClick={() => setDetailsOpen(true)}
            data-testid="side-task-context-details"
          >
            {ui("查看继承详情")}
          </Button>
        </div>
      </Card>
      <Modal
        title={ui("父会话上下文继承详情")}
        open={detailsOpen}
        onCancel={() => setDetailsOpen(false)}
        footer={<Button type="primary" onClick={() => setDetailsOpen(false)}>{ui("关闭")}</Button>}
        width={560}
        destroyOnHidden
      >
        <div data-testid="side-task-context-details-content">
          <Alert
            className="side-task-context-status"
            type={empty || truncated ? 'warning' : 'success'}
            showIcon
            title={truncationText(context)}
          />
          <Descriptions
            className="side-task-context-description"
            column={1}
            size="small"
            bordered
            items={[
              { key: 'parent', label: ui("来源会话"), children: context.parentTitle },
              { key: 'range', label: ui("继承范围"), children: rangeText(context) },
              {
                key: 'count',
                label: ui("消息数量"),
                children: empty
                  ? ui("0 条有效消息")
                  : ui`${context.includedMessageCount} / ${context.eligibleMessageCount} 条有效消息（父会话共 ${context.parentMessageCount} 条记录）`,
              },
              { key: 'time', label: ui("消息时间范围"), children: timeRangeText(context) },
              {
                key: 'characters',
                label: ui("字符用量"),
                children: ui`${numberFormat.format(context.characterCount)} / ${numberFormat.format(context.characterLimit)} 字符`,
              },
              { key: 'updated', label: ui("父会话更新时间"), children: formatDateTime(context.parentUpdatedAt) },
            ]}
          />
        </div>
      </Modal>
    </>
  )
}
