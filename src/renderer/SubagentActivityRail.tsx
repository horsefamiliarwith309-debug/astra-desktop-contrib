import { productText, ui } from '@shared/ui-language'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Avatar, Button, Modal, Select, Tooltip } from 'antd'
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
  if (status === 'paused') return ui("已暂停 · 可继续")
  return ui("已停止")
}

function subagentName(conversation: Conversation): string {
  return conversation.subagent?.name.trim() || conversation.title.trim() || ui("子智能体")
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
  const [comparisonId, setComparisonId] = useState<string | null>(null)
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>())
  const closeRef = useRef<HTMLButtonElement>(null)
  const selected = items.find((item) => item.id === selectedId)
  const comparisonOptions = items.filter((item) => item.id !== selectedId)
  const comparison = comparisonOptions.find((item) => item.id === comparisonId)
  const toneFor = (conversationId: string) => tones.get(conversationId) ?? subagentTone(conversationId)

  useEffect(() => {
    setSelectedId(null)
    setComparisonId(null)
  }, [parentConversationId])
  useEffect(() => {
    if (selectedId && !items.some((item) => item.id === selectedId)) setSelectedId(null)
  }, [items, selectedId])

  if (items.length === 0) return null

  const closeDetails = () => {
    const previousId = selectedId
    setSelectedId(null)
    setComparisonId(null)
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
        const name = subagentName(selected)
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
                {metadata?.resolvedModel && <span className="subagent-detail-model" title={metadata.resolvedModel}>{metadata.resolvedModel}</span>}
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
            {onOpenRetry && (status === 'running' || status === 'paused' || status === 'failed' || status === 'stopped') && (
              <SubagentActions key={selected.id} child={selected} canControl={Boolean(controllableIds?.includes(selected.id))}
                retryTarget={retryTargets?.[selected.id]}
                onAct={(action) => window.astraDesktop.actOnSubagent(parentConversationId, selected.id, action)} onOpen={onOpenRetry} />
            )}
            {comparisonOptions.length > 0 && (
              <div className="subagent-compare-actions">
                <Button onClick={() => setComparisonId(comparisonOptions[0].id)}>{ui("对照结果")}</Button>
              </div>
            )}
            {Boolean(metadata?.handoffs?.length) && (
              <details className="subagent-handoff-details">
                <summary>{ui("交接记录")}</summary>
                <ul>
                  {metadata?.handoffs?.map((item) => (
                    <li key={item.id}>
                      <strong>{item.from} → {item.to || ui("同批智能体")}</strong>
                      <span>{item.received ? ui("接收端已收到")
                        : item.unavailable === 'finished' ? ui("接收端已结束，未确认接收")
                        : item.unavailable === 'rejected' ? ui("投递被拒绝")
                        : item.unavailable === 'unconfirmed' ? ui("无法确认投递")
                        : ui("已入队，未确认接收")}</span>
                      {item.summary && <p>{item.summary}</p>}
                    </li>
                  ))}
                </ul>
              </details>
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
      {selected && (
        <Modal
          title={ui("对照子智能体结果")}
          open={Boolean(comparison)}
          destroyOnHidden
          onCancel={() => setComparisonId(null)}
          width={960}
          footer={<Button className="subagent-compare-close" onClick={() => setComparisonId(null)}>{ui("关闭")}</Button>}
        >
          {comparison && (
            <>
              <label className="subagent-compare-picker">
                <span>{ui("对照对象")}</span>
                <Select
                  aria-label={ui("对照对象")}
                  value={comparison.id}
                  options={comparisonOptions.map((item) => ({ label: subagentName(item), value: item.id }))}
                  onChange={setComparisonId}
                />
              </label>
              <div className="subagent-compare-grid">
                {[selected, comparison].map((item) => {
                  const status = item.subagent?.status
                  return (
                    <section className="subagent-compare-column" aria-label={subagentName(item)} key={item.id}>
                      <div className="subagent-detail-header">
                        <div className="subagent-detail-heading">
                          <strong title={subagentName(item)}>{subagentName(item)}</strong>
                          {status && (
                            <span className={`subagent-step-state subagent-state-${status}`}>
                              <SubagentStatusIcon status={status} />{statusLabel(status)}
                            </span>
                          )}
                        </div>
                      </div>
                      <SubagentActivityMessages
                        subagent={item}
                        onOpenLink={(href) => {
                          setComparisonId(null)
                          onOpenLink(href)
                        }}
                        baseDirectory={baseDirectory}
                        onLinkAction={onLinkAction}
                      />
                    </section>
                  )
                })}
              </div>
            </>
          )}
        </Modal>
      )}
      <nav className="subagent-activity-rail" aria-label={ui("子智能体")} onKeyDown={closeOnEscape}>
        {items.map((item) => {
          const metadata = item.subagent
          const name = subagentName(item)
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
                  setComparisonId(null)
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
