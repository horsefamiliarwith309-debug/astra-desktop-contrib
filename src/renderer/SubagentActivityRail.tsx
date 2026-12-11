import { productText, ui } from '@shared/ui-language'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Avatar, Button, Tooltip } from 'antd'
import { CloseOutlined, RobotOutlined } from '@ant-design/icons'
import type { Conversation, SubagentStatus } from '@shared/types'
import { SubagentActions } from './SubagentActions'
import { SubagentActivityMessages, SubagentStatusIcon } from './ChatContent'
import { directSubagents, subagentTone, subagentToneAssignments } from './subagent-activity'
import type { LinkAction, LinkActionContext } from './links'

function statusLabel(status: SubagentStatus): string {
  if (status === 'running') return ui("运行中")
  if (status === 'completed') return ui("已完成")
  if (status === 'failed') return ui("失败")
  return ui("已停止")
}

export function SubagentActivityRail({
  parentConversationId,
  subagents,
  onOpenLink,
  onReferenceResult,
  controllableIds,
  retryTargets,
  onOpenRetry,
  baseDirectory,
  onLinkAction,
}: {
  parentConversationId: string
  subagents: Conversation[]
  onOpenLink: (href: string) => void
  onReferenceResult?: (text: string) => void
  controllableIds?: string[]
  retryTargets?: Record<string, string>
  onOpenRetry?: (conversationId: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
}) {
  const items = useMemo(() => directSubagents(subagents, parentConversationId), [subagents, parentConversationId])
  const tones = useMemo(() => subagentToneAssignments(items), [items])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>())
  const closeRef = useRef<HTMLButtonElement>(null)
  const selected = items.find((item) => item.id === selectedId)
  const toneFor = (conversationId: string) => tones.get(conversationId) ?? subagentTone(conversationId)

  useEffect(() => setSelectedId(null), [parentConversationId])
  useEffect(() => {
    if (selectedId && !items.some((item) => item.id === selectedId)) setSelectedId(null)
  }, [items, selectedId])

  if (items.length === 0) return null

  const closeDetails = () => {
    const previousId = selectedId
    setSelectedId(null)
    if (previousId) window.requestAnimationFrame(() => buttonRefs.current.get(previousId)?.focus())
  }
  const closeOnEscape = (event: KeyboardEvent) => {
    if (!selected || event.key !== 'Escape') return
    event.stopPropagation()
    closeDetails()
  }

  return (
    <>
      {selected && (() => {
        const metadata = selected.subagent
        const name = metadata?.name.trim() || selected.title.trim() || ui("子智能体")
        const status = metadata?.status
        const result = metadata?.result?.trim()
          || [...selected.messages].reverse().find((item) => item.role === 'assistant' && item.status !== 'streaming' && item.text.trim())?.text.trim()
        return (
          <aside
            className={`subagent-detail-panel subagent-tone-${toneFor(selected.id)}`}
            aria-label={name}
            onKeyDown={closeOnEscape}
          >
            <div className="subagent-detail-header">
              <Avatar className="subagent-rail-avatar" size={32} icon={<RobotOutlined />} aria-hidden="true" />
              <div className="subagent-detail-heading">
                <strong title={name}>{name}</strong>
                <span className={status ? `subagent-step-state subagent-state-${status}` : 'subagent-step-state'}>
                  {status ? <SubagentStatusIcon status={status} /> : null}
                  {status ? statusLabel(status) : ui("暂无可显示的工作记录")}
                </span>
              </div>
              <Tooltip title={ui("收起")}>
                <Button
                  ref={closeRef}
                  type="text"
                  size="small"
                  icon={<CloseOutlined />}
                  aria-label={ui`${ui("收起")}子智能体：${name}`}
                  onClick={closeDetails}
                />
              </Tooltip>
            </div>
            {metadata?.description && <div className="subagent-detail-description">{productText(metadata.description)}</div>}
            {status === 'completed' && result && onReferenceResult && (
              <div className="subagent-result-actions">
                <Button onClick={() => {
                  const excerpt = result.length > 8000 ? `${result.slice(0, 8000)}\n${ui("[内容较长，已截断]")}` : result
                  onReferenceResult(ui`[子智能体结果 · ${name}]\n${excerpt}`)
                  setSelectedId(null)
                }}>{ui("引用结果到主会话")}</Button>
              </div>
            )}
            {onOpenRetry && (status === 'running' || status === 'failed' || status === 'stopped') && (
              <SubagentActions key={selected.id} child={selected} canControl={Boolean(controllableIds?.includes(selected.id))}
                retryTarget={retryTargets?.[selected.id]}
                onAct={(action) => window.astraDesktop.actOnSubagent(parentConversationId, selected.id, action)} onOpen={onOpenRetry} />
            )}
            <div className="subagent-inline-content subagent-detail-content" id={`subagent-rail-content-${selected.id}`}>
              <SubagentActivityMessages
                subagent={selected}
                onOpenLink={onOpenLink}
                baseDirectory={baseDirectory}
                onLinkAction={onLinkAction}
              />
            </div>
          </aside>
        )
      })()}
      <nav className="subagent-activity-rail" aria-label={ui("子智能体")} onKeyDown={closeOnEscape}>
        {items.map((item) => {
          const metadata = item.subagent
          const name = metadata?.name.trim() || item.title.trim() || ui("子智能体")
          const status = metadata?.status
          const expanded = selectedId === item.id
          return (
            <Tooltip key={item.id} placement="left" trigger={['hover', 'focus']} title={`${name} · ${status ? statusLabel(status) : ui("暂无可显示的工作记录")}`}>
              <button
                ref={(element) => {
                  if (element) buttonRefs.current.set(item.id, element)
                  else buttonRefs.current.delete(item.id)
                }}
                id={`subagent-rail-button-${item.id}`}
                className={`subagent-rail-button subagent-tone-${toneFor(item.id)}${expanded ? ' is-active' : ''}`}
                type="button"
                aria-label={`${ui`${expanded ? ui("收起") : ui("展开")}子智能体：${name}`}${status ? ` · ${statusLabel(status)}` : ''}`}
                aria-expanded={expanded}
                aria-controls={expanded ? `subagent-rail-content-${item.id}` : undefined}
                onClick={(event) => {
                  setSelectedId(expanded ? null : item.id)
                  if (!expanded && event.detail === 0) window.requestAnimationFrame(() => closeRef.current?.focus())
                }}
              >
                <Avatar className="subagent-rail-avatar" size={32} icon={<RobotOutlined />} aria-hidden="true" />
                {status && (
                  <span className={`subagent-rail-status subagent-state-${status}`} aria-hidden="true">
                    <SubagentStatusIcon status={status} />
                  </span>
                )}
              </button>
            </Tooltip>
          )
        })}
      </nav>
    </>
  )
}
