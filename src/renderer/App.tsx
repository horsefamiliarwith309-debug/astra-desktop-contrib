import { ui } from '@shared/ui-language'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type TouchEvent, type WheelEvent } from 'react'
import { App as AntApp, Alert, Button, Checkbox, ConfigProvider, Drawer, Dropdown, Empty, Grid, Image, Input, Listy, Modal, Progress, Segmented, Select, Skeleton, Switch, Tabs, Tag, Tooltip, type MenuProps } from 'antd'
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  ArrowLeftOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  BookOutlined,
  BranchesOutlined,
  CheckCircleFilled,
  CheckSquareOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  CodeOutlined,
  MacCommandOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  FileTextOutlined,
  FlagOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  GlobalOutlined,
  ImportOutlined,
  InboxOutlined,
  HistoryOutlined,
  KeyOutlined,
  LoadingOutlined,
  LinkOutlined,
  MailOutlined,
  MenuOutlined,
  MessageOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  MoreOutlined,
  PushpinOutlined,
  PlusOutlined,
  PieChartOutlined,
  ReloadOutlined,
  RightOutlined,
  RollbackOutlined,
  SaveOutlined,
  SearchOutlined,
  SendOutlined,
  SettingOutlined,
  SmileOutlined,
  StopOutlined,
  StarFilled,
  TeamOutlined,
  ThunderboltOutlined,
  UploadOutlined,
  WarningFilled,
} from '@ant-design/icons'
import zhCN from 'antd/locale/zh_CN'
import zhTW from 'antd/locale/zh_TW'
import enUS from 'antd/locale/en_US'
import esES from 'antd/locale/es_ES'
import { getUiLanguage, productText, setUiLanguage, uiLanguageOptions, type UiLanguage } from '@shared/ui-language'
import { MAX_ATTACHMENT_TOTAL_BYTES, MAX_CONVERSATION_REFERENCES, MAX_FILE_ATTACHMENTS, MAX_PREVIEW_REFERENCES } from '@shared/constants'
import { classifyFile, FILE_ACCEPT, formatFileSize, maxBytesForFile } from '@shared/files'
import type { AuthInfo, AutomationState, ChatMessage, ComposerDraft, ComposerDraftPatch, ComposerPreviewReference, CodexDetection, CodexImportOptions, CodexImportProgress, Conversation, ConversationMetadataPatch, ConversationSearchResult, ConversationTarget, DesktopApi, DesktopSnapshot, DocumentPreview, ExternalCapabilities, FileAttachmentInput, InterjectionReceipt, McpTestResult, NotificationTarget, PermissionMode, SendMessageMode, SendShortcut, TaskCheckpoint, UpdateSnapshot, Workspace, WorkspaceMemory, WorkspaceMetadataPatch } from '@shared/types'
import { conversationTargetKey, VISIBLE_PERMISSION_MODES } from '@shared/types'
import { conversationModel, DEFAULT_ASTRA_MODEL, defaultSubagentModel } from '@shared/conversation-model'
import { DEFAULT_APPEARANCE, normalizeAppearance, resolveThemeMode, type AppearancePreferences, type ResolvedThemeMode } from '@shared/appearance'
import { normalizeCompletionSound } from '@shared/completion-sound'
import { AstraMark } from './AstraMark'
import { AppearanceSettings } from './AppearanceSettings'
import { ApprovalCard } from './ApprovalCard'
import { AutomationBar } from './AutomationBar'
import { BrowserPanel } from './BrowserPanel'
import { ContextDrawer } from './ContextDrawer'
import { WorkspaceTaskTemplates } from './WorkspaceTaskTemplates'
import { ConversationArtifacts } from './ConversationArtifacts'
import { ArtifactSearchPreview } from './ArtifactSearchPreview'
import type { ConversationArtifactResult } from '@shared/types'
import { CapabilityCenter } from './CapabilityCenter'
import { DocumentPanel } from './DocumentPanel'
import { ProjectQuickOpen } from './ProjectQuickOpen'
import { SubagentActivityRail } from './SubagentActivityRail'
import { conversationMentionAt } from './conversation-mentions'
import { isExternalLink, resolveDocumentPath, type LinkAction, type LinkActionContext } from './links'
import { buildConversationGroups, buildRecentConversationItems, buildScheduledConversationItems, buildWorkspaceConversationItems, conversationBranchDepth, recentConversationDate } from './conversation-groups'
import { UsageDashboard } from './UsageDashboard'
import { WorkspaceAppearanceModal } from './WorkspaceAppearanceModal'
import { WorkspaceIcon } from './WorkspaceIcon'
import { WorkspaceBriefingPanel } from './WorkspaceBriefingPanel'
import { ConversationReferenceModal } from './ConversationReferenceModal'
import { AstraImportModal } from './AstraImportModal'
import { ImportedCodexResources } from './ImportedCodexResources'
import { CodexImportSelectionModal, type CodexImportSelection } from './CodexImportSelectionModal'
import { AgentImportSettings } from './AgentImportSettings'
import { codexImportItems, codexImportPercent, codexImportRemainingMs, codexSelectionLabel, formatCodexImportRemaining } from './codex-import-view'
import { ConversationDispatchModal } from './ConversationDispatchModal'
import { CollaborationCenter } from './CollaborationCenter'
import { FileAccessControl } from './FileAccessControl'
import { BuildFossil, WycccMoment, WycccObservatory } from './WycccSecrets'
import { isWycccQuery, nextClickTimes, useWycccSecrets } from './wyccc-secrets'
import { UpdateSettings } from './UpdateSettings'
import { acceptSnapshot, applyMessageDelta } from './streamed-messages'
import { MemoryCenter } from './MemoryCenter'
import { NotificationSettings } from './NotificationCenter'
import { TaskInbox, TaskInboxButton } from './TaskInbox'
import { CompletionSoundSettings } from './CompletionSoundSettings'
import { MessageNavigation } from './MessageNavigation'
import { captureChatReadingPosition, type ChatReadingPosition } from './chat-reading-position'
import { MessageList } from './MessageList'
import { SideTaskContextCard } from './SideTaskContextCard'
import { TaskCheckpointCard } from './TaskCheckpointCard'
import { MessageSelectionExport } from './MessageSelectionExport'
import { formatReplyQuote, replyQuoteSources } from './reply-quote'
import { MESSAGE_PAGE_SIZE, messagePageEnd, messageWindowStart, nextVisibleMessageCount } from './message-window'
import { beginPendingConversationSelection, clearAcknowledgedConversationSelection, completePendingConversationSelection, failPendingConversationSelection, type PendingConversationSelection } from './conversation-selection'
import { createCompletionSoundPlayer } from './completion-sound-player'
import { messageCompletionKey, observeMessageCompletions, type MessageCompletionState } from './message-completion'
import { observeTaskCompletions, type TaskCompletionState } from './task-completion'
import { WorkCenter } from './WorkCenter'
import { ScheduledTasksCenter } from './ScheduledTasksCenter'
import { VoiceInput } from './VoiceInput'
import { VoicePermissionModal } from './VoicePermissionModal'
import { ImageAnnotationModal } from './ImageAnnotationModal'
import { PreviewReferenceTags } from './PreviewReferenceTags'
import { mergePreviewReferences, previewReferenceFiles, previewReferencePrompt } from './preview-references'
import { interjectionFeedbackLabel, type ComposerInterjectionFeedback } from './interjection-feedback'
import { voiceTranscriptInsertion } from './voice-input'
import { createAntTheme } from './theme'
import './styles.css'

declare global {
  interface Window {
    astraDesktop: DesktopApi
  }
}

const permissionLabels: Record<PermissionMode, string> = {
  get prompt() { return ui("每次询问") },
  get accept_edits() { return ui("自动允许编辑") },
  get plan() { return ui("只读规划") },
  get deny() { return ui("禁止工具") },
  get auto() { return ui("自动审批") },
  get bypass() { return ui("完全访问") },
}

function contextPressure(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined
  const percent = value >= 0 && value <= 1 ? value * 100 : value
  return percent > 0 && percent < 10 ? Number(percent.toFixed(1)) : Math.round(percent)
}

const permissionDescriptions: Record<PermissionMode, string> = {
  get prompt() { return ui("执行命令、修改文件或访问网络前始终询问") },
  get accept_edits() { return ui("自动允许工作区编辑，shell 和外部写入仍确认") },
  get plan() { return ui("只允许读取和调查，不修改文件") },
  get deny() { return ui("只对话，不允许工具") },
  get auto() { return ui("仅在检测到潜在风险时询问") },
  get bypass() { return ui("不再询问，可自由访问文件、终端和网络") },
}

function conversationDisplayTitle(conversation?: Conversation | null): string {
  if (!conversation || (conversation.title === 'New conversation' && !conversation.titleOverride)) return ui('新会话')
  return conversation.title
}

const promptTemplates = [
  { command: '/review', get label() { return ui("审查改动") }, get prompt() { return ui("检查当前 Git 改动，找出潜在问题、边界缺陷和缺失测试，并给出修改建议。") } },
  { command: '/plan', get label() { return ui("制定计划") }, get prompt() { return ui("为这个项目制定一个可执行的小步改进计划，包含实现顺序和验证方式。") } },
  { command: '/tests', get label() { return ui("补测试") }, get prompt() { return ui("结合现有测试体系，为当前改动补充必要测试，并说明覆盖的边界。") } },
  { command: '/explain', get label() { return ui("解释代码") }, get prompt() { return ui("梳理这个项目的核心结构和入口，解释关键模块如何协作。") } },
  { command: '/fix', get label() { return ui("修复问题") }, get prompt() { return ui("定位当前问题，修改相关代码，并运行必要的验证；遇到不确定处先说明依据。") } },
] as const

type PromptTemplate = (typeof promptTemplates)[number]

type PaletteItem = {
  id: string
  searchHit?: boolean
  section: string
  icon: ReactNode
  label: string
  detail: string
  run: () => void | Promise<void>
}

function timeLabel(value: string): string {
  const date = new Date(value)
  const today = new Date()
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString(getUiLanguage(), { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(getUiLanguage(), { month: '2-digit', day: '2-digit' })
}

async function readAttachment(file: File): Promise<FileAttachmentInput> {
  const definition = classifyFile(file.name, file.type)
  if (!definition) throw new Error(ui`暂不支持此文件类型：${file.name}`)
  const maxBytes = maxBytesForFile(file.name, definition.mimeType)
  if (file.size > maxBytes) throw new Error(definition.kind === 'image' ? ui("单张图片不能超过 5 MB。") : ui("单个文件不能超过 20 MB。"))
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error(ui`无法读取文件：${file.name}`))
    reader.readAsDataURL(file)
  })
  return { name: file.name || 'file', mimeType: definition.mimeType, size: file.size, dataUrl }
}

function totalAttachmentBytes(files: Array<{ size: number }>): number {
  return files.reduce((total, file) => total + file.size, 0)
}

type WorkspaceAction = 'pin' | 'rename' | 'appearance' | 'open' | 'archive' | 'remove'

const WORKSPACE_CONVERSATION_PREVIEW_COUNT = 15
const RECENT_CONVERSATION_PAGE_SIZE = 10

type RecentSidebarView = 'recent' | 'scheduled'

type SidebarDisplayGroup = {
  key: string
  label: string
  items: Conversation[]
  workspace?: Workspace
  recent?: boolean
  totalItems?: number
  collapsed?: boolean
  showAll?: boolean
}

const authLabels: Record<AuthInfo['state'], string> = {
  get checking() { return ui("正在检查 Astra CLI") },
  get no_cli() { return ui("未找到 Astra CLI") },
  get not_configured() { return ui("尚未登录 MOI") },
  get signed_out() { return ui("已退出本机 MOI") },
  get authorizing() { return ui("请在浏览器中完成登录") },
  get signing_out() { return ui("正在退出本机 MOI") },
  get signed_in() { return ui("已登录 MOI") },
  get refresh_in_progress() { return ui("正在刷新 MOI 凭证") },
  get reauthentication_required() { return ui("需要重新登录 MOI") },
  get error() { return ui("无法读取 MOI 登录状态") },
}

const moiLoginAvailable = (state: AuthInfo['state']) => (
  state === 'not_configured' || state === 'signed_out' || state === 'reauthentication_required' || state === 'error'
)

