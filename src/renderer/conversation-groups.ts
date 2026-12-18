import { ui } from '@shared/ui-language'
import type { Conversation } from '@shared/types'
import { isImportedConversationSource } from '@shared/types'

export interface ConversationGroup {
  key: string
  label: string
  items: Conversation[]
}

function dateGroup(value: string): string {
  const date = new Date(value)
  const today = new Date()
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const days = Math.round((startOfToday.getTime() - startOfDate.getTime()) / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return 'week'
  return 'older'
}

function sorted(items: Conversation[]): Conversation[] {
  return items.slice().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
}

export function isUnsentConversation(conversation: Conversation): boolean {
  return !isImportedConversationSource(conversation.source) && !conversation.scheduledTaskId && !conversation.sideTask
    && !conversation.snapshotReadError && !conversation.checkpoints?.length
    && (conversation.messageCount ?? conversation.snapshotMessageCount ?? conversation.messages.length) === 0
    && conversation.messages.length === 0
}

export function buildConversationGroups(
  conversations: Conversation[],
  workspaceId: string | undefined,
  query: string,
  archived: boolean,
  searchIds?: Set<string> | null,
): ConversationGroup[] {
  conversations = conversations.filter((conversation) => !isUnsentConversation(conversation))
  const search = query.trim().toLocaleLowerCase()
  const matches = (conversation: Conversation) => !search || (searchIds
    ? searchIds.has(conversation.id)
    : conversation.title.toLocaleLowerCase().includes(search)
      || conversation.messages.some((message) => message.text.toLocaleLowerCase().includes(search)))
  if (archived) {
    const items = sorted(conversations.filter((conversation) => (
      conversation.workspaceId === workspaceId && Boolean(conversation.archivedAt) && matches(conversation)
    )))
    return [{ key: 'archived', label: ui("已归档"), items }]
  }

  if (search) {
    const items = sorted(conversations.filter((conversation) => !conversation.archivedAt && matches(conversation)))
    return [{ key: 'results', label: ui`跨工作区搜索 · ${items.length}`, items }]
  }

  const globalPins = sorted(conversations.filter((conversation) => (
    conversation.pinnedGlobal && !conversation.archivedAt && matches(conversation)
  )))
  const workspaceItems = conversations.filter((conversation) => (
    conversation.workspaceId === workspaceId && !conversation.archivedAt && !conversation.pinnedGlobal && matches(conversation)
  ))
  const groups: ConversationGroup[] = []
  if (globalPins.length > 0) groups.push({ key: 'global-pins', label: ui("全局置顶"), items: globalPins })
  const workspacePins = sorted(workspaceItems.filter((conversation) => conversation.pinnedWorkspace))
  if (workspacePins.length > 0) groups.push({ key: 'workspace-pins', label: ui("工作区置顶"), items: workspacePins })
  const remaining = workspaceItems.filter((conversation) => !conversation.pinnedWorkspace)
  const customNames = [...new Set(remaining.filter((conversation) => conversation.groupName).map((conversation) => conversation.groupName!))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
  for (const name of customNames) {
    groups.push({ key: `group:${name}`, label: name, items: sorted(remaining.filter((conversation) => conversation.groupName === name)) })
  }
  const dated = remaining.filter((conversation) => !conversation.groupName)
  for (const [key, label] of [
    ['today', ui("今天")],
    ['yesterday', ui("昨天")],
    ['week', ui("过去 7 天")],
    ['older', ui("更早")],
  ] as const) {
    const items = sorted(dated.filter((conversation) => dateGroup(conversation.updatedAt) === key))
    if (items.length > 0) groups.push({ key, label, items })
  }
  return groups
}

export function buildWorkspaceConversationItems(
  conversations: Conversation[],
  workspaceId: string,
): Conversation[] {
  const workspaceConversations = conversations.filter((conversation) => conversation.workspaceId === workspaceId)
  const items = buildConversationGroups(workspaceConversations, workspaceId, '', false)
    .flatMap((group) => group.items)
  const byId = new Map(items.map((item) => [item.id, item]))
  const children = new Map<string, Conversation[]>()
  for (const item of items) {
    const parent = branchParent(item, byId)
    if (parent) children.set(parent.id, [...(children.get(parent.id) || []), item])
  }
  const ordered: Conversation[] = []
  const visited = new Set<string>()
  const append = (item: Conversation) => {
    if (visited.has(item.id)) return
    visited.add(item.id)
    ordered.push(item)
    for (const child of children.get(item.id) || []) append(child)
  }
  for (const item of items) if (!branchParent(item, byId)) append(item)
  // Preserve malformed legacy cycles and orphans without hiding conversations.
  for (const item of items) append(item)
  return ordered
}

function branchParent(item: Conversation, byId: Map<string, Conversation>): Conversation | undefined {
  if (!item.sideTask || !item.parentId || item.pinnedGlobal || item.pinnedWorkspace) return
  const parent = byId.get(item.parentId)
  if (!parent || parent.id === item.id || parent.archivedAt || parent.workspaceId !== item.workspaceId) return
  if (item.groupName && item.groupName !== parent.groupName) return
  return parent
}

export function conversationBranchDepth(item: Conversation, byId: Map<string, Conversation>): number {
  const visited = new Set([item.id])
  let depth = 0
  let parent = branchParent(item, byId)
  while (parent) {
    if (visited.has(parent.id)) return 0
    visited.add(parent.id)
    depth += 1
    parent = branchParent(parent, byId)
  }
  return Math.min(depth, 3)
}

function buildActivityConversationItems(conversations: Conversation[], scheduled: boolean): Conversation[] {
  return conversations
    .filter((conversation) => (
      !conversation.archivedAt
      && !isUnsentConversation(conversation)
      && Boolean(conversation.scheduledTaskId) === scheduled
    ))
    .map((conversation) => ({ conversation, time: Date.parse(recentConversationDate(conversation)) || 0 }))
    .sort((a, b) => b.time - a.time || a.conversation.id.localeCompare(b.conversation.id))
    .map(({ conversation }) => conversation)
}

export function buildRecentConversationItems(conversations: Conversation[]): Conversation[] {
  return buildActivityConversationItems(conversations, false)
}

export function buildScheduledConversationItems(conversations: Conversation[]): Conversation[] {
  return buildActivityConversationItems(conversations, true)
}

export function recentConversationDate(conversation: Conversation): string {
  return conversation.lastUserMessageAt ?? conversation.createdAt
}
