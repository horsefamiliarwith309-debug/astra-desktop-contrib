import { getUiLanguage, ui } from '@shared/ui-language'
import { useEffect, useMemo, useState } from 'react'
import { App as AntApp, Alert, Button, Drawer, Empty, Progress, Select, Switch, Tooltip } from 'antd'
import { CheckCircleOutlined, ClockCircleOutlined, FileTextOutlined, SaveOutlined } from '@ant-design/icons'
import type { Conversation, ModelInfo, Workspace, WorkspaceConversationContextMode, WorkspaceInstructions } from '@shared/types'

type ContextDrawerProps = {
  open: boolean
  onClose: () => void
  conversation: Conversation | null
  workspace: Workspace | undefined
  model: ModelInfo | undefined
  reasoningEffort: string | undefined
  running: boolean
  compacting: boolean
  onReasoningEffortChange: (value: string | undefined) => void
  onCompact: () => void
}

function formatTokens(value: number | undefined): string {
  if (value === undefined) return '--'
  const count = Number.isFinite(value) ? value : 0
  return new Intl.NumberFormat('zh-CN', {
    notation: count >= 10_000 ? 'compact' : 'standard',
    maximumFractionDigits: count >= 10_000 ? 1 : 0,
  }).format(count)
}

function formatPercent(value: number | undefined): string {
  if (value === undefined) return '--'
  if (!Number.isFinite(value)) return '--'
  return `${value > 0 && value < 10 ? value.toFixed(1) : Math.round(value)}%`
}

