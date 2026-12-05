import { ui } from '@shared/ui-language'
import type { CodexDetection, CodexImportProgress } from '@shared/types'
import type { CodexImportSelection } from './CodexImportSelectionModal'

type ResourceKey = 'automations' | 'memories' | 'skills' | 'mcpServers' | 'plugins'

export function selectedCodexWorkspaces(detection: CodexDetection, selection: CodexImportSelection) {
  const selectedPaths = selection.selectedWorkspaces
    ? new Set(selection.selectedWorkspaces)
    : new Set(detection.workspaceItems.map((workspace) => workspace.path))
  return detection.workspaceItems.filter((workspace) => selectedPaths.has(workspace.path))
}

export function codexImportItems(detection: CodexDetection, selection: CodexImportSelection | null) {
  const resources: Array<{ key: ResourceKey; label: string; count: number }> = [
    { key: 'automations', label: ui("定时任务"), count: detection.automations },
    { key: 'memories', label: ui("记忆"), count: detection.memories },
    { key: 'skills', label: 'Skill', count: detection.skills },
    { key: 'mcpServers', label: ui("MCP 连接器"), count: detection.mcpServers },
    { key: 'plugins', label: ui("插件"), count: detection.plugins },
  ]
  if (!selection) {
    return [
      [ui("对话"), ui`${detection.allowedConversations} 条可导入 · 源数据 ${detection.conversations} 条`],
      [ui("工作区"), ui`${detection.allowedWorkspaces} 个可导入 · 源数据 ${detection.workspaces} 个`],
      [ui("定时任务"), ui`${detection.automations} 个任务定义 · 保留提示词与计划`],
      [ui("记忆"), ui`${detection.memories} 条记忆`],
      ['Skill', ui`${detection.skills} 个 Skill · 导入后自动注册`],
      [ui("MCP 连接器"), ui`${detection.mcpServers} 个连接器 · 无凭据自动启用`],
      [ui("插件"), ui`${detection.plugins} 个插件 · 按兼容性展示`],
    ] as const
  }

  const hasWorkspaces = selection.includeConversations !== false || selection.includeWorkspaces !== false
  const workspaces = hasWorkspaces ? selectedCodexWorkspaces(detection, selection) : []
  const conversationIds = selection.selectedConversationIds ? new Set(selection.selectedConversationIds) : null
  const explicitConversations = conversationIds ? detection.conversationItems?.filter(({ id }) => conversationIds.has(id)) : undefined
  const conversations = selection.includeConversations !== false
    ? explicitConversations?.length ?? workspaces.reduce((total, workspace) => total + workspace.conversations, 0)
    : 0
  const conversationWorkspaceCount = explicitConversations ? new Set(explicitConversations.map((item) => item.workspacePath)).size : workspaces.length
  const resourceDetails = resources.map(({ key, label, count }) => {
    const selected = selection.resources?.[key] !== false
    const selectedCount = selection.selectedResources?.[key]?.length ?? count
    const suffix = key === 'automations' ? ui("个任务定义")
      : key === 'memories' ? ui("条记忆")
        : key === 'skills' ? ui("个 Skill")
          : key === 'mcpServers' ? ui("个连接器") : ui("个插件")
    return [label, selected ? ui`本次导入 ${selectedCount} ${suffix}` : ui("本次不导入")] as const
  })
  return [
    [ui("对话"), selection.includeConversations !== false ? ui`本次导入 ${conversations} 条 · 来自 ${conversationWorkspaceCount} 个工作区` : ui("本次不导入")],
    [ui("工作区"), (selection.selectedConversationIds ? selection.includeWorkspaces !== false : hasWorkspaces) ? ui`本次已选 ${workspaces.length} 个 · 可导入共 ${detection.allowedWorkspaces} 个` : ui("本次不导入")],
    ...resourceDetails,
  ] as const
}

export function codexSelectionLabel(detection: CodexDetection, selection: CodexImportSelection | null): string {
  if (!selection) return ui("未选择导入条目")
  if (selection.selectedConversationIds) {
    const total = (selection.selectedWorkspaces?.length || 0) + selection.selectedConversationIds.length
      + Object.values(selection.selectedResources || {}).reduce((count, ids) => count + ids.length, 0)
    return ui`本次已选 ${total} 项`
  }
  const hasWorkspaces = selection.includeConversations !== false || selection.includeWorkspaces !== false
  if (!hasWorkspaces) return ui("仅导入所选资源")
  return ui`本次已选 ${selectedCodexWorkspaces(detection, selection).length} 个工作区`
}

export function codexImportPercent(progress: CodexImportProgress): number | undefined {
  if (progress.phase === 'completed') return 100
  if (!progress.total || progress.total <= 0) return undefined
  return Math.min(99, Math.max(0, Math.round(progress.current / progress.total * 100)))
}

export function codexImportRemainingMs(progress: CodexImportProgress, now: number): number | undefined {
  if (progress.phase === 'completed' || !progress.total || progress.current <= 0 || progress.current >= progress.total) return undefined
  const startedAt = Date.parse(progress.startedAt)
  if (!Number.isFinite(startedAt)) return undefined
  const elapsed = Math.max(0, now - startedAt)
  return elapsed / progress.current * (progress.total - progress.current)
}

export function formatCodexImportRemaining(durationMs: number): string {
  const seconds = Math.max(1, Math.ceil(durationMs / 1000))
  if (seconds < 60) return ui`${seconds} 秒`
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return ui`${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes ? ui`${hours} 小时 ${remainingMinutes} 分钟` : ui`${hours} 小时`
}
