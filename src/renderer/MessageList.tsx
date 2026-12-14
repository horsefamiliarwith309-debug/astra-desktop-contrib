import { memo, useMemo, type KeyboardEvent } from 'react'
import { Button, Tooltip } from 'antd'
import { ArrowDownOutlined, ArrowRightOutlined, ArrowUpOutlined, CloseOutlined, CopyOutlined, EditOutlined, FileTextOutlined, RollbackOutlined } from '@ant-design/icons'
import { ui } from '@shared/ui-language'
import type { ChatMessage, Conversation, TaskCheckpoint } from '@shared/types'
import type { LinkAction, LinkActionContext } from './links'
import { MessageReferences, MessageView } from './ChatContent'
import { buildTaskRecaps } from './task-recap'
import { TaskRecapCard } from './TaskRecapCard'

function QueuedMessageView({
  message,
  submittingFirst = false,
  onEdit,
  onCopy,
  onCancel,
  onRecall,
}: {
  message: ChatMessage
  submittingFirst?: boolean
  onEdit: () => void
  onCopy: () => void
  onCancel: () => void
  onRecall?: () => void
}) {
  const label = message.interjection === true ? ui("插话") : submittingFirst ? ui("正在发送") : ui("等待发送")
  return (
    <article className="queued-message" aria-label={message.interjection === true ? ui("排队插话") : ui("排队消息")}>
      <div className="queued-message-meta">
        <span className="queued-message-label"><ArrowRightOutlined />{label}</span>
        <div className="queued-message-actions">
          <Tooltip title={ui`编辑${label}`}><Button type="text" size="small" icon={<EditOutlined />} aria-label={ui`编辑${label}`} onClick={onEdit} /></Tooltip>
          <Tooltip title={ui`复制${label}`}><Button type="text" size="small" icon={<CopyOutlined />} aria-label={ui`复制${label}`} onClick={onCopy} /></Tooltip>
          {onRecall && <Tooltip title={ui("撤回到草稿")}><Button type="text" size="small" icon={<RollbackOutlined />}
            aria-label={ui("撤回到草稿")} onClick={onRecall} /></Tooltip>}
          <Tooltip title={ui`取消${label}`}><Button type="text" size="small" icon={<CloseOutlined />} aria-label={ui`取消${label}`} onClick={onCancel} /></Tooltip>
        </div>
      </div>
      <MessageReferences references={message.conversationReferences} />
      {message.text && <div className="queued-message-text">{message.text}</div>}
      {Boolean(message.attachments?.length) && (
        <div className="queued-message-files">
          {(message.attachments || []).map((attachment) => <span key={attachment.id}><FileTextOutlined />{attachment.name}</span>)}
        </div>
      )}
    </article>
  )
}

function onPageButtonKeyDown(event: KeyboardEvent<HTMLElement>, activate: () => void) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  if (!event.repeat) activate()
}