const Sidebar = memo(function Sidebar({
  snapshot,
  activeWorkspace,
  conversations,
  pendingConversationId,
  expandedWorkspaceIds,
  onToggleWorkspaceGroup,
  batchMode,
  selectedIds,
  onSelect,
  onWorkspace,
  onAdd,
  onNew,
  onOpenCapabilities,
  onOpenCollaboration,
  onOpenUsage,
  onOpenMemory,
  onOpenWork,
  onOpenScheduled,
  onSettings,
  onMoiLogin,
  onMoiLogout,
  update,
  updating,
  onUpdate,
  onCollapse,
  onClose,
  onLogo,
  onToggleBatch,
  onSelectionChange,
  onRename,
  onMoveGroup,
  onUpdateMetadata,
  onArchive,
  onDelete,
  onSideTask,
  onDelegate,
  onCopyId,
  onWorkspaceAction,
}: {
  snapshot: DesktopSnapshot
  activeWorkspace?: Workspace
  conversations: Conversation[]
  pendingConversationId?: string | null
  expandedWorkspaceIds: ReadonlySet<string>
  onToggleWorkspaceGroup: (id: string) => void
  batchMode: boolean
  selectedIds: string[]
  onSelect: (id: string, messageId?: string) => void
  onWorkspace: (id: string) => void
  onAdd: () => void
  onNew: () => void
  onOpenCapabilities: () => void
  onOpenCollaboration: () => void
  onOpenUsage: () => void
  onOpenMemory: () => void
  onOpenWork: () => void
  onOpenScheduled: () => void
  onSettings: () => void
  onMoiLogin: () => void
  onMoiLogout: () => void
  update?: UpdateSnapshot
  updating: boolean
  onUpdate: () => void
  onCollapse: () => void
  onClose?: () => void
  onLogo: () => void
  onToggleBatch: () => void
  onSelectionChange: (ids: string[]) => void
  onRename: (conversation: Conversation) => void
  onMoveGroup: (conversation: Conversation) => void
  onUpdateMetadata: (ids: string[], patch: ConversationMetadataPatch) => void
  onArchive: (ids: string[]) => void
  onDelete: (ids: string[]) => void
  onSideTask: (id: string) => void
  onDelegate: (conversation: Conversation) => void
  onCopyId: (id: string) => void
  onWorkspaceAction: (workspace: Workspace, action: WorkspaceAction) => void
}) {
  const [query, setQuery] = useState('')
  const [archivedView, setArchivedView] = useState(false)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)
  const [openWorkspaceMenuId, setOpenWorkspaceMenuId] = useState<string | null>(null)
  const [workspacePageSizes, setWorkspacePageSizes] = useState<Record<string, number>>({})
  const [recentView, setRecentView] = useState<RecentSidebarView>('recent')
  const [recentVisibleCount, setRecentVisibleCount] = useState(RECENT_CONVERSATION_PAGE_SIZE)
  const [scheduledVisibleCount, setScheduledVisibleCount] = useState(RECENT_CONVERSATION_PAGE_SIZE)
  const [searchResult, setSearchResult] = useState<{ query: string; authRevision: number; results: ConversationSearchResult[] } | null>(null)
  const searchById = useMemo(() => new Map(
    searchResult?.query === query.trim() && searchResult.authRevision === snapshot.authRevision
      ? searchResult.results.map((item) => [item.conversationId, item]) : [],
  ), [query, searchResult, snapshot.authRevision])
  const searchIds = useMemo(() => searchResult ? new Set(searchById.keys()) : null, [searchById, searchResult])
  useEffect(() => {
    const search = query.trim()
    if (!search) {
      setSearchResult(null)
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.astraDesktop.searchConversations(search, true).then((results) => {
        if (!cancelled) setSearchResult({ query: search, authRevision: snapshot.authRevision, results })
      }).catch(() => {
        if (!cancelled) setSearchResult(null)
      })
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, snapshot.authRevision])
  useEffect(() => {
    setArchivedView(false)
    setOpenMenuId(null)
    setOpenWorkspaceMenuId(null)
  }, [activeWorkspace?.id])
  useEffect(() => setQuery(''), [snapshot.authRevision])
  const conversationById = useMemo(() => new Map(conversations.map((item) => [item.id, item])), [conversations])
  const groups = useMemo(() => buildConversationGroups(conversations, activeWorkspace?.id, query, archivedView, searchIds), [conversations, activeWorkspace?.id, query, archivedView, searchIds, getUiLanguage()])
  const groupedView = !query.trim() && !archivedView
  const recentItems = useMemo(() => buildRecentConversationItems(conversations), [conversations])
  const scheduledItems = useMemo(() => buildScheduledConversationItems(conversations), [conversations])
  const workspaceItems = useMemo(() => new Map<string, Conversation[]>(
    snapshot.workspaces.map((workspace) => [workspace.id, buildWorkspaceConversationItems(conversations, workspace.id)] as const),
  ), [conversations, snapshot.workspaces])
  const activityItems = recentView === 'recent' ? recentItems : scheduledItems
  const activityVisibleCount = recentView === 'recent' ? recentVisibleCount : scheduledVisibleCount
  const recentGroup: SidebarDisplayGroup = {
    key: 'recent-activity',
    label: ui("最近"),
    recent: true,
    totalItems: activityItems.length,
    items: batchMode ? activityItems : activityItems.slice(0, activityVisibleCount),
  }
  const displayGroups: SidebarDisplayGroup[] = groupedView
    ? [
      ...snapshot.workspaces.map((workspace) => {
        const allItems = workspaceItems.get(workspace.id) || []
        const collapsed = !batchMode && !expandedWorkspaceIds.has(workspace.id)
        const visibleCount = workspacePageSizes[workspace.id] || WORKSPACE_CONVERSATION_PREVIEW_COUNT
        const showAll = batchMode || visibleCount >= allItems.length
        return {
          key: `workspace:${workspace.id}`,
          label: workspace.name,
          workspace,
          totalItems: allItems.length,
          collapsed,
          showAll,
          items: collapsed ? [] : showAll ? allItems : allItems.slice(0, visibleCount),
        }
      }),
      ...(recentItems.length + scheduledItems.length > 0 ? [recentGroup] : []),
    ]
    : groups
  const displayedIds = displayGroups.flatMap((group) => group.items.map((conversation) => conversation.id))
  const selected = new Set(selectedIds)
  const workspaceNames = new Map(snapshot.workspaces.map((workspace) => [workspace.id, workspace.name]))
  const restoreMenuFocus = (selector: string) => {
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLButtonElement>(selector)?.focus()
    })
  }
  const toggleSelection = (id: string) => {
    onSelectionChange(selected.has(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id])
  }
  const navigationItems: MenuProps['items'] = [
    { key: 'work', label: ui("目标与任务"), icon: <FlagOutlined /> },
    { key: 'scheduled', label: ui("定时任务"), icon: <ClockCircleOutlined /> },
    { key: 'memory', label: ui("项目资料"), icon: <BookOutlined /> },
    { type: 'divider' },
    { type: 'divider' },
    { key: 'capabilities', label: ui("能力中心"), icon: <AppstoreOutlined /> },
    { key: 'collaboration', label: ui("协作中心"), icon: <TeamOutlined /> },
    { key: 'usage', label: ui("Token 用量"), icon: <BarChartOutlined /> },
  ]
  const openNavigationItem = (key: string) => {
    if (key === 'work') onOpenWork()
    else if (key === 'scheduled') onOpenScheduled()
    else if (key === 'memory') onOpenMemory()
    else if (key === 'capabilities') onOpenCapabilities()
    else if (key === 'collaboration') onOpenCollaboration()
    else if (key === 'usage') onOpenUsage()
  }
  const renderWorkspaceHeader = (workspace: Workspace, collapsed: boolean) => {
    const active = workspace.id === activeWorkspace?.id
    const unavailable = workspace.available === false
    const running = snapshot.runningConversationIds.some((id) => snapshot.conversations.find((conversation) => conversation.id === id)?.workspaceId === workspace.id)
    const hasActiveConversations = snapshot.conversations.some((conversation) => conversation.workspaceId === workspace.id && !conversation.archivedAt)
    const menuItems: MenuProps['items'] = [
      { key: 'pin', label: workspace.pinned ? ui("取消置顶") : ui("置顶"), icon: <PushpinOutlined /> },
      { key: 'rename', label: ui("重命名"), icon: <EditOutlined /> },
      { key: 'appearance', label: ui("设置表情与外观"), icon: <SmileOutlined /> },
      { key: 'open', label: ui("在 Finder 中显示"), icon: <FolderOpenOutlined />, disabled: unavailable },
      { type: 'divider' },
      { key: 'archive', label: ui("归档工作区内会话"), icon: <InboxOutlined />, disabled: running || !hasActiveConversations },
      { key: 'remove', label: ui("移除工作区"), icon: <DeleteOutlined />, danger: true, disabled: running || snapshot.workspaces.length <= 1 },
    ]
    const header = (
        <div
          className={`workspace-group-header ${active ? 'active' : ''} ${openWorkspaceMenuId === workspace.id ? 'menu-open' : ''}`}
          data-workspace-id={workspace.id}
          onContextMenu={(event) => { event.preventDefault(); setOpenMenuId(null); setOpenWorkspaceMenuId(workspace.id) }}
        >
          <Tooltip title={<span><strong>{workspace.name}</strong><br />{unavailable ? ui("目录不可用 · ") : ''}{workspace.path}</span>}>
            <Button
              type="text"
              icon={<WorkspaceIcon workspace={workspace} />}
              aria-label={ui`切换工作区 ${workspace.name}${unavailable ? ui("，目录不可用") : ''}`}
              aria-current={active ? 'page' : undefined}
              onClick={() => onWorkspace(workspace.id)}
              onKeyDown={(event) => {
                if (event.shiftKey && event.key === 'F10') {
                  event.preventDefault()
                  setOpenMenuId(null); setOpenWorkspaceMenuId(workspace.id)
                }
              }}
              className="workspace-group-select"
            >
              <span className="workspace-group-name">{workspace.name}</span>
            </Button>
          </Tooltip>
          <span className="workspace-group-status">
            {workspace.pinned && <PushpinOutlined aria-label={ui("已置顶")} />}
            {unavailable && <WarningFilled aria-label={ui("目录不可用")} />}
          </span>
          <Button
            type="text"
            size="small"
            icon={<MoreOutlined />}
            aria-label={ui`工作区菜单 ${workspace.name}`}
            aria-haspopup="menu"
            aria-expanded={openWorkspaceMenuId === workspace.id}
            className="workspace-group-menu-button"
            onClick={() => { setOpenMenuId(null); setOpenWorkspaceMenuId(workspace.id) }}
          />
          <Button
            type="text"
            size="small"
            icon={collapsed ? <RightOutlined /> : <DownOutlined />}
            aria-label={ui`${collapsed ? ui("展开") : ui("收起")}工作区 ${workspace.name}`}
            aria-expanded={!collapsed}
            className="workspace-group-toggle"
            onClick={() => { onToggleWorkspaceGroup(workspace.id); setWorkspacePageSizes((current) => ({ ...current, [workspace.id]: WORKSPACE_CONVERSATION_PREVIEW_COUNT })) }}
          />
        </div>
    )
    if (openWorkspaceMenuId !== workspace.id) return header
    return (
      <Dropdown
        autoFocus
        open={openWorkspaceMenuId === workspace.id}
        onOpenChange={(open) => { if (open) setOpenMenuId(null); else restoreMenuFocus(`[data-workspace-id="${CSS.escape(workspace.id)}"] .workspace-group-menu-button`); setOpenWorkspaceMenuId((current) => open ? workspace.id : current === workspace.id ? null : current) }}
        trigger={['contextMenu']}
        placement="bottomLeft"
        classNames={{ root: `workspace-menu-overlay workspace-menu-${workspace.id}` }}
        menu={{ items: menuItems, onClick: ({ key }) => {
          setOpenWorkspaceMenuId(null)
          onWorkspaceAction(workspace, key as WorkspaceAction)
        } }}
      >
        {header}
      </Dropdown>
    )
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <button type="button" className="brand-mark brand-mark-button" aria-label={ui("Astra 标记")} onClick={onLogo}><AstraMark size={22} /></button>
        <div className="sidebar-brand-copy">
          <strong>Astra</strong>
          <span>{activeWorkspace?.name || ui("选择工作区")}</span>
        </div>
        <Dropdown
          trigger={['click']}
          placement="bottomLeft"
          classNames={{ root: 'app-navigation-menu' }}
          menu={{ items: navigationItems, onClick: ({ key }) => openNavigationItem(key) }}
        >
          <Tooltip title={ui("应用功能")}><Button type="text" icon={<AppstoreOutlined />} aria-label={ui("打开应用功能")} className="sidebar-app-menu" /></Tooltip>
        </Dropdown>
        {onClose
          ? <Button type="text" icon={<CloseOutlined />} aria-label={ui("关闭导航")} onClick={onClose} className="mobile-close" />
          : <Tooltip title={ui("收起对话面板")}><Button type="text" icon={<MenuFoldOutlined />} aria-label={ui("收起对话面板")} onClick={onCollapse} className="sidebar-collapse" /></Tooltip>}
      </div>
      <div className="sidebar-actions">
        <Button type="primary" block icon={<PlusOutlined />} onClick={onNew} className="new-chat-button">{ui("新建会话")}</Button>
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined />}
          placeholder={ui("搜索所有工作区会话")}
          aria-label={ui("搜索所有工作区会话")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="conversation-search"
        />
      </div>
      <div className="conversation-heading">
        <span>{archivedView ? ui("已归档") : query.trim() ? ui("搜索") : ui("项目")}</span>
        <div className="conversation-heading-actions">
          <span>{groupedView ? snapshot.workspaces.length : displayedIds.length}</span>
          {!archivedView && <Tooltip title={ui("批量操作")}><Button type="text" size="small" icon={<CheckSquareOutlined />} aria-label={ui("批量操作")} onClick={onToggleBatch} /></Tooltip>}
          <Tooltip title={archivedView ? ui("返回对话") : ui("查看已归档")}><Button type="text" size="small" icon={<InboxOutlined />} aria-label={archivedView ? ui("返回对话") : ui("查看已归档")} onClick={() => { if (batchMode) onToggleBatch(); setArchivedView((value) => !value); setOpenMenuId(null) }} /></Tooltip>
          {groupedView && <Tooltip title={ui("添加或新建工作区")}><Button type="text" size="small" icon={<PlusOutlined />} aria-label={ui("添加或新建工作区")} onClick={onAdd} /></Tooltip>}
        </div>
      </div>
      {batchMode && !archivedView && (
        <div className="batch-toolbar" aria-label={ui("批量会话操作")}>
          <span>{ui("已选") + " "}{selectedIds.length}{" " + ui("项")}</span>
          <Button size="small" onClick={() => onSelectionChange([...new Set([...selectedIds, ...displayedIds])])}>{ui("全选")}</Button>
          <Button size="small" onClick={() => onSelectionChange([])}>{ui("清空")}</Button>
          <Button size="small" icon={<PushpinOutlined />} disabled={selectedIds.length === 0} onClick={() => onUpdateMetadata(selectedIds, { pinnedWorkspace: true })}>{ui("置顶")}</Button>
          <Button size="small" icon={<InboxOutlined />} disabled={selectedIds.length === 0} onClick={() => onArchive(selectedIds)}>{ui("归档")}</Button>
          <Button size="small" danger icon={<DeleteOutlined />} disabled={selectedIds.length === 0} onClick={() => onDelete(selectedIds)}>{ui("删除")}</Button>
          <Button size="small" type="primary" onClick={onToggleBatch}>{ui("完成")}</Button>
        </div>
      )}
      <nav
        className={`conversation-list ${groupedView ? 'workspace-group-list' : ''}`}
        aria-label={groupedView ? ui("工作区与会话") : ui("会话列表")}
        onScroll={(event) => {
          const element = event.currentTarget
          if (!groupedView || batchMode) return
          if (element.scrollHeight - element.scrollTop - element.clientHeight > 80) return
          if (recentView === 'recent' && recentVisibleCount < recentItems.length) {
            setRecentVisibleCount((count) => Math.min(count + RECENT_CONVERSATION_PAGE_SIZE, recentItems.length))
          }
          if (recentView === 'scheduled' && scheduledVisibleCount < scheduledItems.length) {
            setScheduledVisibleCount((count) => Math.min(count + RECENT_CONVERSATION_PAGE_SIZE, scheduledItems.length))
          }
        }}
      >
        {displayGroups.filter((group) => group.workspace || group.recent || group.items.length > 0).map((group) => (
          <section className={group.workspace ? `workspace-group ${group.collapsed ? 'is-collapsed' : ''}` : `conversation-group ${group.recent ? 'recent-conversation-group' : ''}`} key={group.key} aria-label={group.label}>
            {group.workspace ? renderWorkspaceHeader(group.workspace, Boolean(group.collapsed)) : group.recent ? (
              <h2 className="recent-conversation-heading">
                <Segmented
                  block
                  size="small"
                  value={recentView}
                  onChange={(value) => setRecentView(value as RecentSidebarView)}
                  options={[
                    { value: 'recent', label: ui("最近") },
                    { value: 'scheduled', label: ui("最近定时任务") },
                  ]}
                  aria-label={ui("最近")}
                />
              </h2>
            ) : <h2>{group.label}</h2>}
            {group.items.map((conversation) => {
              const branchDepth = group.workspace ? conversationBranchDepth(conversation, conversationById) : 0
              const parent = conversation.parentId ? conversationById.get(conversation.parentId) : undefined
              const menuId = `${group.key}:${conversation.id}`
              const isRunning = snapshot.runningConversationIds.includes(conversation.id)
              const activityDate = group.recent ? recentConversationDate(conversation) : conversation.updatedAt
              const rowClassName = `conversation-item branch-depth-${branchDepth} ${(pendingConversationId ?? snapshot.settings.activeConversationId) === conversation.id ? 'active' : ''} ${isRunning ? 'is-running' : ''} ${openMenuId === menuId ? 'menu-open' : ''} ${selected.has(conversation.id) ? 'is-selected' : ''} ${conversation.unread ? 'is-unread' : ''}`
              const menuItems: MenuProps['items'] = [
                { key: 'rename', label: ui("重命名"), icon: <EditOutlined /> },
                { key: 'batch', label: batchMode ? ui("退出批量操作") : ui("批量操作"), icon: <CheckSquareOutlined /> },
                { key: 'pin-global', label: conversation.pinnedGlobal ? ui("取消全局置顶") : ui("全局置顶"), icon: <PushpinOutlined /> },
                { key: 'pin-workspace', label: conversation.pinnedWorkspace ? ui("取消工作区置顶") : ui("工作区内置顶"), icon: <PushpinOutlined /> },
                { key: 'group', label: ui("移动到分组"), icon: <FolderOutlined /> },
                { key: 'unread', label: conversation.unread ? ui("标记为已读") : ui("标记为未读"), icon: <MailOutlined /> },
                { key: 'side-task', label: ui("开始侧边任务"), icon: <BranchesOutlined /> },
                { key: 'delegate', label: ui("向此会话派发任务"), icon: <SendOutlined />, disabled: (pendingConversationId ?? snapshot.settings.activeConversationId) === conversation.id || Boolean(conversation.archivedAt) || Boolean(conversation.sideTask) },
                {
                  key: 'more',
                  label: ui("更多"),
                  icon: <MoreOutlined />,
                  children: [
                    { key: 'copy-id', label: ui("复制会话 ID"), icon: <CopyOutlined /> },
                    ...(conversation.unread ? [{ key: 'mark-read', label: ui("清除未读"), icon: <MailOutlined /> }] : []),
                    ...(conversation.archivedAt ? [{ key: 'restore', label: ui("恢复归档"), icon: <RollbackOutlined /> }] : []),
                  ],
                },
                { type: 'divider' },
                conversation.archivedAt
                  ? { key: 'restore-main', label: ui("恢复归档"), icon: <RollbackOutlined /> }
                  : { key: 'archive', label: isRunning ? ui("归档（请先停止任务）") : ui("归档"), icon: <InboxOutlined />, disabled: isRunning },
                { key: 'delete', label: isRunning ? ui("永久删除（请先停止任务）") : ui("永久删除"), icon: <DeleteOutlined />, danger: true, disabled: isRunning },
              ]
              const content = (
                <>
                  {batchMode && <Checkbox checked={selected.has(conversation.id)} aria-label={ui`选择会话 ${conversation.title}`} onClick={(event) => event.stopPropagation()} onChange={() => toggleSelection(conversation.id)} />}
                  <button
                    type="button"
                    className="conversation-select"
                    onClick={() => batchMode ? toggleSelection(conversation.id) : onSelect(conversation.id)}
                    title={conversationDisplayTitle(conversation)}
                    aria-current={(pendingConversationId ?? snapshot.settings.activeConversationId) === conversation.id ? 'page' : undefined}
                  >
                    {conversation.scheduledTaskId ? <ClockCircleOutlined title={ui("定时任务")} /> : conversation.sideTask ? <Tooltip title={parent ? ui`分支来源：${parent.title}` : ui("会话分支")}><BranchesOutlined aria-label={parent ? ui`分支来源：${parent.title}` : ui("会话分支")} /></Tooltip> : <MessageOutlined />}
                    <span className="conversation-title">{conversationDisplayTitle(conversation)}</span>
                    {(conversation.pinnedGlobal || conversation.pinnedWorkspace) && <PushpinOutlined className="conversation-pin" />}
                    {conversation.source === 'codex' && <small className="conversation-source">Codex</small>}
                    {conversation.source !== 'codex' && conversation.resumeUnavailable && <small className="conversation-source">{ui("只读")}</small>}
                  {query.trim() && conversation.workspaceId !== activeWorkspace?.id && (
                    <small className="conversation-source">{workspaceNames.get(conversation.workspaceId) || ui("其他工作区")}</small>
                  )}
                  </button>
                  {conversation.unread && <span className="conversation-unread-dot" aria-label={ui("未读")} />}
                  {isRunning && <LoadingOutlined className="conversation-running" spin title={snapshot.reconnectingConversations?.some((item) => item.conversationId === conversation.id) ? ui("正在重连") : ui("运行中")} aria-label={snapshot.reconnectingConversations?.some((item) => item.conversationId === conversation.id) ? ui("正在重连") : ui("运行中")} />}
                  {!batchMode && <Button type="text" size="small" icon={<MoreOutlined />} aria-label={ui`会话菜单 ${conversation.title}`} aria-haspopup="menu" aria-expanded={openMenuId === menuId} className="conversation-menu-button" onClick={(event) => { event.stopPropagation(); setOpenWorkspaceMenuId(null); setOpenMenuId(menuId) }} />}
                  <time dateTime={activityDate}>{timeLabel(activityDate)}</time>
                </>
              )
              if (batchMode) return <div key={conversation.id} className={rowClassName}>{content}</div>
              const row = <div key={conversation.id} className={rowClassName} data-conversation-id={conversation.id} data-menu-id={menuId} data-parent-conversation-id={branchDepth ? conversation.parentId : undefined} onContextMenu={(event) => { event.preventDefault(); setOpenWorkspaceMenuId(null); setOpenMenuId(menuId) }}>{content}</div>
              if (openMenuId !== menuId) {
                const hits = searchById.get(conversation.id)?.hits
                return hits?.length ? (
                  <div key={conversation.id}>
                    {row}
                    <ul className="conversation-search-hits" aria-label={ui("命中的消息")}>
                      {hits.map((hit) => (
                        <li key={hit.messageId}>
                          <button type="button" title={hit.snippet} onClick={() => onSelect(conversation.id, hit.messageId)}>{hit.snippet}</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : row
              }
              return (
                <Dropdown
                  key={conversation.id}
                  autoFocus
                  open={openMenuId === menuId}
                  onOpenChange={(open) => { if (open) setOpenWorkspaceMenuId(null); else restoreMenuFocus(`[data-menu-id="${CSS.escape(menuId)}"] .conversation-menu-button`); setOpenMenuId((current) => open ? menuId : current === menuId ? null : current) }}
                  trigger={['contextMenu']}
                  classNames={{ root: 'conversation-menu-overlay' }}
                  menu={{ items: menuItems, onClick: ({ key }) => {
                    setOpenMenuId(null)
                    if (key === 'rename') onRename(conversation)
                    else if (key === 'batch') onToggleBatch()
                    else if (key === 'pin-global') onUpdateMetadata([conversation.id], { pinnedGlobal: !conversation.pinnedGlobal })
                    else if (key === 'pin-workspace') onUpdateMetadata([conversation.id], { pinnedWorkspace: !conversation.pinnedWorkspace })
                    else if (key === 'group') onMoveGroup(conversation)
                    else if (key === 'unread') onUpdateMetadata([conversation.id], { unread: !conversation.unread })
                    else if (key === 'mark-read') onUpdateMetadata([conversation.id], { unread: false })
                    else if (key === 'side-task') onSideTask(conversation.id)
                    else if (key === 'delegate') onDelegate(conversation)
                    else if (key === 'copy-id') onCopyId(conversation.id)
                    else if (key === 'archive') onArchive([conversation.id])
                    else if (key === 'restore' || key === 'restore-main') onUpdateMetadata([conversation.id], { archivedAt: null })
                    else if (key === 'delete') onDelete([conversation.id])
                  } }}
                >
                  {row}
                </Dropdown>
              )
            })}
            {group.recent && !group.collapsed && !batchMode && group.items.length < (group.totalItems || 0) && (
              <Button type="text" className="workspace-show-more" onClick={() => (recentView === 'recent' ? setRecentVisibleCount : setScheduledVisibleCount)((count) => Math.min(count + RECENT_CONVERSATION_PAGE_SIZE, group.totalItems || 0))}>{ui`展示更早的会话（还有 ${(group.totalItems || 0) - group.items.length} 条）`}</Button>
            )}
            {group.workspace && !group.collapsed && group.totalItems === 0 && (
              <div className="workspace-conversation-empty">{ui("暂无会话")}</div>
            )}
            {group.workspace && !group.collapsed && !batchMode && (group.totalItems || 0) > WORKSPACE_CONVERSATION_PREVIEW_COUNT && (
              <Button type="text" className="workspace-show-more" onClick={() => setWorkspacePageSizes((current) => ({
                ...current,
                [group.workspace!.id]: group.showAll ? WORKSPACE_CONVERSATION_PREVIEW_COUNT : group.items.length + WORKSPACE_CONVERSATION_PREVIEW_COUNT,
              }))}>
                {group.showAll ? ui("收起到前 15 条") : ui`展示更多（还有 ${(group.totalItems || 0) - group.items.length} 条）`}
              </Button>
            )}
          </section>
        ))}
        {!groupedView && groups.every((group) => group.items.length === 0) && (
          <Empty
            className="conversation-empty"
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={query.trim() ? ui("没有匹配的会话") : ui("没有已归档会话")}
          />
        )}
      </nav>
      <div className="sidebar-footer">
        {snapshot.auth.state === 'signed_in' ? (
          <Dropdown trigger={['click']} placement="topLeft" menu={{
            items: [
              { key: 'switch', label: ui("切换 MOI 账号"), onClick: onMoiLogin },
              { key: 'settings', label: ui("连接设置"), onClick: onSettings },
              { key: 'logout', label: ui("退出本机 MOI 登录"), danger: true, onClick: onMoiLogout },
            ],
          }}>
            <button type="button" className="account-row" aria-label={ui("MOI 账号菜单")} title={snapshot.auth.session?.subject}>
              <span className="account-dot online" />
              <span>{snapshot.auth.session?.subject}</span>
              <DownOutlined />
            </button>
          </Dropdown>
        ) : (
          <button type="button" className="account-row" onClick={moiLoginAvailable(snapshot.auth.state) ? onMoiLogin : onSettings}>
            <span className="account-dot" />
            <span>{moiLoginAvailable(snapshot.auth.state) ? ui("登录并连接") : authLabels[snapshot.auth.state]}</span>
            <SettingOutlined />
          </button>
        )}
        <div className="version-row desktop-version-row">
          <span>Astra Desktop {snapshot.build?.appVersion || update?.currentVersion}</span>
          {update && (update.canDownload || update.canInstall || updating) && (
            <Tooltip title={updating ? ui("正在下载并准备更新") : ui`升级至 ${update.availableVersion}`}>
              <Button
                className="sidebar-update-hint"
                type="text"
                size="small"
                icon={<DownloadOutlined />}
                loading={updating}
                aria-label={updating ? ui("正在升级") : ui`升级至 ${update.availableVersion}`}
                onClick={onUpdate}
              >
                {updating ? (update.progress ? `${Math.floor(update.progress.percent)}%` : ui("升级中")) : ui("升级")}
              </Button>
            </Tooltip>
          )}
        </div>
        <div className="version-row">Astra CLI {snapshot.astraVersion || ui("检测中")}</div>
      </div>
    </aside>
  )
})

function DataImportView({
  snapshot,
  detection,
  detecting,
  importing,
  importProgress,
  onBack,
  onDetect,
  onImportAstra,
  onImportCodex,
  onResetCodex,
  onOpenFolder,
}: {
  snapshot: DesktopSnapshot
  detection: CodexDetection | null
  detecting: boolean
  importing: boolean
  importProgress: CodexImportProgress | null
  onBack: () => void
  onDetect: (includeArchived?: boolean) => void
  onImportAstra: () => void
  onImportCodex: (options: CodexImportOptions) => void
  onResetCodex: () => void
  onOpenFolder: () => void
}) {
  const [includeArchived, setIncludeArchived] = useState(false)
  const [selectionOpen, setSelectionOpen] = useState(false)
  const [recordsOpen, setRecordsOpen] = useState(false)
  const [customSelection, setCustomSelection] = useState<CodexImportSelection | null>(null)
  const [progressNow, setProgressNow] = useState(Date.now())
  useEffect(() => {
    if (!importing) return
    setProgressNow(Date.now())
    const timer = window.setInterval(() => setProgressNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [importing])
  const codexItems = detection ? codexImportItems(detection, customSelection) : []
  const progressPercent = importProgress ? codexImportPercent(importProgress) : undefined
  const remainingMs = importProgress ? codexImportRemainingMs(importProgress, progressNow) : undefined
  const progressPhase = importProgress ? {
    preparing: ui("正在读取 Codex 数据"),
    conversations: ui("正在导入对话"),
    workspaces: ui("正在导入工作区"),
    resources: ui("正在导入所选资源"),
    saving: ui("正在保存导入结果"),
    finalizing: ui("正在完成导入"),
    completed: ui("导入完成"),
  }[importProgress.phase] : ''
  const progressDetail = importProgress?.phase === 'conversations'
    ? ui`已处理 ${importProgress.phaseCurrent || 0} / ${importProgress.phaseTotal || 0} 条对话`
    : importProgress?.phase === 'workspaces'
      ? ui`已处理 ${importProgress.phaseCurrent || 0} / ${importProgress.phaseTotal || 0} 个工作区`
      : importProgress?.phase === 'resources'
        ? ui("正在写入选中的资源副本并激活可用配置")
        : importProgress?.phase === 'saving'
          ? ui("正在保存会话索引与导入摘要")
          : importProgress?.phase === 'finalizing'
            ? ui("正在写入工作区记忆并刷新导入结果")
            : importProgress?.phase === 'completed'
              ? ui("所有选中内容均已处理")
              : ui("正在统计需要导入的内容")
  const progressTiming = importProgress?.phase === 'completed'
    ? ui("处理完成")
    : remainingMs !== undefined
      ? ui`预计还需约 ${formatCodexImportRemaining(remainingMs)}`
      : importProgress?.phase === 'saving' || importProgress?.phase === 'finalizing'
        ? ui("即将完成")
        : ui("正在估算剩余时间")
  return (
    <div className="import-view">
      <header className="main-header import-header">
        <div className="header-title">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label={ui("返回聊天")} onClick={onBack} />
          <div><h1>{ui("数据导入")}</h1><div className="header-subtitle">{ui("从其他应用导入新增内容")}</div></div>
        </div>
        <Button icon={<ReloadOutlined />} loading={detecting} onClick={() => onDetect(includeArchived)}>{ui("重新检测")}</Button>
      </header>
      {recordsOpen && <Drawer open title={ui("查看 Codex 导入记录")} size="min(800px, 100vw)" onClose={() => setRecordsOpen(false)}>
        <ImportedCodexResources />
      </Drawer>}
      <div className="import-scroll">
        <div className="import-intro">
          <h2>{ui("把已有工作带到 Astra Desktop")}</h2>
          <p>{ui("手动导入已有对话和所选资源，导入期间只读来源数据。")}</p>
        </div>
        <section className="import-section">
          <div className="import-section-heading"><h3>{ui("从应用导入")}</h3><span>{ui("手动快照 · 可重复导入新增内容")}</span></div>
          <div className="import-source-list">
            <div className="import-source-card">
              <div className="import-source-main">
                <div className="source-logo astra-logo"><AstraMark size={25} /></div>
                <div className="source-copy"><strong>Astra CLI</strong><span>{ui("本地 JSONL 会话历史")}</span></div>
                <span className="source-selection">{ui("按会话选择")}</span>
                <Button type="primary" onClick={onImportAstra}>{ui("选择并导入")}</Button>
              </div>
              <div className="source-detail"><CheckCircleFilled /><span>{ui("会话消息、工具调用与 Token 用量")}</span></div>
            </div>
            <div className="import-source-card codex-source-card">
              <div className="import-source-main">
                <div className="source-logo codex-logo"><CodeOutlined /></div>
                <div className="source-copy">
                  <strong>Codex</strong>
                  <span>{detection?.available === false ? ui("未检测到本地 Codex 数据") : ui("轻量导入 · 普通项目沿用原目录，续聊时的文件修改写入该目录。")}</span>
                </div>
                <span className="source-selection">{detection ? codexSelectionLabel(detection, customSelection) : ui("全部内容")}</span>
                <Button type={customSelection ? "default" : "primary"} disabled={!detection?.available || importing} onClick={() => setSelectionOpen(true)}>{customSelection ? ui("修改选择") : ui("选择内容")}</Button>
                {customSelection && <Button type="primary" loading={importing} disabled={!detection?.available} onClick={() => onImportCodex({ includeArchived, ...customSelection })}>{ui("导入数据")}</Button>}
              </div>
              {importing && importProgress && (
                <div className="codex-import-progress" aria-live="polite" aria-busy={importProgress.phase !== 'completed'}>
                  <div className="codex-import-progress-heading"><strong>{progressPhase}</strong><span>{progressTiming}</span></div>
                  {progressPercent === undefined ? (
                    <div className="codex-import-progress-wait"><LoadingOutlined spin /><span>{ui("正在确定导入数量")}</span></div>
                  ) : <Progress percent={progressPercent} status="active" size="small" />}
                  <div className="codex-import-progress-detail">{progressDetail}</div>
                </div>
              )}
              <div className="codex-import-grid">
                {codexItems.map(([label, detail]) => (
                  <div className="codex-import-item" key={label}><CheckCircleFilled /><span><strong>{label}</strong><small>{detail}</small></span></div>
                ))}
              </div>
              <div className="source-detail"><Checkbox checked={includeArchived} onChange={(event) => { setIncludeArchived(event.target.checked); onDetect(event.target.checked) }}>{ui("同时导入 Codex 已归档会话")}</Checkbox><span>{ui("默认仅导入活跃会话；勾选后本次导入包含归档副本，不会改变 Codex 的归档状态。")}</span></div>
              <div className="source-detail codex-workspace-mode">
                <span>{ui("Git worktree 会另建独立工作区，保留跟踪文件和未忽略的成果。")}</span>
              </div>
              <div className="source-detail"><Button type="link" onClick={() => setRecordsOpen(true)}>{ui("查看 Codex 导入记录")}</Button></div>
              <div className="source-detail"><Button type="text" danger disabled={importing} icon={<DeleteOutlined />} onClick={onResetCodex}>{ui("清除已导入的 Codex 数据")}</Button></div>
              <div className="source-detail"><CheckCircleFilled /><span>{ui("对话历史保存在 Astra。工作目录不可用时，仍可查看已导入的历史。")}</span></div>
              {detection && detection.metadataOnlyConversations > 0 && (
                <div className="source-detail warning"><span>{ui("源数据中有") + " "}{detection.metadataOnlyConversations}{" " + ui("条记录仅有 Codex 元数据；保留工作区内的此类记录只导入标题与摘要。")}</span></div>
              )}
              {detection && detection.unavailableWorkspaces > 0 && (
                <div className="source-detail warning"><span>{ui("检测到") + " "}{detection.unavailableWorkspaces}{" " + ui("个历史工作区目录已不存在。")}</span></div>
              )}
            </div>
          </div>
        </section>
        <AgentImportSettings />
        <div className="import-safety"><CheckCircleFilled /><span>{ui("全局 Skill 可导入 Astra，专用 worktree 可同时导入工作区 Skill。MCP 凭据需手动补充，Codex 插件和定时任务作为记录保留。")}</span></div>
        {snapshot.codexImport && (
          <>
            <div className="import-last-summary">
              <span>{ui("上次导入：")}{new Date(snapshot.codexImport.importedAt).toLocaleString(getUiLanguage())}{snapshot.codexImport.resources ? ui` · 已激活 ${snapshot.codexImport.resources.skills.activated} 个 Skill、${snapshot.codexImport.resources.mcpServers.activated} 个 MCP` : ''}</span>
              <Button type="link" onClick={onOpenFolder}>{ui("打开快照目录")}</Button>
            </div>
            {Boolean(snapshot.codexImport.resources?.warnings.length) && <Alert type="warning" showIcon
              title={ui("导入结果")}
              description={<ul>{snapshot.codexImport.resources?.warnings.map((warning, index) => <li key={index}>{productText(warning)}</li>)}</ul>}
            />}
          </>
        )}
      </div>
      {detection && (
        <CodexImportSelectionModal
          open={selectionOpen}
          detection={detection}
          initialSelection={customSelection}
          onCancel={() => setSelectionOpen(false)}
          onConfirm={(selection) => {
            setCustomSelection(selection)
            setSelectionOpen(false)
          }}
        />
      )}
    </div>
  )
}

interface WorkspaceAppProps {
  resolvedMode: ResolvedThemeMode
  onAppearanceChange: (value: AppearancePreferences) => void
  onUiLanguageChange: (value?: UiLanguage) => void
}

type DraftReference = Pick<ConversationSearchResult, 'conversationId' | 'title' | 'workspaceName'>
type ComposerMentionOption = {
  id: string
  title: string
  detail?: string
  group: 'files' | 'memory' | 'templates' | 'conversations'
  text?: string
  reference?: DraftReference
  attach?: true
}
type ComposerFocusRequest = {
  conversationId: string
  navigation: number
  authRevision: number
  trigger: Element | null
  fromDrawer: boolean
  fromPalette: boolean
}

const EMPTY_COMPOSER: ComposerDraft = { text: '', files: [], references: [], previewReferences: [] }
const MENTION_LIST_ID = 'composer-conversation-mentions'
const NEXT_MESSAGE_SUGGESTION_ID = 'composer-next-message-suggestion'

function WorkspaceApp({ resolvedMode, onAppearanceChange, onUiLanguageChange }: WorkspaceAppProps) {
  const { message, modal } = AntApp.useApp()
  const secrets = useWycccSecrets()
  const [snapshot, setSnapshot] = useState<DesktopSnapshot | null>(null)
  const [completionSoundPlayer] = useState(() => createCompletionSoundPlayer())
  const messageCompletionRef = useRef<MessageCompletionState | null>(null)
  const taskCompletionRef = useRef<TaskCompletionState | null>(null)
  const [suggestionCandidate, setSuggestionCandidate] = useState<{ revision: number; conversationId: string; messageId: string } | null>(null)
  const [nextMessageSuggestion, setNextMessageSuggestion] = useState('')
  const dismissNextMessageSuggestion = useCallback(() => {
    setSuggestionCandidate(null)
    setNextMessageSuggestion('')
  }, [])
  const [voiceInputActive, setVoiceInputActive] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({})
  const draftValues = useRef<Record<string, ComposerDraft>>({})
  const draftWrites = useRef<Promise<void>>(Promise.resolve())
  const draftWriteFailed = useRef(new Set<string>())
  const [draftRevision, setDraftRevision] = useState<number>()
  const [draftWarnings, setDraftWarnings] = useState<Record<string, string[]>>({})
  const [draftSaveError, setDraftSaveError] = useState(false)
  const [mentionCaret, setMentionCaret] = useState<{ key: string; start: number; end: number; dismissed?: boolean } | null>(null)
  const [mentionComposing, setMentionComposing] = useState(false)
  const [mentionIndex, setMentionIndex] = useState(0)
  const [mentionMemories, setMentionMemories] = useState<{ key: string; items: WorkspaceMemory[] }>()
  const [mentionSearch, setMentionSearch] = useState<{ key: string; options: DraftReference[]; error?: true } | null>(null)
  const [interjectionFeedbacks, setInterjectionFeedbacks] = useState<Record<string, ComposerInterjectionFeedback>>({})
  const [sendingScopes, setSendingScopes] = useState<Set<string>>(() => new Set())
  const submittingRef = useRef(new Set<string>())
  const recallingRef = useRef(new Set<string>())
  const [recallingDrafts, setRecallingDrafts] = useState<ReadonlySet<string>>(() => new Set())
  const [updateState, setUpdateState] = useState<UpdateSnapshot>()
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false)
  const [updateActionError, setUpdateActionError] = useState('')
  const [updateRestarting, setUpdateRestarting] = useState(false)
  const updateClick = useRef(false)
  const updateHandoff = useRef(false)
  const composerDirty = useRef(false)
  const attachmentReads = useRef(0)
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState("general")
  const settingsWide = Grid.useBreakpoint().md
  const [workspaceCreatorOpen, setWorkspaceCreatorOpen] = useState(false)
  const [workspaceName, setWorkspaceName] = useState('')
  const [creatingWorkspace, setCreatingWorkspace] = useState(false)
  const [workspaceRenameTarget, setWorkspaceRenameTarget] = useState<Workspace | null>(null)
  const [workspaceRenameValue, setWorkspaceRenameValue] = useState('')
  const [workspaceAppearanceTarget, setWorkspaceAppearanceTarget] = useState<Workspace | null>(null)
  const [workspaceMetadataBusy, setWorkspaceMetadataBusy] = useState(false)
  const [externalCapabilities, setExternalCapabilities] = useState<ExternalCapabilities | null>(null)
  const [fileAccessBusy, setFileAccessBusy] = useState(false)
  const [voicePermissionOpen, setVoicePermissionOpen] = useState(false)
  const [externalLoading, setExternalLoading] = useState(false)
  const [wechatToken, setWechatToken] = useState('')
  const [configuringWechat, setConfiguringWechat] = useState(false)
  const [mcpBusy, setMcpBusy] = useState('')
  const [mcpTestResult, setMcpTestResult] = useState<McpTestResult | null>(null)
  const [navigationOpen, setNavigationOpen] = useState(false)
  const [navigationClosingForFocus, setNavigationClosingForFocus] = useState(false)
  const [conversationPanelOpen, setConversationPanelOpen] = useState(true)
  const [expandedWorkspaceIds, setExpandedWorkspaceIds] = useState(() => new Set<string>())
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [groupTarget, setGroupTarget] = useState<Conversation | null>(null)
  const [groupValue, setGroupValue] = useState('')
  const [metadataBusy, setMetadataBusy] = useState(false)
  const [queuedEditTarget, setQueuedEditTarget] = useState<ChatMessage | null>(null)
  const [queuedEditConversationId, setQueuedEditConversationId] = useState('')
  const [queuedEditValue, setQueuedEditValue] = useState('')
  const [messageEditTarget, setMessageEditTarget] = useState<ChatMessage | null>(null)
  const [messageEditValue, setMessageEditValue] = useState('')
  const [messageActionBusy, setMessageActionBusy] = useState(false)
  const [checkpointBusy, setCheckpointBusy] = useState(false)
  const [dismissedCheckpointWarnings, setDismissedCheckpointWarnings] = useState<string[]>([])
  const [quickOpen, setQuickOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')
  const [paletteSearch, setPaletteSearch] = useState<Awaited<ReturnType<typeof window.astraDesktop.searchConversations>>>([])
  const [artifactMatches, setArtifactMatches] = useState<{ revision: number; query: string; results: ConversationArtifactResult[] }>()
  const [searchArtifact, setSearchArtifact] = useState<{ revision: number; item: ConversationArtifactResult }>()
  const [paletteActiveIndex, setPaletteActiveIndex] = useState(0)
  const [slashIndex, setSlashIndex] = useState(0)
  // The browser owns a native child view, so its visibility is coordinated with the React panel.
  const [browserOpen, setBrowserOpen] = useState(false)
  const [documentPreview, setDocumentPreview] = useState<DocumentPreview | null>(null)
  const [documentRevealReference, setDocumentRevealReference] = useState<ComposerPreviewReference | null>(null)
  const [documentConversationId, setDocumentConversationId] = useState<string | null>(null)
  const [imageAnnotationTarget, setImageAnnotationTarget] = useState<{ key: string; index: number; file: FileAttachmentInput } | null>(null)
  const [documentLoading, setDocumentLoading] = useState(false)
  const [documentError, setDocumentError] = useState('')
  const [view, setView] = useState<'chat' | 'imports' | 'capabilities' | 'collaboration' | 'usage' | 'memory' | 'work' | 'scheduled'>('chat')
  const [referenceOpen, setReferenceOpen] = useState(false)
  const [astraImportOpen, setAstraImportOpen] = useState(false)
  const [dispatchTarget, setDispatchTarget] = useState<Conversation | "new" | null>(null)
  const [detection, setDetection] = useState<CodexDetection | null>(null)
  const [detecting, setDetecting] = useState(false)
  const [codexImporting, setCodexImporting] = useState(false)
  const [codexImportProgress, setCodexImportProgress] = useState<CodexImportProgress | null>(null)
  const [contextOpen, setContextOpen] = useState(false)
  const [taskInboxOpen, setTaskInboxOpen] = useState(false)
  const [briefingWorkspaceId, setBriefingWorkspaceId] = useState<string | null>(null)
  const [taskTemplateTarget, setTaskTemplateTarget] = useState<string | null>(null)
  const [exportSelection, setExportSelection] = useState<{ revision: number; id: string }>()
  const [artifactConversationId, setArtifactConversationId] = useState<string | null>(null)
  const [compacting, setCompacting] = useState(false)
  const [approvalBusy, setApprovalBusy] = useState(false)
  const [showJumpToLatest, setShowJumpToLatest] = useState(false)
  const [notificationTarget, setNotificationTarget] = useState<(NotificationTarget & { openDiff?: boolean; searchHit?: boolean; stepId?: string }) | null>(null)
  const [pendingSelection, setPendingSelection] = useState<PendingConversationSelection | null>(null)
  const pendingConversationId = clearAcknowledgedConversationSelection(pendingSelection, snapshot?.revision ?? 0)?.id ?? null
  const [messageWindow, setMessageWindow] = useState<{ conversationId: string; visibleCount: number; messageCount: number } | null>(null)
  const [historicalPage, setHistoricalPage] = useState<{ conversationId: string; end: number } | null>(null)
  const [automation, setAutomation] = useState<AutomationState>({ mode: 'idle', activeApp: '', lastAction: '', error: '' })
  const [automationBusy, setAutomationBusy] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const historicalPageScroll = useRef<'top' | 'bottom' | null>(null)
  const messagePrependRef = useRef<{ conversationId: string; scrollHeight: number } | null>(null)
  const followLatestRef = useRef(true)
  const readingPositions = useRef(new Map<string, ChatReadingPosition>())
  const readingView = useRef<{ revision: number | undefined; id: string | null } | undefined>(undefined)
  const restoreReadingPosition = useRef<(ChatReadingPosition & { end: number }) | undefined>(undefined)
  const documentRequestRef = useRef(0)
  const accountRevisionRef = useRef(0)
  const inputRef = useRef<ComponentRef<typeof Input.TextArea>>(null)
  const composerNavigationRef = useRef(0)
  const selectionRequestRef = useRef(0)
  const selectionQueueRef = useRef<Promise<void>>(Promise.resolve())
  const [composerFocusRequest, setComposerFocusRequest] = useState<ComposerFocusRequest | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const logoClickTimes = useRef<number[]>([])
  const versionClickTimes = useRef<number[]>([])
  const collaborationNoticesRef = useRef<{ authRevision: number; ids: Set<string> } | null>(null)

  const refresh = useCallback(async () => {
    try {
      await window.astraDesktop.refreshSnapshot()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])

  useEffect(() => window.astraDesktop.onUpdateState(setUpdateState), [])

  useEffect(() => {
    const unsubscribe = window.astraDesktop.onSnapshot((next) => {
      accountRevisionRef.current = Math.max(accountRevisionRef.current, next.authRevision)
      setSnapshot((current) => acceptSnapshot(current, next))
    })
    const unsubscribeEvents = window.astraDesktop.onEvent((event) => {
      if (event.messageDelta) setSnapshot((current) => applyMessageDelta(current, event))
    })
    void refresh()
    return () => {
      unsubscribe()
      unsubscribeEvents()
    }
  }, [refresh])

  useEffect(() => window.astraDesktop.onVoiceState(({ status }) => {
    setVoiceInputActive(status === 'requesting' || status === 'recording' || status === 'transcribing')
  }), [])

  useEffect(() => window.astraDesktop.onCodexImportProgress(setCodexImportProgress), [])

  useEffect(() => window.astraDesktop.onNotificationNavigate((target) => {
    setView(target.scheduledTaskId ? 'scheduled' : 'chat')
    setNavigationOpen(false)
    setBrowserOpen(false)
    setDocumentPreview(null)
    setNotificationTarget(target)
  }), [])

  useEffect(() => {
    if (!snapshot) return
    onAppearanceChange(normalizeAppearance(snapshot.settings))
  }, [onAppearanceChange, snapshot?.settings.themePreset, snapshot?.settings.themeMode])

  useEffect(() => {
    if (!snapshot || secrets.discovered.has('handshake')) return
    const completed = snapshot.conversations.flatMap((conversation) => conversation.collaborationNoticeIds || [])
    const previous = collaborationNoticesRef.current
    if (previous?.authRevision !== snapshot.authRevision) {
      collaborationNoticesRef.current = { authRevision: snapshot.authRevision, ids: new Set(completed) }
      return
    }
    const hasNewNotice = completed.some((id) => !previous.ids.has(id))
    for (const id of completed) previous.ids.add(id)
    if (hasNewNotice) secrets.celebrateHandshake()
  }, [snapshot, secrets.celebrateHandshake, secrets.discovered])

  useEffect(() => {
    if (snapshot?.auth.state !== 'refresh_in_progress') return
    const timer = window.setInterval(() => void window.astraDesktop.refreshAuth(), 3_000)
    return () => window.clearInterval(timer)
  }, [snapshot?.auth.state])

  useEffect(() => {
    if (snapshot) onUiLanguageChange(snapshot.settings.uiLanguage)
  }, [onUiLanguageChange, snapshot?.settings.uiLanguage, Boolean(snapshot)])

  const conversation = snapshot?.conversations.find((item) => item.id === snapshot.settings.activeConversationId) || null
  const displayedDocumentPreview = useMemo(() => {
    if (!documentPreview) return null
    const displayName = conversation?.messages.flatMap((message) => message.attachments || [])
      .find((attachment) => attachment.path === documentPreview.path)?.name
    return displayName && displayName !== documentPreview.name ? { ...documentPreview, name: displayName } : documentPreview
  }, [conversation, documentPreview])
  const visibleMessageCount = conversation && messageWindow?.conversationId === conversation.id
    ? Math.min(conversation.messages.length, messageWindow.visibleCount + Math.max(0, conversation.messages.length - messageWindow.messageCount))
    : MESSAGE_PAGE_SIZE
  const totalMessages = conversation?.messages.length ?? 0
  const historicalEnd = historicalPage?.conversationId === conversation?.id ? historicalPage?.end : undefined
  const browsingHistory = historicalEnd !== undefined && historicalEnd < totalMessages
  const messageEnd = browsingHistory ? historicalEnd : totalMessages
  const messageStart = messageWindowStart(messageEnd, browsingHistory ? MESSAGE_PAGE_SIZE : visibleMessageCount)
  useEffect(() => {
    setPendingSelection((current) => clearAcknowledgedConversationSelection(current, snapshot?.revision ?? 0))
  }, [snapshot?.revision, pendingSelection?.acknowledgedRevision])
  const displayedConversationId = view === 'chat' && !taskInboxOpen && !settingsOpen && !workspaceCreatorOpen && !paletteOpen && !navigationOpen
    ? conversation?.id ?? null
    : null
  const displayAuthRevision = snapshot?.authRevision
  useEffect(() => {
    if (displayAuthRevision !== undefined) {
      void window.astraDesktop.reportDisplayedConversation(displayedConversationId, displayAuthRevision).catch(console.error)
    }
  }, [displayedConversationId, displayAuthRevision])
  const codexHistoryOnly = conversation?.source === 'codex' && conversation.resumeUnavailable
  const worktreeReleased = Boolean(conversation?.delegatedWorkspace?.releasedAt)
  const conversationReadOnly = codexHistoryOnly || worktreeReleased || Boolean(conversation?.snapshotReadError)
  useEffect(() => {
    const request = composerFocusRequest
    if (!request || request.navigation !== composerNavigationRef.current) return
    if (view !== 'chat' || request.authRevision !== snapshot?.authRevision || settingsOpen || workspaceCreatorOpen || paletteOpen) {
      setComposerFocusRequest(null)
      return
    }
    if (pendingConversationId || navigationOpen || navigationClosingForFocus || conversation?.id !== request.conversationId) return
    const frame = window.requestAnimationFrame(() => {
      if (request.navigation !== composerNavigationRef.current) return
      setComposerFocusRequest(null)
      const focused = document.activeElement
      const input = inputRef.current
      if (!input || conversationReadOnly) return
      // Allow the navigation overlay to restore its opener, while respecting other focus moves.
      if (focused === request.trigger || focused === document.body || focused === input.resizableTextArea?.textArea
        || (request.fromDrawer && focused?.matches('.mobile-menu'))
        || (request.fromPalette && focused?.matches('.header-command-button'))) {
        input.focus({ cursor: 'end', preventScroll: true })
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [composerFocusRequest, conversation?.id, conversationReadOnly, navigationClosingForFocus, navigationOpen, paletteOpen, pendingConversationId, settingsOpen, snapshot?.authRevision, view, workspaceCreatorOpen])
  const missingCheckpoints = conversation?.checkpoints?.filter((checkpoint) => (
    checkpoint.unavailableReason && !conversation.messages.some((item) => item.id === checkpoint.messageId)
  )) || []
  const missingCheckpointReasons = [...new Set(missingCheckpoints.map((checkpoint) => checkpoint.unavailableReason!))]
  const checkpointWarningKey = conversation && missingCheckpoints.length
    ? `${conversation.id}:${missingCheckpoints.map((checkpoint) => checkpoint.id).sort().join(',')}`
    : null
  const checkpointWarningVisible = Boolean(checkpointWarningKey && !dismissedCheckpointWarnings.includes(checkpointWarningKey))
  const dismissCheckpointWarning = () => {
    if (!checkpointWarningKey) return
    setDismissedCheckpointWarnings((current) => current.includes(checkpointWarningKey) ? current : [...current, checkpointWarningKey])
  }
  const queuedMessages = conversation?.messages.filter((message) => message.role === 'user' && message.status === 'queued') || []
  const running = snapshot?.runningConversationIds.includes(conversation?.id || '') || false
  const canGuideRunningTurn = snapshot?.liveGuidanceConversationIds?.includes(conversation?.id || '') || false
  const lastUserIndex = conversation?.messages.reduce((index, message, current) => (
    message.role === 'user' && message.status !== 'queued' ? current : index
  ), -1) ?? -1
  const reconnecting = snapshot?.reconnectingConversations?.find((item) => item.conversationId === conversation?.id)
  const approval = snapshot?.approvals.find((item) => item.conversationId === conversation?.id) || null
  const scheduledApproval = snapshot?.approvals.find((item) => item.scheduledRunId && (view !== 'chat' || item.conversationId !== conversation?.id)) || null
  const activeWorkspace = snapshot?.workspaces.find((item) => item.id === snapshot?.settings.activeWorkspaceId)
  const targetWorkspaceId = activeWorkspace?.id || ''
  const targetConversationId = conversation?.id || null
  const conversationTarget = useMemo<ConversationTarget>(() => ({
    workspaceId: targetWorkspaceId,
    conversationId: targetConversationId,
  }), [targetWorkspaceId, targetConversationId])
  const composerKey = conversationTargetKey(conversationTarget)
  const [voicePreview, setVoicePreview] = useState({ key: '', text: '' })
  const updateVoicePreview = useCallback((text: string) => setVoicePreview({ key: composerKey, text }), [composerKey])
  const { text: draft, files: pendingFiles, references: draftReferences, previewReferences: draftPreviewReferences } = drafts[composerKey] || EMPTY_COMPOSER
  const sending = sendingScopes.has(composerKey)
  const interjectionFeedback = interjectionFeedbacks[composerKey]
  const receiptMessageId = interjectionFeedback?.receipt && 'messageId' in interjectionFeedback.receipt
    ? interjectionFeedback.receipt.messageId : undefined
  const receiptMessage = conversation?.messages.find((item) => item.id === receiptMessageId)
  const receiptStopped = interjectionFeedback && conversation?.messages.some((item) => item.role === 'system'
    && item.status === 'interrupted' && item.text === 'Task stopped.' && item.createdAt >= interjectionFeedback.startedAt)
  const taskStatusForReceipt = snapshot?.stoppingConversationIds?.includes(conversation?.id || '')
    ? ui("当前任务正在停止")
    : running
      ? approval ? ui("当前任务等待审批") : reconnecting ? ui("当前任务正在重连") : ui("当前任务继续运行")
      : receiptStopped ? ui("当前任务已停止") : ui("当前轮次已结束")
  const firstMessage = conversation?.messages.find((item) => item.role !== 'system')
  const submittingFirstId = (sending || running) && firstMessage?.role === 'user'
    && firstMessage.status === 'queued' && firstMessage.interjection !== true ? firstMessage.id : undefined
  const pendingQueue = queuedMessages.filter((item) => item.id !== submittingFirstId)
  const queuedInterjectionCount = pendingQueue.filter((item) => item.interjection === true).length
  const queuedRegularCount = pendingQueue.length - queuedInterjectionCount
  const queuedSummary = [queuedInterjectionCount ? ui`${queuedInterjectionCount} 条插话` : '', queuedRegularCount ? ui`${queuedRegularCount} 条排队消息` : ''].filter(Boolean).join(' · ')
  const waitingForFirstResponse = (Boolean(submittingFirstId) || (sending && !firstMessage)
    || Boolean(running && lastUserIndex >= 0))
    && !conversation?.messages.slice(lastUserIndex + 1).some((item) => item.role === 'assistant')
  const hasComposerInput = Boolean(draft.trim() || pendingFiles.length || draftReferences.length || draftPreviewReferences.length)
  const draftsReady = draftRevision !== undefined && draftRevision === snapshot?.authRevision
  composerDirty.current = sendingScopes.size > 0 || Boolean(queuedEditValue || messageEditValue)
  const persistDraft = useCallback((revision: number, key: string, patch: ComposerDraftPatch, full: ComposerDraft) => {
    draftWrites.current = draftWrites.current.then(async () => {
      if (revision !== accountRevisionRef.current) return
      try {
        await window.astraDesktop.saveComposerDraft(revision, key, draftWriteFailed.current.has(key) ? full : patch)
        draftWriteFailed.current.delete(key)
        setDraftSaveError(draftWriteFailed.current.size > 0)
      } catch {
        if (revision !== accountRevisionRef.current) return
        draftWriteFailed.current.add(key)
        setDraftSaveError(true)
      }
    })
    return draftWrites.current
  }, [])
  const updateDraft = useCallback((update: (current: ComposerDraft) => ComposerDraft, key = composerKey, persist = true) => {
    if (!draftsReady || draftRevision !== accountRevisionRef.current || recallingRef.current.has(key)) return
    const previous = draftValues.current[key] || EMPTY_COMPOSER
    const next = update(previous)
    const all = { ...draftValues.current }
    if (next.text || next.files.length || next.references.length || next.previewReferences.length) all[key] = next
    else delete all[key]
    draftValues.current = all
    setDrafts(all)
    if (persist && !submittingRef.current.has(key)) {
      const patch: ComposerDraftPatch = {}
      if (previous.text !== next.text) patch.text = next.text
      if (previous.files !== next.files) patch.files = next.files
      if (previous.references !== next.references) patch.references = next.references
      if (previous.previewReferences !== next.previewReferences) patch.previewReferences = next.previewReferences
      if (Object.keys(patch).length > 0) void persistDraft(draftRevision, key, patch, next)
    }
  }, [composerKey, draftRevision, draftsReady, persistDraft])
  const setDraft = useCallback((value: string | ((current: string) => string)) => {
    updateDraft((current) => ({ ...current, text: typeof value === 'function' ? value(current.text) : value }))
  }, [updateDraft])
  const addDiffCommentDraft = useCallback((text: string) => {
    setDraft((current) => [current, text].filter(Boolean).join('\n\n'))
    requestAnimationFrame(() => inputRef.current?.focus())
  }, [setDraft])
  const addReplyQuote = useCallback((messageId: string, text: string) => {
    if (!draftsReady || draftRevision !== accountRevisionRef.current || pendingConversationId || conversationReadOnly || updateHandoff.current) return false
    const quote = formatReplyQuote(messageId, text)
    setDraft((current) => [current, quote].filter(Boolean).join('\n\n') + '\n\n')
    requestAnimationFrame(() => inputRef.current?.focus({ cursor: 'end' }))
    return true
  }, [conversationReadOnly, draftRevision, draftsReady, pendingConversationId, setDraft])
  const addPreviewReference = useCallback((reference: ComposerPreviewReference) => {
    if (!draftsReady || draftRevision !== accountRevisionRef.current || pendingConversationId || conversationReadOnly || updateHandoff.current) return false
    const current = draftValues.current[composerKey] || EMPTY_COMPOSER
    if (current.previewReferences.length >= MAX_PREVIEW_REFERENCES) {
      message.error(ui("每条消息最多引用 8 个附件选区。"))
      return false
    }
    if (reference.kind === 'image' && current.files.length + previewReferenceFiles(current.previewReferences).length >= MAX_FILE_ATTACHMENTS) {
      message.error(ui`图片选区也会占用附件数量，每条消息最多添加 ${MAX_FILE_ATTACHMENTS} 个文件。`)
      return false
    }
    if (reference.kind === 'image' && totalAttachmentBytes([...current.files, ...previewReferenceFiles(current.previewReferences), reference.file]) > MAX_ATTACHMENT_TOTAL_BYTES) {
      message.error(ui`每条消息附件总大小不能超过 ${MAX_ATTACHMENT_TOTAL_BYTES / 1024 / 1024} MB。`)
      return false
    }
    updateDraft((latest) => ({ ...latest, previewReferences: mergePreviewReferences(latest.previewReferences, [reference]) }))
    composerDirty.current = true
    requestAnimationFrame(() => inputRef.current?.focus({ cursor: 'end' }))
    return true
  }, [composerKey, conversationReadOnly, draftRevision, draftsReady, message, pendingConversationId, updateDraft])
  const draftQuoteSources = useMemo(() => replyQuoteSources(draft), [draft])
  const setPendingFiles = useCallback((value: FileAttachmentInput[] | ((current: FileAttachmentInput[]) => FileAttachmentInput[])) => {
    updateDraft((current) => ({ ...current, files: typeof value === 'function' ? value(current.files) : value }))
  }, [updateDraft])
  const saveImageAnnotation = useCallback((annotated: FileAttachmentInput) => {
    const target = imageAnnotationTarget
    if (!target) return
    updateDraft((current) => {
      if (current.files[target.index] !== target.file) return current
      const files = [...current.files]
      files[target.index] = annotated
      return { ...current, files }
    }, target.key)
  }, [imageAnnotationTarget, updateDraft])
  const defaultModelSelection = snapshot ? conversationModel(null, snapshot.settings, snapshot.models) : undefined
  const modelSelection = snapshot ? conversationModel(conversation, snapshot.settings, snapshot.models) : undefined
  const runningModel = running ? [...(conversation?.messages || [])].reverse().find((item) => item.role === 'assistant' && item.status === 'streaming')?.model : undefined
  const displayedModel = runningModel || modelSelection?.model
  const activeModel = snapshot?.models.find((item) => item.name === displayedModel)
  const conversationContext = conversation?.context
  const contextPressurePercent = contextPressure(
    conversationContext?.tokenPressure
      ?? (conversationContext?.usedTokens !== undefined && conversationContext?.effectiveInputLimit
        ? conversationContext.usedTokens / conversationContext.effectiveInputLimit * 100
        : undefined),
  )
  const conversations = snapshot?.conversations || []
  const existingGroups = useMemo(() => [...new Set(conversations.map((conversation) => conversation.groupName).filter((name): name is string => Boolean(name)))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [conversations])
  const mention = !conversationReadOnly && !mentionComposing && mentionCaret?.key === composerKey && !mentionCaret.dismissed
    ? conversationMentionAt(draft, mentionCaret.start, mentionCaret.end)
    : null
  const mentionQuery = mention?.query || ''
  const mentionSearchKey = mentionQuery ? JSON.stringify([snapshot?.authRevision, composerKey, mentionQuery]) : ''
  useEffect(() => {
    if (!mentionSearchKey) return
    let ignore = false
    const timer = window.setTimeout(() => {
      void window.astraDesktop.searchConversations(mentionQuery, true).then((options) => {
        if (!ignore) setMentionSearch({ key: mentionSearchKey, options })
      }).catch(() => {
        if (!ignore) setMentionSearch({ key: mentionSearchKey, options: [], error: true })
      })
    }, 140)
    return () => {
      ignore = true
      window.clearTimeout(timer)
    }
  }, [mentionQuery, mentionSearchKey])
  const recentMentions: DraftReference[] = mention && !mentionQuery
    ? conversations.filter((item) => !item.snapshotReadError && (item.messageCount || item.messages.length) > 0)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((item) => ({
        conversationId: item.id,
        title: item.title,
        workspaceName: snapshot?.workspaces.find((workspace) => workspace.id === item.workspaceId)?.name || '',
      }))
    : []
  const currentSearch = mentionSearch?.key === mentionSearchKey ? mentionSearch : null
  const mentionWorkspaceKey = mention && targetWorkspaceId ? JSON.stringify([snapshot?.authRevision, targetWorkspaceId]) : ''
  useEffect(() => {
    if (!mentionWorkspaceKey) return
    let ignore = false
    void window.astraDesktop.listWorkspaceMemories(targetWorkspaceId).then((items) => {
      if (!ignore) setMentionMemories({ key: mentionWorkspaceKey, items })
    }).catch(() => {
      if (!ignore) setMentionMemories({ key: mentionWorkspaceKey, items: [] })
    })
    return () => { ignore = true }
  }, [mentionWorkspaceKey, targetWorkspaceId])
  const canAddMention = draftReferences.length < MAX_CONVERSATION_REFERENCES
  const matchesMention = (value: string) => value.toLocaleLowerCase().includes(mentionQuery.toLocaleLowerCase())
  const mentionOptions: ComposerMentionOption[] = []
  if (mention) {
    if (pendingFiles.length < MAX_FILE_ATTACHMENTS && matchesMention(ui("添加文件 附件 图片 文档 file attachment"))) {
      mentionOptions.push({ id: 'attach', group: 'files', title: ui("添加文件"), detail: ui("从本机选择文件并附加到消息"), attach: true })
    }
    if (activeWorkspace && matchesMention(ui`当前项目目录 文件夹 workspace folder ${activeWorkspace.name}`)) {
      mentionOptions.push({
        id: 'project-root', group: 'files', title: ui("当前项目目录"), detail: activeWorkspace.name,
        text: ui`当前项目目录「${activeWorkspace.name}」的根目录（.）`,
      })
    }
    for (const memory of mentionMemories?.key === mentionWorkspaceKey ? mentionMemories.items : []) {
      if (!memory.enabled || memory.status !== 'confirmed' || !matchesMention(ui`项目记忆 memory ${memory.content}`)) continue
      mentionOptions.push({ id: `memory-${memory.id}`, group: 'memory', title: memory.content, text: ui`项目记忆：${memory.content}` })
    }
    if (canAddMention) {
      const references = (mentionQuery ? currentSearch?.options || [] : recentMentions)
        .filter((entry) => entry.conversationId !== conversation?.id
          && !draftReferences.some((reference) => reference.conversationId === entry.conversationId))
        .slice(0, 8)
      mentionOptions.push(...references.map((reference) => ({
        id: `chat-${reference.conversationId}`, group: 'conversations' as const,
        title: reference.title, detail: reference.workspaceName, reference,
      })))
    }
    for (const template of promptTemplates) {
      if (!matchesMention(`${template.label} ${template.command}`)) continue
      mentionOptions.push({ id: template.command, group: 'templates', title: template.label, detail: template.command, text: template.prompt })
    }
  }
  const activeMentionIndex = Math.min(mentionIndex, Math.max(0, mentionOptions.length - 1))

  const chooseMention = (option: ComposerMentionOption) => {
    if (!mention || (option.reference && !canAddMention)) return
    const { start, end } = mention
    const inserted = option.text || ''
    updateDraft((current) => ({
      ...current,
      text: current.text.slice(0, start) + inserted + current.text.slice(end),
      references: option.reference ? [...current.references, option.reference] : current.references,
    }))
    setMentionCaret(null)
    if (option.attach) {
      fileInputRef.current?.click()
      return
    }
    const textarea = inputRef.current?.resizableTextArea?.textArea
    if (textarea) window.requestAnimationFrame(() => {
      if (textarea !== inputRef.current?.resizableTextArea?.textArea) return
      textarea.focus()
      textarea.setSelectionRange(start + inserted.length, start + inserted.length)
    })
  }
  const readMentionCaret = (input: HTMLTextAreaElement, edited = false) => {
    const next = { key: composerKey, start: input.selectionStart, end: input.selectionEnd }
    if (edited) setMentionIndex(0)
    setMentionCaret((current) => !edited && current?.key === next.key && current.start === next.start && current.end === next.end
      ? current : next)
  }
  const slashOptions = useMemo(() => {
    if (!draft.startsWith('/')) return []
    const search = draft.slice(1).trim().toLocaleLowerCase()
    return promptTemplates.filter((template) => !search || (
      template.command.slice(1).toLocaleLowerCase().includes(search)
      || template.label.toLocaleLowerCase().includes(search)
      || template.prompt.toLocaleLowerCase().includes(search)
    ))
  }, [draft])

  const sendShortcut = snapshot?.settings.sendShortcut === 'command-enter' ? 'command-enter' : 'enter'
  const commandEnterSends = sendShortcut === 'command-enter'
  const suggestionsEnabled = snapshot?.settings.nextMessageSuggestions !== false
  const suggestionAuthReady = snapshot?.auth.state === 'signed_in' || snapshot?.auth.state === 'not_configured'
  const suggestionBlocked = !suggestionsEnabled || !draftsReady || !displayedConversationId || !suggestionAuthReady
    || Boolean(pendingConversationId || conversationReadOnly || draft || pendingFiles.length || draftReferences.length || draftPreviewReferences.length
      || draftWarnings[composerKey]?.length || attachmentReads.current || mentionComposing || mention || slashOptions.length
      || voiceInputActive || (voicePreview.key === composerKey && voicePreview.text) || voicePermissionOpen
      || referenceOpen || taskTemplateTarget === composerKey || browsingHistory || checkpointBusy || pendingQueue.length)
  const latestReply = useMemo(() => [...(conversation?.messages || [])].reverse().find((item) => item.role === 'assistant'), [conversation?.messages])
  const candidateMatches = Boolean(suggestionCandidate && suggestionCandidate.revision === snapshot?.authRevision
    && suggestionCandidate.conversationId === displayedConversationId && suggestionCandidate.messageId === latestReply?.id)
  const canShowSuggestion = candidateMatches && !suggestionBlocked && !running && !sending
  const visibleSuggestion = canShowSuggestion ? nextMessageSuggestion : ''

  useEffect(() => {
    if (!snapshot) return
    const observed = observeTaskCompletions(taskCompletionRef.current, snapshot)
    taskCompletionRef.current = observed.state
    if (!observed.completedConversationIds.length) return
    const sound = normalizeCompletionSound(snapshot.settings.completionSound)
    if (sound === 'off') return
    void (async () => {
      for (let index = 0; index < observed.completedConversationIds.length; index += 1) {
        await completionSoundPlayer.play(sound)
      }
    })().catch(() => undefined)
  }, [completionSoundPlayer, snapshot])

  useEffect(() => {
    if (!snapshot) return
    const observed = observeMessageCompletions(messageCompletionRef.current, snapshot)
    messageCompletionRef.current = observed.state
    if (!observed.completedMessageKeys.length) return
    if (!suggestionBlocked && conversation && displayedConversationId === conversation.id) {
      if (latestReply?.text.trim() && observed.completedMessageKeys.includes(messageCompletionKey(conversation.id, latestReply.id))) {
        setNextMessageSuggestion('')
        setSuggestionCandidate({ revision: snapshot.authRevision, conversationId: conversation.id, messageId: latestReply.id })
      }
    }
  }, [conversation, displayedConversationId, latestReply, snapshot, suggestionBlocked])

  useEffect(() => {
    if ((!candidateMatches || suggestionBlocked) && suggestionCandidate) dismissNextMessageSuggestion()
  }, [candidateMatches, dismissNextMessageSuggestion, suggestionBlocked, suggestionCandidate])

  useEffect(() => {
    if (!canShowSuggestion || !suggestionCandidate) return
    const { revision, conversationId, messageId } = suggestionCandidate
    let active = true
    void window.astraDesktop.suggestNextMessage(revision, conversationId, messageId).then((text) => {
      if (active && revision === accountRevisionRef.current) setNextMessageSuggestion(text || '')
    }).catch(() => undefined)
    return () => { active = false }
  }, [canShowSuggestion, suggestionCandidate])

  useEffect(() => {
    setSlashIndex((current) => Math.max(0, Math.min(slashOptions.length - 1, current)))
  }, [slashOptions.length])

  useEffect(() => {
    setSelectedIds((current) => current.filter((id) => conversations.some((conversation) => conversation.id === id)))
  }, [conversations])


  useEffect(() => {
    draftValues.current = {}
    draftWriteFailed.current.clear()
    setDrafts({})
    setDraftWarnings({})
    setDraftRevision(undefined)
    setDraftSaveError(false)
    setInterjectionFeedbacks({})
    setAstraImportOpen(false)
    setQueuedEditTarget(null)
    setQueuedEditValue('')
    setMessageEditTarget(null)
    setMessageEditValue('')
    setDispatchTarget(null)
    setReferenceOpen(false)
    setContextOpen(false)
    setBriefingWorkspaceId(null)
    setTaskTemplateTarget(null)
    setTaskInboxOpen(false)
    setArtifactConversationId(null)
    setRenameTarget(null)
    setGroupTarget(null)
    setNotificationTarget(null)
    setPaletteSearch([])
    setError('')
    documentRequestRef.current += 1
    setDocumentPreview(null)
    setDocumentConversationId(null)
    setDocumentLoading(false)
    setDocumentError('')
    setBrowserOpen(false)
  }, [snapshot?.authRevision])

  const draftAuthState = snapshot?.auth.state
  const draftAuthRevision = snapshot?.authRevision
  useEffect(() => {
    const revision = draftAuthRevision
    if (revision === undefined || (draftAuthState !== 'signed_in' && draftAuthState !== 'not_configured')) return
    let active = true
    void draftWrites.current.then(() => window.astraDesktop.loadComposerDrafts(revision)).then((rows) => {
      if (!active || revision !== accountRevisionRef.current) return
      draftValues.current = Object.fromEntries(rows.map((row) => [row.key, row.draft]))
      setDrafts(draftValues.current)
      setDraftWarnings(Object.fromEntries(rows.filter((row) => row.unavailableFiles.length).map((row) => [row.key, row.unavailableFiles])))
      setDraftRevision(revision)
    }).catch(() => {
      if (active) {
        setDraftSaveError(true)
        setDraftRevision(revision)
      }
    })
    return () => { active = false }
  }, [draftAuthRevision, draftAuthState])

  const conversationId = conversation?.id ?? null
  const readingConversationId = view === 'chat' ? conversationId : null
  const readingRevision = snapshot?.authRevision
  const readingPosition = readingConversationId && readingView.current?.revision === readingRevision
    ? readingPositions.current.get(readingConversationId) : undefined
  const newReadingMessages = readingPosition ? Math.max(0, totalMessages - readingPosition.messageCount) : 0

  const handleChatScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element || restoreReadingPosition.current) return
    const atLatest = element.scrollHeight - element.scrollTop - element.clientHeight <= 72
    const following = atLatest && !browsingHistory
    followLatestRef.current = following
    setShowJumpToLatest(!following && (browsingHistory || element.scrollHeight > element.clientHeight))
    if (readingConversationId) {
      if (following) readingPositions.current.delete(readingConversationId)
      else {
        const baseline = readingPositions.current.get(readingConversationId)?.messageCount ?? totalMessages
        const position = captureChatReadingPosition(element, baseline)
        if (position) readingPositions.current.set(readingConversationId, position)
      }
    }
  }, [browsingHistory, readingConversationId, totalMessages])

  const handleChatWheel = useCallback((event: WheelEvent<HTMLDivElement>) => {
    const element = scrollRef.current
    if (event.deltaY < 0 && element && element.scrollHeight > element.clientHeight) {
      followLatestRef.current = false
      setShowJumpToLatest(true)
    }
  }, [])

  const handleChatTouchMove = useCallback((_event: TouchEvent<HTMLDivElement>) => {
    followLatestRef.current = false
  }, [])

  useLayoutEffect(() => {
    const previous = readingView.current
    if (previous?.id === readingConversationId && previous.revision === readingRevision) return
    if (previous?.revision !== readingRevision) readingPositions.current.clear()
    readingView.current = { revision: readingRevision, id: readingConversationId }
    restoreReadingPosition.current = undefined
    historicalPageScroll.current = null
    messagePrependRef.current = null
    setMessageWindow(null)
    const saved = readingConversationId ? readingPositions.current.get(readingConversationId) : undefined
    const index = saved && conversation ? conversation.messages.findIndex((item) => item.id === saved.messageId) : -1
    if (saved && index >= 0 && readingConversationId && notificationTarget?.conversationId !== readingConversationId) {
      const end = messagePageEnd(totalMessages, index)
      restoreReadingPosition.current = { ...saved, end: end ?? totalMessages }
      followLatestRef.current = false
      setHistoricalPage(end !== null && end < totalMessages ? { conversationId: readingConversationId, end } : null)
      setShowJumpToLatest(true)
    } else {
      if (readingConversationId && index < 0) readingPositions.current.delete(readingConversationId)
      setHistoricalPage(null)
      followLatestRef.current = true
      setShowJumpToLatest(false)
      const element = scrollRef.current
      if (element) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' })
    }
  }, [conversation, notificationTarget?.conversationId, readingConversationId, readingRevision, totalMessages])

  useLayoutEffect(() => {
    const position = restoreReadingPosition.current
    const element = scrollRef.current
    if (!position || !element || position.end !== messageEnd) return
    if (notificationTarget && notificationTarget.conversationId === readingConversationId) {
      restoreReadingPosition.current = undefined
      return
    }
    const messageElement = document.getElementById('message-' + position.messageId)
    if (!messageElement || !element.contains(messageElement)) return
    restoreReadingPosition.current = undefined
    const offset = messageElement.getBoundingClientRect().top - element.getBoundingClientRect().top
    element.scrollTo({ top: element.scrollTop + offset - position.offset, behavior: 'instant' })
  }, [messageStart, messageEnd, notificationTarget, readingConversationId])

  useEffect(() => {
    const element = scrollRef.current
    if (element && followLatestRef.current) {
      element.scrollTo({ top: element.scrollHeight, behavior: running ? 'auto' : 'smooth' })
    }
  }, [conversation?.messages, conversation?.messages.length, conversation?.updatedAt, running, approval])

  const openAdjacentHistoryPage = useCallback((direction: 'earlier' | 'later') => {
    if (!conversation) return
    followLatestRef.current = false
    historicalPageScroll.current = direction === 'earlier' ? 'bottom' : 'top'
    const end = direction === 'earlier' ? messageStart : messageEnd + MESSAGE_PAGE_SIZE
    setHistoricalPage(end < totalMessages ? { conversationId: conversation.id, end } : null)
    setMessageWindow(null)
  }, [conversation, messageEnd, messageStart, totalMessages])

  useLayoutEffect(() => {
    const edge = historicalPageScroll.current
    if (!edge) return
    historicalPageScroll.current = null
    const element = scrollRef.current
    if (element) element.scrollTo({ top: edge === 'bottom' ? element.scrollHeight : 0, behavior: 'instant' })
  }, [messageEnd])

  const loadLaterMessages = useCallback(() => openAdjacentHistoryPage('later'), [openAdjacentHistoryPage])

  const loadEarlierMessages = useCallback(() => {
    if (!conversation) return
    if (browsingHistory) {
      openAdjacentHistoryPage('earlier')
      return
    }
    const element = scrollRef.current
    if (element) messagePrependRef.current = { conversationId: conversation.id, scrollHeight: element.scrollHeight }
    followLatestRef.current = false
    setMessageWindow({
      conversationId: conversation.id,
      visibleCount: nextVisibleMessageCount(conversation.messages.length, visibleMessageCount),
      messageCount: conversation.messages.length,
    })
  }, [browsingHistory, conversation, openAdjacentHistoryPage, visibleMessageCount])

  useLayoutEffect(() => {
    const pending = messagePrependRef.current
    const element = scrollRef.current
    if (!pending || pending.conversationId !== conversation?.id || !element) return
    element.scrollTop += element.scrollHeight - pending.scrollHeight
    messagePrependRef.current = null
  }, [conversation?.id, visibleMessageCount])

  const handleMessageNavigate = useCallback(() => {
    followLatestRef.current = false
    setShowJumpToLatest(true)
  }, [])

  const requireMessageForNavigation = useCallback((messageId: string) => {
    if (!conversation) return
    setNotificationTarget({ conversationId: conversation.id, messageId })
  }, [conversation])

  const revealReplyQuote = useCallback((messageId: string) => {
    if (conversation) setNotificationTarget({ conversationId: conversation.id, messageId, searchHit: true })
  }, [conversation?.id])

  const revealRecapStep = useCallback((messageId: string, stepId: string) => {
    if (conversation) setNotificationTarget({ conversationId: conversation.id, messageId, stepId })
  }, [conversation?.id])

  const previewRecapArtifact = useCallback((messageId: string, attachmentId: string) => {
    const file = conversation?.messages.find((item) => item.id === messageId)?.attachments?.find((item) => item.id === attachmentId)
    if (!file || !conversation || !activeWorkspace || !snapshot) return
    setSearchArtifact({ revision: snapshot.authRevision, item: {
      attachmentId, messageId, conversationId: conversation.id, name: file.name,
      conversationTitle: conversation.title, workspaceName: activeWorkspace.name, createdAt: conversation.updatedAt,
    } })
  }, [activeWorkspace, conversation, snapshot?.authRevision])

  const revealOriginalDiff = useCallback((messageId: string) => {
    if (conversation?.messages.some((item) => item.id === messageId && item.changes)) {
      setNotificationTarget({ conversationId: conversation.id, messageId, openDiff: true })
    }
  }, [conversation])

  useLayoutEffect(() => {
    if (!notificationTarget || view !== 'chat' || notificationTarget.conversationId !== conversation?.id) return
    if (notificationTarget.messageId) {
      const index = conversation.messages.findIndex((item) => item.id === notificationTarget.messageId)
      if (index < 0 && notificationTarget.searchHit && !pendingConversationId) {
        message.warning(ui("命中的消息已不可用。"))
        setNotificationTarget(null)
        return
      }
      if (index >= 0 && (index < messageStart || index >= messageEnd)) {
        const end = messagePageEnd(totalMessages, index)
        followLatestRef.current = false
        setHistoricalPage(end !== null && end < totalMessages ? { conversationId: conversation.id, end } : null)
        setMessageWindow(null)
        return
      }
    }
    const element = notificationTarget.approvalId
      ? document.getElementById(`approval-${notificationTarget.approvalId}`)
      : notificationTarget.messageId
        ? document.getElementById(`message-${notificationTarget.messageId}`)
        : null
    if (!element) return
    followLatestRef.current = false
    setShowJumpToLatest(true)
    element.scrollIntoView({ behavior: 'instant', block: 'center' })
    element.classList.add('notification-focus')
    if (notificationTarget.openDiff) element.querySelector<HTMLButtonElement>('.change-summary-actions button')?.click()
    if (notificationTarget.stepId) element.dispatchEvent(new CustomEvent('astra-reveal-step', { detail: notificationTarget.stepId }))
    window.setTimeout(() => element.classList.remove('notification-focus'), 1800)
    setNotificationTarget(null)
  }, [notificationTarget, conversation, messageStart, messageEnd, totalMessages, approval?.id, view, pendingConversationId, message])

  const jumpToLatest = useCallback(() => {
    followLatestRef.current = true
    if (readingConversationId) readingPositions.current.delete(readingConversationId)
    setShowJumpToLatest(false)
    if (browsingHistory) {
      historicalPageScroll.current = 'bottom'
      setHistoricalPage(null)
      setMessageWindow(null)
      return
    }
    if (scrollRef.current) scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'instant' })
  }, [browsingHistory, readingConversationId])

  const execute = useCallback(async (action: () => Promise<unknown>, success?: string) => {
    setError('')
    try {
      await action()
      if (success) message.success(success)
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : String(cause)
      setError(text)
      message.error(productText(text))
    }
  }, [message])

  const requestConversationSelection = useCallback((id: string) => {
    const request = ++selectionRequestRef.current
    setPendingSelection(beginPendingConversationSelection(id, request))
    const select = async () => {
      if (request !== selectionRequestRef.current) return
      try {
        const revision = await window.astraDesktop.selectConversation(id)
        setPendingSelection((current) => completePendingConversationSelection(current, request, revision))
      } catch (cause) {
        setPendingSelection((current) => failPendingConversationSelection(current, request))
        throw cause
      }
    }
    const pending = selectionQueueRef.current.then(select, select)
    selectionQueueRef.current = pending.catch(() => undefined)
    return pending
  }, [])

  const copyQueuedMessage = useCallback((item: ChatMessage) => {
    void execute(() => navigator.clipboard.writeText(item.text), ui`${item.interjection === true ? ui("插话") : ui("消息")}已复制`)
  }, [execute])

  const closeDocument = useCallback(() => {
    documentRequestRef.current += 1
    setDocumentPreview(null)
    setDocumentRevealReference(null)
    setDocumentConversationId(null)
    setDocumentLoading(false)
    setDocumentError('')
  }, [])

  useEffect(() => closeDocument(), [conversationId, closeDocument])

  const controlAutomation = useCallback(async (action: () => Promise<AutomationState>) => {
    setAutomationBusy(true)
    try {
      setAutomation(await action())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setAutomationBusy(false)
    }
  }, [])

  useEffect(() => {
    const unsubscribeState = window.astraDesktop.onAutomationState(setAutomation)
    void window.astraDesktop.getAutomationState().then(setAutomation).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => {
      unsubscribeState()
    }
  }, [closeDocument])

  const openLink = useCallback((href: string, baseDirectory = '', revealReference?: ComposerPreviewReference) => {
    if (isExternalLink(href)) {
      void execute(() => window.astraDesktop.openExternal(href))
      return
    }
    const filePath = resolveDocumentPath(href, baseDirectory)
    if (!filePath) {
      message.error(ui("无法识别这个链接。"))
      return
    }
    const requestId = ++documentRequestRef.current
    setBrowserOpen(false)
    setDocumentPreview(null)
    setDocumentRevealReference(revealReference || null)
    setDocumentConversationId(conversationId)
    setDocumentError('')
    setDocumentLoading(true)
    void window.astraDesktop.readDocument(filePath).then((document) => {
      if (documentRequestRef.current !== requestId) return
      setDocumentPreview(document)
      setDocumentLoading(false)
    }).catch((cause: unknown) => {
      if (documentRequestRef.current !== requestId) return
      setDocumentRevealReference(null)
      setDocumentError(cause instanceof Error ? cause.message : String(cause))
      setDocumentLoading(false)
    })
  }, [conversationId, execute, message])

  const completeDocumentReveal = useCallback((restored: boolean) => {
    // Keep successful reveals stable so a rerender cannot collapse the restored selection.
    if (restored) return
    setDocumentRevealReference(null)
    message.warning(ui("已打开来源附件，但未找到原选区。"))
  }, [message])

  const openDocumentLink = useCallback((href: string) => {
    openLink(href, displayedDocumentPreview?.path.replace(/[^/]+$/, '') || activeWorkspace?.path || '')
  }, [activeWorkspace?.path, displayedDocumentPreview?.path, openLink])

  const handleLinkAction = useCallback((action: LinkAction, { href, filePath, fileName }: LinkActionContext) => {
    if (action === 'open-external') {
      void execute(() => window.astraDesktop.openExternal(href))
      return
    }
    if (action === 'open-embedded') {
      closeDocument()
      setBrowserOpen(true)
      void execute(() => window.astraDesktop.browser.navigate(conversationTarget, href))
      return
    }
    if (action === 'copy-link') {
      void execute(() => window.astraDesktop.writeClipboard(href), ui("链接地址已复制"))
      return
    }
    const documentPath = filePath || href
    if (!filePath && action !== 'copy-path') {
      message.error(ui("无法识别这个文档路径。"))
      return
    }
    if (action === 'open-file') void execute(() => window.astraDesktop.openDocument(documentPath, 'default'))
    else if (action === 'preview-app') void execute(() => window.astraDesktop.openDocument(documentPath, 'preview'))
    else if (action === 'choose-application') void execute(() => window.astraDesktop.openDocument(documentPath, 'choose'))
    else if (action === 'save-as') {
      void execute(async () => {
        const saved = await window.astraDesktop.saveDocumentAs(documentPath, fileName)
        if (saved) message.success(ui`已保存到 ${saved}`)
      })
    } else if (action === 'copy-path') void execute(() => window.astraDesktop.writeClipboard(documentPath), ui("路径已复制"))
    else if (action === 'copy-content') {
      void execute(async () => {
        const content = await window.astraDesktop.readDocumentContent(documentPath)
        await window.astraDesktop.writeClipboard(content)
        message.success(ui("文件内容已复制"))
      })
    } else if (action === 'reveal') void execute(() => window.astraDesktop.revealDocument(documentPath))
  }, [conversationTarget, closeDocument, execute, message])

  const updateMetadata = useCallback((ids: string[], patch: ConversationMetadataPatch) => {
    void execute(() => window.astraDesktop.updateConversationMetadata(ids, patch))
  }, [execute])

  const toggleBatch = useCallback(() => {
    setBatchMode((current) => !current)
    setSelectedIds([])
  }, [])

  const archiveConversations = useCallback((ids: string[]) => {
    setBatchMode(false)
    setSelectedIds([])
    void execute(() => window.astraDesktop.updateConversationMetadata(ids, { archivedAt: new Date().toISOString() }), ui`已归档 ${ids.length} 个会话`)
  }, [execute])

  const deleteConversations = useCallback((ids: string[]) => {
    modal.confirm({
      title: ui`永久删除 ${ids.length} 个会话？`,
      content: ui`将永久删除：${(snapshot?.conversations || []).filter((item) => ids.includes(item.id)).map((item) => item.title).join('、')}。只删除 Astra Desktop 内的记录、快照和未共享附件，并阻止再次导入；不会修改 Codex 或 Astra 来源数据。`,
      okText: ui("永久删除"),
      cancelText: ui("取消"),
      okButtonProps: { danger: true },
      onOk: () => {
        setBatchMode(false)
        setSelectedIds([])
        return execute(() => window.astraDesktop.deleteConversations(ids), ui`已永久删除 ${ids.length} 个会话`)
      },
    })
  }, [execute, modal, snapshot?.conversations])

  const startSideTask = useCallback((id: string) => {
    void execute(async () => {
      const conversation = await window.astraDesktop.startSideTask(id)
      await requestConversationSelection(conversation.id)
      message.success(ui("已创建并切换至侧边任务"))
    })
  }, [execute, message, requestConversationSelection])

  const exportConversation = useCallback((format: 'markdown' | 'json') => {
    if (!conversation) {
      message.warning(ui("请先选择要导出的会话。"))
      return
    }
    const id = conversation.id
    void execute(async () => {
      const saved = await window.astraDesktop.exportConversation(id, format)
      if (saved) message.success(ui`已导出到 ${saved}`)
    })
  }, [conversation, execute, message])

  const branchFromMessage = useCallback((target: ChatMessage) => {
    if (!conversation || messageActionBusy) return
    const conversationId = conversation.id
    setMessageActionBusy(true)
    void execute(() => window.astraDesktop.branchFromMessage(conversationId, target.id), ui("已创建会话分支"))
      .finally(() => setMessageActionBusy(false))
  }, [conversation, execute, messageActionBusy, message])

  const saveManualCheckpoint = useCallback(() => {
    if (!conversation || running || checkpointBusy) return
    const conversationId = conversation.id
    setCheckpointBusy(true)
    void execute(() => window.astraDesktop.createTaskCheckpoint(conversationId), ui("检查点已保存"))
      .finally(() => setCheckpointBusy(false))
  }, [checkpointBusy, conversation, execute, running])

  const repairCheckpoints = useCallback(() => {
    if (!conversation || running || checkpointBusy) return
    const conversationId = conversation.id
    setCheckpointBusy(true)
    void execute(async () => {
      const result = await window.astraDesktop.repairTaskCheckpoints(conversationId)
      if (result.repairedCount > 0 && result.remainingCount === 0) {
        message.success(ui`已修复 ${result.repairedCount} 个检查点`)
      } else if (result.repairedCount > 0) {
        message.warning(ui`已修复 ${result.repairedCount} 个检查点，仍有 ${result.remainingCount} 个暂不可用`)
      } else if (result.remainingCount === 0) {
        message.success(ui("检查点已可用"))
      } else {
        message.info(ui`仍有 ${result.remainingCount} 个检查点无法自动修复，请按提示手动恢复`)
      }
    }).finally(() => setCheckpointBusy(false))
  }, [checkpointBusy, conversation, execute, message, running])

  const resumeCheckpoint = useCallback((checkpoint: TaskCheckpoint) => {
    if (!conversation || running || checkpointBusy) return
    const conversationId = conversation.id
    setCheckpointBusy(true)
    void execute(() => window.astraDesktop.resumeTaskCheckpoint(conversationId, checkpoint.id), ui("已从检查点继续"))
      .finally(() => setCheckpointBusy(false))
  }, [checkpointBusy, conversation, execute, running])

  const branchCheckpoint = useCallback((checkpoint: TaskCheckpoint) => {
    if (!conversation || running || checkpointBusy) return
    const conversationId = conversation.id
    setCheckpointBusy(true)
    void execute(async () => {
      const target = await window.astraDesktop.branchFromTaskCheckpoint(conversationId, checkpoint.id)
      await requestConversationSelection(target.id)
    }, ui("已创建分支并从检查点继续"))
      .finally(() => setCheckpointBusy(false))
  }, [checkpointBusy, conversation, execute, requestConversationSelection, running])

  const regenerateMessage = useCallback((target: ChatMessage) => {
    if (!conversation || messageActionBusy) return
    const conversationId = conversation.id
    setMessageActionBusy(true)
    void execute(() => window.astraDesktop.regenerateMessage(conversationId, target.id), ui("正在重新生成回答"))
      .finally(() => setMessageActionBusy(false))
  }, [conversation, execute, messageActionBusy, message])

  const openMessageEdit = useCallback((target: ChatMessage) => {
    setMessageEditTarget(target)
    setMessageEditValue(target.text)
  }, [])

  const submitMessageEdit = useCallback(() => {
    if (!messageEditTarget || (!messageEditValue.trim() && !messageEditTarget.attachments?.length) || messageActionBusy) return
    const conversationId = conversation?.id
    const messageId = messageEditTarget.id
    if (!conversationId) {
      message.warning(ui("原会话不存在。"))
      return
    }
    const text = messageEditValue.trim()
    setMessageActionBusy(true)
    void execute(() => window.astraDesktop.resendMessage(conversationId, messageId, text), ui("已重发消息"))
      .finally(() => {
        setMessageActionBusy(false)
        setMessageEditTarget(null)
      })
  }, [conversation?.id, execute, message, messageActionBusy, messageEditTarget, messageEditValue])

  const applyPromptTemplate = useCallback((template: PromptTemplate) => {
    setDraft(template.prompt)
    setSlashIndex(0)
    inputRef.current?.focus()
  }, [setDraft])

  const navigateToComposer = useCallback((activate: () => Promise<string>) => {
    const navigation = ++composerNavigationRef.current
    const authRevision = accountRevisionRef.current
    const trigger = document.activeElement
    if (navigationOpen) setNavigationClosingForFocus(true)
    setView('chat')
    setNavigationOpen(false)
    void execute(async () => {
      const conversationId = await activate()
      if (navigation === composerNavigationRef.current && authRevision === accountRevisionRef.current) {
        setComposerFocusRequest({ conversationId, navigation, authRevision, trigger, fromDrawer: navigationOpen, fromPalette: paletteOpen })
      }
    })
  }, [execute, navigationOpen, paletteOpen])

  const selectConversationById = useCallback((id: string) => {
    navigateToComposer(async () => {
      await requestConversationSelection(id)
      return id
    })
  }, [navigateToComposer, requestConversationSelection])

  const copyConversationId = useCallback((id: string) => {
    void execute(() => navigator.clipboard.writeText(id), ui("会话 ID 已复制"))
  }, [execute])

  const openQueuedEdit = useCallback((conversationId: string, message: ChatMessage) => {
    setQueuedEditConversationId(conversationId)
    setQueuedEditTarget(message)
    setQueuedEditValue(message.text)
  }, [])

  const submitQueuedEdit = useCallback(() => {
    if (!queuedEditTarget || (!queuedEditValue.trim() && !queuedEditTarget.attachments?.length) || metadataBusy) return
    const conversationId = queuedEditConversationId
    const messageId = queuedEditTarget.id
    const text = queuedEditValue.trim()
    setMetadataBusy(true)
    void execute(() => window.astraDesktop.updateQueuedMessage(conversationId, messageId, text), ui`${queuedEditTarget.interjection === true ? ui("插话") : ui("消息")}已更新`).finally(() => {
      setMetadataBusy(false)
      setQueuedEditTarget(null)
    })
  }, [execute, metadataBusy, queuedEditConversationId, queuedEditTarget, queuedEditValue])

  const recallQueuedMessage = useCallback((messageId: string) => {
    if (!conversation || recallingRef.current.has(composerKey) || submittingRef.current.has(composerKey)) return
    const revision = accountRevisionRef.current
    const navigation = selectionRequestRef.current
    recallingRef.current.add(composerKey)
    setRecallingDrafts(new Set(recallingRef.current))
    void execute(async () => {
      let restored: ComposerDraft
      try {
        await draftWrites.current
        if (draftWriteFailed.current.has(composerKey)) throw new Error(ui("请先处理输入框中的草稿，再撤回排队消息。"))
        restored = await window.astraDesktop.recallQueuedMessage(revision, conversation.id, messageId)
      } finally {
        recallingRef.current.delete(composerKey)
        setRecallingDrafts(new Set(recallingRef.current))
      }
      if (revision !== accountRevisionRef.current) return
      updateDraft(() => restored, composerKey, false)
      if (navigation === selectionRequestRef.current) requestAnimationFrame(() => inputRef.current?.focus({ cursor: 'end' }))
    }, ui("已撤回到草稿"))
  }, [composerKey, conversation?.id, execute, updateDraft])

  const cancelQueuedMessage = useCallback((conversationId: string, messageId: string) => {
    void execute(async () => {
      await window.astraDesktop.cancelQueuedMessage(conversationId, messageId)
      setInterjectionFeedbacks((current) => Object.fromEntries(Object.entries(current).filter(([, feedback]) => (
        !feedback.receipt || !('messageId' in feedback.receipt) || feedback.receipt.messageId !== messageId
      ))))
    }, ui("已取消排队消息"))
  }, [execute])

  const flushQueuedMessages = useCallback((conversationId: string) => {
    void execute(() => window.astraDesktop.flushQueuedMessages(conversationId), ui("开始发送排队消息"))
  }, [execute])

  const openRename = useCallback((conversation: Conversation) => {
    setRenameTarget(conversation)
    setRenameValue(conversation.title)
  }, [])

  const submitRename = useCallback(() => {
    if (!renameTarget || !renameValue.trim() || metadataBusy) return
    const id = renameTarget.id
    const title = renameValue.trim()
    setMetadataBusy(true)
    void execute(() => window.astraDesktop.updateConversationMetadata([id], { title }), ui("会话已重命名")).finally(() => {
      setMetadataBusy(false)
      setRenameTarget(null)
    })
  }, [execute, metadataBusy, renameTarget, renameValue])

  const openMoveGroup = useCallback((conversation: Conversation) => {
    setGroupTarget(conversation)
    setGroupValue(conversation.groupName || '')
  }, [])

  const submitGroup = useCallback(() => {
    if (!groupTarget || metadataBusy) return
    const id = groupTarget.id
    const groupName = groupValue.trim()
    setMetadataBusy(true)
    void execute(() => window.astraDesktop.updateConversationMetadata([id], { groupName }), groupName ? ui`已移动到 ${groupName}` : ui("已取消分组")).finally(() => {
      setMetadataBusy(false)
      setGroupTarget(null)
    })
  }, [execute, groupTarget, groupValue, metadataBusy])

  const detectCodex = useCallback(async (includeArchived = false) => {
    setDetecting(true)
    setError('')
    try {
      setDetection(await window.astraDesktop.detectCodex({ includeArchived }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDetecting(false)
    }
  }, [])

  const openImportView = useCallback(() => {
    setNavigationOpen(false)
    setView('imports')
    void detectCodex()
  }, [detectCodex])

  const openUsageView = useCallback(() => {
    setNavigationOpen(false)
    setView('usage')
  }, [])

  const openCollaborationView = useCallback(() => {
    setNavigationOpen(false)
    setView('collaboration')
  }, [])

  const openMemoryView = useCallback(() => {
    setNavigationOpen(false)
    setView('memory')
  }, [])

  const openWorkView = useCallback(() => {
    setNavigationOpen(false)
    setView('work')
  }, [])

  const openScheduledView = useCallback(() => {
    setNavigationOpen(false)
    setView('scheduled')
  }, [])

  const openCapabilityView = useCallback(() => {
    setNavigationOpen(false)
    setView('capabilities')
  }, [])

  const refreshExternalCapabilities = useCallback(async () => {
    setExternalLoading(true)
    try {
      setExternalCapabilities(await window.astraDesktop.getExternalCapabilities())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setExternalLoading(false)
    }
  }, [])

  useEffect(() => {
    if (snapshot) void refreshExternalCapabilities()
  }, [snapshot?.settings.activeWorkspaceId, refreshExternalCapabilities])

  useEffect(() => {
    if (settingsOpen) void refreshExternalCapabilities()
  }, [settingsOpen, refreshExternalCapabilities])

  const newConversation = useCallback(() => {
    setBatchMode(false)
    setSelectedIds([])
    const revision = accountRevisionRef.current
    navigateToComposer(async () => {
      const created = await window.astraDesktop.newConversation()
      await draftWrites.current
      if (revision !== accountRevisionRef.current) return created.id
      const source = conversationTargetKey({ workspaceId: created.workspaceId, conversationId: null })
      const target = conversationTargetKey({ workspaceId: created.workspaceId, conversationId: created.id })
      const queued = draftValues.current[source]
      if (queued && !draftValues.current[target] && !submittingRef.current.has(source)) {
        await persistDraft(revision, target, queued, queued)
        if (revision === accountRevisionRef.current && !draftWriteFailed.current.has(target)) {
          updateDraft(() => queued, target, false)
          updateDraft(() => EMPTY_COMPOSER, source, false)
          await persistDraft(revision, source, EMPTY_COMPOSER, EMPTY_COMPOSER)
        }
      }
      return created.id
    })
  }, [navigateToComposer, persistDraft, updateDraft])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (updateHandoff.current) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        newConversation()
      }
      if ((event.metaKey || event.ctrlKey) && event.key === ',') {
        event.preventDefault()
        setSettingsOpen(true)
      }
      if (event.metaKey && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.isComposing && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        if (view === 'chat' && !settingsOpen && !pendingConversationId) {
          setPaletteOpen(false)
          setQuickOpen(true)
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen(true)
        setPaletteQuery('')
        setPaletteActiveIndex(0)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [newConversation, pendingConversationId, settingsOpen, view])

  useEffect(() => {
    const query = paletteQuery.trim()
    if (!query) {
      setPaletteSearch([])
      return
    }
    setPaletteSearch([])
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.astraDesktop.searchConversations(query, true).then((results) => {
        if (!cancelled) setPaletteSearch(results)
      }).catch(() => {
        if (!cancelled) setPaletteSearch([])
      })
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [paletteQuery, snapshot?.authRevision])

  useEffect(() => {
    const revision = snapshot?.authRevision
    const query = paletteQuery.trim()
    setArtifactMatches(undefined)
    if (!paletteOpen || !query || revision === undefined) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void window.astraDesktop.searchConversationArtifacts(revision, query).then((results) => {
        if (!cancelled && revision === accountRevisionRef.current) setArtifactMatches({ revision, query, results })
      }).catch(() => undefined)
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [paletteOpen, paletteQuery, snapshot?.authRevision])

  useEffect(() => setSearchArtifact(undefined), [snapshot?.authRevision])

  const openSearchHit = useCallback((conversationId: string, messageId: string) => {
    const revision = accountRevisionRef.current
    setView('chat')
    setNavigationOpen(false)
    void execute(async () => {
      const selection = selectionRequestRef.current + 1
      await requestConversationSelection(conversationId)
      if (revision === accountRevisionRef.current && selection === selectionRequestRef.current) {
        setNotificationTarget({ conversationId, messageId, searchHit: true })
      }
    })
  }, [execute, requestConversationSelection])

  const bookmarkedIds = useMemo(() => new Set((snapshot?.messageBookmarks ?? [])
    .filter((item) => item.conversationId === conversation?.id)
    .map((item) => item.messageId)), [snapshot?.messageBookmarks, conversation?.id])
  const bookmarkMessage = useCallback((messageId: string, saved: boolean) => {
    if (conversation) void execute(() => window.astraDesktop.setMessageBookmark(conversation.id, messageId, saved))
  }, [conversation?.id, execute])
  const openBookmark = useCallback((conversationId: string, messageId: string, reference = false) => {
    const revision = accountRevisionRef.current
    setView('chat')
    setNavigationOpen(false)
    void execute(async () => {
      const text = await window.astraDesktop.readMessageBookmark(conversationId, messageId)
      if (revision !== accountRevisionRef.current) return
      if (reference) {
        const target = await window.astraDesktop.newConversation()
        if (revision !== accountRevisionRef.current) return
        updateDraft((current) => ({ ...current, text: [current.text, text].filter(Boolean).join('\n\n') }), conversationTargetKey({
          workspaceId: target.workspaceId, conversationId: target.id,
        }))
      } else {
        await requestConversationSelection(conversationId)
        if (revision === accountRevisionRef.current) setNotificationTarget({ conversationId, messageId })
      }
    })
  }, [execute, requestConversationSelection, updateDraft])

  const paletteItems = useMemo<PaletteItem[]>(() => {
    const query = paletteQuery.trim().toLocaleLowerCase()
    const commands: PaletteItem[] = [
      {
        id: 'new-conversation',
        section: ui("命令"),
        icon: <PlusOutlined />,
        label: ui("新建会话"),
        detail: ui("当前工作区"),
        run: newConversation,
      },
      {
        id: 'quick-open',
        section: ui("命令"),
        icon: <FileTextOutlined />,
        label: ui("快速打开项目文件"),
        detail: "⌘P",
        run: () => { setView('chat'); setQuickOpen(true) },
      },
      {
        id: 'task-inbox',
        section: ui("命令"),
        icon: <InboxOutlined />,
        label: ui("待我处理"),
        detail: ui("查看等待审批、失败和已完成未读的任务"),
        run: () => setTaskInboxOpen(true),
      },
      {
        id: 'work',
        section: ui("命令"),
        icon: <FlagOutlined />,
        label: ui("打开目标与任务"),
        detail: ui("持久目标、Task Graph 与产物"),
        run: openWorkView,
      },
      {
        id: 'scheduled',
        section: ui("命令"),
        icon: <ClockCircleOutlined />,
        label: ui("打开定时任务"),
        detail: ui("每日检查、报告与运行记录"),
        run: openScheduledView,
      },
      {
        id: 'usage',
        section: ui("命令"),
        icon: <BarChartOutlined />,
        label: ui("打开 Token 用量"),
        detail: ui("本地会话统计"),
        run: openUsageView,
      },
      {
        id: 'collaboration',
        section: ui("命令"),
        icon: <TeamOutlined />,
        label: ui("打开协作中心"),
        detail: ui("任务队列与结果"),
        run: openCollaborationView,
      },
      {
        id: 'imports',
        section: ui("命令"),
        icon: <ImportOutlined />,
        label: ui("打开数据导入"),
        detail: ui("Astra CLI 与 Codex 快照"),
        run: () => { setSettingsTab("projects"); setSettingsOpen(true) },
      },
      {
        id: 'settings',
        section: ui("命令"),
        icon: <SettingOutlined />,
        label: ui("打开设置"),
        detail: ui("连接、模型与权限"),
        run: () => setSettingsOpen(true),
      },
      ...(conversation ? [
        {
          id: 'export-markdown',
          section: ui("命令"),
          icon: <ExportOutlined />,
          label: ui("导出为 Markdown"),
          detail: conversation.title,
          run: () => exportConversation('markdown'),
        },
        {
          id: 'export-json',
          section: ui("命令"),
          icon: <CodeOutlined />,
          label: ui("导出为 JSON"),
          detail: conversation.title,
          run: () => exportConversation('json'),
        },
      ] as PaletteItem[] : []),
      ...promptTemplates.map((template) => ({
        id: `template:${template.command}`,
        section: ui("提示词"),
        icon: <FileTextOutlined />,
        label: `${template.command} ${template.label}`,
        detail: template.prompt,
        run: () => applyPromptTemplate(template),
      })),
    ]
    const matchText = (value: string) => !query || value.toLocaleLowerCase().includes(query)
    const commandMatches = commands.filter((item) => matchText(`${item.label} ${item.detail}`))
    const secretMatches: PaletteItem[] = isWycccQuery(paletteQuery) ? [{
      id: 'wyccc-observatory',
      section: '✦',
      icon: <StarFilled />,
      label: ui("✦ 来自作者的工作台"),
      detail: ui("观星台"),
      run: secrets.openObservatory,
    }] : []
    const workspaceNames = new Map((snapshot?.workspaces || []).map((workspace) => [workspace.id, workspace.name]))
    const searchById = new Map(paletteSearch.map((result) => [result.conversationId, result]))
    const conversationMatches = (snapshot?.conversations || []).filter((item) => {
      if (!query) return true
      return searchById.has(item.id) || [
        item.title,
        item.preview || '',
        workspaceNames.get(item.workspaceId) || '',
      ].join('\n').toLocaleLowerCase().includes(query)
    }).sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, query ? 20 : 6)
      .map((item) => {
        const matched = searchById.get(item.id)
        const detail = matched
          ? matched.snippet
          : query
            ? item.preview || `${workspaceNames.get(item.workspaceId) || ui("工作区")} · ${timeLabel(item.updatedAt)}`
            : `${workspaceNames.get(item.workspaceId) || ui("工作区")} · ${timeLabel(item.updatedAt)}`
        return {
          id: `conversation:${item.id}`,
          section: ui("会话"),
          icon: <MessageOutlined />,
          label: item.title,
          detail,
          run: () => selectConversationById(item.id),
        } satisfies PaletteItem
      })
    const bookmarks = (snapshot?.messageBookmarks ?? []).filter((item) =>
      matchText(`${ui("收藏消息")} ${item.preview} ${item.conversationTitle}`)).slice(0, 12).flatMap((item) => {
        const key = `bookmark:${item.conversationId}:${item.messageId}`
        const description = `${item.conversationTitle} · ${item.preview}`
        const section = ui("收藏消息")
        if (item.unavailable) return [{
          id: key, section, icon: <StarFilled />, label: ui("移除不可用的收藏"), detail: description,
          run: () => void execute(() => window.astraDesktop.setMessageBookmark(item.conversationId, item.messageId, false)),
        }]
        return [
          { id: key, section, icon: <StarFilled />, label: item.preview, detail: item.conversationTitle, run: () => openBookmark(item.conversationId, item.messageId) },
          { id: `${key}:reference`, section, icon: <LinkOutlined />, label: ui("引用收藏消息并新建会话"), detail: description, run: () => openBookmark(item.conversationId, item.messageId, true) },
        ]
      })
    const hitMatches = query ? paletteSearch.flatMap((item) => (item.hits ?? []).map((hit) => ({
      id: JSON.stringify([item.conversationId, hit.messageId]),
      section: ui("命中的消息"),
      searchHit: true,
      icon: <MessageOutlined />,
      label: hit.snippet,
      detail: `${item.workspaceName} · ${item.title}`,
      run: () => openSearchHit(item.conversationId, hit.messageId),
    }))) : []
    const artifacts = artifactMatches && artifactMatches.query === paletteQuery.trim()
      && artifactMatches.revision === snapshot?.authRevision ? artifactMatches.results.map((item) => ({
        id: JSON.stringify(['artifact', item.conversationId, item.messageId, item.attachmentId]),
        section: ui("会话成果"),
        icon: <FileTextOutlined />,
        label: item.name,
        detail: item.workspaceName + ' · ' + item.conversationTitle,
        run: () => setSearchArtifact({ revision: artifactMatches.revision, item }),
      })) : []
    return [...secretMatches, ...bookmarks, ...commandMatches, ...artifacts, ...hitMatches, ...conversationMatches]
  }, [
    applyPromptTemplate,
    artifactMatches,
    conversation,
    exportConversation,
    newConversation,
    openBookmark,
    openSearchHit,
    execute,
    openImportView,
    openUsageView,
    openWorkView,
    openScheduledView,
    openCollaborationView,
    paletteQuery,
    paletteSearch,
    selectConversationById,
    snapshot,
    secrets.openObservatory,
  ])

  useEffect(() => {
    setPaletteActiveIndex((current) => Math.max(0, Math.min(paletteItems.length - 1, current)))
  }, [paletteItems.length])

  const runPaletteItem = useCallback((item: PaletteItem) => {
    setPaletteOpen(false)
    void item.run()
  }, [])

  async function addFiles(files: File[]) {
    if (files.length === 0 || updateHandoff.current) return
    dismissNextMessageSuggestion()
    const referenceFiles = previewReferenceFiles(draftPreviewReferences)
    const available = MAX_FILE_ATTACHMENTS - pendingFiles.length - referenceFiles.length
    if (available <= 0) {
      message.warning(ui`每条消息最多添加 ${MAX_FILE_ATTACHMENTS} 个文件。`)
      return
    }
    let remainingBytes = MAX_ATTACHMENT_TOTAL_BYTES - totalAttachmentBytes([...pendingFiles, ...referenceFiles])
    const candidates: File[] = []
    let ignoredByCount = 0
    let ignoredBySize = 0
    for (const file of files) {
      if (candidates.length >= available) {
        ignoredByCount += 1
      } else if (file.size > remainingBytes) {
        ignoredBySize += 1
      } else {
        candidates.push(file)
        remainingBytes -= file.size
      }
    }
    if (ignoredByCount) message.warning(ui`每条消息最多添加 ${MAX_FILE_ATTACHMENTS} 个文件，已忽略 ${ignoredByCount} 个多余文件。`)
    if (ignoredBySize) message.warning(ui`每条消息附件总大小不能超过 ${MAX_ATTACHMENT_TOTAL_BYTES / 1024 / 1024} MB，已忽略 ${ignoredBySize} 个文件。`)
    const revision = accountRevisionRef.current
    attachmentReads.current += 1
    const results = await Promise.allSettled(candidates.map(readAttachment))
    attachmentReads.current -= 1
    if (revision !== accountRevisionRef.current) return
    const accepted = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
    if (accepted.length) {
      composerDirty.current = true
      updateDraft((current) => {
        const nextFiles = [...current.files]
        const currentReferences = previewReferenceFiles(current.previewReferences)
        let totalBytes = totalAttachmentBytes([...nextFiles, ...currentReferences])
        for (const file of accepted) {
          if (nextFiles.length + currentReferences.length >= MAX_FILE_ATTACHMENTS) break
          if (totalBytes + file.size > MAX_ATTACHMENT_TOTAL_BYTES) continue
          nextFiles.push(file)
          totalBytes += file.size
        }
        return { ...current, files: nextFiles }
      })
    }
    const rejected = results.find((result) => result.status === 'rejected')
    if (rejected?.status === 'rejected') {
      const text = rejected.reason instanceof Error ? rejected.reason.message : String(rejected.reason)
      message.error(productText(text))
    }
  }

  function beginInterjectionFeedback(visible: boolean, initialReceipt?: InterjectionReceipt) {
    const requestId = crypto.randomUUID()
    const revision = accountRevisionRef.current
    const initial: ComposerInterjectionFeedback = {
      requestId, startedAt: new Date().toISOString(), visible, pending: true, receipt: initialReceipt,
    }
    setInterjectionFeedbacks((current) => ({ ...current, [composerKey]: initial }))
    return (receipt?: InterjectionReceipt, failed = false) => {
      if (revision !== accountRevisionRef.current) return
      setInterjectionFeedbacks((current) => {
        if (current[composerKey]?.requestId !== requestId) return current
        const result = receipt ?? initialReceipt
        if (result || (visible && failed)) {
          return { ...current, [composerKey]: { ...initial, receipt: result, visible: true, pending: false, failed } }
        }
        const next = { ...current }
        delete next[composerKey]
        return next
      })
    }
  }

  async function stopFromComposer() {
    if (!conversation) return
    const finish = beginInterjectionFeedback(true, { action: 'stop' })
    try {
      await window.astraDesktop.interrupt(conversation.id)
      finish()
    } catch (cause) {
      finish(undefined, true)
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function submit(mode: SendMessageMode = 'steer') {
    if (updateHandoff.current || pendingConversationId || !draftsReady || recallingRef.current.has(composerKey)) return
    const draftText = draft.trim()
    const text = [draftText, previewReferencePrompt(draftPreviewReferences)].filter(Boolean).join('\n\n')
    if (conversationReadOnly || !hasComposerInput || submittingRef.current.has(composerKey) || checkpointBusy) return
    if (draftWarnings[composerKey]?.length) {
      message.error(ui("请先移除无法恢复的附件。"))
      return
    }
    if (draftReferences.some((reference) => !conversations.some((item) => item.id === reference.conversationId && !item.snapshotReadError))) {
      message.error(ui("请先移除不可用的对话引用。"))
      return
    }
    const files = [...pendingFiles, ...previewReferenceFiles(draftPreviewReferences)]
    if (files.length > MAX_FILE_ATTACHMENTS) {
      message.error(ui`图片选区也会占用附件数量，每条消息最多添加 ${MAX_FILE_ATTACHMENTS} 个文件。`)
      return
    }
    if (totalAttachmentBytes(files) > MAX_ATTACHMENT_TOTAL_BYTES) {
      message.error(ui`每条消息附件总大小不能超过 ${MAX_ATTACHMENT_TOTAL_BYTES / 1024 / 1024} MB。`)
      return
    }
    const previewReferences = draftPreviewReferences
    const revision = accountRevisionRef.current
    const restoreDraft = () => {
      if (revision !== accountRevisionRef.current) return
      updateDraft((current) => ({
        text: [draftText, current.text].filter(Boolean).join('\n'),
        files: [...pendingFiles, ...current.files].slice(0, MAX_FILE_ATTACHMENTS),
        previewReferences: mergePreviewReferences(previewReferences, current.previewReferences),
        references: [...new Map([...draftReferences, ...current.references].map((reference) => [reference.conversationId, reference])).values()]
          .slice(0, MAX_CONVERSATION_REFERENCES),
      }), composerKey, false)
    }
    submittingRef.current.add(composerKey)
    setSendingScopes(new Set(submittingRef.current))
    updateDraft(() => EMPTY_COMPOSER, composerKey, false)
    setMentionCaret(null)
    followLatestRef.current = true
    inputRef.current?.focus()
    const finishFeedback = beginInterjectionFeedback(running)
    let failure: string | undefined
    try {
      await draftWrites.current
      const result = await window.astraDesktop.sendMessage(text, files, conversationTarget, mode, snapshot?.authRevision,
        draftReferences.map((reference) => reference.conversationId), crypto.randomUUID())
      if (result.ok) {
        finishFeedback(result.receipt)
      } else {
        finishFeedback(undefined, true)
        if (!result.recorded) {
          restoreDraft()
          if (result.draftTarget && revision === accountRevisionRef.current) {
            const targetKey = conversationTargetKey(result.draftTarget)
            const restored = draftValues.current[composerKey]
            if (restored && targetKey !== composerKey) {
              const destination = draftValues.current[targetKey] || EMPTY_COMPOSER
              const retained = {
                text: [restored.text, destination.text].filter(Boolean).join('\n'),
                files: [...restored.files, ...destination.files].slice(0, MAX_FILE_ATTACHMENTS),
                references: [...new Map([...restored.references, ...destination.references].map((item) => [item.conversationId, item])).values()]
                  .slice(0, MAX_CONVERSATION_REFERENCES),
                previewReferences: mergePreviewReferences(restored.previewReferences, destination.previewReferences),
              }
              updateDraft(() => retained, targetKey, false)
              updateDraft(() => EMPTY_COMPOSER, composerKey, false)
              await persistDraft(revision, targetKey, retained, retained)
            }
          }
        }
        failure = result.error
      }
    } catch (cause) {
      finishFeedback(undefined, true)
      restoreDraft()
      failure = cause instanceof Error ? cause.message : String(cause)
    } finally {
      submittingRef.current.delete(composerKey)
      if (revision === accountRevisionRef.current) {
        const current = draftValues.current[composerKey] || EMPTY_COMPOSER
        void persistDraft(revision, composerKey, current, current)
      }
      setSendingScopes(new Set(submittingRef.current))
    }
    if (failure) {
      setError(failure)
      message.error(productText(failure))
    }
  }

  const update = updateState ?? snapshot?.update

  const requestUpdate = useCallback(() => {
    if (!update || updateClick.current || !(update.canInstall || update.canDownload)) return
    setNavigationOpen(false)
    setSettingsOpen(false)
    setUpdateConfirmOpen(true)
  }, [update])

  async function updateAndRestart() {
    if (!update || updateClick.current || !(update.canInstall || update.canDownload)) return
    updateClick.current = true
    setUpdateConfirmOpen(false)
    setUpdateActionError('')
    setUpdateBusy(true)
    try {
      if (!update.canInstall) {
        const downloaded = await window.astraDesktop.downloadUpdate()
        if (!downloaded.canInstall) throw new Error(downloaded.error || ui("下载未返回可安装的更新包。"))
      }
      if (composerDirty.current || attachmentReads.current) {
        throw new Error(ui("更新已下载。请先处理未发送的消息或附件，再更新并重启。"))
      }
      updateHandoff.current = true
      setUpdateRestarting(true)
      await draftWrites.current
      if (draftWriteFailed.current.size) throw new Error(ui("无法保存草稿，请重试后再更新。"))
      await window.astraDesktop.installUpdate()
    } catch (error) {
      setUpdateActionError(error instanceof Error ? error.message : String(error))
      updateHandoff.current = false
      setUpdateRestarting(false)
      updateClick.current = false
      setUpdateBusy(false)
    }
  }

  const firstResponseThinking = waitingForFirstResponse && (
      <div className="assistant-message first-response-thinking" role="status" aria-live="polite" aria-label={ui("Astra 正在思考")}>
        <div className="assistant-avatar"><AstraMark size={19} /></div>
        <div className="assistant-body">
          <div className="assistant-name">Astra</div>
          <div className="thinking-indicator"><span /><span /><span /><em>{ui("正在思考")}</em></div>
        </div>
      </div>
  )

  const selectWorkspace = useCallback((id: string) => {
    composerNavigationRef.current += 1
    const workspace = snapshot?.workspaces.find((item) => item.id === id)
    if (workspace) secrets.ignite(workspace)
    setConversationPanelOpen(true)
    setBatchMode(false)
    setSelectedIds([])
    void execute(() => window.astraDesktop.activateWorkspace(id))
  }, [execute, secrets.ignite, snapshot?.workspaces])
  const workspaceAction = useCallback((workspace: Workspace, action: WorkspaceAction) => {
    if (action === 'pin') {
      void execute(() => window.astraDesktop.updateWorkspace(workspace.id, { pinned: !workspace.pinned }), workspace.pinned ? ui`已取消置顶 ${workspace.name}` : ui`已置顶 ${workspace.name}`)
    } else if (action === 'rename') {
      setWorkspaceRenameTarget(workspace)
      setWorkspaceRenameValue(workspace.name)
    } else if (action === 'appearance') {
      setWorkspaceAppearanceTarget(workspace)
    } else if (action === 'open') {
      void execute(() => window.astraDesktop.openWorkspace(workspace.id))
    } else if (action === 'archive') {
      void execute(async () => {
        const count = await window.astraDesktop.archiveWorkspace(workspace.id)
        message.success(ui`已归档 ${workspace.name} 的 ${count} 个会话`)
      })
    } else if (action === 'remove') {
      modal.confirm({
        title: ui`移除工作区 ${workspace.name}？`,
        content: ui("只从 Astra Desktop 移除工作区和会话记录，不删除项目目录，也不修改 Codex 或其他来源应用的数据。"),
        okText: ui("移除工作区"),
        cancelText: ui("取消"),
        okButtonProps: { danger: true },
        onOk: () => execute(() => window.astraDesktop.removeWorkspace(workspace.id), ui`已移除 ${workspace.name}`),
      })
    }
  }, [execute, message, modal])
  const startAstraLogin = useCallback(() => void execute(() => window.astraDesktop.startLogin()), [execute])
  const confirmMoiLogout = useCallback(() => {
    setSettingsOpen(false)
    modal.confirm({
      title: ui("退出本机 MOI 登录？"),
      content: ui("Astra Desktop 和同一凭证目录下的本机 Astra CLI 都会退出此账号。"),
      okText: ui("退出本机登录"),
      cancelText: ui("取消"),
      okButtonProps: { danger: true },
      onOk: () => execute(async () => {
        const result = await window.astraDesktop.logoutMoi()
        if (result.operationError || result.state !== 'signed_out') {
          throw new Error(result.operationError || result.summary || authLabels[result.state])
        }
      }),
    })
  }, [execute, modal])
  const toggleWorkspaceGroup = useCallback((id: string) => setExpandedWorkspaceIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }), [])
  const selectConversationFromSidebar = useCallback((id: string, messageId?: string) => {
    setConversationPanelOpen(true)
    setBatchMode(false)
    setSelectedIds([])
    if (messageId) openSearchHit(id, messageId)
    else selectConversationById(id)
  }, [openSearchHit, selectConversationById])
  const openWorkspaceCreator = useCallback(() => setWorkspaceCreatorOpen(true), [])
  const openSettings = useCallback(() => setSettingsOpen(true), [])
  const collapseConversationPanel = useCallback(() => setConversationPanelOpen(false), [])
  const closeNavigation = useCallback(() => setNavigationOpen(false), [])
  const showAuthorNote = useCallback(() => {
    logoClickTimes.current = nextClickTimes(logoClickTimes.current, Date.now(), 5)
    if (logoClickTimes.current.length === 0) secrets.showAuthorNote()
  }, [secrets.showAuthorNote])
  const delegateConversation = useCallback((target: Conversation) => {
    if (conversation && conversation.id !== target.id) setDispatchTarget(target)
  }, [conversation])

  if (!snapshot) {
    return (
      <div className="startup-screen">
        <div className="startup-brand"><AstraMark size={38} /><strong>Astra Desktop</strong></div>
        <Skeleton active title={{ width: 220 }} paragraph={{ rows: 3, width: 320 }} />
        {error && <Alert type="error" title={ui("无法读取桌面状态")} description={productText(error)} action={<Button onClick={() => void refresh()}>{ui("重试")}</Button>} />}
      </div>
    )
  }

  const requestDocumentsAccess = () => void execute(async () => {
    setFileAccessBusy(true)
    try {
      const fileAccess = await window.astraDesktop.requestDocumentsAccess()
      setSnapshot((current) => current ? { ...current, fileAccess } : current)
      if (fileAccess.documents === 'granted') message.success(ui("文稿访问已开启"))
    } finally {
      setFileAccessBusy(false)
    }
  })
  const openFileAccessSettings = () => void execute(() => window.astraDesktop.openFileAccessSettings())
  const dismissFileAccessGuide = () => void execute(async () => {
    setFileAccessBusy(true)
    try {
      const fileAccess = await window.astraDesktop.dismissFileAccessGuide()
      setSnapshot((current) => current ? { ...current, fileAccess } : current)
    } finally {
      setFileAccessBusy(false)
    }
  })
  const addWorkspace = () => void execute(async () => {
    const workspace = await window.astraDesktop.chooseWorkspace()
    if (workspace) {
      await window.astraDesktop.activateWorkspace(workspace.id)
      setConversationPanelOpen(true)
      setWorkspaceCreatorOpen(false)
      message.success(ui`已添加 ${workspace.name}`)
    }
  })
  const createWorkspace = () => {
    const name = workspaceName.trim()
    if (!name || creatingWorkspace) return
    setCreatingWorkspace(true)
    void execute(async () => {
      const workspace = await window.astraDesktop.createWorkspace(name)
      await window.astraDesktop.activateWorkspace(workspace.id)
      setConversationPanelOpen(true)
      setWorkspaceCreatorOpen(false)
      setWorkspaceName('')
      message.success(ui`已创建 ${workspace.name}`)
    }).finally(() => setCreatingWorkspace(false))
  }
  const submitWorkspaceRename = () => {
    const name = workspaceRenameValue.trim()
    if (!workspaceRenameTarget || !name || workspaceMetadataBusy) return
    setWorkspaceMetadataBusy(true)
    void execute(async () => {
      await window.astraDesktop.updateWorkspace(workspaceRenameTarget.id, { name })
      setWorkspaceRenameTarget(null)
    }, ui("工作区已重命名")).finally(() => {
      setWorkspaceMetadataBusy(false)
    })
  }
  const saveWorkspaceAppearance = (patch: WorkspaceMetadataPatch) => {
    if (!workspaceAppearanceTarget || workspaceMetadataBusy) return
    setWorkspaceMetadataBusy(true)
    void execute(async () => {
      await window.astraDesktop.updateWorkspace(workspaceAppearanceTarget.id, patch)
      setWorkspaceAppearanceTarget(null)
    }, ui("工作区外观已更新")).finally(() => {
      setWorkspaceMetadataBusy(false)
    })
  }
  const { auth } = snapshot
  const authBusy = auth.state === 'authorizing' || auth.state === 'signing_out'
  const refreshMoiStatus = () => void execute(() => window.astraDesktop.refreshAuth())
  const astraLoginButton = moiLoginAvailable(auth.state) || auth.state === 'authorizing'
    ? (
      <Button type="primary" icon={<LinkOutlined />} loading={auth.state === 'authorizing'} disabled={authBusy || !snapshot.astraVersion} onClick={startAstraLogin}>
        {auth.state === 'authorizing' ? ui("等待授权") : auth.state === 'error' ? ui("重新登录") : ui("登录并连接")}
      </Button>
    )
    : undefined
  const sidebarProps = {
    snapshot,
    activeWorkspace,
    conversations,
    pendingConversationId,
    expandedWorkspaceIds,
    onToggleWorkspaceGroup: toggleWorkspaceGroup,
    batchMode,
    selectedIds,
    onSelect: selectConversationFromSidebar,
    onWorkspace: selectWorkspace,
    onAdd: openWorkspaceCreator,
    onNew: newConversation,
    onOpenCapabilities: openCapabilityView,
    onOpenCollaboration: openCollaborationView,
    onOpenUsage: openUsageView,
    onOpenMemory: openMemoryView,
    onOpenWork: openWorkView,
    onOpenScheduled: openScheduledView,
    onSettings: openSettings,
    onMoiLogin: startAstraLogin,
    onMoiLogout: confirmMoiLogout,
    update,
    updating: updateBusy,
    onUpdate: requestUpdate,
    onCollapse: collapseConversationPanel,
    onToggleBatch: toggleBatch,
    onSelectionChange: setSelectedIds,
    onRename: openRename,
    onMoveGroup: openMoveGroup,
    onUpdateMetadata: updateMetadata,
    onArchive: archiveConversations,
    onDelete: deleteConversations,
    onSideTask: startSideTask,
    onLogo: showAuthorNote,
    onDelegate: delegateConversation,
    onCopyId: copyConversationId,
    onWorkspaceAction: workspaceAction,
  }

  return (
    <div className="desktop-shell" inert={updateRestarting || undefined}>
      <div className={`desktop-navigation ${conversationPanelOpen ? '' : 'is-collapsed'}`}>
        <div className="desktop-sidebar"><Sidebar {...sidebarProps} /></div>
      </div>
      <main className="main-panel">
        {update && (updateActionError || update.error || update.restartError) && (
          <Alert
            className="update-banner"
            showIcon
            type={updateActionError || update.error || update.restartError ? 'error' : 'info'}
            title={updateRestarting ? ui("正在准备更新并重启") : update.restartError ? ui("上次更新失败") : update.availableVersion ? ui`Astra Desktop ${update.availableVersion} 可更新` : ui("检查更新失败")}
            description={productText(updateActionError || update.restartError || update.error)}
            action={(update.canDownload || update.canInstall || updateBusy)
              && <Button type="primary" loading={updateBusy} onClick={requestUpdate}>{ui("更新并重启")}</Button>}
          />
        )}
        {view === 'scheduled' ? (
          <ScheduledTasksCenter key={snapshot.authRevision} snapshot={snapshot} onBack={() => setView('chat')} onRefreshSnapshot={refresh} />
        ) : view === 'work' ? (
          <WorkCenter key={snapshot.authRevision} snapshot={snapshot} onBack={() => setView('chat')} onRefreshSnapshot={refresh} />
        ) : view === 'memory' ? (
          <MemoryCenter key={snapshot.authRevision} snapshot={snapshot} onBack={() => setView('chat')}
            onOpenConversation={(id) => {
              setView('chat')
              void execute(() => requestConversationSelection(id))
            }}
            onUseTemplate={(workspaceId, request) => {
              const target = workspaceId === conversationTarget.workspaceId && !conversationReadOnly
                ? conversationTarget
                : { workspaceId, conversationId: null }
              const add = () => updateDraft((current) => ({
                ...current, text: [current.text, request].filter(Boolean).join('\n\n'),
              }), conversationTargetKey(target))
              if (target.conversationId || (workspaceId === activeWorkspace?.id && !conversation)) {
                add()
                setView('chat')
                requestAnimationFrame(() => inputRef.current?.focus())
              } else {
                void execute(async () => {
                  await window.astraDesktop.activateWorkspace(workspaceId)
                  const created = await window.astraDesktop.newConversation()
                  if (created.workspaceId !== workspaceId) throw new Error(ui("项目已切换，请重试。"))
                  updateDraft((current) => ({
                    ...current, text: [current.text, request].filter(Boolean).join('\n\n'),
                  }), conversationTargetKey({ workspaceId, conversationId: created.id }))
                  setView('chat')
                  await requestConversationSelection(created.id)
                  requestAnimationFrame(() => inputRef.current?.focus())
                })
              }
            }} />
        ) : view === 'imports' ? (
          <DataImportView
            key={snapshot.authRevision}
            snapshot={snapshot}
            detection={detection}
            detecting={detecting}
            importing={codexImporting}
            importProgress={codexImportProgress}
            onBack={() => { setView('chat'); setSettingsTab("projects"); setSettingsOpen(true) }}
            onDetect={(includeArchived) => void detectCodex(includeArchived)}
            onImportAstra={() => setAstraImportOpen(true)}
            onImportCodex={(options) => {
              setCodexImporting(true)
              setCodexImportProgress({ phase: 'preparing', current: 0, startedAt: new Date().toISOString() })
              void execute(async () => {
                const result = await window.astraDesktop.importCodex(options)
                message.success(ui`Codex 快照已导入：新增 ${result.imported}，更新 ${result.updated}，未变化 ${result.unchanged}${result.failed ? ui`，失败 ${result.failed}` : ''}${result.resources ? ui`；激活 ${result.resources.skills.activated} 个 Skill、${result.resources.mcpServers.activated} 个 MCP` : ''}`)
                if (result.unavailableWorkspaces > 0) {
                  message.warning(ui`${result.unavailableWorkspaces} 个工作区不可用，已保留对应会话历史。`)
                }
                await detectCodex(options.includeArchived)
              }).finally(() => {
                setCodexImporting(false)
                setCodexImportProgress(null)
              })
            }}
            onResetCodex={() => {
              modal.confirm({
                title: ui("清除全部 Codex 导入数据？"),
                content: ui("删除 Astra 中的 Codex 工作区、会话快照和导入资源，不修改 Codex 或来源项目。"),
                okText: ui("全部清除"),
                cancelText: ui("取消"),
                okButtonProps: { danger: true },
                onOk: () => execute(async () => {
                  const result = await window.astraDesktop.resetCodexImport()
                  await detectCodex()
                  if (result.worktreeWarnings.length > 0) message.warning(ui`导入数据已清除，但有 ${result.worktreeWarnings.length} 个 worktree 需要手动检查。`)
                  else message.success(ui`已清除 ${result.removedConversations} 条会话和 ${result.removedWorkspaces} 个 Codex 工作区`)
                }),
              })
            }}
            onOpenFolder={() => void execute(() => window.astraDesktop.openCodexImport())}
          />
        ) : view === 'collaboration' ? (
          <CollaborationCenter
            key={`collaboration:${snapshot.authRevision}`}
            snapshot={snapshot}
            onBack={() => setView('chat')}
            onRefresh={refresh}
            onOpenConversation={(id) => {
              setView('chat')
              void execute(() => requestConversationSelection(id))
            }}
          />
        ) : view === 'capabilities' ? (
          <CapabilityCenter
            key={`capabilities:${snapshot.authRevision}`}
            snapshot={snapshot}
            onBack={() => setView('chat')}
            onRefreshSnapshot={refresh}
          />
        ) : view === 'usage' ? (
          <UsageDashboard
            key={`usage:${snapshot.authRevision}`}
            snapshot={snapshot}
            onBack={() => setView('chat')}
            onRefresh={refresh}
            onSelectConversation={(id) => {
              setView('chat')
              void execute(() => requestConversationSelection(id))
            }}
          />
        ) : (
          <>
        <header className="main-header">
          <div className="header-title">
            {!conversationPanelOpen && <Tooltip title={ui("展开对话面板")}><Button type="text" icon={<MenuUnfoldOutlined />} className="desktop-sidebar-reopen" aria-label={ui("展开对话面板")} onClick={() => setConversationPanelOpen(true)} /></Tooltip>}
            <Button type="text" icon={<MenuOutlined />} className="mobile-menu" aria-label={ui("打开导航")} onClick={() => setNavigationOpen(true)} />
            <div>
              <h1>{conversationDisplayTitle(conversation)}</h1>
              <div className="header-subtitle">
                <span className={`status-dot ${running ? 'running' : ''}`} />
                {running ? ui`Astra 正在工作${queuedSummary ? ui` · ${queuedSummary}待发送` : ''}` : conversation?.resumeUnavailable ? ui("历史只读 · 无法续聊") : conversation?.source === 'codex' ? conversation.runtimeId ? ui("Codex 已接续") : ui("Codex 导入 · 可续聊") : ui("就绪")}
                <span className="subtitle-divider">·</span>
                <span>{activeWorkspace?.name || ui("未选择项目")}</span>
              </div>
            </div>
          </div>
          <div className="header-actions">
            <Tooltip title={ui("实时上下文管理")}>
              <Button
                type="text"
                icon={<PieChartOutlined />}
                aria-label={ui("打开实时上下文管理")}
                aria-expanded={contextOpen}
                className={`header-context-button ${contextPressurePercent !== undefined ? 'has-value' : ''}`}
                onClick={() => {
                  closeDocument()
                  setBrowserOpen(false)
                  setContextOpen(true)
                }}
              >
                <span className="header-context-copy">
                  {contextPressurePercent === undefined ? ui("上下文未知") : ui`上下文 ${contextPressurePercent}%`}
                </span>
              </Button>
            </Tooltip>
            {conversation && !pendingConversationId && (
              <Tooltip title={ui("会话成果")}>
                <Button type="text" icon={<InboxOutlined />} aria-label={ui("会话成果")}
                  onClick={() => setArtifactConversationId(conversation.id)} />
              </Tooltip>
            )}
            <Tooltip title={ui("命令面板（⌘K）")}><Button type="text" className="header-command-button" icon={<MacCommandOutlined />} aria-label={ui("打开命令面板")} onClick={() => { setPaletteOpen(true); setPaletteQuery(''); setPaletteActiveIndex(0) }} /></Tooltip>
            {conversation && !pendingConversationId && <Dropdown
              menu={{
                items: [
                  ...(!conversationReadOnly ? [{ key: 'dispatch', label: ui("派发到新会话"), icon: <TeamOutlined /> }, { type: 'divider' as const }] : []),
                  { key: 'markdown', label: ui("导出为 Markdown"), icon: <FileTextOutlined /> },
                  { key: 'json', label: ui("导出为 JSON"), icon: <CodeOutlined /> },
                  { key: 'selected', label: ui("选择消息后导出"), icon: <FileTextOutlined /> },
                ],
                onClick: ({ key }) => {
                  if (key === 'dispatch') setDispatchTarget("new")
                  else if (key === 'selected') setExportSelection({ revision: snapshot.authRevision, id: conversation.id })
                  else exportConversation(key === 'json' ? 'json' : 'markdown')
                },
              }}
              trigger={['click']}
            >
              <Tooltip title={ui("会话操作")}><Button type="text" icon={<MoreOutlined />} aria-label={ui("会话操作")} /></Tooltip>
            </Dropdown>}
            <Tooltip title={ui("内置浏览器")}><Button type="text" icon={<GlobalOutlined />} aria-label={ui("打开内置浏览器")} aria-pressed={browserOpen} className={browserOpen ? 'active' : ''} onClick={() => { closeDocument(); setBrowserOpen(true) }} /></Tooltip>
            <TaskInboxButton snapshot={snapshot} onClick={() => setTaskInboxOpen(true)} />
            <Tooltip title={ui("设置（⌘,）")}><Button type="text" icon={<SettingOutlined />} aria-label={ui("设置")} onClick={() => setSettingsOpen(true)} /></Tooltip>
          </div>
        </header>

        {(auth.state !== 'signed_in' || auth.operationError) && (
          <Alert
            className="connection-alert"
            type={auth.state === 'error' || auth.operationError ? 'error' : authBusy || auth.state === 'refresh_in_progress' ? 'info' : 'warning'}
            showIcon
            title={authLabels[auth.state]}
            description={productText(auth.operationError || auth.summary)}
            action={astraLoginButton || (auth.state === 'no_cli' || auth.state === 'refresh_in_progress'
              ? <Button onClick={refreshMoiStatus}>{ui("重新检查")}</Button> : undefined)}
          />
        )}
        {error && <Alert className="error-alert" type="error" showIcon closable={{ onClose: () => setError('') }} title={ui("操作失败")} description={productText(error)} />}
        {Boolean(snapshot.unclaimedConversationCount) && (
          <Alert className="readonly-alert" type="info" showIcon title={ui`发现 ${snapshot.unclaimedConversationCount} 个升级前的本地会话`}
            description={ui("原有记录仍保存在本机。请确认要恢复的会话并关联当前账号，即可继续查看和使用。")}
            action={<Button onClick={() => setAstraImportOpen(true)}>{ui("恢复历史会话")}</Button>} />
        )}
        <AutomationBar
          state={automation}
          busy={automationBusy}
          onTakeover={() => void controlAutomation(() => window.astraDesktop.takeoverAutomation())}
          onResume={() => void controlAutomation(() => window.astraDesktop.resumeAutomation())}
          onStop={() => void controlAutomation(() => window.astraDesktop.stopAutomation())}
        />
        {conversation?.snapshotReadError && (
          <Alert className="readonly-alert" type="warning" showIcon title={ui("会话记录无法读取")}
            description={productText(conversation.snapshotReadError)} action={<Button onClick={() => void refresh()}>{ui("重试读取")}</Button>} />
        )}
        {checkpointWarningVisible && !conversation?.snapshotReadError && (
          <Alert
            className="readonly-alert"
            type="warning"
            showIcon
            closable={{ 'aria-label': ui("关闭"), onClose: dismissCheckpointWarning }}
            title={ui("部分检查点暂不可用")}
            description={<div>{missingCheckpointReasons.map((reason) => <div key={reason}>{productText(reason)}</div>)}</div>}
            action={<Button loading={checkpointBusy} disabled={running} onClick={repairCheckpoints}>{ui("自动修复")}</Button>}
          />
        )}
        {codexHistoryOnly && (
          <Alert className="readonly-alert" type="info" showIcon title={ui("Codex 历史可查看，工作目录不可用")}
            description={ui("工作目录恢复后，可在数据导入中重新选择该工作区续聊。")} />
        )}
        {worktreeReleased && <Alert className="connection-alert" type="info" showIcon title={ui("协作 worktree 已释放，此会话仅可查看。")} />}
        {conversation && conversation.source !== 'codex' && conversation.resumeUnavailable && (
          <Alert
            className="readonly-alert"
            type="info"
            showIcon
            title={ui("Astra 历史可查看，当前无法续聊")}
            description={ui("服务端无法恢复这个历史线程，通常是账号或环境已变化。本地消息仍可查看；发送消息将新建 Astra 会话。")}
            action={<Button size="small" onClick={newConversation}>{ui("用 Astra 新建会话")}</Button>}
          />
        )}

        {pendingConversationId && (
          <Alert className="connection-alert conversation-selection-loading" type="info" showIcon
            title={ui("正在切换会话…")} description={ui("已记录你的选择，正在读取目标会话；完成前不会发送消息。")} />
        )}
        <div className="chat-scroll-region">
        {conversation && (
          <MessageNavigation
            key={conversation.id}
            conversationId={conversation.id}
            messages={conversation.messages}
            scrollRef={scrollRef}
            onNavigate={handleMessageNavigate}
            onRequireMessage={requireMessageForNavigation}
          />
        )}
        <div className="chat-scroll" ref={scrollRef} onScroll={handleChatScroll} onWheel={handleChatWheel} onTouchMove={handleChatTouchMove}>
          {conversation && conversation.messages.length > 0 ? (
            <div className="message-list">
              <MessageList
                conversation={conversation}
                start={messageStart}
                end={messageEnd}
                onLoadEarlier={loadEarlierMessages}
                onLoadLater={loadLaterMessages}
                onOpenLink={openLink}
                onOpenDocument={openLink}
                baseDirectory={activeWorkspace?.path || ''}
                onLinkAction={handleLinkAction}
                subagents={snapshot.subagents}
                onEditMessage={openMessageEdit}
                onRegenerateMessage={regenerateMessage}
                bookmarkedIds={bookmarkedIds}
                onBookmarkMessage={bookmarkMessage}
                onDiffCommentDraft={conversationReadOnly ? undefined : addDiffCommentDraft}
                onQuoteReply={conversationReadOnly || !draftsReady ? undefined : addReplyQuote}
                onRevealQuote={revealReplyQuote}
                onRevealDiff={revealOriginalDiff}
                onRevealCheck={revealRecapStep}
                onPreviewTaskArtifact={previewRecapArtifact}
                onBranchMessage={branchFromMessage}
                canRetry={!running && !messageActionBusy}
                submittingFirstId={submittingFirstId}
                onEditQueued={openQueuedEdit}
                onCopyQueued={copyQueuedMessage}
                onCancelQueued={cancelQueuedMessage}
                onRecallQueued={draftsReady && !conversationReadOnly && !pendingConversationId && !recallingDrafts.has(composerKey) ? recallQueuedMessage : undefined}
              />
              {firstResponseThinking}
              {reconnecting && (
                <Alert className="turn-reconnect-alert" type="info" showIcon icon={<LoadingOutlined spin />}
                  title={ui`连接暂时中断，正在重连 ${reconnecting.attempt}/${reconnecting.maxAttempts}`}
                  description={ui("正在恢复原任务的状态与输出，不会重复发送你的指令。你也可以停止任务。")} />
              )}
              {running && !reconnecting && !approval && snapshot.quietConversationIds?.includes(conversation.id) && (
                <Alert type="info" showIcon title={ui("Astra 暂时没有新输出，任务仍在运行。你可以继续等待，或手动停止任务。")} />
              )}
              {approval && <ApprovalCard approval={approval} busy={approvalBusy} onRespond={(decision) => {
                setApprovalBusy(true)
                void execute(async () => {
                  await window.astraDesktop.respondApproval(approval.id, decision)
                }).finally(() => setApprovalBusy(false))
              }} />}
            </div>
          ) : firstResponseThinking ? (
            <div className="message-list">
              {conversation && <SideTaskContextCard conversation={conversation} />}
              {firstResponseThinking}
            </div>
          ) : conversation?.sideTask && !conversation.subagent && !conversation.branchSeed ? (
            <div className="message-list side-task-context-empty">
              <SideTaskContextCard conversation={conversation} />
              <p className="side-task-context-empty-hint">{ui("在下方输入这项侧边任务的目标。")}</p>
            </div>
          ) : (
            <div className="welcome-state">
              <div className="welcome-mark"><AstraMark size={42} /></div>
              <h2>{ui("今天想完成什么？")}</h2>
              <p>{ui`Astra 可以在 ${activeWorkspace?.name || ui("你的项目")} 中阅读代码、执行工具并完成任务。`}</p>
              <div className="suggestion-grid">
                <button type="button" onClick={() => { setDraft(ui("梳理这个项目的结构，告诉我从哪里开始看")); void inputRef.current?.focus() }}>
                  <CodeOutlined /><span><strong>{ui("理解项目")}</strong><small>{ui("梳理结构、依赖和入口")}</small></span>
                </button>
                <button type="button" onClick={() => { setDraft(ui("检查当前 Git 改动，找出潜在问题并给出修改建议")); void inputRef.current?.focus() }}>
                  <CopyOutlined /><span><strong>{ui("审阅改动")}</strong><small>{ui("检查 diff、边界和风险")}</small></span>
                </button>
                <button type="button" onClick={() => { setDraft(ui("为这个项目制定一个可执行的小步改进计划")); void inputRef.current?.focus() }}>
                  <ThunderboltOutlined /><span><strong>{ui("制定计划")}</strong><small>{ui("拆分任务和验证步骤")}</small></span>
                </button>
              </div>
              <div className="welcome-hint"><KeyOutlined />{" " + (commandEnterSends ? ui("⌘Enter 发送 · Enter 换行 · 支持粘贴图片与拖拽文件 · ⌘N 新建会话") : ui("Enter 发送 · Shift + Enter 换行 · 支持粘贴图片与拖拽文件 · ⌘N 新建会话"))}</div>
              {activeWorkspace && <Button type="link" onClick={() => setBriefingWorkspaceId(activeWorkspace.id)}>
                {ui("查看项目状态")}
              </Button>}
            </div>
          )}
        </div>
        {conversation && (
          <SubagentActivityRail
            key={`subagents:${conversation.id}`}
            parentConversationId={conversation.id}
            subagents={snapshot.subagents}
            onOpenLink={(href) => openLink(href, activeWorkspace?.path || '')}
            controllableIds={snapshot.controllableSubagentIds}
            retryTargets={snapshot.subagentRetryTargets}
            onOpenRetry={conversationReadOnly ? undefined : selectConversationById}
            onReferenceResult={conversationReadOnly ? undefined : (text) => {
              setDraft((current) => [current, text].filter(Boolean).join('\n\n'))
              requestAnimationFrame(() => inputRef.current?.focus())
            }}
            baseDirectory={activeWorkspace?.path || ''}
            onLinkAction={handleLinkAction}
          />
        )}
        {(showJumpToLatest || browsingHistory) && totalMessages > 0 && (
          <Button className="jump-to-latest" icon={<ArrowDownOutlined />} onClick={jumpToLatest}>{newReadingMessages > 0 ? ui`回到最新 · ${newReadingMessages} 条新消息` : ui("回到最新")}</Button>
        )}
        </div>

        <div className="composer-area">
          {Boolean(conversation?.references?.length) && (
            <div className="reference-context-bar" aria-label={ui("已引用对话摘要")}>
              <span><LinkOutlined />{ui("已引用") + " "}{conversation?.references?.length}{" " + ui("段摘要")}</span>
              <div>{conversation?.references?.map((reference) => (
                <Tooltip key={reference.conversationId} title={<span>{reference.workspaceName} · {new Date(reference.sourceUpdatedAt).toLocaleString(getUiLanguage())}<br />{reference.summary}</span>}>
                  <span className="reference-chip"><HistoryOutlined />{reference.title}</span>
                </Tooltip>
              ))}</div>
            </div>
          )}
          {pendingQueue.length > 0 && !running && (
            <div className="queued-pending-bar">
              <ClockCircleOutlined />
              <span>{queuedSummary}{ui("等待发送")}</span>
              <Button size="small" type="primary" onClick={() => flushQueuedMessages(conversation!.id)}>{ui("立即发送")}</Button>
            </div>
          )}
          {conversation?.checkpoints?.length ? (
            <TaskCheckpointCard
              key={`${snapshot.authRevision}:${conversation.id}`}
              checkpoints={conversation.checkpoints}
              steps={!running || latestReply?.status === 'streaming' ? latestReply?.steps : undefined}
              running={running}
              busy={checkpointBusy || conversationReadOnly || Boolean(pendingConversationId)}
              onResume={resumeCheckpoint}
              onBranch={branchCheckpoint}
            />
          ) : null}
          <div className={`composer ${running ? 'is-running' : ''}`}>
            {interjectionFeedback?.visible && (
              <div className="composer-interjection-feedback" role="status" aria-live="polite">
                <strong>{interjectionFeedbackLabel(interjectionFeedback, receiptMessage)}</strong>
                <span>{taskStatusForReceipt}</span>
              </div>
            )}
            {draftSaveError && <p role="status">{ui("草稿可能未保存。继续编辑可重试保存。")}</p>}
            {draftWarnings[composerKey]?.map((name, index) => (
              <div role="status" key={index}>
                {ui`附件 ${name} 无法恢复。`}
                <Button type="text" onClick={() => {
                  setDraftWarnings((current) => ({ ...current, [composerKey]: current[composerKey].filter((_, position) => position !== index) }))
                  void persistDraft(accountRevisionRef.current, composerKey, { files: pendingFiles }, draftValues.current[composerKey] || EMPTY_COMPOSER)
                }}>{ui("移除")}</Button>
              </div>
            ))}
            {pendingFiles.length > 0 && (
              <div className="attachment-preview" aria-label={ui("待发送文件")}>
                {pendingFiles.map((file, index) => {
                  const kind = classifyFile(file.name, file.mimeType)?.kind
                  return (
                    <figure key={`${file.name}-${index}`} className={kind === 'image' ? 'is-image' : 'is-file'} title={file.name}>
                      {kind === 'image' ? (
                        <Button type="text" className="attachment-image-button" aria-label={ui`预览附件 ${file.name}`} onClick={() => setImageAnnotationTarget({ key: composerKey, index, file })}>
                          <Image rootClassName="attachment-image-preview" src={file.dataUrl} alt={file.name} preview={false} />
                        </Button>
                      ) : (
                        <div className="file-preview-copy"><FileTextOutlined /><span>{file.name}</span><small>{formatFileSize(file.size)}</small></div>
                      )}
                      <Button className="attachment-remove" type="text" size="small" danger icon={<CloseOutlined />} aria-label={ui`移除文件 ${file.name}`} onClick={() => setPendingFiles((current) => current.filter((_item, itemIndex) => itemIndex !== index))} />
                    </figure>
                  )
                })}
              </div>
            )}
            {draftQuoteSources.length > 0 && (
              <div className="composer-reference-tags" aria-label={ui("引用原文")}>
                {draftQuoteSources.map((id, index) => (
                  <Button type="link" size="small" key={id} onClick={() => revealReplyQuote(id)}>
                    {ui("回到引用原文")}{draftQuoteSources.length > 1 ? ' ' + (index + 1) : ''}
                  </Button>
                ))}
              </div>
            )}
            <PreviewReferenceTags
              references={draftPreviewReferences}
              onReveal={(reference) => openLink(reference.path, '', reference)}
              onRemove={(id) => updateDraft((current) => ({ ...current, previewReferences: current.previewReferences.filter((reference) => reference.id !== id) }))}
            />
            {draftReferences.length > 0 && (
              <div className="composer-reference-tags" aria-label={ui("待发送的对话引用")}>
                {draftReferences.map((reference) => (
                  <Tag className="composer-reference-tag" key={reference.conversationId} title={reference.title}
                    closable={{ 'aria-label': ui`移除引用 ${reference.title}` }}
                    onClose={() => updateDraft((current) => ({
                      ...current,
                      references: current.references.filter((item) => item.conversationId !== reference.conversationId),
                    }))}>
                    <HistoryOutlined /> {reference.title}
                    {!conversations.some((item) => item.id === reference.conversationId && !item.snapshotReadError) && <> · {ui("引用不可用")}</>}
                  </Tag>
                ))}
              </div>
            )}
            {voicePreview.key === composerKey && voicePreview.text && (
              <div className="composer-voice-preview" aria-label={ui("语音识别预览")}>{voicePreview.text}</div>
            )}
            <div className="composer-editor">
              <Input.TextArea
                ref={inputRef}
                value={draft}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || mentionComposing || event.keyCode === 229) return
                  const plainEnter = event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
                  if (mention) {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setMentionCaret((current) => current ? { ...current, dismissed: true } : current)
                      return
                    }
                    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && mentionOptions.length) {
                      event.preventDefault()
                      const offset = event.key === 'ArrowDown' ? 1 : -1
                      const next = (activeMentionIndex + offset + mentionOptions.length) % mentionOptions.length
                      setMentionIndex(next)
                      document.getElementById(`${MENTION_LIST_ID}-${next}`)?.scrollIntoView({ block: 'nearest' })
                      return
                    }
                    if (plainEnter) {
                      event.preventDefault()
                      const choice = mentionOptions[activeMentionIndex]
                      if (choice) chooseMention(choice)
                      return
                    }
                  }
                  if (slashOptions.length > 0) {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault()
                      const offset = event.key === 'ArrowDown' ? 1 : -1
                      setSlashIndex((current) => (current + offset + slashOptions.length) % slashOptions.length)
                      return
                    }
                    if (plainEnter) {
                      event.preventDefault()
                      applyPromptTemplate(slashOptions[slashIndex] || slashOptions[0])
                      return
                    }
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setDraft('')
                      return
                    }
                  }
                  if (visibleSuggestion && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
                    && (event.key === 'Tab' || event.key === 'Escape')) {
                    event.preventDefault()
                    dismissNextMessageSuggestion()
                    if (event.key === 'Tab') setDraft(visibleSuggestion)
                    return
                  }
                  if (event.key === 'ArrowUp' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
                    && !event.repeat && !event.currentTarget.value && !hasComposerInput && !pendingConversationId && !sending
                    && !voiceInputActive && !draftWarnings[composerKey]?.length) {
                    const previous = conversation?.messages.slice().reverse().find((item) => item.role === 'user'
                      && (item.status === 'completed' || item.status === undefined)
                      && (!item.guidance || item.guidance.status === 'applied' || item.guidance.status === 'returned')
                      && item.text.trim())
                    if (previous) {
                      event.preventDefault()
                      dismissNextMessageSuggestion()
                      setDraft(previous.text)
                      return
                    }
                  }
                  const sendKey = commandEnterSends
                    ? event.key === 'Enter' && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
                    : plainEnter
                  if (sendKey) {
                    event.preventDefault()
                    if (!event.repeat) void submit()
                  }
                }}
                onChange={(event) => {
                  dismissNextMessageSuggestion()
                  setDraft(event.target.value)
                  readMentionCaret(event.target, true)
                }}
                onSelect={(event) => readMentionCaret(event.currentTarget)}
                onBlur={() => setMentionCaret(null)}
                onCompositionStart={() => {
                  dismissNextMessageSuggestion()
                  setMentionComposing(true)
                }}
                onCompositionEnd={(event) => {
                  setMentionComposing(false)
                  readMentionCaret(event.currentTarget, true)
                }}
                aria-controls={mention ? MENTION_LIST_ID : undefined}
                aria-activedescendant={mention && mentionOptions.length ? `${MENTION_LIST_ID}-${activeMentionIndex}` : undefined}
                onPaste={(event) => {
                  const files = Array.from(event.clipboardData.files)
                  if (files.some((file) => file.type.startsWith('image/'))) {
                    event.preventDefault()
                    void addFiles(files)
                  }
                }}
                onDrop={(event) => {
                  const files = Array.from(event.dataTransfer.files)
                  if (files.length > 0) {
                    event.preventDefault()
                    void addFiles(files)
                  }
                }}
                disabled={conversationReadOnly || !draftsReady || Boolean(pendingConversationId) || recallingDrafts.has(composerKey)}
                placeholder={visibleSuggestion ? undefined : conversationReadOnly ? ui("此会话仅可查看") : running ? ui("输入补充或写明新的执行方向…") : conversation && conversation.source !== 'codex' && conversation.resumeUnavailable ? ui("发送消息将新建 Astra 会话…") : ui`给 ${activeWorkspace?.name || 'Astra'} 发送消息，输入 @ 引用对话…`}
                autoSize={{ minRows: 2, maxRows: 7 }}
                aria-label={ui("消息输入")}
                aria-describedby={visibleSuggestion ? NEXT_MESSAGE_SUGGESTION_ID : undefined}
                className="composer-input"
              />
              {visibleSuggestion && (
                <div id={NEXT_MESSAGE_SUGGESTION_ID} className="composer-next-message-suggestion" role="status"
                  aria-label={ui`建议消息：${visibleSuggestion}。按 Tab 插入，按 Esc 忽略。`}>
                  <span>{visibleSuggestion}</span><kbd>Tab</kbd>
                </div>
              )}
            </div>
            {mention && (
              <div className="slash-menu composer-reference-menu" onMouseDown={(event) => event.preventDefault()}>
                <div id={MENTION_LIST_ID} role="listbox" aria-label={ui("添加消息内容")}>
                  {([
                    { id: 'files', title: ui("文件和目录"), icon: <FileTextOutlined /> },
                    { id: 'memory', title: ui("项目记忆"), icon: <BookOutlined /> },
                    { id: 'conversations', title: ui("对话引用"), icon: <HistoryOutlined /> },
                    { id: 'templates', title: ui("提示词模板"), icon: <MacCommandOutlined /> },
                  ] as const).map((group) => {
                    const options = mentionOptions.filter((option) => option.group === group.id)
                    if (!options.length) return null
                    return (
                      <div key={group.id} role="group" aria-label={group.title}>
                        <div className="composer-reference-group">{group.title}</div>
                        {options.map((option) => {
                          const index = mentionOptions.indexOf(option)
                          return (
                            <Button key={option.id} type="text" role="option" tabIndex={-1}
                              id={`${MENTION_LIST_ID}-${index}`} aria-selected={index === activeMentionIndex}
                              className={index === activeMentionIndex ? 'active' : undefined} onClick={() => chooseMention(option)}>
                              {group.icon}
                              <span><strong>{option.title}</strong>{option.detail && <small>{option.detail}</small>}</span>
                            </Button>
                          )
                        })}
                      </div>
                    )
                  })}
                </div>
                {(!canAddMention || mentionOptions.length === 0) && (
                  <div className="composer-reference-status" role="status">
                    {!canAddMention ? ui`最多引用 ${MAX_CONVERSATION_REFERENCES} 个对话`
                      : mentionQuery && !currentSearch ? ui("正在搜索对话…")
                        : currentSearch?.error ? ui("暂时无法搜索，请修改关键词后重试")
                          : ui("没有匹配的内容")}
                  </div>
                )}
              </div>
            )}
            {!mention && slashOptions.length > 0 && (
              <div className="slash-menu" role="listbox" aria-label={ui("提示词模板")}>
                {slashOptions.map((template, index) => (
                  <button
                    key={template.command}
                    type="button"
                    role="option"
                    aria-selected={index === slashIndex}
                    className={index === slashIndex ? 'active' : ''}
                    onMouseEnter={() => setSlashIndex(index)}
                    onClick={() => applyPromptTemplate(template)}
                  >
                    <span className="slash-command">{template.command}</span>
                    <span><strong>{template.label}</strong><small>{template.prompt}</small></span>
                  </button>
                ))}
              </div>
            )}
            <input
              ref={fileInputRef}
              className="attachment-file-input"
              type="file"
              accept={FILE_ACCEPT}
              multiple
              onChange={(event) => {
                void addFiles(Array.from(event.target.files || []))
                event.target.value = ''
              }}
            />
            <div className="composer-toolbar">
              <div className="composer-tools">
                {activeWorkspace && !pendingConversationId && <Tooltip title={ui("工作区任务模板")}>
                  <Button type="text" size="small" icon={<BookOutlined />} aria-label={ui("工作区任务模板")}
                    onClick={() => setTaskTemplateTarget(composerKey)} />
                </Tooltip>}
                <Tooltip title={running ? ui("任务进行中，停止后可保存检查点") : ui("保存当前对话与文件状态")}><Button type="text" size="small" icon={<SaveOutlined />} aria-label={ui("保存检查点")} loading={checkpointBusy} disabled={running || !conversation?.messages.length} onClick={saveManualCheckpoint} /></Tooltip>
                <Tooltip title={ui("引用旧对话摘要")}><Button type="text" size="small" icon={<HistoryOutlined />} aria-label={ui("引用旧对话")} disabled={running} onClick={() => setReferenceOpen(true)} /></Tooltip>
                <Tooltip title={ui("添加文件（图片也可直接粘贴）")}><Button type="text" size="small" icon={<UploadOutlined />} aria-label={ui("添加文件")} disabled={pendingFiles.length + previewReferenceFiles(draftPreviewReferences).length >= MAX_FILE_ATTACHMENTS} onClick={() => fileInputRef.current?.click()} /></Tooltip>
                <VoiceInput
                  key={composerKey}
                  onPartialText={updateVoicePreview}
                  disabled={sending}
                  onConfigurePermissions={() => setVoicePermissionOpen(true)}
                  onTranscript={(text) => {
                    const textarea = inputRef.current?.resizableTextArea?.textArea
                    const start = textarea?.selectionStart ?? draft.length
                    const end = textarea?.selectionEnd ?? start
                    let caret = start
                    setDraft((current) => {
                      const insertion = voiceTranscriptInsertion(current, text, start, end)
                      caret = insertion.caret
                      return insertion.text
                    })
                    window.requestAnimationFrame(() => {
                      const input = inputRef.current
                      input?.focus()
                      input?.resizableTextArea?.textArea.setSelectionRange(caret, caret)
                    })
                  }}
                />
                <div className="composer-context">{activeWorkspace ? <WorkspaceIcon workspace={activeWorkspace} size="composer" /> : <FolderOutlined />}<span>{activeWorkspace?.name || ui("选择项目")}</span></div>
              </div>
              <div className="composer-controls">
                {conversation?.delegatedWorkspace && <Tooltip title={ui("系统级写入限制适用于本地 Astra CLI 及其子进程")}><Tag>{ui("本地写入限制")}</Tag></Tooltip>}
                <Tooltip title={ui("权限模式")}>
                  <Select
                    size="small"
                    value={conversation?.delegatedWorkspace
                      ? conversation.delegatedWorkspace.mode === 'read-only' ? 'plan' : 'prompt'
                      : snapshot.settings.permissionMode}
                    disabled={running || Boolean(conversation?.delegatedWorkspace)}
                    options={(conversation?.delegatedWorkspace?.mode === 'read-only' ? ['plan'] as const : VISIBLE_PERMISSION_MODES)
                      .map((mode) => ({ value: mode, label: permissionLabels[mode] }))}
                    onChange={(permissionMode: PermissionMode) => void execute(() => window.astraDesktop.updateSettings({ permissionMode }))}
                    aria-label={ui("权限模式")}
                    className="permission-select"
                  />
                </Tooltip>
                <Select
                  size="small"
                  value={displayedModel}
                  disabled={running || Boolean(conversation?.delegatedAgent?.model) || snapshot.models.length === 0}
                  loading={!snapshot.modelCatalogLoaded && !snapshot.modelError && snapshot.models.length === 0}
                  options={snapshot.models.map((model) => ({ value: model.name, label: model.name }))}
                  onChange={(model: string) => void execute(() => conversation
                    ? window.astraDesktop.updateConversationModel(conversationTarget, { model })
                    : window.astraDesktop.updateSettings({ model, reasoningEffort: '' }))}
                  aria-label={ui("模型")}
                  className="model-select"
                />
                {running && (
                  <Tooltip title={ui("停止当前任务，排队消息会保留")}>
                    <Button danger icon={<StopOutlined />} aria-label={ui("停止当前任务")} className="composer-stop" disabled={snapshot.stoppingConversationIds?.includes(conversation?.id || '')} onClick={() => void stopFromComposer()} />
                  </Tooltip>
                )}
                {running && (
                  <Dropdown
                    trigger={['click']}
                    menu={{
                      items: [
                        { key: 'queue', label: ui("排队发送") },
                        { key: 'redirect', label: ui("停止当前轮次并改向") },
                        { key: 'replace', label: ui("停止当前任务并发送新任务") },
                      ],
                      onClick: ({ key }) => void submit(key === 'redirect' || key === 'replace' ? key : 'queue'),
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      icon={<DownOutlined />}
                      aria-label={ui("发送选项")}
                      disabled={conversationReadOnly || checkpointBusy || sending || !hasComposerInput}
                    />
                  </Dropdown>
                )}
                <Tooltip title={running
                  ? canGuideRunningTurn && !pendingFiles.length && !draftReferences.length && !draftPreviewReferences.length
                    ? ui("文字补充和提问会进入当前任务")
                    : ui("补充消息将排队，明确指令可停止或改向")
                  : ui("发送消息")}>
                  <Button type="primary" icon={<ArrowUpOutlined />} loading={sending} disabled={conversationReadOnly || !draftsReady || Boolean(pendingConversationId) || checkpointBusy || !hasComposerInput} onClick={() => void submit()} aria-label={ui("发送消息")} aria-keyshortcuts={commandEnterSends ? "Meta+Enter" : "Enter"} title={commandEnterSends ? ui("⌘Enter 发送") : ui("Enter 发送")} className={running ? 'composer-send is-interjection' : 'composer-send'} />
                </Tooltip>
              </div>
            </div>
          </div>
          <div className="composer-disclaimer">{ui("Astra 可能会犯错，请检查重要文件和命令。")}</div>
        </div>
          </>
        )}
        {browserOpen && view === 'chat' && <BrowserPanel key={composerKey} target={conversationTarget} onClose={() => setBrowserOpen(false)} />}
        {view === 'chat' && briefingWorkspaceId && briefingWorkspaceId === activeWorkspace?.id && (
          <Drawer open title={ui("项目状态")} size="min(520px, 100vw)" onClose={() => setBriefingWorkspaceId(null)}>
            <WorkspaceBriefingPanel key={briefingWorkspaceId} workspaceId={briefingWorkspaceId} />
          </Drawer>
        )}
        {view === 'chat' && activeWorkspace && taskTemplateTarget === composerKey && !pendingConversationId && (
          <WorkspaceTaskTemplates
            key={composerKey}
            workspaceId={activeWorkspace.id}
            workspaceName={activeWorkspace.name}
            templates={(snapshot.taskTemplates ?? []).filter((item) => item.workspaceId === activeWorkspace.id)}
            onClose={() => setTaskTemplateTarget(null)}
            onUse={(request) => {
              setDraft((current) => [current, request].filter(Boolean).join('\n\n'))
              setTaskTemplateTarget(null)
              requestAnimationFrame(() => inputRef.current?.focus())
            }}
          />
        )}
        {view === 'chat' && conversation && artifactConversationId === conversation.id && !pendingConversationId && (
          <ConversationArtifacts
            conversation={conversation}
            onClose={() => setArtifactConversationId(null)}
            onReveal={(id) => {
              setArtifactConversationId(null)
              requireMessageForNavigation(id)
            }}
          />
        )}
        {view === 'chat' && documentConversationId === conversationId && (displayedDocumentPreview || documentLoading || documentError) && (
          <DocumentPanel
            document={displayedDocumentPreview}
            loading={documentLoading}
            error={documentError}
            onClose={closeDocument}
            onOpenLink={openDocumentLink}
            onLinkAction={handleLinkAction}
            onQuote={conversationReadOnly || !draftsReady || pendingConversationId ? undefined : addPreviewReference}
            revealReference={documentRevealReference}
            onRevealComplete={completeDocumentReveal}
          />
        )}
        {view === 'chat' && (
          <ContextDrawer
            key={`context:${snapshot.authRevision}`}
            open={contextOpen}
            onClose={() => setContextOpen(false)}
            conversation={conversation}
            workspace={activeWorkspace}
            model={activeModel}
            reasoningEffort={modelSelection?.reasoningEffort}
            running={running}
            compacting={compacting}
            onReasoningEffortChange={(value) => void execute(
              () => conversation
                ? window.astraDesktop.updateConversationModel(conversationTarget, { reasoningEffort: value || '' })
                : window.astraDesktop.updateSettings({
                  ...(defaultModelSelection?.model !== snapshot.settings.model ? { model: defaultModelSelection?.model } : {}),
                  reasoningEffort: value,
                }),
              value ? ui("推理强度已更新，下一次请求生效") : ui("已恢复模型默认推理强度"),
            )}
            onCompact={() => {
              if (!conversation) return
              setCompacting(true)
              void execute(
                () => window.astraDesktop.compactConversation(conversation.id),
                ui("上下文已手动压缩"),
              ).finally(() => setCompacting(false))
            }}
          />
        )}
      </main>

      <AstraImportModal
        key={`astra-history:${snapshot.authRevision}`}
        authRevision={snapshot.authRevision}
        open={astraImportOpen}
        onClose={() => setAstraImportOpen(false)}
        onImported={(result) => {
          setAstraImportOpen(false)
          message.success(ui`已导入 ${result.imported} 个 Astra 会话，更新 ${result.updated} 个`)
        }}
      />

      {activeWorkspace && (
        <ConversationReferenceModal
          key={`references:${snapshot.authRevision}`}
          open={referenceOpen}
          workspace={activeWorkspace}
          currentConversationId={conversation?.id || ''}
          onClose={() => setReferenceOpen(false)}
          onReferenced={(created) => {
            setReferenceOpen(false)
            setView('chat')
            void execute(() => requestConversationSelection(created.id))
            inputRef.current?.focus()
          }}
          onAttach={() => {
            setReferenceOpen(false)
            message.success(ui("已加入当前对话，下一次请求生效"))
            inputRef.current?.focus()
          }}
        />
      )}

      {conversation && (
        <ConversationDispatchModal
          origin={conversation}
          target={dispatchTarget}
          onClose={() => setDispatchTarget(null)}
          onDispatched={(task) => {
            setDispatchTarget(null)
            message.success(task.status === 'queued' ? ui("已加入目标对话队列") : ui("已派发，等待结果回传"))
          }}
        />
      )}

      <Modal
        title={queuedEditTarget?.interjection === true ? ui("编辑插话") : ui("编辑排队消息")}
        open={Boolean(queuedEditTarget)}
        onCancel={() => !metadataBusy && setQueuedEditTarget(null)}
        onOk={submitQueuedEdit}
        okText={ui("保存")}
        cancelText={ui("取消")}
        confirmLoading={metadataBusy}
        destroyOnHidden
      >
        <Input.TextArea
          aria-label={queuedEditTarget?.interjection === true ? ui("插话内容") : ui("排队消息内容")}
          value={queuedEditValue}
          onChange={(event) => setQueuedEditValue(event.target.value)}
          autoSize={{ minRows: 3, maxRows: 8 }}
          placeholder={queuedEditTarget?.interjection === true ? ui("编辑这条插话") : ui("编辑这条排队消息")}
          autoFocus
        />
      </Modal>

      {Boolean(messageEditTarget) && (
      <Modal
        title={ui("编辑并重发消息")}
        open
        onCancel={() => !messageActionBusy && setMessageEditTarget(null)}
        onOk={submitMessageEdit}
        okText={ui("重发")}
        cancelText={ui("取消")}
        confirmLoading={messageActionBusy}
        destroyOnHidden
      >
        <div className="message-edit-note">{ui("将从这条消息重新发送，当前会话中它后面的内容会被替换。")}</div>
        <Input.TextArea
          aria-label={ui("重发消息内容")}
          value={messageEditValue}
          onChange={(event) => setMessageEditValue(event.target.value)}
          autoSize={{ minRows: 3, maxRows: 10 }}
          placeholder={messageEditTarget?.attachments?.length ? ui("可留空，原附件会一起发送") : ui("编辑这条消息")}
          autoFocus
        />
      </Modal>
      )}

      <Modal
        title={ui("重命名会话")}
        open={Boolean(renameTarget)}
        onCancel={() => !metadataBusy && setRenameTarget(null)}
        onOk={submitRename}
        okText={ui("保存")}
        cancelText={ui("取消")}
        confirmLoading={metadataBusy}
        destroyOnHidden
      >
        <Input
          aria-label={ui("会话名称")}
          value={renameValue}
          onChange={(event) => setRenameValue(event.target.value)}
          onPressEnter={submitRename}
          maxLength={120}
          placeholder={ui("输入会话名称")}
          autoFocus
        />
      </Modal>

      <Modal
        title={ui("移动到分组")}
        open={Boolean(groupTarget)}
        onCancel={() => !metadataBusy && setGroupTarget(null)}
        onOk={submitGroup}
        okText={ui("保存")}
        cancelText={ui("取消")}
        confirmLoading={metadataBusy}
        destroyOnHidden
      >
        <Input
          aria-label={ui("分组名称")}
          value={groupValue}
          onChange={(event) => setGroupValue(event.target.value)}
          onPressEnter={submitGroup}
          maxLength={40}
          placeholder={ui("输入分组名称，留空则取消分组")}
          autoFocus
        />
        {existingGroups.length > 0 && (
          <div className="conversation-group-options" aria-label={ui("已有分组")}>
            {existingGroups.map((name) => <Button key={name} size="small" onClick={() => setGroupValue(name)}>{name}</Button>)}
          </div>
        )}
      </Modal>

      <Modal
        title={ui("重命名工作区")}
        open={Boolean(workspaceRenameTarget)}
        onCancel={() => !workspaceMetadataBusy && setWorkspaceRenameTarget(null)}
        onOk={submitWorkspaceRename}
        okText={ui("保存")}
        cancelText={ui("取消")}
        confirmLoading={workspaceMetadataBusy}
        destroyOnHidden
      >
        <Input
          aria-label={ui("工作区名称")}
          value={workspaceRenameValue}
          onChange={(event) => setWorkspaceRenameValue(event.target.value)}
          onPressEnter={submitWorkspaceRename}
          maxLength={64}
          placeholder={ui("输入工作区名称")}
          autoFocus
        />
      </Modal>

      <Modal
        title={ui("允许访问文稿")}
        className="file-access-guide-modal"
        open={snapshot.fileAccess.supported && snapshot.fileAccess.showGuide}
        width={480}
        centered
        closable={false}
        keyboard={false}
        mask={{ closable: false }}
        footer={null}
      >
        <FileAccessControl
          value={snapshot.fileAccess}
          busy={fileAccessBusy}
          guide
          onRequest={requestDocumentsAccess}
          onOpenSettings={openFileAccessSettings}
          onDismiss={dismissFileAccessGuide}
        />
      </Modal>

      <VoicePermissionModal
        open={voicePermissionOpen}
        initialDictation={snapshot.voice?.code === 'dictation_disabled' ? 'disabled' : 'unknown'}
        onClose={() => setVoicePermissionOpen(false)}
      />

      <WorkspaceAppearanceModal
        workspace={workspaceAppearanceTarget}
        busy={workspaceMetadataBusy}
        onCancel={() => setWorkspaceAppearanceTarget(null)}
        onSave={saveWorkspaceAppearance}
      />

      {quickOpen && view === 'chat' && activeWorkspace && !pendingConversationId && (
        <ProjectQuickOpen key={JSON.stringify([snapshot.authRevision, composerKey])}
          revision={snapshot.authRevision} workspaceName={activeWorkspace.name} target={conversationTarget}
          onClose={() => setQuickOpen(false)}
          onOpen={(preview) => {
            setQuickOpen(false)
            if (!preview) return
            closeDocument()
            setBrowserOpen(false)
            setDocumentConversationId(conversationId)
            setDocumentPreview(preview)
          }} />
      )}
      {exportSelection?.revision === snapshot.authRevision && exportSelection.id === conversation?.id && !pendingConversationId && (
        <MessageSelectionExport key={conversation.id} revision={snapshot.authRevision}
          conversation={conversation} onClose={() => setExportSelection(undefined)} />
      )}
      {taskInboxOpen && (
        <TaskInbox snapshot={snapshot}
          onOpenNotification={(id) => void execute(async () => {
            await window.astraDesktop.openNotification(id)
            setTaskInboxOpen(false)
          })}
          onClear={() => void execute(() => window.astraDesktop.markAllNotificationsRead())}
          onClose={() => setTaskInboxOpen(false)}
          onOpen={(id) => {
            void execute(async () => {
              await window.astraDesktop.openTaskInboxItem(snapshot.authRevision, id)
              setTaskInboxOpen(false)
            })
          }}
        />
      )}
      {searchArtifact?.revision === snapshot.authRevision && (
        <ArtifactSearchPreview
          revision={searchArtifact.revision}
          item={searchArtifact.item}
          onClose={() => setSearchArtifact(undefined)}
          onReveal={() => {
            setSearchArtifact(undefined)
            openSearchHit(searchArtifact.item.conversationId, searchArtifact.item.messageId)
          }}
        />
      )}
      {paletteOpen && (
      <Modal
        title={ui("命令面板")}
        open
        onCancel={() => setPaletteOpen(false)}
        footer={null}
        closable
        className="command-palette"
        width="min(640px, calc(100vw - 32px))"
      >
        <Input
          aria-label={ui("搜索命令、提示词、会话和成果")}
          placeholder={ui("搜索命令、提示词、会话和成果")}
          prefix={<SearchOutlined />}
          value={paletteQuery}
          autoFocus
          onChange={(event) => {
            setPaletteQuery(event.target.value)
            setPaletteActiveIndex(0)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setPaletteActiveIndex((current) => Math.min(paletteItems.length - 1, current + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setPaletteActiveIndex((current) => Math.max(0, current - 1))
            } else if (event.key === 'Enter' && !event.nativeEvent.isComposing && paletteItems[paletteActiveIndex]) {
              event.preventDefault()
              runPaletteItem(paletteItems[paletteActiveIndex])
            }
          }}
        />
        <div className="command-palette-list" role="listbox" aria-label={ui("命令面板结果")}>
          {paletteItems.length > 0 ? (
            <Listy
              items={paletteItems}
              rowKey={(item) => item.id}
              rowHoverable={false}
              itemRender={(item, index) => (
                  <button type="button" role="option" className={`palette-option${item.searchHit ? ' palette-option-message' : ''} ${index === paletteActiveIndex ? 'active' : ''}`} aria-selected={index === paletteActiveIndex} onClick={() => runPaletteItem(item)}>
                    <span className="command-icon">{item.icon}</span>
                    <span className="command-copy">
                      <span title={item.searchHit ? item.label : undefined}>{item.label}</span>
                      <small>{item.detail}</small>
                    </span>
                    <span className="command-section">{item.section}</span>
                  </button>
              )}
            />
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有匹配结果")} />
          )}
        </div>
      </Modal>
      )}

      <Modal
        title={ui("确认升级 Astra Desktop")}
        open={updateConfirmOpen}
        onCancel={() => setUpdateConfirmOpen(false)}
        onOk={() => void updateAndRestart()}
        okText={ui("确认更新并重启")}
        cancelText={ui("暂不更新")}
        okButtonProps={{ disabled: updateBusy || !(update?.canDownload || update?.canInstall) }}
      >
        <p>{ui("当前版本") + " "}{update?.currentVersion}{" " + ui("→ 新版本") + " "}{update?.availableVersion}</p>
        <p>{update?.canInstall ? ui("更新包已下载，确认后将安装并重启。") : ui("确认后将下载更新、验证并重启应用。")}{ui("请先完成运行中的任务，保存未发送的消息和附件。")}</p>
        {update?.releaseNotes && <div className="update-confirm-notes">{update.releaseNotes}</div>}
      </Modal>

      <Drawer
        open={navigationOpen}
        onClose={() => setNavigationOpen(false)}
        afterOpenChange={(open) => { if (!open) setNavigationClosingForFocus(false) }}
        placement="left"
        size={360}
        closable={false}
        className="navigation-drawer"
      >
        <div className="drawer-navigation">
          <Sidebar {...sidebarProps} onClose={closeNavigation} />
        </div>
      </Drawer>

      <Drawer title={ui("添加工作区")} open={workspaceCreatorOpen} onClose={() => !creatingWorkspace && setWorkspaceCreatorOpen(false)} size={420}>
        <div className="settings-content">
          <section className="settings-section">
            <h3>{ui("添加已有目录")}</h3>
            <Button icon={<FolderOpenOutlined />} onClick={addWorkspace}>{ui("选择项目文件夹")}</Button>
            <p className="settings-help">{ui("只读取你选择的目录，不会移动或修改其他应用的项目文件。")}</p>
          </section>
          <section className="settings-section">
            <h3>{ui("新建工作区")}</h3>
            <Input
              aria-label={ui("新工作区名称")}
              placeholder={ui("例如：my-miniprogram")}
              maxLength={64}
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              onPressEnter={createWorkspace}
              disabled={creatingWorkspace}
            />
            <Button type="primary" icon={<PlusOutlined />} loading={creatingWorkspace} disabled={!workspaceName.trim()} onClick={createWorkspace} className="workspace-create-button">{ui("创建工作区")}</Button>
            <p className="settings-help">{ui("目录创建在 Astra Desktop 自己的数据目录下，不会写入 Codex 或其他应用的路径。")}</p>
          </section>
        </div>
      </Drawer>

      <Drawer
        title={ui("工作台设置")}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        size="min(750px, 100vw)"
        classNames={{
          section: "workbench-settings-drawer",
          header: "workbench-settings-header",
          close: "workbench-settings-close",
          mask: "workbench-settings-mask",
        }}
      >
        <Tabs className="settings-tabs" activeKey={settingsTab} onChange={setSettingsTab} tabPlacement={settingsWide ? "start" : "top"} items={[
          { key: "general", label: ui("通用"), children: <div className="settings-content">
            <section className="settings-section">
              <h3>{ui("界面语言")}</h3>
              <Select aria-label={ui("界面语言")}
                value={snapshot.settings.uiLanguage || 'zh-CN'}
                options={uiLanguageOptions}
                onChange={(uiLanguage: UiLanguage) => {
                  message.destroy()
                  void execute(() => window.astraDesktop.updateSettings({ uiLanguage }))
                }}
              />
            </section>
            <section className="settings-section">
              <h3>{ui("外观")}</h3>
              <AppearanceSettings
                value={normalizeAppearance(snapshot.settings)}
                resolvedMode={resolvedMode}
                onChange={(patch) => void execute(() => window.astraDesktop.updateSettings(patch))}
              />
            </section>
            <section className="settings-section">
              <h3>{ui("发送快捷键")}</h3>
              <Select<SendShortcut> aria-label={ui("发送快捷键")}
                value={sendShortcut}
                options={[
                  { value: 'enter', label: ui("Enter 发送，Shift+Enter 换行") },
                  { value: 'command-enter', label: ui("⌘Enter 发送，Enter 换行") },
                ]}
                onChange={(sendShortcut) => void execute(() => window.astraDesktop.updateSettings({ sendShortcut }))}
              />
            </section>
            <section className="settings-section">
              <h3>{ui("消息完成提示音")}</h3>
              <p className="settings-help">{ui("助手回复正常完成时播放；主动停止或失败时不播放。")}</p>
              <CompletionSoundSettings
                value={normalizeCompletionSound(snapshot.settings.completionSound)}
                onChange={(completionSound) => void execute(() => window.astraDesktop.updateSettings({ completionSound }))}
              />
            </section>
            <section className="settings-section">
              <h3>{ui("下一条消息建议")}</h3>
              <Switch aria-label={ui("下一条消息建议")} checked={suggestionsEnabled}
                onChange={(nextMessageSuggestions) => {
                  if (!nextMessageSuggestions) dismissNextMessageSuggestion()
                  void execute(() => window.astraDesktop.updateSettings({ nextMessageSuggestions }))
                }} />
              <p className="settings-help">{ui("回复完成后，用当前模型根据本会话最近的消息生成建议。按 Tab 插入草稿。")}</p>
            </section>
            <section className="settings-section">
              <h3>{ui("通知")}</h3>
              <NotificationSettings
                value={snapshot.settings}
                onChange={(patch) => void execute(() => window.astraDesktop.updateSettings(patch))}
              />
            </section>
          </div> },
          { key: "account", label: ui("账户与模型"), children: <div className="settings-content">
            <section className="settings-section settings-connection">
              <h3>{ui("连接")}</h3>
              <div className="connection-status">
                <span className={`account-dot ${auth.state === 'signed_in' ? 'online' : ''}`} />
                <div>
                  <strong>{authLabels[auth.state]}</strong>
                  {auth.session && <p>{auth.session.subject}<br />{auth.session.astraUrl}</p>}
                  {auth.summary && <p>{productText(auth.summary)}</p>}
                </div>
              </div>
              {auth.operationError && <Alert className="work-alert" type="error" showIcon title={auth.operationError} />}
              <div className="settings-button-row">
                {astraLoginButton}
                <Button icon={<ReloadOutlined />} disabled={authBusy || auth.state === 'checking'} onClick={refreshMoiStatus}>{ui("刷新登录状态")}</Button>
                {auth.state === 'signed_in' && <Button disabled={authBusy} onClick={startAstraLogin}>{ui("切换 MOI 账号")}</Button>}
                {auth.session && !authBusy && auth.state !== 'refresh_in_progress' && (
                  <Button danger onClick={confirmMoiLogout}>{ui("退出本机 MOI 登录")}</Button>
                )}
              </div>
              <button
                type="button"
                className="settings-meta settings-version-button"
                aria-label={ui("Astra 构建信息")}
                onClick={() => {
                  versionClickTimes.current = nextClickTimes(versionClickTimes.current, Date.now(), 3)
                  if (versionClickTimes.current.length === 0) {
                    setSettingsOpen(false)
                    secrets.showFossil()
                  }
                }}
              >{ui("桌面版")}{snapshot.build?.appVersion || ui("开发版")} · {snapshot.build?.commit || 'local'}<br />
                Astra CLI {snapshot.astraVersion || ui("未检测到")}<br /><span>{snapshot.astraPath}</span>
              </button>
            </section>
            <section className="settings-section">
              <h3>{ui("默认模型")}</h3>
              {snapshot.modelError && <Alert className="work-alert" type="error" showIcon title={ui("读取模型失败")} description={snapshot.modelError} />}
              {snapshot.modelCatalogLoaded && !defaultSubagentModel(snapshot.models) && (
                <Alert className="work-alert" type="info" showIcon
                  title={ui`${DEFAULT_ASTRA_MODEL} 当前不可用`}
                  description={ui("未指定模型的子智能体会沿用主会话模型。可从模型列表选择当前账号可用的模型。")} />
              )}
              <Select
                value={snapshot.settings.model}
                aria-label={ui("默认模型")}
                disabled={running || snapshot.models.length === 0}
                options={[
                  ...snapshot.models.map((model) => ({ value: model.name, label: model.name })),
                  ...(!snapshot.models.some((model) => model.name === snapshot.settings.model)
                    ? [{ value: snapshot.settings.model, label: ui`${snapshot.settings.model}（已保存）`, disabled: true }]
                    : []),
                ]}
                onChange={(model: string) => void execute(() => window.astraDesktop.updateSettings({ model, reasoningEffort: '' }))}
              />
              {snapshot.modelCatalogLoaded && defaultModelSelection?.model && defaultModelSelection.model !== snapshot.settings.model && (
                <p className="settings-help">{ui`已保存模型当前不可用，新会话暂用 ${defaultModelSelection.model}。`}</p>
              )}
              <p className="settings-help">{snapshot.models.find((model) => model.name === snapshot.settings.model)?.description || ui("模型由本机 Astra CLI 提供。")}</p>
            </section>
            <section className="settings-section">
              <h3>{ui("用量统计")}</h3>
              <Button icon={<BarChartOutlined />} onClick={() => { setSettingsOpen(false); openUsageView() }}>{ui("打开 Token 用量")}</Button>
              <p className="settings-help">{ui("查看本地会话的输入、输出 Token、趋势和模型分布，不代表账户 Credits 额度。")}</p>
            </section>
          </div> },
          { key: "permissions", label: ui("权限"), children: <div className="settings-content">
            <section className="settings-section">
              <h3>{ui("工具权限")}</h3>
              <Select
                value={snapshot.settings.permissionMode}
                disabled={running}
                options={VISIBLE_PERMISSION_MODES.map((mode) => ({ value: mode, label: `${permissionLabels[mode]} · ${mode}` }))}
                onChange={(permissionMode: PermissionMode) => void execute(() => window.astraDesktop.updateSettings({ permissionMode }))}
              />
              <p className="settings-help">{permissionDescriptions[snapshot.settings.permissionMode]}</p>
              {snapshot.settings.permissionMode === 'bypass' && <Alert type="warning" showIcon title={ui("此模式会跳过工具审批")} description={ui("Astra 仍会执行安全硬限制，但请只对可信任务使用。")} />}
            </section>
            {snapshot.fileAccess.supported && (
              <section className="settings-section">
                <h3>{ui("macOS 文件访问")}</h3>
                <FileAccessControl
                  value={snapshot.fileAccess}
                  busy={fileAccessBusy}
                  onRequest={requestDocumentsAccess}
                  onOpenSettings={openFileAccessSettings}
                />
              </section>
            )}
            <section className="settings-section">
              <h3>{ui("语音输入")}</h3>
              <Button icon={<SettingOutlined />} onClick={() => setVoicePermissionOpen(true)}>{ui("语音权限配置")}</Button>
              <p className="settings-help">{ui("一键检查麦克风、语音识别和听写状态；权限只用于你主动发起的语音输入。")}</p>
            </section>
          </div> },
          { key: "projects", label: ui("项目与数据"), children: <div className="settings-content">
            <section className="settings-section">
              <h3>{ui("项目目录")}</h3>
              <div className="settings-workspaces">
                {snapshot.workspaces.map((workspace) => (
                  <div key={workspace.id} className={`settings-workspace ${workspace.id === activeWorkspace?.id ? 'active' : ''}`}>
                    <WorkspaceIcon workspace={workspace} size="list" />
                    <button type="button" onClick={() => { void execute(() => window.astraDesktop.activateWorkspace(workspace.id)); setSettingsOpen(false) }}>
                      <strong>{workspace.name}</strong><span>{workspace.path}</span>
                    </button>
                    {workspace.id === activeWorkspace?.id ? <CheckCircleFilled /> : <Tooltip title={ui("移除项目")}><Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={ui`移除项目 ${workspace.name}`} onClick={() => workspaceAction(workspace, 'remove')} /></Tooltip>}
                  </div>
                ))}
              </div>
              <div className="settings-button-row">
                <Button icon={<FolderOpenOutlined />} onClick={() => void execute(() => window.astraDesktop.openWorkspace())}>{ui("在 Finder 中打开")}</Button>
                <Button icon={<PlusOutlined />} onClick={addWorkspace}>{ui("添加项目")}</Button>
                <Button icon={<PlusOutlined />} onClick={() => { setSettingsOpen(false); setWorkspaceCreatorOpen(true) }}>{ui("新建工作区")}</Button>
              </div>
            </section>
            <section className="settings-section">
              <h3>{ui("数据导入")}</h3>
              <Button icon={<ImportOutlined />} onClick={() => { setSettingsOpen(false); openImportView() }}>{ui("打开数据导入")}</Button>
              <p className="settings-help">{ui("从 Astra CLI、Codex、WorkBuddy、Pi 或 Qoder 导入本地数据。")}</p>
            </section>
            <section className="settings-section">
              <h3>{ui("记忆与工作区接续")}</h3>
              <Button icon={<BookOutlined />} onClick={() => { setSettingsOpen(false); openMemoryView() }}>{ui("打开项目资料")}</Button>
            </section>
            <section className="settings-section">
              <h3>{ui("定时任务")}</h3>
              <Button icon={<ClockCircleOutlined />} onClick={() => { setSettingsOpen(false); openScheduledView() }}>{ui("打开定时任务")}</Button>
              <p className="settings-help">{ui("按每天、每周或固定间隔运行检查与报告；应用需保持开启，任务权限与普通对话隔离。")}</p>
            </section>
          </div> },
          { key: "capabilities", label: ui("能力中心"), children: <div className="settings-content">
            <section className="settings-section">
              <h3>{ui("能力中心")}</h3>
              <Button icon={<AppstoreOutlined />} onClick={() => { setSettingsOpen(false); openCapabilityView() }}>{ui("打开能力中心")}</Button>
              <p className="settings-help">{ui("统一管理 Skill、MCP、工具权限和调用日志。")}</p>
            </section>
            <section className="settings-section">
              <h3>{ui("外部应用与自动化")}</h3>
              <div className="capability-list">
                <div><span>{ui("Shell 与文件编辑")}</span><strong className="capability-yes">{ui("已支持")}</strong></div>
                <div><span>{ui("内置浏览器")}</span><strong className="capability-yes">{ui("人工导航 · 模型后台读取/点击/输入/截图/下载")}</strong></div>
                <div><span>{ui("通用 macOS GUI 自动化")}</span><strong className={externalCapabilities?.guiAutomation ? 'capability-yes' : ''}>{externalCapabilities?.guiAutomation ? ui("独立驱动 · 支持人工接管") : ui("仅 macOS 可用")}</strong></div>
                <div><span>{ui("微信开发者工具 CLI")}</span><strong className={externalCapabilities?.wechatCli ? 'capability-yes' : ''}>{externalLoading ? ui("检测中…") : externalCapabilities?.wechatCli ? ui("已检测到") : ui("未检测到")}</strong></div>
                <div><span>{ui("微信开发者工具 MCP")}</span><strong className={externalCapabilities?.wechatMcp ? 'capability-yes' : ''}>{externalLoading ? ui("检测中…") : externalCapabilities?.wechatMcp ? ui("已配置") : ui("未配置")}</strong></div>
              </div>
              <p className="settings-help">{ui("模型通过 Astra Desktop 私有驱动操作内置浏览器和 macOS 应用。工具调用沿用当前权限模式；桌面自动化可随时人工接管，接管后模型不能继续发送鼠标或键盘动作。密码、令牌等敏感信息必须由你手动输入，不能交给桌面输入。微信开发者工具通过官方 MCP 接入后，可继续使用编译、刷新、预览和上传能力。")}</p>
              <div className="mcp-server-list">
                {(externalCapabilities?.mcpServers || []).map((server) => (
                  <div className="mcp-server-row" key={`${server.scope}:${server.name}`}>
                    <div><strong>{server.name}</strong><span>{server.scope === 'user' ? ui("用户级") : ui("项目级")} · {server.transport}</span></div>
                    <Button size="small" loading={mcpBusy === `${server.scope}:${server.name}`} onClick={() => void execute(async () => {
                      setMcpBusy(`${server.scope}:${server.name}`)
                      setMcpTestResult(null)
                      try { setMcpTestResult(await window.astraDesktop.testMcpServer(server.name, server.scope)) }
                      finally { setMcpBusy('') }
                    })}>{ui("测试")}</Button>
                    <Tooltip title={ui("移除 MCP")}><Button size="small" danger type="text" aria-label={ui`移除 MCP ${server.name}`} onClick={() => void execute(async () => {
                      setExternalCapabilities(await window.astraDesktop.removeMcpServer(server.name, server.scope))
                      setMcpTestResult(null)
                    })}>{ui("移除")}</Button></Tooltip>
                  </div>
                ))}
                {externalCapabilities && externalCapabilities.mcpServers.length === 0 && <p className="settings-help">{ui("暂无 MCP 连接器。")}</p>}
              </div>
              {mcpTestResult && <Alert className="mcp-test-result" type={mcpTestResult.ok ? 'success' : 'error'} showIcon title={mcpTestResult.ok ? ui("MCP 连接成功") : ui("MCP 连接失败")} description={productText(mcpTestResult.detail)} />}
              <div className="wechat-mcp-form">
                <Input.Password
                  aria-label={ui("微信开发者工具 MCP Token")}
                  placeholder={ui("从微信开发者工具 设置 → 安全 复制 MCP Token")}
                  value={wechatToken}
                  onChange={(event) => setWechatToken(event.target.value)}
                  onPressEnter={() => void execute(async () => {
                    setConfiguringWechat(true)
                    try {
                      setExternalCapabilities(await window.astraDesktop.configureWechatMcp(wechatToken))
                      setWechatToken('')
                      message.success(ui("微信开发者工具 MCP 已配置，新建对话后生效"))
                    } finally {
                      setConfiguringWechat(false)
                    }
                  })}
                />
                <Button type="primary" loading={configuringWechat} disabled={!wechatToken.trim()} onClick={() => void execute(async () => {
                  setConfiguringWechat(true)
                  try {
                    setExternalCapabilities(await window.astraDesktop.configureWechatMcp(wechatToken))
                    setWechatToken('')
                    message.success(ui("微信开发者工具 MCP 已配置，新建对话后生效"))
                  } finally {
                    setConfiguringWechat(false)
                  }
                })}>{ui("配置微信 MCP")}</Button>
              </div>
              <p className="settings-help">{ui("Token 只保存在本机 macOS 钥匙串中，不会写入项目、日志或 Codex 配置。配置修改在下一次新建对话时加载。")}</p>
            </section>
          </div> },
          { key: "updates", label: ui("应用更新"), children: <div className="settings-content">
            <section className="settings-section">
              {update && (
                <UpdateSettings
                  value={update}
                  updating={updateBusy}
                  actionError={updateActionError}
                  onCheck={() => window.astraDesktop.checkForUpdates()}
                  onUpdate={requestUpdate}
                />
              )}
            </section>
          </div> },
        ]} />
      </Drawer>

      {scheduledApproval && (
        <Modal
          title={ui("定时任务需要审批")}
          open
          footer={null}
          closable={false}
          keyboard={false}
          mask={{ closable: false }}
          width={560}
        >
          <ApprovalCard approval={scheduledApproval} busy={approvalBusy} onRespond={(decision) => {
            setApprovalBusy(true)
            void execute(async () => {
              await window.astraDesktop.respondApproval(scheduledApproval.id, decision)
            }).finally(() => setApprovalBusy(false))
          }} />
        </Modal>
      )}

      {imageAnnotationTarget && (
        <ImageAnnotationModal
          key={`${imageAnnotationTarget.key}:${imageAnnotationTarget.index}`}
          file={imageAnnotationTarget.file}
          onCancel={() => setImageAnnotationTarget(null)}
          onConfirm={saveImageAnnotation}
        />
      )}

      <WycccObservatory open={secrets.observatoryOpen} discovered={secrets.discovered} onClose={secrets.closeObservatory} onAuthorEcho={secrets.showAuthorEcho} />
      <WycccMoment moment={secrets.moment} />
      <BuildFossil open={secrets.fossilOpen} onClose={secrets.closeFossil} build={snapshot.build} cliVersion={snapshot.astraVersion} />
    </div>
  )
}

const antdLocales = { 'zh-CN': zhCN, 'zh-TW': zhTW, 'en-US': enUS, 'es-ES': esES }

export default function App() {
  const [appearance, setAppearance] = useState<AppearancePreferences>(DEFAULT_APPEARANCE)
  const [language, setLanguage] = useState(getUiLanguage)
  const applyLanguage = useCallback((value?: UiLanguage) => {
    const selected = setUiLanguage(value)
    document.documentElement.lang = selected
    setLanguage(selected)
  }, [])
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  const resolvedMode = resolveThemeMode(appearance.themeMode, systemDark)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setSystemDark(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = appearance.themePreset
    document.documentElement.dataset.themeMode = resolvedMode
  }, [appearance.themePreset, resolvedMode])

  return (
    <ConfigProvider locale={antdLocales[language]} theme={createAntTheme(appearance.themePreset, resolvedMode)}>
      <AntApp><WorkspaceApp resolvedMode={resolvedMode} onAppearanceChange={setAppearance} onUiLanguageChange={applyLanguage} /></AntApp>
    </ConfigProvider>
  )
}
