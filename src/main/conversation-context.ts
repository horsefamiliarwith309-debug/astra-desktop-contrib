import type { ChatMessage, Conversation, DesktopSnapshot, SideTaskContextSummary } from '@shared/types'
import { isAgentImportSource, isImportedConversationSource } from '@shared/types'
import { isAdmittedConversationMessage } from './interjection'

const MAX_HISTORY_CHARS = 48_000

type HistoryEntry = {
  id: string
  role: string
  content: string
  messageIndex: number
  createdAt: string
}

type SelectedHistoryEntry = {
  entry: HistoryEntry
  text: string
  partial: boolean
}

export type SideTaskContinuation = {
  prompt: string
  context: SideTaskContextSummary
}

function messageContent(message: ChatMessage): string {
  const tools = message.tools.map((tool) => {
    const state = tool.status === 'completed' ? '已完成' : tool.status === 'failed' ? '失败' : '进行中'
    return `工具 ${tool.name}（${state}）${tool.description ? `：${tool.description}` : ''}`
  })
  return [message.text.trim(), ...tools].filter(Boolean).join('\n')
}

function selectConversationHistory(conversation: Conversation): { history: string; context: SideTaskContextSummary } {
  const entries = conversation.messages.flatMap((message, index): HistoryEntry[] => {
    if (!isAdmittedConversationMessage(message)) return []
    const content = messageContent(message)
    if (!content) return []
    const role = message.role === 'user' ? '用户' : message.role === 'assistant' ? '助手' : '系统'
    return [{ id: message.id, role, content, messageIndex: index + 1, createdAt: message.createdAt }]
  })
  const selected: SelectedHistoryEntry[] = []
  let used = 0
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    const line = `${entry.role}：${entry.content}`
    const separatorLength = selected.length > 0 ? 2 : 0
    const remaining = MAX_HISTORY_CHARS - used - separatorLength
    if (line.length <= remaining) {
      selected.unshift({ entry, text: line, partial: false })
      used += line.length + separatorLength
      continue
    }
    const partialPrefix = `[较早历史已省略]\n${entry.role}：`
    const partialContentLength = remaining - partialPrefix.length
    if (remaining > 200 && partialContentLength > 0) {
      selected.unshift({ entry, text: `${partialPrefix}${entry.content.slice(-partialContentLength)}`, partial: true })
    }
    break
  }

  const history = selected.map((item) => item.text).join('\n\n')
  const first = selected[0]?.entry
  const last = selected[selected.length - 1]?.entry
  return {
    history,
    context: {
      parentId: conversation.id,
      parentTitle: conversation.title,
      parentUpdatedAt: conversation.updatedAt,
      parentMessageCount: conversation.messages.length,
      eligibleMessageCount: entries.length,
      includedMessageCount: selected.length,
      ...(first ? {
        firstIncludedMessageId: first.id,
        firstIncludedMessageIndex: first.messageIndex,
        firstIncludedAt: first.createdAt,
      } : {}),
      ...(last ? {
        lastIncludedMessageId: last.id,
        lastIncludedMessageIndex: last.messageIndex,
        lastIncludedAt: last.createdAt,
      } : {}),
      omittedMessageCount: entries.length - selected.length,
      firstMessagePartial: selected[0]?.partial || false,
      characterCount: history.length,
      characterLimit: MAX_HISTORY_CHARS,
    },
  }
}

function buildCodexContinuation(conversation: Conversation, prompt: string): { prompt: string; context: SideTaskContextSummary } {
  const { history, context } = selectConversationHistory(conversation)
  if (context.eligibleMessageCount === 0) return { prompt, context }
  return {
    context,
    prompt: [
      '请接续下面这段历史对话，并直接回答最后的新消息。不要复述这段说明。',
      '<conversation_history>',
      history,
      '</conversation_history>',
      '<new_user_message>',
      prompt,
      '</new_user_message>',
    ].join('\n'),
  }
}

export function codexContinuationPrompt(conversation: Conversation, prompt: string): string {
  return buildCodexContinuation(conversation, prompt).prompt
}

export function buildSideTaskContinuation(parent: Conversation, prompt: string): SideTaskContinuation {
  const continuation = buildCodexContinuation(parent, prompt)
  return {
    context: continuation.context,
    prompt: [
      '你正在执行一个从父会话分出的侧边任务。请利用下面的父会话上下文完成当前任务，但不要修改父会话本身。',
      continuation.prompt,
    ].join('\n\n'),
  }
}

export function sideTaskContinuationPrompt(parent: Conversation, prompt: string): string {
  return buildSideTaskContinuation(parent, prompt).prompt
}

export function canRestartUnrestorableThread(error: string): boolean {
  return /no restorable canonical state|\bsession not found\b|cannot be resumed: the server reports it does not exist/i.test(error)
}

export function findEmptyConversation(
  conversations: Conversation[],
  workspaceId: string,
  activeConversationId: string | null,
  busyIds: ReadonlySet<string>,
): Conversation | undefined {
  return conversations.find((conversation) => (
    conversation.workspaceId === workspaceId
    && !isImportedConversationSource(conversation.source)
    && !conversation.scheduledTaskId
    && !conversation.delegatedByConversationId
    && !conversation.archivedAt
    && conversation.messages.length === 0
    && !conversation.resumeUnavailable
    && !conversation.snapshotReadError
    && !busyIds.has(conversation.id)
    && conversation.id === activeConversationId
  )) || conversations.find((conversation) => (
    conversation.workspaceId === workspaceId
    && !isImportedConversationSource(conversation.source)
    && !conversation.scheduledTaskId
    && !conversation.delegatedByConversationId
    && !conversation.archivedAt
    && conversation.messages.length === 0
    && !conversation.resumeUnavailable
    && !conversation.snapshotReadError
    && !busyIds.has(conversation.id)
  ))
}

export function normalizeEmptyConversations(
  conversations: Conversation[],
  settings: DesktopSnapshot['settings'],
  busyIds: ReadonlySet<string>,
): { conversations: Conversation[]; settings: DesktopSnapshot['settings']; removed: number } {
  const workspaceIds = [...new Set(conversations.map((conversation) => conversation.workspaceId))]
  const keepEmptyIds = new Set<string>()
  for (const workspaceId of workspaceIds) {
    const empty = findEmptyConversation(conversations, workspaceId, settings.activeConversationId, busyIds)
    if (empty) keepEmptyIds.add(empty.id)
  }
  const normalized = conversations.filter((conversation) => (
    conversation.messages.length > 0
    || isAgentImportSource(conversation.source)
    || Boolean(conversation.snapshotReadError)
    || Boolean(conversation.scheduledRunId)
    || Boolean(conversation.delegatedByConversationId)
    || busyIds.has(conversation.id)
    || keepEmptyIds.has(conversation.id)
  ))
  const activeConversation = normalized.find((conversation) => (
    conversation.id === settings.activeConversationId
    && conversation.workspaceId === settings.activeWorkspaceId
  ))
  return {
    conversations: normalized,
    settings: {
      ...settings,
      activeConversationId: activeConversation?.id || null,
    },
    removed: conversations.length - normalized.length,
  }
}
