import { productText, ui } from '@shared/ui-language'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { App as AntApp, Button, Tag, Tooltip } from 'antd'
import {
  BranchesOutlined,
  BulbOutlined,
  CheckCircleFilled,
  CheckOutlined,
  StarOutlined,
  StarFilled,
  CloseCircleFilled,
  CodeOutlined,
  CopyOutlined,
  DownloadOutlined,
  DownOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  HistoryOutlined,
  LoadingOutlined,
  MessageOutlined,
  RedoOutlined,
  RightOutlined,
  RobotOutlined,
  SearchOutlined,
  StopOutlined,
  ToolOutlined,
} from '@ant-design/icons'
import { AstraMark } from './AstraMark'
import { ChangeSummaryCard } from './ChangeSummaryCard'
import { MarkdownContent } from './MarkdownContent'
import { ReplyQuote } from './ReplyQuote'
import { replyQuoteSources } from './reply-quote'
import type { ChatMessage, Conversation, RunStep, SubagentStatus } from '@shared/types'
import { formatFileSize } from '@shared/files'
import type { LinkAction, LinkActionContext } from './links'
import { groupConsecutiveToolSteps } from './run-step-groups'
import { guidanceStatusLabel } from './interjection-feedback'
import { directSubagents, subagentTone, subagentToneAssignments } from './subagent-activity'

export function MessageReferences({
  references,
  workspaceDigestSources,
}: {
  references: ChatMessage['conversationReferences']
  workspaceDigestSources?: ChatMessage['workspaceDigestSources']
}) {
  return (
    <>
      {Boolean(references?.length) && (
        <div className="message-reference-tags" aria-label={ui("消息引用的对话")}>
          {references!.map((reference) => (
            <span key={reference.conversationId} title={reference.title} className="reference-chip">
              <HistoryOutlined />{reference.title}
            </span>
          ))}
        </div>
      )}
      {Boolean(workspaceDigestSources?.length) && (
        <div className="message-reference-tags" aria-label={ui("本轮工作区摘要来源")}>
          {workspaceDigestSources!.map((source) => (
            <span key={source.conversationId} title={`${source.title} · ${source.sourceUpdatedAt}`} className="reference-chip workspace-digest-chip">
              <HistoryOutlined />{source.title}
            </span>
          ))}
        </div>
      )}
    </>
  )
}

function ToolRow({ name, description, status, durationMs }: ChatMessage['tools'][number]) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className={`tool-row tool-${status}`}>
      <button className="tool-summary" type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <span className="tool-chevron">{expanded ? <DownOutlined /> : <RightOutlined />}</span>
        <span className="tool-indicator" />
        <span className="tool-name">{name}</span>
        <span className="tool-description">{description || status}</span>
        <span className="tool-state">{status === 'running' ? ui("运行中") : status === 'completed' ? ui("已完成") : ui("失败")}</span>
        {durationMs !== undefined && <span className="tool-duration">{durationMs} ms</span>}
      </button>
      {expanded && (
        <div className="tool-detail">
          <div>{ui("工具：")}{name}</div>
          <div>{ui("状态：")}{status}</div>
          {description && <div>{ui("说明：")}{description}</div>}
        </div>
      )}
    </div>
  )
}

function ToolList({ tools, streaming }: { tools: ChatMessage['tools']; streaming: boolean }) {
  const [expanded, setExpanded] = useState(streaming)
  const wasStreaming = useRef(streaming)
  useEffect(() => {
    if (wasStreaming.current === streaming) return
    wasStreaming.current = streaming
    setExpanded(streaming)
  }, [streaming])
  if (tools.length === 1) return <div className="tool-list">{tools.map((tool) => <ToolRow key={tool.id} {...tool} />)}</div>
  const running = tools.filter((tool) => tool.status === 'running').length
  const failed = tools.filter((tool) => tool.status === 'failed').length
  return (
    <div className="tool-list tool-group">
      <button className="tool-group-header" type="button" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded}>
        {expanded ? <DownOutlined /> : <RightOutlined />}
        {running > 0 ? <LoadingOutlined spin /> : failed > 0 ? <CloseCircleFilled className="run-steps-failed" /> : <CheckCircleFilled className="run-steps-done" />}
        <strong>{tools.length}{" " + ui("次连续工具调用")}</strong>
        <span>{tools.length - running - failed}/{tools.length}</span>
      </button>
      {expanded && <div className="tool-group-body">{tools.map((tool) => <ToolRow key={tool.id} {...tool} />)}</div>}
    </div>
  )
}