function formatDateTime(value: string | undefined): string {
  if (!value) return '--'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '--' : date.toLocaleString(getUiLanguage(), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function ContextDrawer({
  open,
  onClose,
  conversation,
  workspace,
  model,
  reasoningEffort,
  running,
  compacting,
  onReasoningEffortChange,
  onCompact,
}: ContextDrawerProps) {
  const { message } = AntApp.useApp()
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 480 : window.innerWidth))
  useEffect(() => {
    if (typeof window === 'undefined') return
    const update = () => setViewportWidth(window.innerWidth)
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  // Ants Drawer's 378px default fits the app's 390px minimum window width.
  const drawerSize = Math.min(378, Math.max(320, viewportWidth))
  const [instructions, setInstructions] = useState<WorkspaceInstructions | null>(null)
  const [instructionsDraft, setInstructionsDraft] = useState('')
  const [instructionsEnabled, setInstructionsEnabled] = useState(true)
  const [instructionsLoading, setInstructionsLoading] = useState(false)
  const [instructionsSaving, setInstructionsSaving] = useState(false)
  const [instructionsError, setInstructionsError] = useState('')
  const [compactConfirming, setCompactConfirming] = useState(false)
  const [conversationContextMode, setConversationContextMode] = useState<WorkspaceConversationContextMode>(workspace?.conversationContextMode ?? 'off')
  const [contextModeSaving, setContextModeSaving] = useState(false)

  useEffect(() => {
    setConversationContextMode(workspace?.conversationContextMode ?? 'off')
  }, [workspace?.id, workspace?.conversationContextMode])

  useEffect(() => {
    if (!open || !workspace) return
    let cancelled = false
    setInstructionsLoading(true)
    setInstructionsError('')
    void window.astraDesktop.getWorkspaceInstructions(workspace.id).then((value) => {
      if (cancelled) return
      setInstructions(value)
      setInstructionsDraft(value.content)
      setInstructionsEnabled(value.enabled)
    }).catch((cause: unknown) => {
      if (cancelled) return
      setInstructionsError(cause instanceof Error ? cause.message : String(cause))
    }).finally(() => {
      if (!cancelled) setInstructionsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, workspace])

  const context = conversation?.context
  const usedTokens = context?.usedTokens ?? context?.estimatedInputTokens
  const threshold = context?.effectiveInputLimit || (model && model.maxCompletionTokens ? Math.max(0, model.contextWindow - model.maxCompletionTokens) : model?.contextWindow)
  const pressure = context?.tokenPressure !== undefined
    ? (context.tokenPressure >= 0 && context.tokenPressure <= 1 ? context.tokenPressure * 100 : context.tokenPressure)
    : (usedTokens !== undefined && threshold ? (usedTokens / threshold) * 100 : undefined)
  const percent = pressure === undefined ? 0 : Math.min(100, Math.max(0, pressure))
  const compactDisabled = running
    || !conversation
    || conversation.messages.length === 0
    || conversation.resumeUnavailable === true
    || (conversation.source === 'codex' && !conversation.runtimeId)
  const includedFiles = useMemo(() => {
    const files = [...new Set(context?.includedFiles || [])]
    return files.filter((name) => name !== (instructions?.path || '.astra/instructions.md')).map((name) => ({ name, source: ui("请求附件") }))
  }, [context?.includedFiles, instructions?.path])
  const hasWorkspaceInstructions = instructionsEnabled && Boolean(instructions?.exists && instructions.content.trim())
  const instructionChanged = instructions?.content !== instructionsDraft
    || (instructions?.enabled ?? true) !== instructionsEnabled

  const changeConversationContextMode = async (mode: WorkspaceConversationContextMode) => {
    if (!workspace) return
    setContextModeSaving(true)
    try {
      const updated = await window.astraDesktop.updateWorkspace(workspace.id, { conversationContextMode: mode })
      setConversationContextMode(updated.conversationContextMode ?? 'off')
      message.success(ui("其他对话摘要设置已保存，下一次新轮次生效"))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setContextModeSaving(false)
    }
  }

  const saveInstructions = async () => {
    if (!workspace) return
    setInstructionsSaving(true)
    setInstructionsError('')
    try {
      const saved = await window.astraDesktop.saveWorkspaceInstructions(workspace.id, {
        content: instructionsDraft,
        enabled: instructionsEnabled,
      })
      setInstructions(saved)
      setInstructionsDraft(saved.content)
      setInstructionsEnabled(saved.enabled)
      message.success(ui("工作区指令已保存，下一次请求生效"))
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : String(cause)
      setInstructionsError(text)
      message.error(text)
    } finally {
      setInstructionsSaving(false)
    }
  }

  return (
    <Drawer
      title={ui("实时上下文")}
      open={open}
      onClose={onClose}
      size={drawerSize}
      destroyOnHidden
      className="context-drawer"
    >
      <div className="context-drawer-content">
        <section className="context-section">
          <div className="context-section-heading">
            <h3>{ui("当前占用")}</h3>
            <span>{context?.measuredAt ? ui("来自最近模型请求") : ui("等待实测反馈")}</span>
          </div>
          <Progress
            percent={percent}
            showInfo={false}
            status={pressure !== undefined && pressure >= 90 ? 'exception' : undefined}
            aria-label={ui("上下文占用进度")}
          />
          <div className="context-metric-grid">
            <div>
              <span>{ui("占用")}</span>
              <strong>{formatTokens(usedTokens)}</strong>
            </div>
            <div>
              <span>{ui("压缩阈值")}</span>
              <strong>{formatTokens(threshold)}</strong>
            </div>
            <div>
              <span>{ui("压力")}</span>
              <strong>{formatPercent(pressure)}</strong>
            </div>
            <div>
              <span>{ui("模型窗口")}</span>
              <strong>{formatTokens(context?.contextWindow || model?.contextWindow)}</strong>
            </div>
          </div>
          {context?.compactionTier && <div className="context-note"><CheckCircleOutlined />{" " + ui("压缩策略：")}{context.compactionTier}</div>}
          {context?.compressionTriggered && <div className="context-note warning">{ui("当前请求已触发上下文压缩")}</div>}
          {context?.lastCompactedAt && <div className="context-note"><ClockCircleOutlined />{" " + ui("上次手动压缩：")}{formatDateTime(context.lastCompactedAt)}</div>}
          {!context?.measuredAt && <div className="context-note">{ui("首次模型请求后会显示实测占用，不用字符数估算。")}</div>}
        </section>

        <section className="context-section">
          <div className="context-section-heading">
            <h3>{ui("包含内容")}</h3>
            <span>{includedFiles.length + (hasWorkspaceInstructions ? 1 : 0)}{" " + ui("项")}</span>
          </div>
          {hasWorkspaceInstructions && (
            <div className="context-file is-instruction">
              <FileTextOutlined />
              <div>
                <Tooltip title={workspace ? `${workspace.path}/${instructions?.path}` : ''}><strong>{instructions?.path || '.astra/instructions.md'}</strong></Tooltip>
                <span>{ui("工作区指令")}</span>
              </div>
            </div>
          )}
          {includedFiles.map((file) => (
            <div className="context-file" key={file.name}>
              <FileTextOutlined />
              <div>
                <Tooltip title={file.name}><strong>{file.name}</strong></Tooltip>
                <span>{ui("请求附件")}</span>
              </div>
            </div>
          ))}
          {includedFiles.length === 0 && !hasWorkspaceInstructions && <Empty className="context-empty" description={ui("当前请求没有显式文件")} />}
          <div className="context-note">{ui("清单来自桌面端请求附件和启用的工作区指令；工具运行中读取的项目文件不会由当前 App Server 协议回传为独立清单。")}</div>
        </section>

        <section className="context-section">
          <div className="context-section-heading">
            <h3>{ui("其他对话摘要")}</h3>
            <Switch
              checked={conversationContextMode === 'digest'}
              disabled={!workspace || workspace.available === false || contextModeSaving}
              loading={contextModeSaving}
              checkedChildren={ui("摘要")}
              unCheckedChildren={ui("关闭")}
              onChange={(checked) => void changeConversationContextMode(checked ? 'digest' : 'off')}
              aria-label={ui("启用其他对话摘要索引")}
            />
          </div>
          <div className="context-note">{ui("仅包含当前工作区的普通对话，不包含归档、定时或委派对话；下一次新轮次生效。")}</div>
        </section>

        <section className="context-section">
          <div className="context-section-heading">
            <h3>{ui("工作区指令")}</h3>
            <Switch
              checked={instructionsEnabled}
              disabled={instructionsLoading || instructionsSaving || workspace?.available === false}
              loading={instructionsLoading}
              checkedChildren={ui("启用")}
              unCheckedChildren={ui("停用")}
              onChange={setInstructionsEnabled}
              aria-label={ui("启用工作区指令")}
            />
          </div>
          <textarea
            className="context-instructions-input"
            value={instructionsDraft}
            onChange={(event) => setInstructionsDraft(event.target.value)}
            placeholder={ui("写入这个工作区每次任务都应遵守的固定指令")}
            disabled={instructionsLoading || instructionsSaving || workspace?.available === false}
            rows={8}
            aria-label={ui("工作区指令内容")}
          />
          {workspace && <div className="context-note mono">{workspace.path}/{instructions?.path || '.astra/instructions.md'}</div>}
          <div className="context-actions">
            <Button
              icon={<SaveOutlined />}
              loading={instructionsSaving}
              disabled={!workspace || workspace.available === false || instructionsLoading || !instructionChanged}
              onClick={() => void saveInstructions()}
            >{ui("保存指令")}</Button>
          </div>
          {instructionsError && <div className="context-note danger">{instructionsError}</div>}
        </section>

        <section className="context-section">
          <div className="context-section-heading">
            <h3>{ui("推理强度")}</h3>
            <span>{model?.name || ui("未选择模型")}</span>
          </div>
          <Select
            className="context-effort-select"
            value={reasoningEffort}
            allowClear
            options={model?.reasoningEfforts.map((effort) => ({ value: effort, label: effort })) || []}
            disabled={running || !model || model.reasoningEfforts.length === 0}
            placeholder={!model || model.reasoningEfforts.length === 0 ? ui("模型未声明可选强度") : ui("选择强度")}
            onChange={(value) => onReasoningEffortChange(value)}
            aria-label={ui("推理强度")}
          />
          <div className="context-note">{ui("只显示模型目录声明的强度；未声明时保持模型默认，下一次请求生效。")}</div>
        </section>

        <section className="context-section last">
          <div className="context-section-heading">
            <h3>{ui("手动压缩")}</h3>
          </div>
          {compactConfirming ? (
            <Alert
              type="warning"
              showIcon
              title={ui("手动压缩这个会话？")}
              description={ui("Astra 会生成压缩续接，较早细节可能只能通过摘要回溯。")}
              action={(
                <div className="context-actions">
                  <Button size="small" disabled={compacting} onClick={() => setCompactConfirming(false)}>{ui("取消")}</Button>
                  <Button danger size="small" loading={compacting} onClick={() => { setCompactConfirming(false); onCompact() }}>{ui("确认压缩")}</Button>
                </div>
              )}
            />
          ) : (
            <Button danger disabled={compactDisabled} onClick={() => setCompactConfirming(true)}>{ui("手动压缩上下文")}</Button>
          )}
          <div className="context-note">
            {running
              ? ui("任务运行中暂不可压缩。")
              : conversation?.source === 'codex' && !conversation.runtimeId
                ? ui("Codex 导入会话接续一次后可用。")
                : ui("只在 Astra 空闲会话可用；本地消息记录不会被删除。")}
          </div>
        </section>
      </div>
    </Drawer>
  )
}