export const MessageList = memo(function MessageList({
  conversation,
  start,
  end,
  onLoadEarlier,
  onLoadLater,
  onOpenLink,
  baseDirectory,
  onLinkAction,
  subagents,
  checkpoints,
  checkpointBusy,
  onResumeCheckpoint,
  onBranchCheckpoint,
  onEditMessage,
  onRegenerateMessage,
  onDiffCommentDraft,
  onQuoteReply,
  onRevealQuote,
  onRevealDiff,
  onRevealCheck,
  onPreviewTaskArtifact,
  onBranchMessage,
  onBookmarkMessage,
  bookmarkedIds,
  canRetry,
  submittingFirstId,
  onEditQueued,
  onCopyQueued,
  onCancelQueued,
  onRecallQueued,
}: {
  conversation: Conversation
  start: number
  end: number
  onLoadEarlier: () => void
  onLoadLater: () => void
  onOpenLink: (href: string, baseDirectory?: string) => void
  baseDirectory: string
  onLinkAction: (action: LinkAction, context: LinkActionContext) => void
  subagents?: Conversation[]
  checkpoints: ReadonlyMap<string, TaskCheckpoint[]>
  checkpointBusy: boolean
  onResumeCheckpoint: (checkpoint: TaskCheckpoint) => void
  onBranchCheckpoint: (checkpoint: TaskCheckpoint) => void
  onEditMessage: (message: ChatMessage) => void
  bookmarkedIds?: ReadonlySet<string>
  onBookmarkMessage?: (messageId: string, saved: boolean) => void
  onDiffCommentDraft?: (text: string) => void
  onQuoteReply?: (messageId: string, text: string) => boolean
  onRevealQuote?: (messageId: string) => void
  onRevealDiff?: (id: string) => void
  onRevealCheck?: (id: string, stepId: string) => void
  onPreviewTaskArtifact?: (id: string, fileId: string) => void
  onRegenerateMessage: (message: ChatMessage) => void
  onBranchMessage: (message: ChatMessage) => void
  canRetry: boolean
  submittingFirstId?: string
  onEditQueued: (conversationId: string, message: ChatMessage) => void
  onCopyQueued: (message: ChatMessage) => void
  onCancelQueued: (conversationId: string, messageId: string) => void
  onRecallQueued?: (messageId: string) => void
}) {
  const messages = conversation.messages
  const recaps = useMemo(() => buildTaskRecaps(messages), [messages])
  const visibleMessages = useMemo(() => messages.slice(start, end), [messages, start, end])
  return (
    <>
      {start > 0 && (
        <div className="message-list-load-earlier">
          <Button
            type="text"
            icon={<ArrowUpOutlined />}
            onClick={onLoadEarlier}
            onKeyDown={(event) => onPageButtonKeyDown(event, onLoadEarlier)}
            aria-label={ui("加载更早消息")}
          >
            {ui`加载更早消息（还有 ${start} 条）`}
          </Button>
        </div>
      )}
      {visibleMessages.map((item) => {
        if (item.role === 'user' && item.status === 'queued') {
          return (
            <QueuedMessageView
              key={item.id}
              message={item}
              submittingFirst={item.id === submittingFirstId}
              onEdit={() => onEditQueued(conversation.id, item)}
              onCopy={() => onCopyQueued(item)}
              onCancel={() => onCancelQueued(conversation.id, item.id)}
              onRecall={!item.collaborationTaskId && onRecallQueued && item.id !== submittingFirstId ? () => onRecallQueued(item.id) : undefined}
            />
          )
        }
        const recap = recaps.get(item.id)
        const recapCard = recap && onRevealDiff && onRevealCheck && onPreviewTaskArtifact ? (
          <TaskRecapCard recap={recap} onDiff={item.id === recap.sourceId ? undefined : onRevealDiff} onCheck={onRevealCheck} onArtifact={onPreviewTaskArtifact} />
        ) : undefined
        return (
          <MessageView
            key={item.id}
            message={item}
            recapCard={recapCard}
            onOpenLink={onOpenLink}
            baseDirectory={baseDirectory}
            onLinkAction={onLinkAction}
            subagents={subagents}
            conversationId={conversation.id}
            checkpoints={checkpoints.get(item.id)}
            checkpointBusy={checkpointBusy}
            onResumeCheckpoint={onResumeCheckpoint}
            onBranchCheckpoint={onBranchCheckpoint}
            onEditMessage={onEditMessage}
            onRegenerateMessage={onRegenerateMessage}
            onBookmarkMessage={onBookmarkMessage}
            bookmarked={bookmarkedIds?.has(item.id)}
            onDiffCommentDraft={onDiffCommentDraft}
            onQuoteReply={onQuoteReply}
            onRevealQuote={onRevealQuote}
            onRevealDiff={onRevealDiff}
            onBranchMessage={onBranchMessage}
            canRetry={canRetry}
          />
        )
      })}
      {end < messages.length && (
        <div className="message-list-load-later">
          <Button
            type="text"
            icon={<ArrowDownOutlined />}
            onClick={onLoadLater}
            onKeyDown={(event) => onPageButtonKeyDown(event, onLoadLater)}
          >
            {ui("加载较新的消息")}
          </Button>
        </div>
      )}
    </>
  )
})