function formatDuration(durationMs: number): string {
  const seconds = Math.max(0, Math.floor(durationMs / 1000))
  if (seconds < 60) return ui`${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? ui`${minutes} 分 ${seconds % 60} 秒` : ui`${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
}

function StepIcon({ step }: { step: RunStep }) {
  if (step.status === 'running') return <LoadingOutlined className="run-step-status running" spin />
  if (step.status === 'failed') return <CloseCircleFilled className="run-step-status failed" />
  const icons = {
    thinking: <BulbOutlined />,
    read: <FileTextOutlined />,
    search: <SearchOutlined />,
    command: <CodeOutlined />,
    edit: <EditOutlined />,
    web: <GlobalOutlined />,
    tool: <ToolOutlined />,
    message: <MessageOutlined />,
    subagent: <RobotOutlined />,
  }
  return <span className="run-step-kind">{icons[step.kind]}</span>
}

export function SubagentActivityMessages({
  subagent,
  onOpenLink,
  baseDirectory,
  onLinkAction,
}: {
  subagent: Conversation
  onOpenLink: (href: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const followLatestRef = useRef(true)
  const metadata = subagent.subagent

  useEffect(() => {
    followLatestRef.current = true
    const element = scrollRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [subagent.id])

  useEffect(() => {
    const element = scrollRef.current
    if (element && followLatestRef.current) element.scrollTop = element.scrollHeight
  }, [subagent.messages.length, subagent.updatedAt, metadata?.status])

  return (
    <div
      className="subagent-inline-scroll"
      ref={scrollRef}
      onScroll={() => {
        const element = scrollRef.current
        if (element) followLatestRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 48
      }}
    >
      {metadata?.error && <div className="subagent-inline-error" role="alert">{metadata.error}</div>}
      {subagent.messages.length > 0 ? subagent.messages.map((message) => (
        <div className={`subagent-inline-message subagent-inline-${message.role}`} key={message.id}>
          {message.role === 'user' ? (
            <div className="subagent-inline-task">{message.text}</div>
          ) : (
            <>
              {message.steps?.map((step) => (
                <div className="subagent-work-step" key={step.id}>
                  <StepIcon step={step} />
                  <div className="subagent-work-copy">
                    <strong>{productText(step.title)}</strong>
                    {step.detail && <span title={step.detail}>{step.detail}</span>}
                  </div>
                </div>
              ))}
              {!message.steps?.length && message.tools.map((tool) => (
                <div className="subagent-work-step" key={tool.id}>
                  <ToolOutlined className="run-step-kind" />
                  <div className="subagent-work-copy">
                    <strong>{tool.name}</strong>
                    {tool.description && <span title={tool.description}>{tool.description}</span>}
                  </div>
                </div>
              ))}
              {message.text && (
                <MarkdownContent content={message.text} onOpenLink={onOpenLink} baseDirectory={baseDirectory} onLinkAction={onLinkAction} />
              )}
            </>
          )}
        </div>
      )) : metadata?.status === 'running' ? (
        <div className="subagent-inline-empty" role="status"><LoadingOutlined spin />{ui("等待第一条工作动态…")}</div>
      ) : (
        <div className="subagent-inline-empty">{ui("暂无可显示的工作记录")}</div>
      )}
    </div>
  )
}

export function SubagentStatusIcon({ status }: { status: SubagentStatus }) {
  if (status === 'running') return <LoadingOutlined spin />
  if (status === 'completed') return <CheckCircleFilled />
  if (status === 'failed') return <CloseCircleFilled />
  return <StopOutlined />
}

function SubagentStep({
  step,
  subagent,
  tone,
  onOpenLink,
  baseDirectory,
  onLinkAction,
}: {
  step: RunStep
  subagent?: Conversation
  tone: number
  onOpenLink: (href: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
}) {
  const conversationId = step.subagentConversationId
  const metadata = subagent?.subagent
  const status: SubagentStatus = metadata?.status || (step.status === 'running' ? 'running' : step.status === 'failed' ? 'failed' : 'completed')
  const [expanded, setExpanded] = useState(status === 'running')
  const previousStatusRef = useRef(status)
  const name = metadata?.name || step.detail?.replace(/^Spawn agent:\s*/i, '') || step.title
  const statusLabel = status === 'running' ? ui("运行中") : status === 'paused' ? ui("已暂停") : status === 'completed' ? ui("已完成") : status === 'failed' ? ui("失败") : ui("已停止")

  useEffect(() => {
    if (previousStatusRef.current === status) return
    previousStatusRef.current = status
    setExpanded(status === 'running')
  }, [status])

  return (
    <div className={`subagent-step-container subagent-tone-${tone} subagent-${status}`}>
      <button
        className="run-step subagent-step"
        type="button"
        disabled={!conversationId}
        onClick={() => setExpanded((current) => !current)}
        aria-label={ui`${expanded ? ui("收起") : ui("展开")}子智能体：${name}`}
        aria-expanded={expanded}
        aria-controls={`subagent-content-${step.id}`}
      >
        <span className="subagent-step-chevron">{expanded ? <DownOutlined /> : <RightOutlined />}</span>
        <span className="subagent-avatar" aria-hidden="true"><RobotOutlined /></span>
        <span className="run-step-copy">
          <span className="run-step-title">{name}{step.durationMs !== undefined && step.status !== 'running' && <span>{formatDuration(step.durationMs)}</span>}</span>
          <span className="run-step-detail" title={metadata?.description || step.detail}>{metadata?.description || step.detail}</span>
        </span>
        <span className={`subagent-step-state subagent-state-${status}`}><SubagentStatusIcon status={status} />{statusLabel}</span>
      </button>
      {expanded && subagent && (
        <div className="subagent-inline-content" id={`subagent-content-${step.id}`}>
          <SubagentActivityMessages subagent={subagent} onOpenLink={onOpenLink} baseDirectory={baseDirectory} onLinkAction={onLinkAction} />
        </div>
      )}
    </div>
  )
}

export function RunSteps({
  steps,
  streaming,
  status,
  conversationId,
  subagents,
  onOpenLink,
  baseDirectory,
  onLinkAction,
}: {
  steps: NonNullable<ChatMessage['steps']>
  streaming: boolean
  status: ChatMessage['status']
  conversationId: string
  subagents?: Conversation[]
  onOpenLink: (href: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [selectedStep, setSelectedStep] = useState('')
  const runRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = runRef.current?.closest('[data-message-id]')
    const show = (event: Event) => { setExpanded(true); setSelectedStep((event as CustomEvent<string>).detail) }
    element?.addEventListener('astra-reveal-step', show)
    return () => element?.removeEventListener('astra-reveal-step', show)
  }, [])
  useEffect(() => {
    if (!selectedStep) return
    const row = [...(runRef.current?.querySelectorAll<HTMLElement>('[data-run-step]') ?? [])]
      .find((item) => item.dataset.runStep === selectedStep)
    row?.scrollIntoView({ block: 'center', behavior: 'instant' })
    row?.classList.add('notification-focus')
    const timer = window.setTimeout(() => { row?.classList.remove('notification-focus'); setSelectedStep('') }, 1800)
    return () => { window.clearTimeout(timer); row?.classList.remove('notification-focus') }
  }, [selectedStep])
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!streaming) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [streaming])
  if (steps.length === 0) return null
  const completed = steps.filter((step) => step.status === 'completed').length
  const failed = steps.filter((step) => step.status === 'failed').length
  const running = streaming
  const unsuccessful = status === 'failed' || status === 'interrupted'
  const startedAt = Math.min(...steps.map((step) => new Date(step.startedAt).getTime()))
  const endedAt = streaming ? now : Math.max(...steps.map((step) => new Date(step.completedAt || step.startedAt).getTime()))
  const duration = formatDuration(endedAt - startedAt)
  const editedFiles = new Set(steps.filter((step) => step.kind === 'edit' && step.status === 'completed').map((step) => step.detail || step.id)).size
  const current = [...steps].reverse().find((step) => step.status === 'running')
  const tones = subagentToneAssignments(directSubagents(subagents ?? [], conversationId))
  return (
    <div ref={runRef} className={`run-steps ${streaming ? 'is-running' : ''}`}>
      <button className="run-steps-header" type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <span className="run-steps-chevron">{expanded ? <DownOutlined /> : <RightOutlined />}</span>
        {running ? <LoadingOutlined className="run-steps-spinner" spin /> : unsuccessful || failed > 0 ? <CloseCircleFilled className="run-steps-failed" /> : <CheckCircleFilled className="run-steps-done" />}
        <strong>{running ? ui`正在执行 · ${duration}` : unsuccessful ? `${status === 'failed' ? ui("任务失败") : ui("任务已停止")} · ${duration}` : failed > 0 ? `${ui`执行结束 · ${failed} 个步骤失败`} · ${duration}` : ui`执行完成 · ${duration}`}</strong>
        <span className="run-steps-count">{ui("步骤") + " "}{completed}/{steps.length}</span>
      </button>
      <div className="run-steps-body">
          {(selectedStep ? steps.map((step) => ({ type: "step" as const, step })) : groupConsecutiveToolSteps(steps, expanded ? undefined : 3)).map((entry) => {
            if (entry.type === 'group') return <ToolStepGroup key={entry.id} steps={entry.steps} />
            const step = entry.step
            if (step.kind === 'subagent') {
              const tone = tones.get(step.subagentConversationId || '') ?? subagentTone(step.subagentConversationId || step.id)
              return (
                <SubagentStep
                  key={step.id}
                  step={step}
                  subagent={subagents?.find((item) => item.id === step.subagentConversationId)}
                  tone={tone}
                  onOpenLink={onOpenLink}
                  baseDirectory={baseDirectory}
                  onLinkAction={onLinkAction}
                />
              )
            }
            return (
              <div className={`run-step run-step-${step.status}`} data-run-step={step.id} key={step.id}>
                <StepIcon step={step} />
                <div className="run-step-copy">
                  <div className="run-step-title">{productText(step.title)}{step.durationMs !== undefined && step.status !== 'running' && <span>{formatDuration(step.durationMs)}</span>}</div>
                  {step.detail && <div className={`run-step-detail${expanded && step.kind === 'thinking' ? ' is-expanded' : ''}`} title={step.detail}>{step.detail}</div>}
                </div>
              </div>
            )
          })}
          {streaming && <div className="run-step-current"><span /><span /><span />{current ? ui`正在${current.title}…` : ui("正在分析…")}</div>}
        </div>
      {(editedFiles > 0 || steps.length > 0) && (
        <div className="run-steps-footer">
          <span>{ui("步骤") + " "}{completed}/{steps.length}</span>
          {editedFiles > 0 && <span>{editedFiles}{" " + ui("个文件已修改")}</span>}
        </div>
      )}
    </div>
  )
}

function ToolStepGroup({ steps }: { steps: RunStep[] }) {
  const running = steps.some((step) => step.status === 'running')
  const failed = steps.filter((step) => step.status === 'failed').length
  const completed = steps.filter((step) => step.status === 'completed').length
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="run-tool-group">
      <button className="run-tool-group-header" type="button" onClick={() => setExpanded((current) => !current)} aria-expanded={expanded}>
        <span>{expanded ? <DownOutlined /> : <RightOutlined />}</span>
        {running ? <LoadingOutlined spin /> : failed > 0 ? <CloseCircleFilled className="run-steps-failed" /> : <CheckCircleFilled className="run-steps-done" />}
        <strong>{steps.length}{" " + ui("次连续工具调用")}</strong>
        <span className="run-tool-group-latest">{steps.at(-1)?.title}</span>
        <span>{completed}/{steps.length}</span>
      </button>
      {expanded && <div className="run-tool-group-body">{steps.map((step) => (
        <div className={`run-step run-step-${step.status}`} data-run-step={step.id} key={step.id}>
          <StepIcon step={step} />
          <div className="run-step-copy">
            <div className="run-step-title">{productText(step.title)}{step.durationMs !== undefined && step.status !== 'running' && <span>{formatDuration(step.durationMs)}</span>}</div>
            {step.detail && <div className="run-step-detail" title={step.detail}>{step.detail}</div>}
          </div>
        </div>
      ))}</div>}
    </div>
  )
}

type MessageActionHandlers = {
  bookmarked?: boolean
  onBookmarkMessage?: (messageId: string, saved: boolean) => void
  onEditMessage?: (message: ChatMessage) => void
  onRegenerateMessage?: (message: ChatMessage) => void
  onBranchMessage?: (message: ChatMessage) => void
  canRetry?: boolean
}

function MessageActions({ text, message, handlers }: { text: string; message: ChatMessage; handlers: MessageActionHandlers }) {
  const [copied, setCopied] = useState(false)
  const canRetry = handlers.canRetry !== false && message.status !== 'streaming'
  const copy = (
    <Tooltip title={copied ? ui("已复制") : ui("复制")}>
      <Button
        type="text"
        size="small"
        className="message-copy"
        aria-label={message.role === 'user' ? ui("复制消息") : ui("复制回答")}
        icon={copied ? <CheckOutlined /> : <CopyOutlined />}
        onClick={async () => {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        }}
      />
    </Tooltip>
  )
  const bookmarkLabel = handlers.bookmarked ? ui("取消收藏消息") : ui("收藏消息")
  const bookmark = handlers.onBookmarkMessage && message.text.trim() && (
    <Tooltip title={bookmarkLabel}>
      <Button type="text" size="small" className="message-action" aria-label={bookmarkLabel} aria-pressed={Boolean(handlers.bookmarked)}
        icon={handlers.bookmarked ? <StarFilled /> : <StarOutlined />}
        onClick={() => handlers.onBookmarkMessage?.(message.id, !handlers.bookmarked)} />
    </Tooltip>
  )
  if (message.role === 'user') {
    return (
      <div className="user-message-actions">
        {canRetry && (
          <>
            <Tooltip title={ui("编辑并重发")}><Button type="text" size="small" className="message-action" aria-label={ui("编辑并重发")} icon={<EditOutlined />} disabled={!handlers.onEditMessage} onClick={() => handlers.onEditMessage?.(message)} /></Tooltip>
            <Tooltip title={ui("从此消息创建分支")}><Button type="text" size="small" className="message-action" aria-label={ui("从此消息创建分支")} icon={<BranchesOutlined />} disabled={!handlers.onBranchMessage} onClick={() => handlers.onBranchMessage?.(message)} /></Tooltip>
          </>
        )}
        {bookmark}
        {copy}
      </div>
    )
  }
  return (
    <div className="assistant-message-actions">
      {canRetry && (
        <>
          <Tooltip title={ui("重新生成")}><Button type="text" size="small" className="message-action" aria-label={ui("重新生成")} icon={<RedoOutlined />} disabled={!handlers.onRegenerateMessage} onClick={() => handlers.onRegenerateMessage?.(message)} /></Tooltip>
          <Tooltip title={ui("从此回答创建分支")}><Button type="text" size="small" className="message-action" aria-label={ui("从此回答创建分支")} icon={<BranchesOutlined />} disabled={!handlers.onBranchMessage} onClick={() => handlers.onBranchMessage?.(message)} /></Tooltip>
        </>
      )}
      {bookmark}
      {copy}
    </div>
  )
}

type MessageAttachment = NonNullable<ChatMessage['attachments']>[number]

function AttachmentImage({ attachment, onOpenDocument }: { attachment: MessageAttachment; onOpenDocument: (path: string) => void }) {
  return (
    <Button type="text" className="message-image-button" aria-label={ui`预览附件 ${attachment.name}`} onClick={() => onOpenDocument(attachment.path)}>
      <span className="message-image-preview"><img src={attachment.url} alt={attachment.name} loading="lazy" /></span>
    </Button>
  )
}

function AttachmentFileRow({
  attachment,
  description,
  onOpenDocument,
  externalOpen = false,
}: {
  attachment: MessageAttachment
  description: string
  onOpenDocument: (path: string) => void
  externalOpen?: boolean
}) {
  const { message: antMessage } = AntApp.useApp()
  const reportError = (error: unknown) => antMessage.error(error instanceof Error ? error.message : String(error))
  return (
    <div className="message-file">
      <Button type="text" className="message-file-preview" aria-label={ui`预览附件 ${attachment.name}`} onClick={() => onOpenDocument(attachment.path)}>
        <FileTextOutlined />
        <span className="message-file-copy"><strong>{attachment.name}</strong><small>{formatFileSize(attachment.size)} · {description}</small></span>
      </Button>
      {externalOpen && <Tooltip title={ui("打开附件")}><Button type="text" size="small" icon={<FolderOpenOutlined />} aria-label={ui`打开附件 ${attachment.name}`} onClick={() => void window.astraDesktop.openAttachment(attachment.path).catch(reportError)} /></Tooltip>}
      <Tooltip title={ui("下载附件")}>
        <Button type="text" size="small" icon={<DownloadOutlined />} aria-label={ui`下载附件 ${attachment.name}`} onClick={() => void window.astraDesktop.saveDocumentAs(attachment.path, attachment.name).catch(reportError)} />
      </Tooltip>
    </div>
  )
}

export const MessageView = memo(function MessageView({
  message,
  recapCard,
  onOpenLink,
  onOpenDocument,
  baseDirectory,
  onLinkAction,
  subagents,
  agentName,
  conversationId,
  onEditMessage,
  onRegenerateMessage,
  onDiffCommentDraft,
  onQuoteReply,
  onRevealQuote,
  onRevealDiff,
  onBranchMessage,
  onBookmarkMessage,
  bookmarked,
  canRetry,
}: {
  message: ChatMessage
  recapCard?: ReactNode
  onOpenLink: (href: string, baseDirectory?: string) => void
  onOpenDocument: (path: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
  subagents?: Conversation[]
  agentName?: string
  conversationId: string
  onEditMessage?: (message: ChatMessage) => void
  bookmarked?: boolean
  onBookmarkMessage?: (messageId: string, saved: boolean) => void
  onDiffCommentDraft?: (text: string) => void
  onQuoteReply?: (messageId: string, text: string) => boolean
  onRevealQuote?: (messageId: string) => void
  onRevealDiff?: (id: string) => void
  onRegenerateMessage?: (message: ChatMessage) => void
  onBranchMessage?: (message: ChatMessage) => void
  canRetry?: boolean
}) {
  const handleOpenLink = useCallback((href: string) => onOpenLink(href, baseDirectory), [onOpenLink, baseDirectory])
  if (message.role === 'system') {
    return (
      <div className={`system-message system-${message.status || 'info'}`} role="status" id={`message-${message.id}`} data-message-id={message.id}>
        {productText(message.text)}
        {recapCard && <div className="task-recap">{recapCard}</div>}
      </div>
    )
  }
  if (message.role === 'user') {
    const returnedFollowUp = message.guidance?.status === 'returned'
      && message.queuedFollowUpToTurnId === message.guidance.turnId
    const guidanceColor = message.guidance?.status === 'applied' || (returnedFollowUp && message.status === 'completed')
      ? 'success' : returnedFollowUp && message.status === 'queued'
        ? 'processing' : message.guidance?.status === 'returned' || message.guidance?.status === 'unconfirmed'
          ? 'warning' : 'processing'
    return (
      <article className="user-message" id={`message-${message.id}`} data-message-id={message.id}>
        <div className="user-message-content">
          <MessageReferences references={message.conversationReferences} workspaceDigestSources={message.workspaceDigestSources} />
          {message.attachments && message.attachments.length > 0 && (
            <div className="message-attachments" aria-label={ui("消息附件")}>
              {message.attachments.map((attachment) => attachment.url && (attachment.kind === 'image' || !attachment.kind) ? (
                <AttachmentImage key={attachment.id} attachment={attachment} onOpenDocument={onOpenDocument} />
              ) : (
                <AttachmentFileRow key={attachment.id} attachment={attachment} description={attachment.archive ? ui`${attachment.archive.fileCount} 个文件 · 已安全解压` : attachment.extractedText ? ui("已提取内容") : ui("原文件")} onOpenDocument={onOpenDocument} externalOpen />
              ))}
            </div>
          )}
          {message.text && <div className="user-bubble">{message.text}</div>}
          {onRevealQuote && replyQuoteSources(message.text).map((id) => (
            <Button type="link" size="small" key={id} onClick={() => onRevealQuote(id)}>{ui("回到引用原文")}</Button>
          ))}
          {onRevealDiff && [...new Set(Array.from(message.text.matchAll(/^\[Diff ref: ([\w-]+)\]$/gm), ([, id]) => id))].map((id) => (
            <Button type="link" key={id} onClick={() => onRevealDiff(id)}>{ui("回到原始 Diff")}</Button>
          ))}
          {message.guidance && (
            <div role="status" className="message-guidance-status" data-guidance-status={message.guidance.status}>
              <Tag className="message-guidance-tag" color={guidanceColor}>
                {guidanceStatusLabel(message)}
              </Tag>
            </div>
          )}
          {message.status !== 'streaming' && (message.text || Boolean(message.attachments?.length)) && (
            <MessageActions text={message.text} message={message} handlers={{ ...(message.guidance ? {} : { onEditMessage, onBranchMessage, canRetry }), bookmarked, onBookmarkMessage }} />
          )}
        </div>
      </article>
    )
  }
  return (
    <article className="assistant-message" id={`message-${message.id}`} data-message-id={message.id}>
      <div className="assistant-avatar"><AstraMark size={19} /></div>
      <div className="assistant-body">
        <div className="assistant-name">{agentName || 'Astra'}</div>
        <MessageReferences references={message.conversationReferences} workspaceDigestSources={message.workspaceDigestSources} />
        {message.steps && message.steps.length > 0 ? (
          <RunSteps steps={message.steps} streaming={message.status === 'streaming'} status={message.status} conversationId={conversationId} subagents={subagents} onOpenLink={handleOpenLink} baseDirectory={baseDirectory} onLinkAction={onLinkAction} />
        ) : message.tools.length > 0 && (
          <ToolList tools={message.tools} streaming={message.status === 'streaming'} />
        )}
        {message.text ? (
          <ReplyQuote onQuote={message.status !== 'streaming' && onQuoteReply ? (text) => onQuoteReply(message.id, text) : undefined}>
            <MarkdownContent content={message.text} onOpenLink={handleOpenLink} baseDirectory={baseDirectory} onLinkAction={onLinkAction} />
          </ReplyQuote>
        ) : message.status === 'streaming' ? (
          <div className="thinking-indicator" role="status" aria-live="polite" aria-label={ui("Astra 正在思考")}>
            <span /><span /><span /><em>{ui("正在思考")}</em>
          </div>
        ) : null}
        {(recapCard || message.changes) && <div className="task-recap">
          {message.changes && <ChangeSummaryCard conversationId={conversationId} changeSet={message.changes} onCommentDraft={onDiffCommentDraft} />}
          {recapCard}
        </div>}
        {message.attachments && message.attachments.length > 0 && (
          <div className="message-attachments" aria-label={ui("消息附件")}>
            {message.attachments.map((attachment) => (
              <div key={attachment.id}>
                {attachment.url && (attachment.kind === 'image' || !attachment.kind) ? (
                  <AttachmentImage attachment={attachment} onOpenDocument={onOpenDocument} />
                ) : null}
                <AttachmentFileRow attachment={attachment} description={ui("消息附件")} onOpenDocument={onOpenDocument} />
              </div>
            ))}
          </div>
        )}
        {(message.text || message.tools.length > 0) && message.status !== 'streaming' && (
          <MessageActions text={message.text} message={message} handlers={{ onRegenerateMessage, onBranchMessage, canRetry, bookmarked, onBookmarkMessage }} />
        )}
        {message.usage && (
          <div className="message-usage">{ui("输入") + " "}{message.usage.input.toLocaleString()}{" " + ui("· 输出") + " "}{message.usage.output.toLocaleString()} tokens</div>
        )}
      </div>
    </article>
  )
})
