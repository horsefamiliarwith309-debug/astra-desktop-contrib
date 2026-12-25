import { isUiLanguage, setUiLanguage, ui } from '@shared/ui-language'
import { MAX_CONVERSATION_REFERENCES, MAX_FILE_ATTACHMENTS } from '@shared/constants'
import { isPreviewableRemoteDocument } from '@shared/files'
import { shouldNotifyTurnResult } from '@shared/notifications'
import { app, BrowserWindow, clipboard, dialog, powerMonitor, protocol, shell } from 'electron'
import electronUpdater from 'electron-updater'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { CollaborationRecoveryAction, CollaborationRecoveryInspection } from '@shared/types'
import { mkdirSync } from 'node:fs'
import { access, copyFile, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { UpdateService } from './update-service'
import { desktopUserDataPath, updateLaunchArgs } from './user-data'
import { AstraProcess, turnParams } from './astra-process'
import { delegatedAgentEnvironment, delegatedAgentToolPolicy, readDelegatedAgents, saveDelegatedAgents } from './delegated-agents'
import { confirmedRoleSources, legacyRoleSources, RoleMemoryStore, roleMemoryInstructions, validateRoleMemoryInput } from './role-memory'
import { createTaskWorkspace, nativeMoiLock, releaseTaskWorktree, taskSandbox } from './task-workspace'
import { receiveTaskDelivery, taskCheckoutHead, taskDelivery, taskDeliveryDiff } from './task-delivery'
import { interjectionIntent, isAdmittedConversationMessage, isReturnedGuidanceFollowUp, reconcileGuidance, releaseSettledGuidance, settleGuidance, submitGuidance, updateGuidance } from './interjection'
import { fallbackConversationTitle, requestConversationTitle } from './conversation-title'
import { nextMessagePrompt, requestNextMessageSuggestion } from './next-message-suggestion'
import { shouldCreateStepCheckpoint, stepCheckpointLabel } from './task-checkpoint-policy'
import { AppCloseGuard } from './app-close-guard'
import { activeRunRetryPolicy, describeTurnError, isActiveRunError, isIntentionalInterruption, withActiveRunRetry } from './turn-recovery'
import { isTransientConnectionError, MAX_RECONNECT_ATTEMPTS, observeWithReconnect } from './turn-reconnect'
import { collectInterruptedTurns, countRunningTasks, pauseRunningTurns } from './turn-shutdown'
import { isQueuedUpdateRecovery, queueUpdateRecovery, UPDATE_RECOVERY_PROMPT, updateRecoveryConversationIds, type UpdateRecoveryTurn } from './update-recovery'
import { cliError, findExecutable, loginAstra, logoutMoi, moiCliArgs, moiDeploymentUrl, readAuth, readModels, readSupportedVersion, refreshCredentials, runCli, startThreadWithAuthRecovery, supportsMoiCliGeneration } from './cli'
import { DesktopStore } from './store'
import { removeWorkspaceConversations } from './workspace-conversations'
import { ComposerDraftStore } from './composer-drafts'
import { exportMessageSelection } from './selection-export'
import { DesktopIpc, type DesktopCommands } from './desktop-ipc'
import { ConversationPersistence } from './conversation-persistence'
import { extendConversationFromJournal, listAstraJournals, readAstraJournal, resolveAstraJournalSelection } from './journal'
import { codexImportRoot, detectCodexResources, importCodexSnapshot, isCodexImportConversationPath, resetCodexImportFiles } from './codex-import'
import { agentImportRoot, detectAgentImport as detectAgentSource, importAgentSnapshot, resetAgentImportFiles } from './agent-import'
import type { AgentImportProgress, AgentImportSource } from '@shared/types'
import { ensureImportedResourcesActivated, resetImportedAgentResources, resetImportedCodexResources } from './imported-resources'
import { canUseImportedWorkspace, isCodexWorkspace } from './codex-workspace'
import { isAstraConversationPath, saveAstraConversationSnapshot } from './astra-conversations'
import { buildSideTaskContinuation, codexContinuationPrompt, findEmptyConversation, normalizeEmptyConversations } from './conversation-context'
import { ConversationBrowsers } from './browser'
import { snapshotConversations } from './conversation-snapshot'
import { AutomationBridge } from './automation-bridge'
import { automationInstructions } from './automation-instructions'
import { automationRoot, automationWrapperPath } from './automation-paths'
import { AutomationService } from './automation-service'
import { MainWindowLifecycle } from './main-window-lifecycle'
import { verifyLocalUi } from './local-ui-verification'
import { DesktopAutomationDriver } from './desktop-driver'
import { documentPreviewBytes, readDocumentPreview, readRemoteDocumentPreview, resolveDocumentFile, supportsDocumentPreview } from './document-preview'
import type { DocumentPreviewOptions } from './document-preview'
import { searchProjectFiles } from './project-file-search'
import { copyWorkspaceDocument, documentDownloadName, documentOpenCommand, readWorkspaceDocumentContent } from './document-actions'
import { readWorkspaceInstructions, saveWorkspaceInstructions } from './workspace-instructions'
import { applyModelContextChange, mergeRuntimeContext, parseRuntimeFeedbackContext, parseSavedContinuation, seedConversationContext } from './runtime-context'
import {
  applyConversationResend,
  branchTitle,
  conversationExportFileName,
  conversationToJson,
  conversationToMarkdown,
  planConversationBranch,
  planConversationCheckpoint,
  type BranchAction,
  type ConversationExportFormat,
} from './conversation-actions'
import { configureMcpCredential as configureMcpCredentialConfig, configureWechatMcp, getExternalCapabilities, removeMcpServer, saveMcpServer as saveMcpServerConfig, setMcpServerEnabled as setMcpServerEnabledConfig, testMcpServer } from './mcp'
import { authorizeAndSaveMcpOAuth } from './mcp-oauth'
import { CapabilityEventStore } from './capability-events'
import { readCapabilityCenter } from './capability-center'
import { appendThinkingDetail, completeMessageStep, completeRunningSteps, completeThinkingStep, completeToolCall, startMessageStep, startThinkingStep, startToolStep } from './run-steps'
import { applySubagentInspection, applySubagentStatusToParentStep, isSubagentControlAction, linkSubagentStep, messagesForRun, parseAstraSessionInspection, subagentHandoffs, subagentModelInstructions } from './subagents'
import { controlSubagent } from './subagent-control'
import { attachmentRoot, isAttachmentPath, publishFileAttachment, registerAttachmentProtocol, saveFileAttachments } from './attachments'
import { attachmentProtocolUrl, withFilePrompt } from './file-policy'
import { findConversationArtifacts } from './conversation-artifact-search'
import type { ComposerDraft, ConversationArtifactResult } from '@shared/types'
import { fileAccessSnapshot, inspectDocumentsAccess, openFilesAndFoldersSettings } from './file-access'
import { applyWorkspacePolicy, DESKTOP_WORKSPACES, isAllowedWorkspacePath, workspaceDefinition } from './workspace-policy'
import { activeWorkspaceConversationIds, applyWorkspaceMetadata, normalizeWorkspaceName, orderWorkspaces } from './workspace-metadata'
import { WorkspaceMemoryStore } from './workspace-memory'
import { buildWorkspaceBriefing, conversationReference, readProjectKnowledge } from './workspace-briefing'
import { buildWorkspaceConversationDigest, workspaceConversationDigestPrompt } from './workspace-conversation-digest'
import { collaborationContinuationPrompt, collaborationInstructionPrompt, collaborationInstructions, conversationListItem, conversationReadout, ConversationCollaborationServer, ensureCollaborationCli, removeCollaborationSession, writeCollaborationSession, MAX_COLLABORATION_INSTRUCTION_CHARS, parseRoleMemoryCommand, parseScheduleCommand, parseWorkspaceTemplateCommand, referencedConversationsPrompt, validateCollaborationDispatch, type CollaborationRequest } from './conversation-collaboration'
import { COLLABORATION_RESTART_INTERRUPT_REASON, collaborationRecoveryState, interruptRecoveredConversationRuntime, planCollaborationRecovery } from './collaboration-recovery'
import { buildInfo } from './build-info'
import { DesktopNotificationCenter } from './notification-center'
import { buildTaskInbox, markTaskInboxResultsRead, resolveTaskInboxResult } from './task-inbox'
import { captureWorkspaceTree, createWorkspaceChangeSet, disposeWorkspaceTree, listWorkspaceReviewFiles, readWorkspaceChangeSetPatch, readWorkspaceReviewChunk, type WorkspaceTreeSnapshot } from './change-set'
import { appendConversationCheckpoint, checkpointContinuationPrompt, checkpointHistory, readTaskCheckpointMessage, removeTaskCheckpointData, repairTaskCheckpointAnchors, saveTaskCheckpointMessage } from './task-checkpoints'
import { isUnresolvedWorkStart, launchAstraWorkContinue, launchAstraWorkStart, markWorkInterrupted, sanitizeWorkDiagnostic, showAstraWork, type WorkProcessOutcome } from './work'
import { applyDelegatedWorkspacePermission, autoRespondToApproval, bindConversationThread, markQuietTurns, respondToApproval, resolveTurnExecutionContext, scheduledTaskExecution, TurnNotifications, type TurnExecutionContext } from './turn-execution'
import { ScheduledTaskService } from './scheduled-task-service'
import { findScheduledConversation } from './scheduled-conversation'
import { VoiceInputService, openVoicePrivacySettings } from './speech-recognition'
import { isThemeMode, isThemePreset } from '@shared/appearance'
import { isCompletionSound } from '@shared/completion-sound'
import { conversationTargetKey, isAgentImportSource, isImportedConversationSource } from '@shared/types'
import { conversationModel, defaultSubagentModel } from '@shared/conversation-model'
import { summarizeUsage } from '@shared/usage'
import type {
  Approval,
  AstraHistoryItem,
  AuthInfo,
  AutomationState,
  CollaborationTask,
  CollaborationServiceStatus,
  ChatMessage,
  RunStep,
  ConversationModelSelection,
  ConversationTarget,
  SendMessageMode,
  SendMessageResult,
  CodexImportOptions,
  CodexImportProgress,
  CodexImportResult,
  CapabilityCenterSnapshot,
  Conversation,
  ConversationMetadataPatch,
  DesktopSnapshot,
  MessageStreamDelta,
  DocumentsAccessStatus,
  FileAttachment,
  FileAttachmentInput,
  FileAccessSnapshot,
  ModelInfo,
  MoiSession,
  NotificationTarget,
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskRunStatus,
  TaskCheckpoint,
  WorkContinueInput,
  WorkRecord,
  WorkStartInput,
  Workspace,
  WorkspaceChangeSet,
  WorkspaceTaskTemplateInput,
  RoleMemoryInput,
} from '@shared/types'

protocol.registerSchemesAsPrivileged([{
  scheme: 'astra-attachment',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}])

const userDataPath = desktopUserDataPath(app.getPath('appData'), app.getPath('userData'),
  app.commandLine.hasSwitch('user-data-dir'))
mkdirSync(userDataPath, { recursive: true, mode: 0o700 })
app.setPath('userData', userDataPath)
const store = new DesktopStore()
let memoryStore: WorkspaceMemoryStore | null = null
let conversationSearchInitialized = false
let capabilityEvents: CapabilityEventStore | null = null
let collaborationServer: ConversationCollaborationServer | null = null
let collaborationSocket = ''
let collaborationCli = ''
let collaborationServerStart: Promise<void> | null = null
let collaborationServiceStatus: CollaborationServiceStatus = {
  state: 'starting',
  detail: '协作服务正在启动。',
  updatedAt: new Date().toISOString(),
}
const updateReadyPath = process.env.ASTRA_DESKTOP_UPDATE_READY_PATH
delete process.env.ASTRA_DESKTOP_UPDATE_READY_PATH
const singleInstanceLock = app.requestSingleInstanceLock()
let window: BrowserWindow | null = null
let displayedConversationId: string | null = null
const desktopIpc = new DesktopIpc(() => window)
const mainWindowLifecycle = new MainWindowLifecycle(
  () => Boolean(window && !window.isDestroyed()),
  createWindow,
)
let conversationBrowsers: ConversationBrowsers | null = null
let desktopDriver: DesktopAutomationDriver | null = null
let automationService: AutomationService | null = null
let automationBridge: AutomationBridge | null = null
let updateService: UpdateService | null = null
let updateCheckTimer: NodeJS.Timeout | undefined
let voiceInputService: VoiceInputService | null = null
let scheduledTaskService: ScheduledTaskService | null = null
const scheduledRunWaiters = new Map<string, () => void>()
const scheduledAdmissions = new Map<string, Promise<void>>()
const scheduledCancellations = new Map<string, Promise<ScheduledTaskRun>>()
let executable = ''
let version = ''
let auth: AuthInfo = { state: 'checking' }
let authRevision = 0
let nextMessageCompletions = new WeakMap<Conversation, string>()
let pendingNativeThreads = 0
let authRead: Promise<AuthInfo> | undefined
let authReadError: unknown
let configuredMoiDeployment: string | undefined
let authChange: Promise<AuthInfo> | undefined
let quittingAfterAuth = false
let modelError: string | undefined
let models: ModelInfo[] = []
let modelCatalogLoaded = false
let documentsAccessStatus: DocumentsAccessStatus = 'unknown'
interface ActiveTurn {
  conversationId: string
  workspaceId: string
  threadId: string
  turnId: string
  userMessageId: string
  process: AstraProcess
  lastActivityAt: number
  quiet: boolean
  runId?: string
  guidanceDelivery?: Promise<void>
  terminalOutcome?: 'completed' | 'failed' | 'interrupted'
  budgetTimer?: ReturnType<typeof setTimeout>
  collaborationTaskId?: string
  changeBaseline?: WorkspaceTreeSnapshot
  checkpointId?: string
  scheduledTaskId?: string
  scheduledRunId?: string
  permissionMode: TurnExecutionContext['permissionMode']
}
const pendingSubagentActions = new Set<string>()
const activeTurns = new Map<string, ActiveTurn>()
const reconnectingTurns = new Map<string, number>()
const recoveryOperations = new Set<ActiveTurn>()
const workOperations = new Set<string>()
interface TrackedWorkProcess {
  process: ChildProcessWithoutNullStreams
  attemptId?: string
}
const workProcesses = new Map<string, TrackedWorkProcess>()
const startingTurnBaselines = new Map<string, WorkspaceTreeSnapshot>()
const interruptedTurns = new Set<string>()
const startingTurns = new Set<string>()
const repairingCheckpoints = new Set<string>()
const conversationPersistence = new ConversationPersistence(store, isConversationBusy, indexConversationForSearch)
const queuedTurnDrains = new Set<string>()
const pendingConversationTitles = new Map<string, { messageId: string; text: string; fallbackTitle: string }>()
const conversationTitleGenerations = new Map<string, Promise<void>>()
const conversationTitleProcesses = new Map<string, AstraProcess>()
const checkpointedSteps = new WeakMap<ChatMessage, Set<string>>()
const stepCheckpointQueues = new Map<string, Promise<void>>()
const interjectionInterrupts = new WeakSet<ActiveTurn>()
const guidanceOwners = new WeakMap<ChatMessage, ActiveTurn>()
const attemptedGuidance = new WeakSet<ChatMessage>()
const oauthFlows = new Map<string, AbortController>()
const TURN_STALL_TIMEOUT_MS = Number(process.env.ASTRA_DESKTOP_TURN_STALL_MS) || 5 * 60_000
const TURN_STALL_CHECK_MS = Number(process.env.ASTRA_DESKTOP_TURN_STALL_CHECK_MS) || 15_000
const conversationCreations = new Map<string, Promise<Conversation>>()
const liveProcesses = new Set<AstraProcess>()
const collaborationSessions = new Map<string, { token: string; process: AstraProcess; sessionFile: string }>()
const pendingCollaborationDispatches = new Map<string, { originConversationId: string; operation: Promise<CollaborationTask> }>()
const releasingCollaborationWorktrees = new Set<string>()
const automationProcesses = new Map<string, AstraProcess>()
const localUiRuns = new Map<string, AbortController>()
const approvals = new Map<string, { approval: Approval; process: AstraProcess }>()
const subagentPollers = new Map<string, NodeJS.Timeout>()
const subagentSyncs = new Map<string, Promise<void>>()
const SUBAGENT_POLL_MS = 1_200
const turnSettlements = new Set<Promise<void>>()
let pausingForQuit = false
const closeGuard = new AppCloseGuard({
  runningTaskCount,
  confirm: confirmCloseWithRunningTasks,
  pauseTasks: pauseTasksForQuit,
  quit: () => app.quit(),
  reportPauseError: (error) => {
    dialog.showErrorBox(ui('无法暂停并退出'), `${errorText(error)}\n\nAstra Desktop 将保持打开，请稍后重试。`)
  },
})

const notificationCenter = new DesktopNotificationCenter({
  onNavigate: revealNotification,
  onMarkAllRead: () => markAllNotificationsRead().catch(console.error),
  onChange: () => void broadcast(),
  onActivate: () => void activateMainWindow(),
  onToggleDoNotDisturb: toggleNotificationDoNotDisturb,
})

function capabilityEventStore(): CapabilityEventStore {
  capabilityEvents ??= new CapabilityEventStore(path.join(app.getPath('userData'), 'capability-events.json'))
  return capabilityEvents
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function workspaceMemories(): WorkspaceMemoryStore {
  memoryStore ||= new WorkspaceMemoryStore(path.join(app.getPath('userData'), 'workspace-context.sqlite'))
  return memoryStore
}

function currentAutomationState(): AutomationState {
  return desktopDriver?.getState() || { mode: 'idle', activeApp: '', lastAction: '', error: '' }
}

function currentFileAccess(guideCompleted: boolean): FileAccessSnapshot {
  return fileAccessSnapshot(process.platform, documentsAccessStatus, guideCompleted)
}

async function requestDocumentsAccess(): Promise<FileAccessSnapshot> {
  const data = await store.load()
  if (process.platform === 'darwin') {
    documentsAccessStatus = await inspectDocumentsAccess(app.getPath('documents'))
  }
  if (documentsAccessStatus === 'granted' && !data.fileAccessGuideCompleted) {
    data.fileAccessGuideCompleted = true
    await store.save()
  }
  const result = currentFileAccess(data.fileAccessGuideCompleted)
  await broadcast()
  return result
}

async function dismissFileAccessGuide(): Promise<FileAccessSnapshot> {
  const data = await store.load()
  if (!data.fileAccessGuideCompleted) {
    data.fileAccessGuideCompleted = true
    await store.save()
  }
  const result = currentFileAccess(data.fileAccessGuideCompleted)
  await broadcast()
  return result
}

function requireDesktopDriver(): DesktopAutomationDriver {
  if (!desktopDriver) throw new Error('桌面自动化尚未就绪。')
  return desktopDriver
}

function activeWorkspace(): Workspace {
  const data = store.getCurrent()
  return data.workspaces.find((item) => item.id === data.settings.activeWorkspaceId) || data.workspaces[0]
}

function workspaceForConversation(conversation: Conversation): Workspace {
  const data = store.getCurrent()
  const workspace = data.workspaces.find((item) => item.id === conversation.workspaceId)
  if (!workspace) throw new Error('Project not found.')
  return conversation.delegatedWorkspace ? { ...workspace, path: conversation.delegatedWorkspace.path } : workspace
}

function assertCollaborationWorkspaceAvailable(conversation: Conversation): void {
  if (conversation.delegatedWorkspace?.releasedAt || releasingCollaborationWorktrees.has(conversation.id)) {
    throw new Error('此协作 worktree 已释放或正在释放，历史记录仍可查看。')
  }
}

function activeConversation(): Conversation | null {
  const data = store.getCurrent()
  const id = data.settings.activeConversationId
  return data.conversations.find((item) => item.id === id && visibleConversation(item)) || null
}

function activeDocumentWorkspace(): Workspace {
  const conversation = activeConversation()
  return conversation ? workspaceForConversation(conversation) : activeWorkspace()
}

function documentPreviewOptions(): DocumentPreviewOptions {
  const architecture = `darwin-${process.arch}`
  return {
    latex: {
      executable: app.isPackaged
        ? path.join(process.resourcesPath, 'tectonic', architecture, 'tectonic')
        : path.resolve('vendor', 'tectonic', '0.17.0', architecture, 'tectonic'),
      cacheRoot: path.join(app.getPath('userData'), 'latex-preview'),
    },
  }
}

function selectedConversationTarget(): ConversationTarget {
  return { workspaceId: activeWorkspace().id, conversationId: activeConversation()?.id || null }
}

let composerDraftStore: ComposerDraftStore | undefined

function composerDrafts() {
  return composerDraftStore ??= new ComposerDraftStore(path.join(app.getPath('userData'), 'composer-drafts.sqlite'))
}

function composerDraftOwner(revision: number): string {
  if (revision !== authRevision || authChange || (auth.state !== 'signed_in' && auth.state !== 'not_configured')) {
    throw new Error('MOI 会话已变更。请在当前账号下重新操作。')
  }
  return moiOwner(auth.session) ?? 'local'
}

function recalledQueueMessages(conversation: Conversation): Set<string> {
  if (!conversation.messages.some((message) => message.status === 'queued')) return new Set()
  return composerDrafts().recalled(conversation.moiOwner ?? 'local', conversationTargetKey({
    workspaceId: conversation.workspaceId, conversationId: conversation.id,
  }))
}

function composerDraftTarget(key: string): ConversationTarget {
  const ids = JSON.parse(key)
  if (!Array.isArray(ids) || ids.length !== 2 || typeof ids[0] !== 'string' || !ids[0]
    || (ids[1] !== null && typeof ids[1] !== 'string')) throw new Error('草稿数据无效。')
  const target = { workspaceId: ids[0], conversationId: ids[1] }
  resolveConversationTarget(target)
  return target
}

function resolveConversationTarget(target: ConversationTarget): Conversation | null {
  const data = store.getCurrent()
  if (!target || !data.workspaces.some((workspace) => workspace.id === target.workspaceId)) {
    throw new Error('工作区已不存在。')
  }
  if (target.conversationId === null) return null
  const conversation = data.conversations.find((item) => item.id === target.conversationId && item.workspaceId === target.workspaceId && visibleConversation(item))
  if (!conversation) throw new Error('会话已不存在。')
  return conversation
}

function projectFileWorkspace(revision: number, target: ConversationTarget): Workspace {
  if (revision !== authRevision || authChange || conversationTargetKey(target) !== conversationTargetKey(selectedConversationTarget())) {
    throw new Error(ui("项目已切换，请重新搜索。"))
  }
  const workspace = activeDocumentWorkspace()
  if (workspace.available === false) throw new Error(ui("项目目录不存在。"))
  return workspace
}

async function snapshot(publish = false): Promise<DesktopSnapshot & { revision: number }> {
  const data = await store.load()
  conversationBrowsers?.hideOther(selectedConversationTarget())
  await conversationPersistence.recoverImportedWorkspaces()
  await conversationPersistence.hydrate()
  const busyIds = new Set(runningConversationIds())
  const normalized = normalizeEmptyConversations(data.conversations, data.settings, busyIds)
  if (normalized.removed > 0) {
    data.conversations = normalized.conversations
    data.settings = normalized.settings
    if (data.codexImport) {
      const codexCount = data.conversations.filter((conversation) => conversation.source === 'codex').length
      data.codexImport = { ...data.codexImport, conversations: codexCount }
    }
    await store.save()
  }
  const conversations = data.conversations.filter(visibleConversation).map((conversation) => {
    const recalled = recalledQueueMessages(conversation)
    return recalled.size ? { ...conversation, messages: conversation.messages.filter((message) => message.status !== 'queued' || !recalled.has(message.id)) } : conversation
  })
  const visibleIds = new Set(conversations.map((conversation) => conversation.id))
  const visibleApprovals = [...approvals.values()].map(({ approval }) => approval).filter((approval) => visibleIds.has(approval.conversationId))
  const children = data.subagents.filter((conversation) => Boolean(conversation.parentId && visibleIds.has(conversation.parentId)))
  const retryTargets = data.collaborationTasks.filter((task) => task.retryOf && visibleIds.has(task.originConversationId) && visibleIds.has(task.targetConversationId))
    .filter((task) => task.id === subagentRetryRequestId(task.retryOf!))
    .map((task) => [task.retryOf!, task.targetConversationId])
  const scheduledTasks = data.scheduledTasks.filter((task) => task.moiOwner === moiOwner(auth.session))
  const activeConversationId = data.settings.activeConversationId && visibleIds.has(data.settings.activeConversationId)
    ? data.settings.activeConversationId
    : null
  return desktopIpc.versionSnapshot({
    auth: { ...auth, signedIn: auth.state === 'signed_in' },
    authRevision,
    moiDeployment: auth.session?.astraUrl ?? data.settings.moiDeployment ?? configuredMoiDeployment,
    modelError,
    collaborationTasks: data.collaborationTasks.filter((task) => visibleIds.has(task.targetConversationId)),
    build: { commit: buildInfo.commit, time: buildInfo.time, appVersion: app.getVersion() },
    astraVersion: version,
    astraPath: executable,
    models,
    modelCatalogLoaded,
    workspaces: orderWorkspaces(data.workspaces),
    taskTemplates: data.taskTemplates
      .filter((item) => item.owner === moiOwner(auth.session) && data.workspaces.some((workspace) => workspace.id === item.workspaceId))
      .map(({ owner: _owner, ...item }) => item),
    conversations: snapshotConversations(conversations, activeConversationId),
    messageBookmarks: data.messageBookmarks.filter((item) => item.owner === moiOwner(auth.session)).map(({ owner: _owner, ...item }) => ({
      ...item, unavailable: !visibleIds.has(item.conversationId),
    })),
    unclaimedConversationCount: auth.session ? data.conversations.filter(isUnclaimedAstraHistory).length : 0,
    subagents: snapshotConversations(children, activeConversationId,
      (conversation) => Boolean(activeConversationId && conversation.parentId === activeConversationId)),
    controllableSubagentIds: auth.state === 'signed_in' ? children.filter((child) => canControlSubagent(child)).map((child) => child.id) : [],
    subagentRetryTargets: Object.fromEntries(retryTargets),
    works: data.works.filter((work) => work.moiOwner === moiOwner(auth.session)),
    scheduledTasks,
    scheduledRuns: data.scheduledRuns.filter((run) => scheduledTasks.some((task) => task.id === run.taskId)),
    update: updateService?.snapshot(),
    voice: voiceInputService?.snapshot() || { status: 'idle', locale: 'zh-CN', elapsedMs: 0 },
    runningConversationIds: runningConversationIds().filter((id) => visibleIds.has(id)),
    stoppingConversationIds: [...interruptedTurns].filter((id) => visibleIds.has(id) && activeTurns.has(id)),
    liveGuidanceConversationIds: [...activeTurns.values()]
      .filter((turn) => visibleIds.has(turn.conversationId) && !turn.scheduledRunId && turn.process.supportsActiveRunGuidance
        && !interruptedTurns.has(turn.conversationId) && !recoveryOperations.has(turn))
      .map((turn) => turn.conversationId),
    reconnectingConversations: [...reconnectingTurns].filter(([id]) => visibleIds.has(id))
      .map(([conversationId, attempt]) => ({ conversationId, attempt, maxAttempts: MAX_RECONNECT_ATTEMPTS })),
    quietConversationIds: [...activeTurns.values()].filter((turn) => turn.quiet && visibleIds.has(turn.conversationId))
      .map((turn) => turn.conversationId),
    approvals: visibleApprovals,
    taskInbox: buildTaskInbox(conversations, data.workspaces, visibleApprovals),
    notifications: notificationCenter.snapshot(),
    automation: currentAutomationState(),
    codexImport: data.codexImport || null,
    fileAccess: currentFileAccess(data.fileAccessGuideCompleted),
    settings: { ...data.settings, activeConversationId },
  }, publish)
}

async function broadcast(): Promise<void> {
  if (window && !window.isDestroyed()) await snapshot(true)
}

function setRunning(): void {
  desktopIpc.send('astra:running', runningConversationIds())
}

function runningConversationIds(): string[] {
  return [...new Set([...activeTurns.keys(), ...startingTurns.keys()])]
}

function isConversationBusy(id: string): boolean {
  return activeTurns.has(id) || startingTurns.has(id) || releasingCollaborationWorktrees.has(id) || repairingCheckpoints.has(id)
}

function runningTaskCount(): number {
  return countRunningTasks(runningConversationIds(), workProcesses)
}

function hasActiveUpdateOperations(): boolean {
  return Boolean(authChange || oauthFlows.size)
}

function trackTurnSettlement(settlement: Promise<void>): void {
  turnSettlements.add(settlement)
  void settlement.then(
    () => turnSettlements.delete(settlement),
    () => turnSettlements.delete(settlement),
  )
}

async function refreshCliConnection(): Promise<AuthInfo> {
  if (authChange) return auth
  try {
    const candidate = await findExecutable()
    const nextVersion = await readSupportedVersion(candidate)
    if (authChange) return auth
    executable = candidate
    version = nextVersion
  } catch (error) {
    if (authChange) return auth
    executable = ''
    version = ''
    models = []
    modelCatalogLoaded = false
    modelError = undefined
    return publishAuth({ state: 'no_cli', summary: errorText(error) })
  }
  const previous = auth
  const next = await readDesktopAuth()
  if (previous.state === next.state && previous.session?.generation === next.session?.generation) {
    void refreshModelsForAuth()
  }
  return next
}

async function confirmCloseWithRunningTasks(taskCount: number): Promise<boolean> {
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    title: ui('暂停任务并退出？'),
    message: ui`还有 ${taskCount} 个任务正在执行。`,
    detail: ui('退出前会自动暂停任务并保存当前对话，下次打开 Astra Desktop 后可继续。'),
    buttons: [ui('取消'), ui('暂停并退出')],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const result = window && !window.isDestroyed()
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options)
  return result.response === 1
}

function releaseProcess(current: AstraProcess): void {
  liveProcesses.delete(current)
  for (const [conversationId, session] of collaborationSessions) {
    if (session.process === current) {
      collaborationSessions.delete(conversationId)
      void removeCollaborationSession(session.sessionFile).catch(() => undefined)
    }
  }
  for (const [conversationId, process] of automationProcesses) {
    if (process === current) {
      automationProcesses.delete(conversationId)
      localUiRuns.get(conversationId)?.abort()
      desktopDriver?.releaseConversation(conversationId)
    }
  }
}

async function stopProcessInstance(current: AstraProcess): Promise<void> {
  releaseProcess(current)
  await current.stop()
}

let memoriesByRole: RoleMemoryStore | undefined
function roleMemories() {
  return memoriesByRole ??= new RoleMemoryStore(path.join(app.getPath('userData'), 'role-memories.json'))
}

function moiOwner(session?: MoiSession): string | undefined {
  return session && JSON.stringify([session.environment, session.subject])
}

function isLocalImportedHistory(conversation: Conversation): boolean {
  return !conversation.moiOwner && !conversation.runtimeId && isImportedConversationSource(conversation.source)
}

function isUnclaimedAstraHistory(conversation: Conversation): boolean {
  return !conversation.moiOwner && conversation.source !== 'codex' && !isLocalImportedHistory(conversation)
}

function visibleConversation(conversation: Conversation): boolean {
  return isLocalImportedHistory(conversation) || conversation.moiOwner === moiOwner(auth.session)
}

async function publishAuth(next: AuthInfo): Promise<AuthInfo> {
  const sessionChanged = auth.session?.generation !== next.session?.generation
    || moiOwner(auth.session) !== moiOwner(next.session)
    || auth.session?.astraUrl !== next.session?.astraUrl
  const stateChanged = auth.state !== next.state
  const changed = sessionChanged || stateChanged || auth.summary !== next.summary || auth.operationError !== next.operationError
  auth = next
  if (sessionChanged) {
    displayedConversationId = null
    authRevision += 1
    nextMessageCompletions = new WeakMap()
    models = []
    modelCatalogLoaded = false
    modelError = undefined
    notificationCenter.clear()
    for (const id of subagentPollers.keys()) {
      const parent = store.getCurrent().conversations.find((item) => item.id === id)
      if (!parent || !visibleConversation(parent)) stopSubagentPolling(id)
    }
    const busy = new Set([...activeTurns.values()].map((turn) => turn.process))
    await Promise.all([...liveProcesses].filter((current) => !busy.has(current)).map(stopProcessInstance))
  }
  if (changed) await broadcast()
  if (auth === next && !authChange && (sessionChanged || stateChanged)) {
    void refreshModelsForAuth()
  }
  return next
}

async function readDesktopAuth(): Promise<AuthInfo> {
  if (!executable) return auth
  if (authRead) return authRead
  const pending = (async () => {
    let result: AuthInfo
    try {
      result = await readAuth(executable)
      authReadError = undefined
      if (result.state === 'signed_in' && result.session) {
        const generationSupported = await supportsMoiCliGeneration(executable)
        result = {
          ...result,
          session: { ...result.session, generationSupported },
        }
      }
    } catch (error) {
      authReadError = error
      let summary = errorText(error)
      if (/cannot (securely open|inspect) MOI (credential|auth)|MOI credential files must be private/i.test(summary)) {
        summary = await nativeMoiLock().then(() => summary, errorText)
      }
      result = { state: 'error', summary }
    }
    return publishAuth({ ...result, operationError: auth.operationError })
  })()
  authRead = pending
  try {
    return await pending
  } finally {
    if (authRead === pending) authRead = undefined
  }
}

async function refreshModelsForAuth(): Promise<void> {
  const revision = authRevision
  const { state, session } = auth
  if (state !== 'signed_in' && state !== 'not_configured') return
  try {
    const catalog = await readModels(executable, session?.astraUrl)
    if (revision !== authRevision || authChange || auth.state !== state) return
    const current = await readDesktopAuth()
    if (revision !== authRevision || authChange || current.state !== state) return
    models = catalog
    modelCatalogLoaded = true
    modelError = undefined
  } catch (error) {
    if (revision !== authRevision || authChange || auth.state !== state) return
    models = []
    modelCatalogLoaded = false
    modelError = cliError(error).message
  }
  await broadcast()
}

async function requireRuntimeAuth(expectedRevision = authRevision): Promise<AuthInfo> {
  if (authChange) throw new Error('MOI 登录状态正在变更，请稍后重试。')
  const observed = await readDesktopAuth()
  if (observed.state === 'error') throw new Error(observed.summary, { cause: authReadError })
  if (authChange || expectedRevision !== authRevision) {
    throw new Error('MOI 会话已变更。请在当前账号下重新操作。')
  }
  if (observed.state !== 'signed_in' && observed.state !== 'not_configured') {
    throw new Error(observed.summary || 'Astra 会话尚未就绪，请在连接设置中检查 MOI 登录状态。')
  }
  return observed
}

function authTasksRunning(): boolean {
  return Boolean(runningTaskCount() || turnSettlements.size || repairingCheckpoints.size || pausingForQuit || conversationCreations.size
    || pendingSubagentActions.size || queuedTurnDrains.size || pendingCollaborationDispatches.size || workProcesses.size || workOperations.size
    || conversationTitleGenerations.size || pendingNativeThreads || store.getCurrent().scheduledRuns.some((run) => !TERMINAL_SCHEDULED_STATUSES.has(run.status)))
}

async function changeMoiLogin(action: 'login' | 'logout'): Promise<AuthInfo> {
  if (!executable) throw new Error(auth.summary || '尚未检测到 Astra CLI。')
  if (authChange) throw new Error('已有 MOI 登录操作正在进行。')
  const expectedRevision = authRevision
  let started = false
  const operation = Promise.resolve().then(async () => {
    const before = await readDesktopAuth()
    if (expectedRevision !== authRevision) throw new Error('MOI 会话已变更，请确认当前账号后重试。')
    if (authTasksRunning()) throw new Error('请等待本机任务和收尾操作完成后再切换账号或退出。')
    if (before.state === 'refresh_in_progress') throw new Error('MOI 凭证正在刷新，请稍后再试。')
    if (action === 'logout' && !before.session) throw new Error('当前没有可退出的 MOI 会话。')
    started = true
    await publishAuth({ ...before, state: action === 'logout' ? 'signing_out' : 'authorizing', operationError: undefined })
    let operationError: string | undefined
    try {
      if (action === 'logout') await logoutMoi(executable)
      else await loginAstra(executable)
    } catch (error) {
      operationError = errorText(error)
    }
    const after = await readDesktopAuth()
    if (!operationError && action === 'login' && (
      after.state !== 'signed_in' || (before.state === 'signed_in' && after.session?.generation === before.session?.generation)
    )) {
      operationError = '登录命令已结束，CLI 尚未确认新的 Astra 登录会话。'
    }
    if (!operationError && action === 'logout' && after.state !== 'signed_out') {
      operationError = '退出命令已结束，本机登录状态尚未确认退出。'
    }
    const lastDeployment = after.session?.astraUrl ?? before.session?.astraUrl
    if (lastDeployment) {
      const data = store.getCurrent()
      if (data.settings.moiDeployment !== lastDeployment) {
        data.settings.moiDeployment = lastDeployment
        await store.save()
      }
    }
    return publishAuth({ ...after, operationError })
  })
  authChange = operation
  try {
    return await operation
  } finally {
    authChange = undefined
    if (started || expectedRevision !== authRevision) {
      void refreshModelsForAuth()
    }
  }
}

function waitForAuthBeforeQuit(event: Electron.Event): boolean {
  if (!authChange) return false
  event.preventDefault()
  if (!quittingAfterAuth) {
    quittingAfterAuth = true
    void authChange.finally(() => {
      quittingAfterAuth = false
      app.quit()
    }).catch(() => undefined) // The original IPC call reports the auth operation outcome.
  }
  return true
}

function delegatedTaskRoot(): string {
  return path.join(app.getPath('userData'), 'delegated-tasks')
}

async function startProcess(
  workspace: Workspace, session: MoiSession | undefined, revision: number, conversationId: string, execution?: TurnExecutionContext,
): Promise<AstraProcess> {
  if (isCodexWorkspace(workspace) && !canUseImportedWorkspace(workspace)) {
    throw new Error('Codex 会话的工作目录不可用。可重新选择该工作区导入。')
  }
  if (workspace.available === false || (workspace.codexWorkspaceMode === 'local'
    && !await stat(workspace.path).then((entry) => entry.isDirectory(), () => false))) {
    throw new Error(`项目目录不存在：${workspace.path}`)
  }
  if (!executable) throw new Error(auth.summary)
  const data = await store.load()
  await requireRuntimeAuth(revision)
  const conversation = data.conversations.find((item) => item.id === conversationId)
  const delegated = conversation?.delegatedWorkspace
  const sandbox = delegated ? await taskSandbox(delegatedTaskRoot(), conversationId, delegated, executable, Boolean(session)) : undefined
  const scheduled = Boolean(execution?.scheduledRunId)
  const scoped = scheduled || Boolean(sandbox)
  const model = execution?.model || conversationModel(null, data.settings, models).model
  const collaborationToken = !scoped && conversationId && collaborationServer ? crypto.randomUUID() : ''
  const collaborationSessionFile = collaborationToken
    ? await writeCollaborationSession(app.getPath('userData'), {
      originConversationId: conversationId,
      socketPath: collaborationSocket,
      sessionToken: collaborationToken,
    })
    : ''
  const extraDirectories = scoped ? [] : [attachmentRoot(), automationRoot()]
  await Promise.all(extraDirectories.map((directory) => mkdir(directory, { recursive: true })))
  const binDirectory = path.dirname(automationWrapperPath())
  const current = new AstraProcess(sandbox?.executable ?? executable, workspace.path, model, undefined, extraDirectories, {
    ...delegatedAgentToolPolicy(conversation?.delegatedAgent),
    instructionsEnabled: workspace.instructionsEnabled !== false,
    moiSession: session,
    sandboxProfile: sandbox?.profile,
    environment: {
      ...sandbox?.environment,
      ...delegatedAgentEnvironment(conversation?.delegatedAgent),
      ...(session ? { ASTRA_API_URL: session.astraUrl } : {}),
      ...(!scoped && conversationId ? {
        ASTRA_DESKTOP_CONVERSATION_ID: conversationId,
        ASTRA_DESKTOP_COLLABORATION_SOCKET: collaborationSocket,
        ASTRA_DESKTOP_COLLABORATION_CLI: collaborationCli,
        ASTRA_DESKTOP_COLLABORATION_TOKEN: collaborationToken,
        ASTRA_DESKTOP_COLLABORATION_SESSION: collaborationSessionFile,
      } : {}),
    },
  }, scoped ? {} : {
    PATH: [binDirectory, process.env.PATH || ''].filter(Boolean).join(path.delimiter),
    ASTRA_DESKTOP_AUTOMATION_CONVERSATION: conversationId,
    ASTRA_DESKTOP_AUTOMATION_TOKEN: automationBridge?.tokenFor(conversationId) || '',
  })
  try {
    await current.start()
    await requireRuntimeAuth(revision)
    liveProcesses.add(current)
    if (collaborationToken) collaborationSessions.set(conversationId, { token: collaborationToken, process: current, sessionFile: collaborationSessionFile })
    if (!scoped && conversationId) automationProcesses.set(conversationId, current)
    return current
  } catch (error) {
    await stopProcessInstance(current)
    await removeCollaborationSession(collaborationSessionFile).catch(() => undefined)
    throw error
  }
}

function scheduleConversationTitle(
  conversation: Conversation,
  session: MoiSession | undefined,
  revision: number,
): void {
  const candidate = pendingConversationTitles.get(conversation.id)
  if (!candidate || conversation.delegatedWorkspace || conversationTitleGenerations.has(conversation.id)) return
  pendingConversationTitles.delete(conversation.id)
  const generation = (async () => {
    let current: AstraProcess | undefined
    try {
      await requireRuntimeAuth(revision)
      const workspace = workspaceForConversation(conversation)
      const model = conversation.model
      current = new AstraProcess(executable, workspace.path, model, undefined, [], {
        instructionsEnabled: false,
        moiSession: session,
        environment: session ? { ASTRA_API_URL: session.astraUrl } : {},
      })
      await current.start()
      conversationTitleProcesses.set(conversation.id, current)
      liveProcesses.add(current)
      const result = await startThreadWithAuthRecovery(current, async () => {
        await requireRuntimeAuth(revision)
        try {
          await refreshCredentials(executable, workspace.path, session)
        } finally {
          await readDesktopAuth()
        }
      })
      const threadId = (result.thread as { id?: string } | undefined)?.id
      if (!threadId) return
      await requireRuntimeAuth(revision)
      const title = await requestConversationTitle(current, threadId, candidate.text, model)
      if (!title) return
      await requireRuntimeAuth(revision)
      const latest = store.getCurrent().conversations.find((item) => item.id === conversation.id)
      const firstUser = latest?.messages.find((message) => message.role === 'user')
      if (!latest || latest.titleOverride || latest.title !== candidate.fallbackTitle || firstUser?.id !== candidate.messageId) return
      if ((latest.moiOwner || '') !== moiOwner(session)) return
      latest.title = title
      await conversationPersistence.save(latest)
      await store.save()
      indexConversationForSearch(latest)
      await broadcast()
    } catch {
      // Title generation is best-effort and must never change the user's task outcome.
    } finally {
      try {
        if (conversationTitleProcesses.get(conversation.id) === current) conversationTitleProcesses.delete(conversation.id)
        if (current) await stopProcessInstance(current)
      } catch {
        // The fallback title remains persisted when the title helper exits uncleanly.
      }
    }
  })().finally(() => {
    conversationTitleGenerations.delete(conversation.id)
  })
  conversationTitleGenerations.set(conversation.id, generation)
}

async function startNativeThreadId(
  workspace: Workspace, session: MoiSession | undefined, revision: number, execution?: TurnExecutionContext,
): Promise<string> {
  pendingNativeThreads += 1
  let current: AstraProcess | undefined
  try {
    current = await startProcess(workspace, session, revision, '', execution)
    const id = await startThread(current, workspace, session, revision)
    await requireRuntimeAuth(revision)
    return id
  } finally {
    try {
      if (current) await stopProcessInstance(current)
    } finally {
      pendingNativeThreads -= 1
    }
  }
}

async function startThread(
  current: AstraProcess, workspace: Workspace, session: MoiSession | undefined, revision: number,
): Promise<string> {
  const result = await startThreadWithAuthRecovery(current, async () => {
    await requireRuntimeAuth(revision)
    try {
      await refreshCredentials(executable, workspace.path, session)
    } finally {
      await readDesktopAuth()
    }
    await requireRuntimeAuth(revision)
  })
  const id = (result.thread as { id?: string })?.id
  if (!id) throw new Error('Astra did not return a session ID.')
  return id
}

const TERMINAL_SCHEDULED_STATUSES = new Set<ScheduledTaskRunStatus>([
  'completed',
  'failed',
  'interrupted',
  'skipped',
])

function assertScheduledRunActive(runId: string): void {
  const run = store.getCurrent().scheduledRuns.find((item) => item.id === runId)
  if (!run || TERMINAL_SCHEDULED_STATUSES.has(run.status) || scheduledCancellations.has(runId)) {
    throw new Error('定时任务运行已取消或结束。')
  }
}

function waitForScheduledRun(runId: string): Promise<void> {
  const run = store.getCurrent().scheduledRuns.find((item) => item.id === runId)
  if (!run || TERMINAL_SCHEDULED_STATUSES.has(run.status)) return Promise.resolve()
  return new Promise((resolve) => scheduledRunWaiters.set(runId, resolve))
}

async function launchScheduledTask(task: ScheduledTask, run: ScheduledTaskRun): Promise<void> {
  const revision = authRevision
  const observed = await requireRuntimeAuth(revision)
  if (task.moiOwner !== moiOwner(observed.session) || run.moiGeneration !== observed.session?.generation) {
    throw new Error('MOI 会话已变更，定时任务仍属于提交时的账号和会话。')
  }
  await conversationPersistence.hydrate()
  await requireRuntimeAuth(revision)
  const data = await store.load()
  const workspace = data.workspaces.find((item) => item.id === task.workspaceId)
  if (!workspace) throw new Error('定时任务工作区不存在。')
  if (workspace.available === false) throw new Error(`项目目录不存在：${workspace.path}`)
  const execution = scheduledTaskExecution(task, run.id)
  const liveTask = data.scheduledTasks.find((item) => item.id === task.id)
  const anchor = liveTask?.workspaceId === task.workspaceId && liveTask.moiOwner === task.moiOwner ? liveTask.conversationId : task.conversationId
  let conversation = findScheduledConversation({ ...task, conversationId: anchor }, data.conversations)
  if (conversation?.snapshotReadError) throw new Error('定时任务的对话记录暂时无法读取，请先恢复该对话后重试。')
  if (conversation?.resumeUnavailable) throw new Error('定时任务的对话暂时无法继续，请先检查该对话。')
  if (conversation && isConversationBusy(conversation.id)) throw new Error('定时任务的对话仍在运行，请稍后重试。')
  if (!conversation) {
    const threadId = await startNativeThreadId(workspace, observed.session, revision, execution)
    assertScheduledRunActive(run.id)
    const now = new Date().toISOString()
    conversation = {
      id: threadId, workspaceId: workspace.id, title: `定时 · ${task.name}`, model: task.model,
      messages: [], createdAt: now, updatedAt: now, source: 'astra', resumeUnavailable: false,
      scheduledTaskId: task.id, moiOwner: task.moiOwner,
    }
    data.conversations.unshift(conversation)
  }
  assertScheduledRunActive(run.id)
  delete conversation.archivedAt
  conversation.scheduledRunId = run.id
  if (liveTask?.workspaceId === task.workspaceId && liveTask.moiOwner === task.moiOwner) liveTask.conversationId = conversation.id
  const persistedRun = data.scheduledRuns.find((item) => item.id === run.id)
  if (persistedRun) persistedRun.conversationId = conversation.id
  await conversationPersistence.save(conversation)
  await store.save()
  const completion = waitForScheduledRun(run.id)
  try {
    await startTurn(conversation, task.prompt, [], undefined, false, execution, undefined, revision)
    await completion
  } finally {
    scheduledRunWaiters.delete(run.id)
  }
}

function scheduledWorkspaceBusy(workspaceId: string): boolean {
  const data = store.getCurrent()
  const workspace = data.workspaces.find((item) => item.id === workspaceId)
  if (!workspace || workspace.available === false) return true
  if ([...activeTurns.values()].some((turn) => turn.workspaceId === workspaceId)) return true
  if ([...startingTurns].some((id) => data.conversations.find((item) => item.id === id)?.workspaceId === workspaceId)) return true
  return data.works.some((work) => work.workspaceId === workspaceId && work.moiOwner === moiOwner(auth.session) && work.activity === 'working')
}

async function attachWorkspaceChangeSet(conversation: Conversation, message: ChatMessage | undefined, baseline: WorkspaceTreeSnapshot | undefined): Promise<void> {
  if (!message || message.changes || !baseline) return
  try {
    const workspace = workspaceForConversation(conversation)
    const changes = await createWorkspaceChangeSet(conversation.workspaceId, message.id, workspace.path, baseline)
    if (changes) message.changes = changes
  } catch {
    return
  }
}

async function createTaskCheckpoint(
  conversation: Conversation,
  input: {
    messageId: string
    kind: TaskCheckpoint['kind']
    label: string
    status: TaskCheckpoint['status']
    messageSnapshot?: ChatMessage
    stepId?: string
    runtimeId?: string
    fileCount?: number
    additions?: number
    deletions?: number
  },
): Promise<TaskCheckpoint> {
  const now = new Date().toISOString()
  const checkpoint: TaskCheckpoint = {
    id: crypto.randomUUID(),
    conversationId: conversation.id,
    messageId: input.messageId,
    kind: input.kind,
    label: input.label,
    status: input.status,
    createdAt: now,
    updatedAt: now,
    messageCount: conversation.messages.length,
    ...(input.stepId ? { stepId: input.stepId } : {}),
    ...(input.runtimeId ? { runtimeId: input.runtimeId } : {}),
    ...(input.fileCount !== undefined ? { fileCount: input.fileCount } : {}),
    ...(input.additions !== undefined ? { additions: input.additions } : {}),
    ...(input.deletions !== undefined ? { deletions: input.deletions } : {}),
  }
  const sourceMessage = input.messageSnapshot || conversation.messages.find((item) => item.id === input.messageId)
  if (sourceMessage) {
    try {
      checkpoint.messageSnapshotPath = await saveTaskCheckpointMessage(checkpoint.id, sourceMessage)
    } catch {
      checkpoint.messageSnapshot = structuredClone(sourceMessage)
    }
  } else {
    checkpoint.unavailableReason = '检查点对应的消息快照不可用。'
  }
  const evicted = appendConversationCheckpoint(conversation, checkpoint)
  await Promise.all(evicted.map((item) => removeTaskCheckpointData(item).catch(() => undefined)))
  return checkpoint
}

async function persistCheckpointState(conversation: Conversation): Promise<void> {
  await conversationPersistence.save(conversation)
  await store.save()
  await broadcast()
}

function queueStepCheckpoint(conversation: Conversation, message: ChatMessage, step: RunStep): Promise<void> {
  const snapshot = structuredClone(message)
  const previous = stepCheckpointQueues.get(conversation.id) || Promise.resolve()
  const operation = previous.catch(() => undefined).then(async () => {
    const recorded = checkpointedSteps.get(message) || new Set<string>()
    const completedSteps = (snapshot.steps || []).filter((item) => item.status === 'completed')
    const fresh = completedSteps.filter((item) => !recorded.has(item.id))
    const previousPhase = completedSteps.filter((item) => (
      recorded.has(item.id) && item.kind !== 'thinking' && item.kind !== 'message'
    )).at(-1)
    if (!shouldCreateStepCheckpoint(fresh, previousPhase?.kind)) return
    await createTaskCheckpoint(conversation, {
      messageId: message.id,
      messageSnapshot: snapshot,
      stepId: step.id,
      kind: 'step_completed',
      label: stepCheckpointLabel(fresh),
      status: 'completed',
      runtimeId: conversation.runtimeId,
    })
    for (const completed of fresh) recorded.add(completed.id)
    checkpointedSteps.set(message, recorded)
    await persistCheckpointState(conversation)
  }).catch((error) => {
    console.error('Failed to save an intermediate task checkpoint.', error)
  })
  stepCheckpointQueues.set(conversation.id, operation)
  void operation.finally(() => {
    if (stepCheckpointQueues.get(conversation.id) === operation) stepCheckpointQueues.delete(conversation.id)
  })
  return operation
}

async function finalizeTurnCheckpoint(
  conversation: Conversation,
  active: ActiveTurn | undefined,
  status: TaskCheckpoint['status'],
  message?: ChatMessage,
): Promise<void> {
  const checkpoint = conversation.checkpoints?.find((item) => item.id === active?.checkpointId)
    || conversation.checkpoints?.find((item) => item.kind === 'turn_started' && item.status === 'running')
  if (!checkpoint) return
  checkpoint.status = status
  checkpoint.updatedAt = new Date().toISOString()
  checkpoint.messageCount = conversation.messages.length
  if (message?.changes) {
    checkpoint.fileCount = message.changes.fileCount
    checkpoint.additions = message.changes.additions
    checkpoint.deletions = message.changes.deletions
  }
  await createTaskCheckpoint(conversation, {
    messageId: message?.id || checkpoint.messageId,
    kind: status === 'completed' ? 'turn_completed' : status === 'interrupted' ? 'turn_interrupted' : 'turn_failed',
    label: status === 'completed' ? '任务完成' : status === 'interrupted' ? '任务中断' : '任务失败',
    status,
    messageSnapshot: message ? structuredClone(message) : undefined,
    runtimeId: conversation.runtimeId,
    fileCount: checkpoint.fileCount,
    additions: checkpoint.additions,
    deletions: checkpoint.deletions,
  })
}

function conversationChangeSet(conversationId: string, messageId: string): { conversation: Conversation; changes: WorkspaceChangeSet } {
  const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId && visibleConversation(item))
  const changes = conversation?.messages.find((item) => item.id === messageId)?.changes
  if (!conversation || !changes) throw new Error('没有找到这次任务的改动记录。')
  return { conversation, changes }
}

async function bindConversation(
  conversation: Conversation,
  freshRuntime: boolean,
  execution: TurnExecutionContext,
  session: MoiSession | undefined,
  revision: number,
): Promise<{ current: AstraProcess; threadId: string; restartedRuntime: boolean; notifications: TurnNotifications }> {
  const workspace = workspaceForConversation(conversation)
  const current = await startProcess(workspace, session, revision, conversation.id, execution)
  const notifications = new TurnNotifications(
    (method, params) => handleNotification(conversation.id, current, method, params),
    async (error) => {
      if (activeTurns.get(conversation.id)?.process === current) {
        beginTurnReconnect(conversation, current, error?.message || 'Astra CLI 连接中断，未收到任务结果。')
      }
    },
    trackTurnSettlement,
    (error) => console.error('Could not process Astra turn notification:', error),
  )
  notifications.attach(current, () => releaseProcess(current))
  try {
    const { threadId, created, restartedRuntime } = await bindConversationThread(
      current, conversation, () => startThread(current, workspace, session, revision), freshRuntime,
    )
    if (created) {
      conversation.runtimeId = threadId
      conversation.contextSeeded = false
      await store.save()
    }
    conversation.resumeUnavailable = false
    return { current, threadId, restartedRuntime, notifications }
  } catch (error) {
    await stopProcessInstance(current)
    throw error
  }
}

function streamingMessage(conversation: Conversation): ChatMessage {
  const messages = [...conversation.messages].reverse()
  return messages.find((message) => message.role === 'assistant' && message.status === 'streaming')
    || messages.find((message) => message.role === 'assistant')
    || messages[0]!
}

function messageSteps(message: ChatMessage): NonNullable<ChatMessage['steps']> {
  message.steps ||= []
  return message.steps
}

function clearApprovals(conversationId: string): void {
  for (const [id, entry] of approvals) {
    if (entry.approval.conversationId === conversationId) {
      approvals.delete(id)
      void scheduledTaskService?.clearApproval(id)
      notificationCenter.dismiss(`approval:${id}`)
    }
  }
}

async function denyScheduledApprovals(runId: string): Promise<void> {
  for (const [id, entry] of approvals) {
    if (entry.approval.scheduledRunId !== runId) continue
    approvals.delete(id)
    notificationCenter.dismiss(`approval:${id}`)
    try {
      await entry.process.request('approval/respond', { approvalId: id, decision: 'deny' })
    } catch {
      // The owning turn may already have exited after the run became terminal.
    }
  }
  await scheduledTaskService?.clearApproval(runId, 'denied').catch(() => undefined)
  void broadcast()
}

function recordTaskInboxResult(conversation: Conversation, message: ChatMessage | undefined, status: 'completed' | 'failed' | 'interrupted'): void {
  conversation.taskInboxResult = { status, messageId: message?.id, createdAt: new Date().toISOString() }
  const focused = window?.isFocused() && window.isVisible() && !window.isMinimized()
  if (status !== 'interrupted' && (displayedConversationId !== conversation.id || !focused)) conversation.unread = true
}

function notifyTurnResult(
  conversation: Conversation,
  message: ChatMessage | undefined,
  status: 'completed' | 'failed' | 'interrupted',
  collaborationTaskId?: string,
): void {
  const { settings } = store.getCurrent()
  if (!shouldNotifyTurnResult({
    status,
    collaborationTaskId,
    conversationVisible: visibleConversation(conversation),
    conversationId: conversation.id,
    displayedConversationId,
    windowFocused: window?.isFocused() === true && window.isVisible() && !window.isMinimized(),
  })) return
  notificationCenter.notify({
    id: `turn:${conversation.id}:${message?.id || status}:${status}`,
    kind: status === 'completed' ? 'completed' : 'failed',
    title: conversation.title,
    body: status === 'completed' ? ui('任务已完成，点击查看回答。') : ui('任务失败，点击查看详情。'),
    conversationId: conversation.id,
    messageId: message?.id,
    scheduledTaskId: conversation.scheduledTaskId,
    scheduledRunId: conversation.scheduledRunId,
  }, settings)
}

async function settleScheduledConversation(
  conversation: Conversation,
  status: 'completed' | 'failed' | 'interrupted',
  message?: ChatMessage,
  error?: string,
): Promise<void> {
  if (!conversation.scheduledRunId) return
  await scheduledTaskService?.settleConversation(conversation.id, status, message?.text, error)
}

async function createSubagentConversation(
  parent: Conversation,
  stepId: string,
  description: string,
): Promise<Conversation> {
  const data = store.getCurrent()
  const now = new Date().toISOString()
  const name = description.trim() || '子智能体'
  const subagent: Conversation = {
    id: crypto.randomUUID(),
    workspaceId: parent.workspaceId,
    title: name,
    model: parent.model,
    messages: [],
    createdAt: now,
    updatedAt: now,
    source: 'astra',
    sideTask: true,
    moiOwner: parent.moiOwner,
    parentId: parent.id,
    subagent: {
      name,
      description,
      status: 'running',
      stepId,
    },
  }
  data.subagents.unshift(subagent)
  await conversationPersistence.save(subagent)
  await store.save()
  return subagent
}

function subagentRetryRequestId(childId: string): string {
  return `subagent-retry-${childId}`
}

function canControlSubagent(child: Conversation): boolean {
  const metadata = child.subagent
  if (!child.parentId || !metadata?.runId || !metadata.parentRunId) return false
  const parent = store.getCurrent().conversations.find((item) => item.id === child.parentId && visibleConversation(item))
  if (!parent || parent.scheduledRunId) return false
  const run = activeTurns.get(child.parentId)
  const runAvailable = Boolean(run?.runId && !run.scheduledRunId && !interruptedTurns.has(run.conversationId)
    && !recoveryOperations.has(run))
  if (metadata.status === 'paused') {
    if (run && (!runAvailable || run.runId !== metadata.parentRunId)) return false
    return Boolean(run?.threadId || parent.runtimeId)
  }
  return Boolean(runAvailable && metadata.status === 'running' && metadata.parentRunId === run?.runId)
}

const actOnSubagent: DesktopCommands['actOnSubagent'] = async (parentId, childId, action) => {
  if (!action || (action.action !== 'guide' && action.action !== 'stop' && action.action !== 'resume'
    && action.action !== 'terminate' && action.action !== 'retry')) {
    throw new Error('子智能体操作无效。')
  }
  if (pendingSubagentActions.has(childId)) throw new Error('这个子智能体已有操作正在处理。')
  pendingSubagentActions.add(childId)
  try {
    const revision = authRevision
    await conversationPersistence.hydrate()
    const { session } = await requireRuntimeAuth(revision)
    const data = store.getCurrent()
    const parent = data.conversations.find((item) => item.id === parentId && visibleConversation(item))
    const child = parent && data.subagents.find((item) => item.id === childId && item.parentId === parent.id
      && item.workspaceId === parent.workspaceId && item.moiOwner === parent.moiOwner)
    const metadata = child?.subagent
    if (!parent || !child || !metadata || parent.scheduledRunId) throw new Error('找不到所选会话的子智能体。')
    if (action.action === 'retry') {
      if (metadata.status !== 'failed' && metadata.status !== 'stopped') throw new Error('只有失败或彻底终止后才能单独重跑。')
      if (action.scope !== 'read-only' && action.scope !== 'worktree') throw new Error('任务工作区模式无效。')
      const instruction = child.messages.find((item) => item.role === 'user' && item.text.trim())?.text.trim()
      if (!instruction) throw new Error('原任务指令不可用，无法重跑。')
      const task = await dispatchConversationInstruction(
        parent.id, null, instruction, subagentRetryRequestId(child.id), child.id, action.scope,
        undefined, false, metadata.resolvedModel || child.model,
      )
      return { status: 'retried', conversationId: task.targetConversationId }
    }
    const turn = activeTurns.get(parent.id)
    const runId = metadata.runId
    const parentRunId = metadata.parentRunId
    const sessionId = turn?.threadId || (metadata.status === 'paused' ? parent.runtimeId : undefined)
    if (!session || !sessionId || !runId || !parentRunId || !canControlSubagent(child)) {
      throw new Error('当前 Astra 运行时无法操作这个子智能体。')
    }
    if ((action.action === 'guide' || action.action === 'stop') && metadata.status !== 'running') {
      throw new Error('只有运行中的子智能体可以接收补充指令或停止。')
    }
    if (action.action === 'resume' && metadata.status !== 'paused') throw new Error('只有已暂停的子智能体可以继续工作。')
    if (action.action === 'terminate' && metadata.status !== 'running' && metadata.status !== 'paused') {
      throw new Error('这个子智能体已经结束。')
    }
    if (action.action === 'guide' && (typeof action.intentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(action.intentId)
      || typeof action.text !== 'string' || !action.text.trim() || action.text.length > 8000)) {
      throw new Error('补充指令内容无效。')
    }
    const status = await controlSubagent({
      executable, session, sessionId, parentRunId, runId, command: action,
      isCurrent: () => !authChange && revision === authRevision && activeTurns.get(parent.id) === turn && canControlSubagent(child),
    })
    if (revision === authRevision && status !== 'accepted' && data.subagents.includes(child)) {
      await syncConversationSubagents(parent.id).catch(() => undefined)
      if (status === 'resumed') ensureSubagentPolling(parent.id)
    }
    return { status }
  } finally {
    pendingSubagentActions.delete(childId)
  }
}

function hasRunningSubagents(conversationId: string): boolean {
  const data = store.getCurrent()
  return data.conversations.some((item) => item.id === conversationId && visibleConversation(item))
    && data.subagents.some((item) => item.parentId === conversationId && item.subagent?.status === 'running')
}

async function syncConversationSubagents(conversationId: string): Promise<void> {
  const existing = subagentSyncs.get(conversationId)
  if (existing) return existing
  const task = (async () => {
    const revision = authRevision
    const { session } = await requireRuntimeAuth(revision)
    const data = store.getCurrent()
    const parent = data.conversations.find((item) => item.id === conversationId && visibleConversation(item))
    if (!parent) return
    const candidates = data.subagents.filter((item) => item.parentId === conversationId)
    if (candidates.length === 0) return
    const workspace = workspaceForConversation(parent)
    const sessionId = parent.runtimeId || parent.id
    const { stdout } = await runCli(executable, [...moiCliArgs(session), 'session', 'show', sessionId, '--execution', '--transcript', '--run-events'], workspace.path, 20_000)
    await requireRuntimeAuth(revision)
    const inspection = parseAstraSessionInspection(JSON.parse(stdout))
    const parentRunId = activeTurns.get(conversationId)?.runId
    if (!parentRunId && candidates.some((item) => !item.subagent?.runId)) return
    const runs = inspection.runs.filter((run) => run.depth > 0 && (!parentRunId || run.parentRunId === parentRunId))
    const matched = new Set<string>()
    let changed = false
    const observedAt = new Date().toISOString()
    for (const run of runs) {
      let subagent = candidates.find((item) => item.subagent?.runId === run.runId)
      if (!subagent) {
        subagent = candidates.find((item) => !matched.has(item.id) && !item.subagent?.runId && item.subagent?.status === 'running' && (
          !run.name
          || item.subagent.name === run.name
          || item.title.includes(run.name)
          || run.name.includes(item.title)
        ))
      }
      if (!subagent) continue
      matched.add(subagent.id)
      if (applySubagentInspection(subagent, run, messagesForRun(inspection, run.runId), observedAt)) changed = true
      if (run.parentRunId && subagent.subagent) {
        const known = new Map((subagent.subagent.handoffs ?? []).map((item) => [item.id, item]))
        for (const handoff of subagentHandoffs(inspection, run.runId, run.parentRunId)) {
          const previous = known.get(handoff.id)
          const received = handoff.received || previous?.received === true
          known.set(handoff.id, { ...handoff, received, unavailable: received ? undefined : handoff.unavailable ?? previous?.unavailable,
            summary: handoff.summary ?? previous?.summary })
        }
        const handoffs = [...known.values()].slice(-50)
        if (handoffs.length > 0 && JSON.stringify(handoffs) !== JSON.stringify(subagent.subagent.handoffs)) {
          subagent.subagent.handoffs = handoffs
          changed = true
        }
      }
      if (applySubagentStatusToParentStep(parent, subagent, observedAt)) {
        changed = true
        const message = streamingMessage(parent)
        if (message?.status === 'streaming' && subagent.subagent?.status === 'completed') {
          const step = message.steps?.find((item) => item.id === subagent.subagent?.stepId)
          if (step) await queueStepCheckpoint(parent, message, step)
        }
      }
    }
    if (!changed) return
    await conversationPersistence.save(parent)
    for (const subagent of candidates) {
      if (matched.has(subagent.id)) await conversationPersistence.save(subagent)
    }
    await store.save()
    await broadcast()
  })()
  subagentSyncs.set(conversationId, task)
  try {
    await task
  } finally {
    subagentSyncs.delete(conversationId)
  }
}

function ensureSubagentPolling(conversationId: string): void {
  if (subagentPollers.has(conversationId)) return
  const poll = () => {
    subagentPollers.delete(conversationId)
    void syncConversationSubagents(conversationId).catch(() => undefined).finally(() => {
      if (hasRunningSubagents(conversationId)) {
        subagentPollers.set(conversationId, setTimeout(poll, SUBAGENT_POLL_MS))
      }
    })
  }
  subagentPollers.set(conversationId, setTimeout(poll, 250))
}

function stopSubagentPolling(conversationId: string): void {
  const timer = subagentPollers.get(conversationId)
  if (timer) clearTimeout(timer)
  subagentPollers.delete(conversationId)
}

async function failRunningSubagents(conversationId: string, error: string, status: 'failed' | 'stopped' = 'failed'): Promise<void> {
  const data = store.getCurrent()
  const failed = data.subagents.filter((item) => item.parentId === conversationId && item.subagent?.status === 'running')
  if (failed.length === 0) return
  const now = new Date().toISOString()
  const parent = data.conversations.find((item) => item.id === conversationId)
  for (const subagent of failed) {
    if (!subagent.subagent) continue
    subagent.subagent.status = status
    subagent.subagent.error = error
    subagent.updatedAt = now
    if (parent) applySubagentStatusToParentStep(parent, subagent, now)
    await conversationPersistence.save(subagent)
  }
  if (parent) await conversationPersistence.save(parent)
  await store.save()
  await broadcast()
}

async function recordCollaborationRun(active: ActiveTurn): Promise<void> {
  if (!active.runId || !active.collaborationTaskId) return
  const receipt = store.getCurrent().collaborationTasks.find((task) => task.id === active.collaborationTaskId)?.executionReceipt
  if (receipt?.turnId === active.turnId && !receipt.runId) {
    receipt.runId = active.runId
    await store.save().catch(console.error)
  }
}

async function handleNotification(conversationId: string, current: AstraProcess, method: string, params: Record<string, unknown>): Promise<void> {
  const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId)
  if (!conversation) return
  const active = activeTurns.get(conversationId)
  if (!active || active.process !== current) return
  const failureText = String((params.error as { message?: string } | undefined)?.message || params.message || '')
  if (!interruptedTurns.has(conversationId) && isTransientConnectionError(failureText)) {
    if (method === 'turn/completed' && params.status !== 'completed') {
      beginTurnReconnect(conversation, current, failureText)
      return
    }
    if (method === 'error') {
      reconnectingTurns.set(conversationId, 1)
      void broadcast()
      return
    }
  }
  if (!recoveryOperations.has(active) && method !== 'warning') reconnectingTurns.delete(conversationId)
  const resumedOutput = active.quiet
  active.lastActivityAt = Date.now()
  active.quiet = false
  const now = new Date().toISOString()
  conversation.updatedAt = now
  let messageDelta: MessageStreamDelta | undefined

  if (method === 'item/agentMessage/delta') {
    const delta = params.delta
    if (typeof delta !== 'string' || !delta) return
    const message = streamingMessage(conversation)
    if (message.role !== 'assistant') return
    const offset = message.text.length
    if (!offset) startMessageStep(messageSteps(message), now, crypto.randomUUID())
    message.text += delta
    message.status = 'streaming'
    messageDelta = { messageId: message.id, updatedAt: now, offset, text: delta, ...(!offset && { steps: message.steps }) }
  } else if (method === 'item/reasoning/textDelta') {
    const delta = params.delta || params.text
    if (typeof delta !== 'string' || !delta) return
    const message = streamingMessage(conversation)
    if (message.role !== 'assistant') return
    const step = startThinkingStep(messageSteps(message), now, crypto.randomUUID())
    const offset = step.detail?.length ?? 0
    const text = appendThinkingDetail(step, delta)
    message.status = 'streaming'
    if (text) {
      messageDelta = { messageId: message.id, updatedAt: now, offset, text, stepId: step.id, ...(!offset && { steps: message.steps }) }
    } else {
      if (resumedOutput) void broadcast()
      return
    }
  } else if ((method === 'item/started' || method === 'item/completed') && (params.item as { type?: unknown })?.type === 'reasoning') {
    const message = streamingMessage(conversation)
    if (message.role !== 'assistant') return
    const changed = method === 'item/completed'
      ? completeThinkingStep(messageSteps(message), now)
      : startThinkingStep(messageSteps(message), now, crypto.randomUUID())
    if (changed || resumedOutput) void broadcast()
    return
  } else if (method === 'item/started') {
    const item = params.item as { type?: string; name?: string; tool?: string; arguments?: { description?: string; command?: string }; input?: { description?: string; command?: string } }
    if (item?.type === 'dynamicToolCall') {
      const message = streamingMessage(conversation)
      if (message.role !== 'assistant') return
      const name = item.name || item.tool || 'tool'
      const description = [item.arguments?.description, item.input?.description]
        .find((value) => typeof value === 'string' && value.trim()) || ''
      const command = [item.arguments?.command, item.input?.command]
        .find((value) => typeof value === 'string' && value.trim()) || ''
      const detail = description || command
      const id = crypto.randomUUID()
      message.tools.push({ id, name, description: detail, status: 'running' })
      const automationAction = /astra-desktop-automate\s+([a-z_]+)/i.exec(detail)?.[1]
      const step = startToolStep(messageSteps(message), automationAction || name, description, now, id, command)
      step.toolName = name
      if (name === 'agent') {
        const controlAction = isSubagentControlAction(description)
        if (controlAction) {
          step.kind = 'tool'
          step.title = '子智能体通信'
        } else {
          const subagent = await createSubagentConversation(conversation, id, description.replace(/^Spawn agent:\s*/i, ''))
          linkSubagentStep(message.steps, id, subagent.id)
          await conversationPersistence.save(conversation)
          ensureSubagentPolling(conversationId)
        }
      }
    }
  } else if (method === 'item/completed') {
    const item = params.item as { type?: string; text?: string; name?: string; tool?: string; durationMs?: number; exitCode?: number }
    if (item?.type === 'agentMessage' && typeof item.text === 'string') {
      const message = streamingMessage(conversation)
      if (message.role !== 'assistant') return
      message.text = item.text
      message.status = 'completed'
      completeMessageStep(messageSteps(message), now)
    } else if (item?.type === 'dynamicToolCall') {
      const name = item.name || item.tool || ''
      const message = streamingMessage(conversation)
      if (message?.role === 'assistant') {
        const completedSteps = completeToolCall(message, name, item.durationMs, now)
        const step = completedSteps.at(-1)
        if (completedSteps.length === 1 && step?.kind === 'command' && Number.isInteger(item.exitCode)) step.exitCode = item.exitCode
        if (step) await queueStepCheckpoint(conversation, message, step)
      }
    }
  } else if (method === 'turn/runBound') {
    if (params.threadId === active.threadId && params.turnId === active.turnId && typeof params.runId === 'string' && params.runId) {
      active.runId ??= params.runId
    }
    await recordCollaborationRun(active)
  } else if (method === 'turn/userIntentApplied' || method === 'turn/userIntentReturned') {
    const guidance = conversation.messages.find((message) => (
      message.role === 'user' && message.id === params.intentId && message.guidance?.turnId === active.turnId
      && guidanceOwners.get(message) === active
    ))
    if (!guidance || (active.runId && params.runId && active.runId !== params.runId)) return
    if (updateGuidance(guidance, method === 'turn/userIntentApplied' ? 'applied' : 'returned')) {
      await conversationPersistence.save(conversation)
    }
  } else if (method === 'turn/runtimeFeedback') {
    const feedback = params.runtimeFeedback as { identity?: { run_id?: string } } | undefined
    if (active && typeof feedback?.identity?.run_id === 'string') active.runId = feedback.identity.run_id
    await recordCollaborationRun(active)
    const measuredContext = parseRuntimeFeedbackContext(params)
    if (measuredContext) mergeRuntimeContext(conversation, measuredContext)
  } else if (method === 'thread/tokenUsage/updated') {
    const last = (params.tokenUsage as { last?: { inputTokens?: number; outputTokens?: number } })?.last
    const message = streamingMessage(conversation)
    if (last && message.role === 'assistant') {
      message.usage = { input: last.inputTokens || 0, output: last.outputTokens || 0 }
    }
  } else if (method === 'approval/requested') {
    const request = params.approval as Omit<Approval, 'conversationId'> | undefined
    if (!request?.id) return
    if (active) {
      try {
        const outcome = await autoRespondToApproval(current, request.id, active)
        if (outcome !== 'manual') return
      } catch {
        // Keep the request pending and retain the manual fallback below.
      }
    }
    const approval: Approval = {
      ...request,
      conversationId,
      scheduledTaskId: active?.scheduledTaskId || conversation.scheduledTaskId,
      scheduledRunId: active?.scheduledRunId || conversation.scheduledRunId,
    }
    approvals.set(approval.id, { approval, process: current })
    if (approval.scheduledRunId) void scheduledTaskService?.noteApproval(approval).catch(() => undefined)
    if (visibleConversation(conversation)) {
      window?.webContents.send('astra:approval', approval)
      notificationCenter.notify({
        id: `approval:${approval.id}`,
        kind: 'approval',
        title: conversation.title,
        body: `需要审批：${approval.header || approval.tool}`.slice(0, 160),
        conversationId,
        approvalId: approval.id,
        scheduledTaskId: approval.scheduledTaskId,
        scheduledRunId: approval.scheduledRunId,
      }, store.getCurrent().settings)
    }
  } else if (method === 'approval/closed') {
    if (params.threadId !== active.threadId || params.turnId !== active.turnId || typeof params.approvalId !== 'string') return
    const entry = approvals.get(params.approvalId)
    if (!entry || entry.process !== current || entry.approval.conversationId !== conversationId || entry.approval.turnId !== active.turnId) return
    approvals.delete(params.approvalId)
    void scheduledTaskService?.clearApproval(params.approvalId, 'closed').catch(console.error)
    notificationCenter.dismiss(`approval:${params.approvalId}`)
  } else if (method === 'turn/completed') {
    clearTimeout(active.budgetTimer)
    settleGuidance(conversation, active.turnId, (message) => !attemptedGuidance.has(message), (message) => guidanceOwners.get(message) === active)
    const status = String(params.status || 'failed')
    const detail = params.error as { message?: string; code?: string } | undefined
    const interrupted = isIntentionalInterruption(status, interruptedTurns.has(conversationId), detail?.code)
    const message = [...conversation.messages].reverse().find((item) => item.role === 'assistant')
    let outcomeMessage = message
    if (message) {
      if (status === 'completed') message.status = 'completed'
      else if (interrupted) message.status = 'interrupted'
      else if (message.status === 'streaming') message.status = 'interrupted'
      completeRunningSteps(messageSteps(message), status === 'completed' ? 'completed' : 'failed', now)
      for (const tool of message.tools) {
        if (tool.status === 'running') tool.status = status === 'completed' ? 'completed' : 'failed'
      }
    }
    if (status !== 'completed') {
      outcomeMessage = {
        id: crypto.randomUUID(),
        role: 'system',
        text: interrupted
          ? 'Task stopped.'
          : detail?.message
            ? describeTurnError(detail.message)
            : 'Astra task failed.',
        createdAt: now,
        status: interrupted ? 'interrupted' : 'failed',
        tools: [],
      }
      conversation.messages.push(outcomeMessage)
    }
    const outcome = status === 'completed' ? 'completed' : interrupted ? 'interrupted' : 'failed'
    const terminalOutcome = interruptedTurns.has(conversationId) ? 'interrupted' : outcome
    active.terminalOutcome = terminalOutcome
    const activeGuidance = conversation.messages.filter((message) => guidanceOwners.get(message) === active)
    let returnedGuidanceQueued = releaseSettledGuidance(conversation, active.turnId, terminalOutcome, (pending) => guidanceOwners.get(pending) === active)
    const collaborationError = outcome === 'completed'
      ? undefined
      : String((params.error as { message?: string } | undefined)?.message || message?.text || 'Astra task failed.')
    clearApprovals(conversationId)
    desktopIpc.publishAstraEvent(conversationId, method, params)
    void broadcast()
    try {
      const followUp = outcome === 'interrupted' && interjectionInterrupts.has(active)
        ? conversation.messages.find(isQueuedInterjection) : undefined
      if (followUp?.replaceActiveTask) {
        for (const pending of conversation.messages) {
          if (pending.status !== 'queued' || pending.queuedFollowUpToTurnId !== active.turnId) continue
          pending.status = 'interrupted'
          pending.guidance = { turnId: active.turnId, status: 'returned' }
        }
      }
      if (followUp && !followUp.replaceActiveTask && active.collaborationTaskId) {
        followUp.collaborationTaskId = active.collaborationTaskId
        followUp.collaborationFollowUp = true
      } else {
        await finishCollaborationTask(active.collaborationTaskId, outcome, message?.text, collaborationError)
      }
      recordTaskInboxResult(conversation, outcomeMessage, outcome)
      notifyTurnResult(conversation, outcomeMessage, outcome, active.collaborationTaskId)
      await settleScheduledConversation(conversation, outcome, message || outcomeMessage, collaborationError)
      if (store.getCurrent().settings.activeConversationId !== conversationId) conversation.unread = true
      if (store.getCurrent().subagents.some((item) => item.parentId === conversationId)) {
        await syncConversationSubagents(conversationId).catch(() => failRunningSubagents(conversationId, '无法读取子智能体最终状态。'))
        if (hasRunningSubagents(conversationId)) {
          await failRunningSubagents(conversationId, outcome === 'completed' ? '子智能体未返回最终状态。' : '主任务已停止。', outcome === 'completed' ? 'failed' : 'stopped')
        }
      }
      await attachWorkspaceChangeSet(conversation, message, active.changeBaseline || startingTurnBaselines.get(conversationId))
      await finalizeTurnCheckpoint(conversation, active, outcome, message)
      await conversationPersistence.save(conversation)
      await store.save()
    } finally {
      await disposeWorkspaceTree(active.changeBaseline).catch(() => undefined)
      stopSubagentPolling(conversationId)
      await stopProcessInstance(current)
      // Closing the process releases any pending guidance request. Let the same
      // turn finish recording those replies before it drains another input.
      await active.guidanceDelivery?.catch(console.error)
      returnedGuidanceQueued ||= activeGuidance.some((pending) => pending.status === 'queued')
      activeTurns.delete(conversationId)
      reconnectingTurns.delete(conversationId)
      interruptedTurns.delete(conversationId)
      if (terminalOutcome === 'completed' && !active.scheduledRunId && message?.text.trim()) {
        nextMessageCompletions.set(conversation, message.id)
      }
      clearApprovals(conversationId)
      setRunning()
      void broadcast()
    }
    if (outcome === 'completed') {
      try {
        workspaceMemories().offerCandidates(conversation)
      } catch {
        // Candidate extraction must never change the completed task state.
      }
    }
    if (outcome === 'completed' || (outcome === 'failed' && returnedGuidanceQueued)
      || (outcome === 'interrupted' && conversation.messages.some((message) => isQueuedInterjection(message) || isQueuedUpdateRecovery(message)))) {
      await drainQueuedMessages(conversationId).catch(() => undefined)
    }
    return
  } else if (method === 'error') {
    const message = streamingMessage(conversation)
    const text = String(params.message || 'Astra reported an error.')
    if (interruptedTurns.has(conversationId) && message?.role === 'assistant') {
      message.status = 'interrupted'
      completeRunningSteps(messageSteps(message), 'failed', now)
    } else if (message?.role === 'assistant' && message.status === 'streaming') {
      message.status = 'failed'
      message.text += `${message.text ? '\n\n' : ''}> ${text}`
      completeRunningSteps(messageSteps(message), 'failed', now)
    }
  } else if (method === 'warning') {
    conversation.messages.push({
      id: crypto.randomUUID(),
      role: 'system',
      text: String(params.message || 'Astra warning.'),
      createdAt: now,
      status: 'completed',
      tools: [],
    })
  }
  desktopIpc.publishAstraEvent(conversationId, method, params, messageDelta)
  if (!messageDelta || resumedOutput) void broadcast()
}

async function failTurn(
  conversationId: string,
  text: string,
  { assistantMessageId, connectionLost = false }: { assistantMessageId?: string; connectionLost?: boolean } = {},
): Promise<void> {
  const active = activeTurns.get(conversationId)
  clearTimeout(active?.budgetTimer)
  const changeBaseline = active?.changeBaseline || startingTurnBaselines.get(conversationId)
  try {
    const interrupted = interruptedTurns.delete(conversationId)
    activeTurns.delete(conversationId)
    reconnectingTurns.delete(conversationId)
    clearApprovals(conversationId)
    stopSubagentPolling(conversationId)
    await failRunningSubagents(conversationId, text, 'stopped')
    const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId)
    const message = conversation
      ? assistantMessageId
        ? conversation.messages.find((item) => item.id === assistantMessageId && item.role === 'assistant')
        : [...conversation.messages].reverse().find((item) => item.role === 'assistant')
      : undefined
    const streaming = message?.status === 'streaming'
    if (!active && !streaming) return
    let outcomeMessage = message
    if (conversation && message && streaming) {
      message.status = interrupted ? 'interrupted' : 'failed'
      completeRunningSteps(messageSteps(message), 'failed', new Date().toISOString())
    }
    if (conversation) {
      if (active) {
        settleGuidance(conversation, active.turnId, (message) => !attemptedGuidance.has(message), (message) => guidanceOwners.get(message) === active)
      }
      outcomeMessage = {
        id: crypto.randomUUID(),
        role: 'system',
        text: interrupted && !connectionLost ? 'Task stopped.' : text,
        createdAt: new Date().toISOString(),
        status: interrupted ? 'interrupted' : 'failed',
        tools: [],
      }
      conversation.messages.push(outcomeMessage)
      conversation.updatedAt = new Date().toISOString()
      if (streaming) await attachWorkspaceChangeSet(conversation, message, changeBaseline)
      await finalizeTurnCheckpoint(conversation, active, interrupted ? 'interrupted' : 'failed', message)
      recordTaskInboxResult(conversation, outcomeMessage, interrupted ? 'interrupted' : 'failed')
      await conversationPersistence.save(conversation)
      await store.save()
    }
    await finishCollaborationTask(active?.collaborationTaskId, interrupted ? 'interrupted' : 'failed', undefined, text)
    if (conversation) {
      notifyTurnResult(conversation, outcomeMessage, interrupted ? 'interrupted' : 'failed', active?.collaborationTaskId)
      await settleScheduledConversation(conversation, interrupted ? 'interrupted' : 'failed', outcomeMessage, text)
    }
    setRunning()
    void broadcast()
  } finally {
    if (active) await disposeWorkspaceTree(active.changeBaseline).catch(() => undefined)
  }
}

function beginTurnReconnect(conversation: Conversation, current: AstraProcess, reason: string): void {
  const active = activeTurns.get(conversation.id)
  if (!active || active.process !== current || recoveryOperations.has(active)) return
  if (interruptedTurns.has(conversation.id)) {
    void failTurn(conversation.id, 'Task stopped.')
    return
  }
  const revision = authRevision
  const guidanceRunId = active.runId
  recoveryOperations.add(active)
  const response = [...conversation.messages].reverse().find((item) => item.role === 'assistant')
  if (response) response.status = 'streaming'
  const alive = () => activeTurns.get(conversation.id) === active && authRevision === revision
    && !interruptedTurns.has(conversation.id)
  const recovery = observeWithReconnect({
    alive,
    progress: async (attempt) => {
      if (attempt === null) reconnectingTurns.delete(conversation.id)
      else reconnectingTurns.set(conversation.id, attempt)
      await broadcast()
    },
    probe: async () => {
      const { session } = await requireRuntimeAuth(revision)
      const { stdout } = await runCli(executable, [...moiCliArgs(session), 'session', 'show', active.threadId,
        '--execution', '--transcript', '--run-events'], workspaceForConversation(conversation).path, 10_000)
        .catch((error) => { throw cliError(error) })
      await requireRuntimeAuth(revision)
      const inspection = parseAstraSessionInspection(JSON.parse(stdout))
      const since = Date.parse(conversation.messages.find((item) => item.role === 'assistant' && item.status === 'streaming')?.createdAt || '')
      const knownRunId = active.runId
      const run = knownRunId ? inspection.runs.find((item) => item.runId === knownRunId)
        : inspection.runs.filter((item) => item.depth === 0 && item.createdAt && Date.parse(item.createdAt) >= since)
          .sort((a, b) => Date.parse(b.createdAt!) - Date.parse(a.createdAt!))[0]
      if (!run) throw new Error('网络连接恢复时尚未找到原任务，请等待服务端同步。')
      active.runId = run.runId
      const completed = /^(completed|succeeded|finished)$/i.test(run.status)
      const failed = /^(failed|cancelled|canceled|interrupted|stopped)$/i.test(run.status)
      return {
        done: completed || failed, completed, failed, messages: messagesForRun(inspection, run.runId),
        runId: guidanceRunId, events: guidanceRunId ? inspection.eventsByRunId.get(guidanceRunId) ?? [] : [],
      }
    },
    accept: async (observation) => {
      if (observation.runId) {
        for (const pending of conversation.messages) {
          if (guidanceOwners.get(pending) === active && pending.guidance?.turnId === active.turnId) {
            reconcileGuidance(pending, observation.runId, observation.events)
          }
        }
      }
      const message = [...conversation.messages].reverse().find((item) => item.role === 'assistant' && item.status === 'streaming')
      if (message) {
        const assistants = observation.messages.filter((item) => item.role === 'assistant')
        const text = assistants.map((item) => item.text).filter(Boolean).join('\n\n')
        if (text.length >= message.text.length) message.text = text
        const canonicalTools = assistants.flatMap((item) => item.tools)
        if (canonicalTools.length) message.tools = canonicalTools
      }
      active.lastActivityAt = Date.now()
      active.quiet = false
      if (observation.done) {
        await handleNotification(conversation.id, current, 'turn/completed', {
          turn: { id: active.turnId }, status: observation.completed ? 'completed' : 'failed',
          ...(observation.failed ? { error: { message: '服务端确认原任务已结束且未成功，请检查任务记录后继续。' } } : {}),
        })
      } else {
        await conversationPersistence.save(conversation)
        await broadcast()
      }
    },
  }).catch(async (error) => {
    if (!alive()) return
    await failTurn(conversation.id, `Astra task failed. 无法恢复原任务连接（最多重连 ${MAX_RECONNECT_ATTEMPTS} 次）：${errorText(error)}\n${reason}`, { connectionLost: true })
    await stopProcessInstance(current)
  }).finally(async () => {
    if (activeTurns.get(conversation.id) === active && authRevision !== revision) {
      await failTurn(conversation.id, 'MOI 会话已变更，原任务的连接恢复已停止。请回到原账号检查任务结果。', { connectionLost: true })
      await stopProcessInstance(current)
    }
    recoveryOperations.delete(active)
    if (activeTurns.get(conversation.id) === active || !activeTurns.has(conversation.id)) reconnectingTurns.delete(conversation.id)
    void broadcast()
  })
  trackTurnSettlement(recovery)
}

const turnStallWatchdog = setInterval(() => {
  if (markQuietTurns(activeTurns.values(), Date.now(), TURN_STALL_TIMEOUT_MS)) void broadcast()
}, TURN_STALL_CHECK_MS)
turnStallWatchdog.unref()

async function listAstraHistory(): Promise<AstraHistoryItem[]> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const items: AstraHistoryItem[] = []
  const unclaimed = auth.session ? data.conversations.filter((conversation) => (
    isUnclaimedAstraHistory(conversation) && !conversation.snapshotReadError
    && !data.deletedConversationIds.includes(conversation.id)
  )) : []
  for (const conversation of unclaimed) {
    items.push({
      id: conversation.id,
      sourcePath: `desktop-history:${conversation.id}`,
      title: conversation.title,
      preview: (conversation.messages.find((message) => message.role === 'user') || conversation.messages[0])?.text.slice(0, 240) || '',
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      messageCount: conversation.messages.length,
      status: isConversationBusy(conversation.id) ? 'running' : 'unclaimed',
    })
  }
  for (const sourcePath of await listAstraJournals()) {
    const journal = await readAstraJournal(sourcePath)
    if (!journal || data.deletedConversationIds.includes(journal.id)) continue
    const existing = data.conversations.find((conversation) => conversation.id === journal.id || conversation.runtimeId === journal.id || conversation.sourcePath === sourcePath)
    if (existing && (existing.source === 'codex' || !visibleConversation(existing)
      || unclaimed.some((conversation) => conversation.id === existing.id))) continue
    items.push({
      id: journal.id,
      sourcePath,
      title: journal.title,
      preview: (journal.messages.find((message) => message.role === 'user') || journal.messages[0]).text.slice(0, 240),
      createdAt: journal.createdAt,
      updatedAt: journal.updatedAt,
      messageCount: journal.messages.length,
      status: existing ? (isConversationBusy(existing.id) ? 'running' : 'update') : 'new',
    })
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

async function importHistory(sourcePaths: string[], revision = authRevision): Promise<{ imported: number; updated: number }> {
  const observed = await requireRuntimeAuth(revision)
  const owner = moiOwner(observed.session)
  const workspace = activeWorkspace()
  const candidates = await listAstraHistory()
  const selectedPaths = resolveAstraJournalSelection(candidates.map((item) => item.sourcePath), sourcePaths)
  if (selectedPaths.length === 0) return { imported: 0, updated: 0 }
  const data = await store.load()
  let imported = 0
  let updated = 0
  for (const sourcePath of selectedPaths) {
    const candidate = candidates.find((item) => item.sourcePath === sourcePath)!
    if (candidate.status === 'running') continue
    if (candidate.status === 'unclaimed') {
      const existing = data.conversations.find((conversation) => conversation.id === candidate.id)
      if (!existing || existing.moiOwner || existing.snapshotReadError || isConversationBusy(existing.id)) continue
      await requireRuntimeAuth(revision)
      existing.moiOwner = owner
      await store.save()
      updated += 1
      continue
    }
    const journal = await readAstraJournal(sourcePath)
    if (!journal) continue
    if (data.deletedConversationIds.includes(journal.id)) continue
    const existing = data.conversations.find((conversation) => conversation.id === journal.id || conversation.runtimeId === journal.id || conversation.sourcePath === sourcePath)
    await requireRuntimeAuth(revision)
    if (existing) {
      if (!visibleConversation(existing) || isConversationBusy(existing.id) || existing.snapshotReadError || !extendConversationFromJournal(existing, journal)) continue
      await conversationPersistence.save(existing)
      updated += 1
      continue
    }
    const conversation: Conversation = {
      id: journal.id,
      workspaceId: workspace.id,
      title: journal.title,
      model: journal.model,
      messages: journal.messages,
      createdAt: journal.createdAt,
      updatedAt: journal.updatedAt,
      source: 'astra',
      moiOwner: owner,
    }
    conversation.sourcePath = await saveAstraConversationSnapshot(conversation)
    data.conversations.unshift(conversation)
    indexConversationForSearch(conversation)
    imported += 1
  }
  data.conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  await store.save()
  await broadcast()
  return { imported, updated }
}

let codexImportMutation = false

async function withCodexImportMutation<T>(run: () => Promise<T>): Promise<T> {
  if (codexImportMutation) throw new Error('Codex 导入数据正在处理，请稍后重试。')
  codexImportMutation = true
  try {
    return await run()
  } finally {
    codexImportMutation = false
  }
}

type AgentMemoryRecord = { threadId?: unknown; workspacePath?: unknown; memory?: unknown }
type AgentMemoryData = {
  workspaces: Array<{ id: string; path: string }>
  conversations: Array<{ id: string; workspaceId: string }>
}

function checkedAgentImportSource(source: unknown): AgentImportSource {
  if (!isAgentImportSource(source)) throw new Error('导入数据源无效。')
  return source
}

async function readAgentMemoryRecords(source: AgentImportSource): Promise<AgentMemoryRecord[]> {
  try {
    const parsed = JSON.parse(await readFile(path.join(agentImportRoot(source), 'memories.json'), 'utf8')) as { memories?: AgentMemoryRecord[] }
    return Array.isArray(parsed.memories) ? parsed.memories : []
  } catch {
    return []
  }
}

function agentMemoryTarget(source: AgentImportSource, data: AgentMemoryData, memory: AgentMemoryRecord, selectedWorkspaces?: string[]) {
  const hasThread = typeof memory.threadId === 'string'
  const conversation = hasThread
    ? data.conversations.find((item) => item.id === `${source}:${memory.threadId}`)
    : undefined
  if (hasThread && !conversation) return { conversation: undefined, workspace: undefined }
  const selectedPath = selectedWorkspaces?.[0]
  const memoryPath = typeof memory.workspacePath === 'string' ? memory.workspacePath : selectedPath
  const workspace = conversation
    ? data.workspaces.find((item) => item.id === conversation.workspaceId)
    : memoryPath
      ? data.workspaces.find((item) => path.resolve(item.path) === path.resolve(memoryPath))
      : data.workspaces.find((item) => item.id.startsWith(`${source}:workspace:`))
  return { conversation, workspace }
}

async function importAgentMemoryRecords(source: AgentImportSource, data: AgentMemoryData, options: CodexImportOptions): Promise<number> {
  const existingByWorkspace = new Map<string, Set<string>>()
  let failed = 0
  for (const memory of await readAgentMemoryRecords(source)) {
    if (typeof memory.memory !== 'string' || !memory.memory.trim()) continue
    const { conversation, workspace } = agentMemoryTarget(source, data, memory, options.selectedWorkspaces)
    if (!workspace) {
      failed += 1
      continue
    }
    let existing = existingByWorkspace.get(workspace.id)
    if (!existing) {
      existing = new Set(workspaceMemories().listMemories(workspace.id).map((item) => item.content.trim()))
      existingByWorkspace.set(workspace.id, existing)
    }
    const content = memory.memory.trim().replace(/\r\n/g, '\n')
    if (existing.has(content)) continue
    workspaceMemories().createMemory(workspace.id, 'decision', content, {
      conversationId: conversation?.id,
      candidate: true,
      importSource: source,
    })
    existing.add(content)
  }
  return failed
}

async function importAgentData(source: AgentImportSource, options: CodexImportOptions = {}): Promise<CodexImportResult> {
  const data = await store.load()
  let latestProgress: CodexImportProgress = { phase: 'preparing', current: 0, startedAt: new Date().toISOString() }
  const reportProgress = (progress: CodexImportProgress) => {
    latestProgress = progress
    const event: AgentImportProgress = { ...progress, source }
    if (window && !window.isDestroyed()) window.webContents.send('astra:agentImportProgress', event)
  }
  const result = await importAgentSnapshot(source, data, () => store.save(), options, reportProgress)
  reportProgress({ ...latestProgress, phase: 'finalizing' })
  await rebuildConversationSearch()
  const failedMemories = await importAgentMemoryRecords(source, data, options)
  if (failedMemories > 0) {
    result.failed += failedMemories
    result.memories = Math.max(0, result.memories - failedMemories)
    result.resources?.warnings.push(`${failedMemories} 条记忆未找到目标工作区。`)
  }
  await broadcast()
  return result
}

async function resetAgentData(source: AgentImportSource) {
  const data = await store.load()
  const removedConversationIds = new Set(data.conversations.filter((conversation) => (
    conversation.source === source && visibleConversation(conversation)
  )).map((conversation) => conversation.id))
  for (const id of removedConversationIds) {
    if (isConversationBusy(id)) throw new Error('请先停止导入会话中的任务，再清除导入数据。')
  }
  workspaceMemories().deleteImportedMemoryCandidates(source)
  for (const id of removedConversationIds) conversationPersistence.forget(id)
  const removedConversations = removedConversationIds.size
  data.conversations = data.conversations.filter((conversation) => !removedConversationIds.has(conversation.id))
  const removedWorkspaceIds = new Set(data.workspaces.filter((workspace) => (
    workspace.id.startsWith(`${source}:workspace:`)
    && !data.conversations.some((conversation) => conversation.workspaceId === workspace.id)
    && workspaceMemories().listMemories(workspace.id).length === 0
  )).map((workspace) => workspace.id))
  data.workspaces = data.workspaces.filter((workspace) => !removedWorkspaceIds.has(workspace.id))
  if (data.settings.activeConversationId && removedConversationIds.has(data.settings.activeConversationId)) {
    data.settings.activeConversationId = null
  }
  if (removedWorkspaceIds.has(data.settings.activeWorkspaceId)) {
    data.settings.activeWorkspaceId = data.workspaces[0]?.id || ''
  }
  await store.save()
  await resetAgentImportFiles(source)
  await resetImportedAgentResources(source)
  await rebuildConversationSearch()
  await broadcast()
  return { removedWorkspaces: removedWorkspaceIds.size, removedConversations, worktreeWarnings: [] }
}

async function importCodex(options: CodexImportOptions = {}): Promise<CodexImportResult> {
  const data = await store.load()
  let latestProgress: CodexImportProgress = { phase: 'preparing', current: 0, startedAt: new Date().toISOString() }
  const reportProgress = (progress: CodexImportProgress) => {
    latestProgress = progress
    if (window && !window.isDestroyed()) window.webContents.send('astra:codexImportProgress', progress)
  }
  const result = await importCodexSnapshot(data, () => store.save(), options, reportProgress)
  reportProgress({ ...latestProgress, phase: 'finalizing' })
  await rebuildConversationSearch()
  if (options.resources?.memories !== false) {
    try {
      const imported = JSON.parse(await readFile(path.join(codexImportRoot(), 'memories.json'), 'utf8')) as {
        memories?: Array<{ threadId?: unknown; memory?: unknown }>
      }
      const existingByWorkspace = new Map<string, Set<string>>()
      for (const memory of imported.memories || []) {
        if (typeof memory.threadId !== 'string' || typeof memory.memory !== 'string' || !memory.memory.trim()) continue
        if (options.selectedResources?.memories && !options.selectedResources.memories.includes(memory.threadId)) continue
        const conversation = data.conversations.find((item) => item.id === `codex:${memory.threadId}`)
        if (!conversation) continue
        let existing = existingByWorkspace.get(conversation.workspaceId)
        if (!existing) {
          existing = new Set(workspaceMemories().listMemories(conversation.workspaceId).map((item) => item.content.trim()))
          existingByWorkspace.set(conversation.workspaceId, existing)
        }
        const content = memory.memory.trim()
        if (existing.has(content)) continue
        workspaceMemories().createMemory(conversation.workspaceId, 'decision', content, {
          conversationId: conversation.id,
          candidate: true,
        })
        existing.add(content)
      }
    } catch {
      // Older Codex snapshots may not contain a memory export.
    }
  }
  await broadcast()
  reportProgress({
    ...latestProgress,
    phase: 'completed',
    current: latestProgress.total ?? latestProgress.current,
    phaseCurrent: latestProgress.total ?? latestProgress.current,
    phaseTotal: latestProgress.total,
  })
  return result
}

async function resetCodexImport(): Promise<{ removedWorkspaces: number; removedConversations: number; worktreeWarnings: string[] }> {
  const data = await store.load()
  const importedWorkspaceIds = new Set(data.workspaces
    .filter(isCodexWorkspace)
    .map((workspace) => workspace.id))
  const conversationIds = data.conversations
    .filter((conversation) => conversation.source === 'codex' || importedWorkspaceIds.has(conversation.workspaceId))
    .map((conversation) => conversation.id)
  if (conversationIds.some((id) => isConversationBusy(id))) {
    throw new Error('请先停止 Codex 导入会话中的任务，再清除导入数据。')
  }
  if (conversationIds.length > 0) await deleteConversations(conversationIds)

  const current = await store.load()
  current.workspaces = current.workspaces.filter((workspace) => !importedWorkspaceIds.has(workspace.id))
  for (const workspaceId of importedWorkspaceIds) workspaceMemories().clearMemories(workspaceId)
  workspaceMemories().deleteCodexImportData(importedWorkspaceIds)
  current.subagents = current.subagents.filter((conversation) => !importedWorkspaceIds.has(conversation.workspaceId))
  current.collaborationTasks = current.collaborationTasks.filter((task) => !importedWorkspaceIds.has(task.workspaceId))
  current.works = current.works.filter((work) => !importedWorkspaceIds.has(work.workspaceId))
  current.scheduledTasks = current.scheduledTasks.filter((task) => !importedWorkspaceIds.has(task.workspaceId))
  current.scheduledRuns = current.scheduledRuns.filter((run) => !importedWorkspaceIds.has(run.workspaceId))
  current.codexImport = null
  current.deletedConversationIds = current.deletedConversationIds.filter((id) => !id.startsWith('codex:'))
  if (current.workspaces.length === 0) {
    const home = app.getPath('home')
    current.workspaces = [{ id: crypto.randomUUID(), path: home, name: workspaceDefinition(home).name, available: true }]
  }
  if (importedWorkspaceIds.has(current.settings.activeWorkspaceId)) {
    current.settings.activeWorkspaceId = current.workspaces[0].id
    current.settings.activeConversationId = null
  }
  if (!current.workspaces.some((workspace) => workspace.id === current.settings.activeWorkspaceId)) {
    current.settings.activeWorkspaceId = current.workspaces[0].id
  }
  if (current.settings.activeConversationId && !current.conversations.some((conversation) => conversation.id === current.settings.activeConversationId)) {
    current.settings.activeConversationId = current.conversations.find((conversation) => conversation.workspaceId === current.settings.activeWorkspaceId && !conversation.archivedAt)?.id || null
  }
  const worktreeWarnings = await resetCodexImportFiles()
  await resetImportedCodexResources()
  conversationPersistence.resetImportRecovery()
  await store.save()
  await broadcast()
  return { removedWorkspaces: importedWorkspaceIds.size, removedConversations: conversationIds.length, worktreeWarnings }
}

async function getWorkspaceBriefing(workspaceId?: string) {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const workspace = (workspaceId
    ? data.workspaces.find((item) => item.id === workspaceId)
    : activeWorkspace()) || data.workspaces[0]
  if (!workspace) throw new Error('工作区不存在。')
  const project = await readProjectKnowledge(workspace.path)
  const conversations = data.conversations.filter(visibleConversation)
  const visibleIds = new Set(conversations.map((conversation) => conversation.id))
  const memories = workspaceMemories().listMemories(workspace.id)
    .filter((memory) => !memory.sourceConversationId || visibleIds.has(memory.sourceConversationId))
  return buildWorkspaceBriefing(workspace, memories, conversations, project)
}

async function getUsageSummary(range: Parameters<typeof summarizeUsage>[1]['range'], workspaceId?: string) {
  await conversationPersistence.hydrate()
  const data = await store.load()
  return summarizeUsage(data.conversations.filter(visibleConversation), { range, workspaceId })
}

function indexConversationForSearch(conversation: Conversation): void {
  if (!conversationSearchInitialized) return
  const data = store.getCurrent()
  if (!data.conversations.some((item) => item.id === conversation.id)) return
  const workspace = data.workspaces.find((item) => item.id === conversation.workspaceId)
  if (!workspace) return
  try {
    workspaceMemories().indexConversation(conversation, workspace)
  } catch {
    console.warn('Could not update the local conversation search index.')
  }
}

async function rebuildConversationSearch(): Promise<void> {
  try {
    await conversationPersistence.recoverImportedWorkspaces()
    await conversationPersistence.hydrate()
    const data = await store.load()
    workspaceMemories().syncConversations(data.conversations, data.workspaces)
  } catch {
    console.warn('Could not rebuild the local conversation search index.')
  } finally {
    conversationSearchInitialized = true
  }
}

function checkArtifactSearchAccount(revision: number) {
  if (revision !== authRevision || authChange) throw new Error('MOI 会话已变更。请在当前账号下重新操作。')
}

async function resolveConversationArtifact(revision: number, target: ConversationArtifactResult) {
  checkArtifactSearchAccount(revision)
  await conversationPersistence.hydrate()
  checkArtifactSearchAccount(revision)
  const conversation = store.getCurrent().conversations.find((item) => item.id === target.conversationId && visibleConversation(item))
  const message = conversation?.messages.find((item) => item.id === target.messageId && item.role === 'assistant')
  const file = message?.attachments?.find((item) => item.id === target.attachmentId)
  if (!file || !isAttachmentPath(file.path)) throw new Error(ui("成果文件已不可用。"))
  const resolved = await resolveDocumentFile(attachmentRoot(), file.path)
  checkArtifactSearchAccount(revision)
  return { file, resolved }
}

async function searchConversations(query: string, allWorkspaces = false) {
  const data = await store.load()
  const visibleIds = data.conversations.filter(visibleConversation).map((conversation) => conversation.id)
  return workspaceMemories().searchConversations(String(query || '').slice(0, 500), allWorkspaces ? null : activeWorkspace().id, visibleIds)
}

function resolveConversationReferences(ids: string[], targetId?: string) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !id)) throw new Error('引用会话无效。')
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length > MAX_CONVERSATION_REFERENCES) throw new Error(`每轮最多引用 ${MAX_CONVERSATION_REFERENCES} 个会话。`)
  const { conversations } = store.getCurrent()
  return uniqueIds.map((id) => {
    if (id === targetId) throw new Error('不能引用当前对话自身。')
    const source = conversations.find((item) => item.id === id && visibleConversation(item))
    if (!source || source.snapshotReadError || source.messages.length === 0) throw new Error('所选引用会话不存在或没有可读取的记录。')
    return conversationReference(source, workspaceForConversation(source))
  })
}

async function referenceConversations(ids: string[]): Promise<Conversation> {
  await conversationPersistence.hydrate()
  const references = resolveConversationReferences(ids)
  if (!references.length) throw new Error('请选择至少一个要引用的会话。')
  const conversation = await createConversation()
  return attachConversationReferences(conversation.id, ids)
}

async function attachConversationReferences(conversationId: string, ids: string[]): Promise<Conversation> {
  await conversationPersistence.hydrate()
  const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId && visibleConversation(item))
  if (!conversation) throw new Error('当前对话不存在。')
  const references = resolveConversationReferences(ids, conversationId)
  if (!references.length) throw new Error('请选择至少一个要引用的会话。')
  const selected = new Set(references.map((reference) => reference.conversationId))
  conversation.references = [
    ...(conversation.references || []).filter((reference) => !selected.has(reference.conversationId)),
    ...references,
  ].slice(-MAX_CONVERSATION_REFERENCES)
  conversation.referencesSeeded = false
  await conversationPersistence.save(conversation)
  await store.save()
  await broadcast()
  return conversation
}

async function finishCollaborationTask(
  taskId: string | undefined,
  status: CollaborationTask['status'],
  result?: string,
  error?: string,
  recovered = false,
): Promise<void> {
  if (!taskId) return
  const data = store.getCurrent()
  const task = data.collaborationTasks.find((item) => item.id === taskId)
  if (!task || (!recovered && ['completed', 'failed', 'interrupted'].includes(task.status))) return
  const now = new Date().toISOString()
  if (pausingForQuit && status === 'interrupted' && task.status === 'running') task.restartRecovery ??= {}
  if (status === 'completed' && task.deliveryBase && !recovered) {
    task.deliveryHead = await taskCheckoutHead(task.executionWorkspace)
  }
  task.status = status
  task.updatedAt = now
  task.result = result?.slice(0, 4_000)
  task.error = error?.slice(0, 1_000)
  const origin = data.conversations.find((item) => item.id === task.originConversationId)
  const target = data.conversations.find((item) => item.id === task.targetConversationId)
  let receipt: ChatMessage | undefined
  if (origin) {
    receipt = {
      id: crypto.randomUUID(),
      role: 'system',
      text: [
        `协作回传 · ${target?.title || '目标对话'} · ${status === 'completed' ? '已完成' : status === 'interrupted' ? '已停止' : '失败'}`,
        `任务 ID：${task.id}`,
        (error || result || '目标对话已结束。').slice(0, 4_000),
      ].join('\n\n'),
      createdAt: now,
      status: status === 'failed' ? 'failed' : status === 'interrupted' ? 'interrupted' : 'completed',
      tools: [],
      collaborationTaskId: task.id,
    }
    origin.messages.push(receipt)
    origin.updatedAt = now
    if (data.settings.activeConversationId !== origin.id) origin.unread = true
    await conversationPersistence.save(origin)
  }
  await store.save()
  if (origin && receipt && visibleConversation(origin)) {
    const statusLabel = status === 'completed' ? '已完成' : status === 'interrupted' ? '已停止' : '失败'
    notificationCenter.notify({
      id: `collaboration:${task.id}`,
      kind: 'collaboration',
      title: origin.title,
      body: `协作任务已返回：${target?.title || '目标对话'} · ${statusLabel}`.slice(0, 160),
      conversationId: origin.id,
      messageId: receipt.id,
    }, data.settings)
  }
  await broadcast()
}

async function dispatchConversationInstruction(
  originConversationId: string,
  targetConversationId: string | null,
  instruction: string,
  requestId?: string,
  retryOf?: string,
  scope?: 'read-only' | 'worktree',
  agentId?: string,
  agentInitiated = false,
  retryModel?: string,
): Promise<CollaborationTask> {
  const pending = requestId ? pendingCollaborationDispatches.get(requestId) : undefined
  if (pending) {
    if (pending.originConversationId !== originConversationId) throw new Error('协作请求 ID 已属于其他来源对话。')
    return pending.operation
  }
  const operation = performCollaborationDispatch(originConversationId, targetConversationId, instruction, requestId, retryOf, scope, agentId, agentInitiated, retryModel)
  if (requestId) pendingCollaborationDispatches.set(requestId, { originConversationId, operation })
  try {
    return await operation
  } finally {
    if (requestId) pendingCollaborationDispatches.delete(requestId)
  }
}

async function performCollaborationDispatch(
  originConversationId: string,
  targetConversationId: string | null,
  instruction: string,
  requestId?: string,
  retryOf?: string,
  scope?: 'read-only' | 'worktree',
  agentId?: string,
  agentInitiated = false,
  retryModel?: string,
): Promise<CollaborationTask> {
  const revision = authRevision
  await conversationPersistence.hydrate()
  const data = await store.load()
  const observed = await requireRuntimeAuth(revision)
  if (requestId && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/.test(requestId)) throw new Error('协作请求 ID 格式不正确。')
  if (requestId) {
    const existing = data.collaborationTasks.find((task) => task.id === requestId)
    if (existing) {
      if (existing.originConversationId !== originConversationId) throw new Error('协作请求 ID 已属于其他来源对话。')
      return existing
    }
  }
  const origin = data.conversations.find((item) => item.id === originConversationId && visibleConversation(item))
  if (!origin) throw new Error('来源对话不存在。')
  assertCollaborationWorkspaceAvailable(origin)
  const now = new Date().toISOString()
  const childModel = retryModel || defaultSubagentModel(models)?.name
  const selection = childModel ? { model: childModel } : conversationModel(origin, data.settings, models)
  const target: Conversation | undefined = targetConversationId === null ? {
    id: crypto.randomUUID(),
    workspaceId: origin.workspaceId,
    title: fallbackConversationTitle(instruction),
    model: selection.model,
    modelSelection: selection,
    messages: [],
    createdAt: now,
    updatedAt: now,
    source: 'astra',
    delegatedByConversationId: origin.id,
    moiOwner: moiOwner(observed.session),
  } : data.conversations.find((item) => item.id === targetConversationId && visibleConversation(item))
  const depth = validateCollaborationDispatch(origin, target, instruction, data.collaborationTasks)
  if (!target) throw new Error('目标对话不存在。')
  assertCollaborationWorkspaceAvailable(target)
  if (targetConversationId === null) {
    if (scope !== undefined && scope !== 'read-only' && scope !== 'worktree') throw new Error('任务工作区模式无效。')
    const source = workspaceForConversation(origin)
    if (agentId) {
      const catalog = await readDelegatedAgents(app.getPath('userData'), source.path)
      const agent = catalog.effective.find((entry) => entry.id === agentId)
      if (!agent?.enabled || (agentInitiated && !agent.allowDelegation)) throw new Error('Agent 未启用或不允许此调用。')
      const model = agent.model ? models.find((entry) => entry.name === agent.model) : undefined
      if (agent.model && (!model || (agent.reasoningEffort && !model.reasoningEfforts.includes(agent.reasoningEffort)))) {
        throw new Error('Agent 配置的模型或推理强度不可用。')
      }
      target.delegatedAgent = agent
      if (model) {
        target.model = model.name
        target.modelSelection = { model: model.name, reasoningEffort: agent.reasoningEffort }
      }
    }
    target.delegatedWorkspace = await createTaskWorkspace(delegatedTaskRoot(), target.id,
      source.path, target.delegatedAgent?.mode ?? scope ?? 'read-only')
    try {
      await requireRuntimeAuth(revision)
        } catch (error) {
      if (target.delegatedWorkspace.mode === 'worktree') await releaseTaskWorktree(delegatedTaskRoot(), target.id, target.delegatedWorkspace).catch(console.error)
      throw error
    }
    data.conversations.unshift(target)
  }
  const task: CollaborationTask = {
    id: requestId || crypto.randomUUID(),
    originConversationId,
    targetConversationId: target.id,
    workspaceId: target.workspaceId,
    instruction: instruction.trim(),
    status: 'queued',
    depth,
    createdAt: now,
    updatedAt: now,
    ...(retryOf ? { retryOf } : {}),
    executionWorkspace: target.delegatedWorkspace,
    agent: target.delegatedAgent,
  }
  data.collaborationTasks.unshift(task)
  target.messages.push({
    id: crypto.randomUUID(),
    role: 'user',
    text: task.instruction,
    createdAt: now,
    status: 'queued',
    tools: [],
    collaborationTaskId: task.id,
    moiGeneration: observed.session?.generation,
  })
  target.updatedAt = now
  await conversationPersistence.save(target)
  await store.save()
  await broadcast()
  await drainQueuedMessages(target.id).catch((error) => {
    if (task.status !== 'failed') throw error
  })
  return data.collaborationTasks.find((item) => item.id === task.id) || task
}

async function interruptConversation(conversationId: string): Promise<void> {
  const active = activeTurns.get(conversationId)
  if (!active) {
    if (startingTurns.has(conversationId)) throw new Error('目标对话正在启动，请稍后取消。')
    return
  }
  if (recoveryOperations.has(active)) {
    const revision = authRevision
    const { session } = await requireRuntimeAuth(revision)
    await runCli(executable, [...moiCliArgs(session), 'session', 'cancel', active.threadId], store.getCurrent().workspaces.find((item) => item.id === active.workspaceId)?.path, 10_000)
    await requireRuntimeAuth(revision)
    if (activeTurns.get(conversationId) !== active) return
    interruptedTurns.add(conversationId)
    await failTurn(conversationId, 'Task stopped.')
    await stopProcessInstance(active.process)
    return
  }
  interruptedTurns.add(conversationId)
  void broadcast()
  try {
    await active.process.request('turn/interrupt', { threadId: active.threadId, turnId: active.turnId })
  } catch (error) {
    if (activeTurns.get(conversationId) === active) interruptedTurns.delete(conversationId)
    void broadcast()
    throw error
  }
}

async function interruptTurnForQuit(active: ActiveTurn): Promise<void> {
  if (recoveryOperations.has(active)) return interruptConversation(active.conversationId)
  interruptedTurns.add(active.conversationId)
  try {
    await active.process.request('turn/interrupt', {
      threadId: active.threadId,
      turnId: active.turnId,
    }, 10_000)
  } catch (error) {
    if (activeTurns.get(active.conversationId) === active) {
      interruptedTurns.delete(active.conversationId)
      throw error
    }
  }
}

async function pauseTasksForQuit(recoveryTurns?: Map<string, ActiveTurn>): Promise<void> {
  pausingForQuit = true
  try {
    await pauseRunningTurns({
      activeTurns,
      startingTurns,
      settlements: turnSettlements,
      interruptTurn: recoveryTurns
        ? collectInterruptedTurns(recoveryTurns, interruptTurnForQuit)
        : interruptTurnForQuit,
    })
    for (const current of workProcesses.values()) current.process.kill()
    workProcesses.clear()
  } catch (error) {
    pausingForQuit = false
    throw error
  }
}

async function queueTurnsForUpdateRecovery(turns: readonly UpdateRecoveryTurn[]): Promise<void> {
  let changed = false
  for (const turn of turns) {
    const conversation = store.getCurrent().conversations.find((item) => item.id === turn.conversationId)
    if (!conversation || !queueUpdateRecovery(conversation, turn, auth.session?.generation)) continue
    await conversationPersistence.save(conversation)
    changed = true
  }
  if (changed) await store.save()
}

async function drainUpdateRecoveryTasks(): Promise<void> {
  const ids = updateRecoveryConversationIds(store.getCurrent().conversations)
  await Promise.allSettled(ids.map((conversationId) => drainQueuedMessages(conversationId)))
}

async function cancelCollaborationTask(taskId: string): Promise<CollaborationTask> {
  const data = await store.load()
  const task = data.collaborationTasks.find((item) => item.id === taskId)
  if (!task) throw new Error('协作任务不存在。')
  if (['completed', 'failed', 'interrupted'].includes(task.status)) return task
  const target = data.conversations.find((item) => item.id === task.targetConversationId)
  if (!target) throw new Error('目标对话不存在。')
  if (task.status === 'queued') {
    const queued = target.messages.find((message) => message.collaborationTaskId === task.id && message.status === 'queued')
    if (queued) await cancelQueuedMessage(target.id, queued.id)
    else await finishCollaborationTask(task.id, 'interrupted', undefined, '协作任务已取消。')
  } else {
    await interruptConversation(target.id)
  }
  const latest = data.collaborationTasks.find((item) => item.id === taskId)
  return latest || task
}

async function retryCollaborationTask(taskId: string): Promise<CollaborationTask> {
  const data = await store.load()
  const task = data.collaborationTasks.find((item) => item.id === taskId)
  if (!task) throw new Error('协作任务不存在。')
  if (!['failed', 'interrupted'].includes(task.status)) throw new Error('只有失败或已停止的任务可以重试。')
  if (task.restartRecovery) throw new Error('请先检查重启中断任务的恢复状态。')
  return dispatchConversationInstruction(task.originConversationId, task.targetConversationId, task.instruction, undefined, task.id)
}

const collaborationRecoveryOperations = new Map<string, Promise<CollaborationTask>>()

async function collaborationRecoveryContext(taskId: string) {
  const revision = authRevision
  await conversationPersistence.hydrate()
  const data = await store.load()
  const observed = await requireRuntimeAuth(revision)
  const task = data.collaborationTasks.find((item) => item.id === taskId)
  const origin = task && data.conversations.find((item) => item.id === task.originConversationId && visibleConversation(item))
  const target = task && data.conversations.find((item) => item.id === task.targetConversationId && visibleConversation(item))
  if (!task?.restartRecovery || !origin || !target) throw new Error('找不到此账号可访问的中断任务。')
  const dispatched = data.collaborationTasks.some((item) => item.id === collaborationRecoveryAttemptId(task.id))
  return { revision, observed, task, origin, target, dispatched }
}

function collaborationRecoveryAttemptId(taskId: string): string {
  return 'recovery:' + createHash('sha256').update(taskId).digest('hex')
}

async function inspectCollaborationRecovery(taskId: string): Promise<CollaborationRecoveryInspection> {
  const { revision, observed, task, origin, target, dispatched } = await collaborationRecoveryContext(taskId)
  const receipt = task.executionReceipt
  const message = target.messages.find((item) => item.id === receipt?.messageId)
  const lastTool = message?.tools.at(-1)
  const info: CollaborationRecoveryInspection = {
    state: 'unknown',
    detail: '缺少可核验的原任务回执。请先检查已有成果。',
    workspace: receipt?.workspace ?? task.executionWorkspace?.path,
    runId: receipt?.runId,
    turnId: receipt?.turnId,
    lastTool: lastTool && { name: lastTool.name, status: lastTool.status },
    actions: [],
  }
  if (task.restartRecovery?.resolved || dispatched) {
    info.detail = '此中断任务已有恢复决定。'
    return info
  }
  info.actions.push('dismiss')
  if (!origin.archivedAt && !origin.resumeUnavailable && !origin.delegatedWorkspace?.releasedAt) info.actions.push('redispatch')
  if (!receipt?.runId || receipt.generation !== observed.session?.generation) return info
  const current = workspaceForConversation(target).path
  if (current !== receipt.workspace || target.delegatedWorkspace?.releasedAt || releasingCollaborationWorktrees.has(target.id)) {
    info.detail = '原任务的工作目录已变更或释放。'
    return info
  }
  try {
    if (!(await stat(current)).isDirectory()) throw new Error('Workspace unavailable')
    if (target.delegatedWorkspace?.mode === 'worktree') {
      const { stdout } = await runCli('git', ['symbolic-ref', '--short', 'HEAD'], current)
      if (stdout.trim() !== target.delegatedWorkspace.branch) throw new Error('Workspace branch changed')
    }
    info.head = await runCli('git', ['rev-parse', '--verify', 'HEAD'], current).then(({ stdout }) => stdout.trim(), () => undefined)
    const { stdout } = await runCli(executable, [...moiCliArgs(observed.session), 'session', 'show', receipt.threadId,
      '--execution', '--transcript', '--run-events'], current, 10_000)
    await requireRuntimeAuth(revision)
    const inspection = parseAstraSessionInspection(JSON.parse(stdout))
    const run = inspection.runs.find((item) => item.runId === receipt.runId && item.depth === 0)
    info.state = collaborationRecoveryState(run?.status)
    if (info.state === 'active') {
      info.detail = '服务端仍在运行原任务。请稍后再次检查。'
      info.actions = ['dismiss']
    } else if (info.state === 'completed') {
      info.detail = '服务端已确认原任务完成。可以取回已有结果。'
      info.result = messagesForRun(inspection, receipt.runId).filter((item) => item.role === 'assistant')
        .map((item) => item.text).filter(Boolean).join('\n\n').slice(0, 4000)
      info.actions = info.result ? ['recover-result', 'dismiss'] : ['dismiss']
    } else if (info.state === 'stopped') {
      info.detail = '服务端已确认原任务停止。可以从当前工作目录检查已完成的改动，再继续剩余工作。'
      const lastUser = [...target.messages].reverse().find((item) => item.role === 'user')
      if (target.runtimeId === receipt.threadId && lastUser?.collaborationTaskId === task.id && message
        && !target.archivedAt && !target.resumeUnavailable && !isConversationBusy(target.id)
        && !target.messages.some(isQueuedInterjection) && !origin.archivedAt && !origin.resumeUnavailable) {
        info.actions.unshift('continue')
      }
    }
  } catch {
    await requireRuntimeAuth(revision)
    info.detail = '暂时无法核验原任务或工作目录。请检查连接及工作区后再试。'
  }
  return info
}

function resolveCollaborationRecovery(taskId: string, action: CollaborationRecoveryAction): Promise<CollaborationTask> {
  const pending = collaborationRecoveryOperations.get(taskId)
  if (pending) return Promise.reject(new Error('此中断任务正在处理。'))
  const operation = (async () => {
    const info = await inspectCollaborationRecovery(taskId)
    const { task, target, revision, dispatched } = await collaborationRecoveryContext(taskId)
    if (!info.actions.includes(action) || !task.restartRecovery || task.restartRecovery.resolved || dispatched) throw new Error('此恢复操作当前不可用。')
    await requireRuntimeAuth(revision)
    if (action === 'continue' || action === 'redispatch') {
      const instruction = action === 'continue'
        ? ['继续这项重启前中断的协作任务。先检查工作目录、Git 改动和会话记录。保留已产出的结果，仅完成剩余步骤。无法确认先前操作是否生效时，先问用户。', task.instruction].join('\n\n')
        : ['这是原任务中断后由用户手动发起的新尝试。先核对可能已产生的外部操作，无法确认时先问用户。', task.instruction].join('\n\n')
      await dispatchConversationInstruction(task.originConversationId, action === 'continue' ? target.id : null,
        instruction.slice(0, MAX_COLLABORATION_INSTRUCTION_CHARS), collaborationRecoveryAttemptId(task.id), task.id, task.executionWorkspace?.mode, action === 'redispatch' ? task.agent?.id : undefined)
    }
    task.restartRecovery.resolved = action
    if (action === 'recover-result') await finishCollaborationTask(task.id, 'completed', info.result, undefined, true)
    await store.save()
    await broadcast()
    return task
  })().finally(() => { collaborationRecoveryOperations.delete(taskId) })
  collaborationRecoveryOperations.set(taskId, operation)
  return operation
}

const receivingTaskWorkspaces = new Set<string>()

function deliveryContext(taskId: string) {
  const data = store.getCurrent()
  const task = data.collaborationTasks.find((item) => item.id === taskId && item.status === 'completed')
  const origin = task && data.conversations.find((item) => item.id === task.originConversationId && visibleConversation(item))
  const child = task && data.conversations.find((item) => item.id === task.targetConversationId && visibleConversation(item))
  const workspace = child?.delegatedWorkspace
  if (!task || !origin || !child || !workspace || child.delegatedByConversationId !== origin.id) {
    throw new Error('找不到此任务与原工作区的关联。')
  }
  const exclusive = data.collaborationTasks.filter((item) => item.targetConversationId === child.id).length === 1
    && child.messages.filter((item) => item.role === 'user').every((item) => item.collaborationTaskId === task.id)
  return {
    workspace, sourceId: child.id, targetPath: workspaceForConversation(origin).path,
    from: task.deliveryBase, through: exclusive ? undefined : task.deliveryHead,
    allowLegacy: exclusive,
    origin, child,
  }
}

async function releaseCollaborationWorkspace(taskId: string): Promise<void> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const task = data.collaborationTasks.find((item) => item.id === taskId)
  const target = task && data.conversations.find((item) => item.id === task.targetConversationId && visibleConversation(item))
  const workspace = target?.delegatedWorkspace
  if (!target || workspace?.mode !== 'worktree') throw new Error('此工作区不属于该协作任务。')
  if (workspace.releasedAt) {
    await conversationPersistence.save(target)
    await store.save()
    return
  }
  const pending = data.collaborationTasks.some((item) => item.targetConversationId === target.id
    && (item.status === 'queued' || item.status === 'running'))
  if (pending || target.messages.some(isQueuedInterjection) || isConversationBusy(target.id)) {
    throw new Error('请先结束此 worktree 中所有运行和排队的任务。')
  }
  if (data.conversations.some((item) => item.parentId === target.id)) {
    throw new Error('仍有从此会话创建的分支或侧边任务，暂时无法释放 worktree。')
  }
  releasingCollaborationWorktrees.add(target.id)
  try {
    await releaseTaskWorktree(delegatedTaskRoot(), target.id, workspace)
    const released = { ...workspace, releasedAt: new Date().toISOString() }
    target.delegatedWorkspace = released
    for (const record of data.collaborationTasks) {
      if (record.targetConversationId === target.id) record.executionWorkspace = released
    }
    await conversationPersistence.save(target)
    await store.save()
  } finally {
    releasingCollaborationWorktrees.delete(target.id)
    await broadcast()
  }
}

async function continueCollaborationTask(taskId: string): Promise<Conversation> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const task = data.collaborationTasks.find((item) => item.id === taskId)
  if (!task) throw new Error('协作任务不存在。')
  if (task.status !== 'completed') throw new Error('只有已完成的结果才能继续审阅。')
  const origin = data.conversations.find((item) => item.id === task.originConversationId && visibleConversation(item))
  if (!origin) throw new Error('来源对话不存在。')
  const observed = await requireRuntimeAuth()
  if (origin.archivedAt || origin.resumeUnavailable) throw new Error('来源对话当前无法继续。')
  const now = new Date().toISOString()
  origin.messages.push({
    id: crypto.randomUUID(),
    role: 'user',
    text: '请审阅这次协作结果并继续。',
    createdAt: now,
    status: 'queued',
    tools: [],
    continuationOfTaskId: task.id,
    moiGeneration: observed.session?.generation,
  })
  origin.updatedAt = now
  await conversationPersistence.save(origin)
  await store.save()
  await broadcast()
  await drainQueuedMessages(origin.id)
  return origin
}

async function saveWorkspaceTaskTemplate(owner: string | undefined, workspaceId: string, id: string | null, input: Partial<WorkspaceTaskTemplateInput>) {
  const data = await store.load()
  if (!data.workspaces.some((item) => item.id === workspaceId)) throw new Error('工作区已不存在。')
  const saved = id === null ? undefined : data.taskTemplates.find((item) =>
    item.id === id && item.owner === owner && item.workspaceId === workspaceId)
  if (id !== null && !saved) throw new Error('找不到任务模板。')
  const merged = {
    name: saved?.name ?? '', steps: saved?.steps ?? '', roles: saved?.roles ?? '',
    access: saved?.access ?? 'read-only', deliverables: saved?.deliverables ?? '', ...input,
  }
  const name = typeof merged.name === 'string' ? merged.name.trim() : ''
  const steps = typeof merged.steps === 'string' ? merged.steps.trim() : ''
  const roles = typeof merged.roles === 'string' ? merged.roles.trim() : ''
  const deliverables = typeof merged.deliverables === 'string' ? merged.deliverables.trim() : ''
  if (!name || name.length > 80 || !steps || steps.length > 4000 || roles.length > 1000 || deliverables.length > 1000
    || (merged.access !== 'read-only' && merged.access !== 'workspace')) throw new Error('任务模板内容无效。')
  const entry = { id: saved?.id ?? crypto.randomUUID(), owner, workspaceId, name, steps, roles, deliverables, access: merged.access }
  if (saved) Object.assign(saved, entry)
  else data.taskTemplates.push(entry)
  await store.save()
  return entry
}

async function deleteWorkspaceTaskTemplate(owner: string | undefined, workspaceId: string, id: string) {
  const data = await store.load()
  const before = data.taskTemplates.length
  data.taskTemplates = data.taskTemplates.filter((item) => item.id !== id || item.owner !== owner || item.workspaceId !== workspaceId)
  if (data.taskTemplates.length === before) throw new Error('找不到任务模板。')
  await store.save()
  return { id, deleted: true }
}

function roleMemoryView<T extends { owner: string; workspacePath: string }>(row: T) {
  const { owner: _owner, workspacePath: _path, ...view } = row
  return view
}

async function readWorkspaceRoleMemories(owner: string, workspaceId: string) {
  await conversationPersistence.hydrate()
  const data = store.getCurrent()
  if (!data.workspaces.some((item) => item.id === workspaceId)) throw new Error('工作区不存在。')
  const conversations = data.conversations.filter((item) => item.workspaceId === workspaceId && visibleConversation(item))
  const sources = conversations.flatMap((item) => confirmedRoleSources(item.id, item.title, item.messages))
    .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt)).slice(0, 30)
  const legacySources = conversations.flatMap((item) => legacyRoleSources(item.id, item.title, item.messages))
    .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt)).slice(0, 30)
  const rows = await roleMemories().list(owner, workspaceId)
  return { memories: rows.map(roleMemoryView), sources, legacySources }
}

async function saveWorkspaceRoleMemory(owner: string, workspaceId: string, roleKey: string,
  input: (RoleMemoryInput & { confirmLegacySource?: boolean }) | null) {
  await conversationPersistence.hydrate()
  const data = store.getCurrent()
  const project = data.workspaces.find((item) => item.id === workspaceId)
  if (!project) throw new Error('工作区不存在。')
  if (typeof roleKey !== 'string' || !/^(?:user|project):[a-z][a-z0-9-]{0,39}$/.test(roleKey)) throw new Error('Agent 定义格式无效。')
  if (input === null) {
    await roleMemories().update(owner, workspaceId, roleKey)
    return { roleKey, deleted: true }
  }
  const { effective } = await readDelegatedAgents(app.getPath('userData'), project.path)
  if (!effective.some((agent) => agent.enabled && agent.scope + ':' + agent.id === roleKey)) throw new Error('Agent 未启用或不允许此调用。')
  const conversation = data.conversations.find((item) => item.id === input.sourceConversationId && item.workspaceId === workspaceId && visibleConversation(item))
  let source = conversation && confirmedRoleSources(conversation.id, conversation.title, conversation.messages)
    .find((item) => item.messageId === input.sourceMessageId)
  const legacy = conversation && legacyRoleSources(conversation.id, conversation.title, conversation.messages)
    .find((item) => item.messageId === input.sourceMessageId)
  if (!source && legacy && input.confirmLegacySource === true) source = { ...legacy, verification: 'user-confirmed-legacy' }
  if (!source && legacy) throw new Error('该历史来源缺少退出码。请让用户确认具体来源后设置 confirmLegacySource。')
  if (!source) throw new Error(ui('请选择有已确认验证结果的回复。'))
  const fields = validateRoleMemoryInput(input)
  await roleMemories().update(owner, workspaceId, roleKey, {
    ...fields, source, workspacePath: project.path, updatedAt: new Date().toISOString(),
  })
  const saved = (await roleMemories().list(owner, workspaceId)).find((item) => item.roleKey === roleKey)
  return saved ? roleMemoryView(saved) : null
}

async function handleCollaborationRequest(request: CollaborationRequest): Promise<unknown> {
  const session = collaborationSessions.get(request.originConversationId)
  if (!session || session.token !== request.sessionToken) {
    throw new Error('协作身份验证失败，请使用当前对话提供的协作命令。')
  }
  await conversationPersistence.hydrate()
  const data = await store.load()
  const origin = data.conversations.find((item) => item.id === request.originConversationId && visibleConversation(item))
  if (!origin) throw new Error('来源对话不存在或已被删除。')
  if (request.command === 'schedule') {
    const command = parseScheduleCommand(request.args)
    const observed = await requireRuntimeAuth()
    if (collaborationSessions.get(origin.id) !== session || !visibleConversation(origin)) {
      throw new Error('来源对话已结束或登录状态已变更，请回到当前会话重试。')
    }
    const active = activeTurns.get(origin.id)
    const allowAuto = active?.process === session.process
      && (active.permissionMode === 'auto' || active.permissionMode === 'bypass')
    const scope = { workspaceId: origin.workspaceId, owner: moiOwner(observed.session), generation: observed.session?.generation, allowAuto }
    const scheduler = requireScheduledTaskService()
    if (command.action === 'list') return scheduler.listTasks(scope)
    const task = command.action === 'create'
      ? await scheduler.create({
        ...command.input,
        ...conversationModel(origin, data.settings, models),
        workspaceId: scope.workspaceId,
        permissionMode: command.input.permissionMode,
      }, scope.owner, scope)
      : await scheduler.update(command.id, command.input, scope)
    // Persistence is authoritative even if the renderer is closing.
    void broadcast().catch(console.error)
    return { taskId: task.id, name: task.name, enabled: task.enabled, permissionMode: task.permissionMode, schedule: task.schedule, nextRunAt: task.nextRunAt }
  }
  if (request.command === 'template' || request.command === 'role-memory') {
    const observed = await requireRuntimeAuth()
    if (collaborationSessions.get(origin.id) !== session || !visibleConversation(origin)) {
      throw new Error('来源对话已结束或登录状态已变更，请回到当前会话重试。')
    }
    const owner = moiOwner(observed.session) ?? 'local'
    const requireWrite = () => {
      if (origin.delegatedWorkspace?.mode === 'read-only') throw new Error('只读协作任务不能修改工作区配置。')
      const active = activeTurns.get(origin.id)
      if (active?.process !== session.process) throw new Error('无法确认当前对话的执行权限，请重新发起配置任务。')
      if (active.permissionMode === 'plan' || active.permissionMode === 'deny') throw new Error('当前权限模式不能修改工作区配置。')
    }
    if (request.command === 'template') {
      const command = parseWorkspaceTemplateCommand(request.args)
      if (command.action === 'list') return data.taskTemplates.filter((item) => item.workspaceId === origin.workspaceId && item.owner === owner)
      requireWrite()
      const result = command.action === 'delete'
        ? await deleteWorkspaceTaskTemplate(owner, origin.workspaceId, command.id)
        : await saveWorkspaceTaskTemplate(owner, origin.workspaceId, command.action === 'create' ? null : command.id, command.input)
      void broadcast().catch(console.error)
      return result
    }
    const command = parseRoleMemoryCommand(request.args)
    if (command.action === 'list') return readWorkspaceRoleMemories(owner, origin.workspaceId)
    requireWrite()
    const result = command.action === 'delete'
      ? await saveWorkspaceRoleMemory(owner, origin.workspaceId, command.roleKey, null)
      : await saveWorkspaceRoleMemory(owner, origin.workspaceId, command.input.roleKey, command.input)
    void broadcast().catch(console.error)
    return result
  }
  if (request.command === 'list') {
    return data.conversations.filter((conversation) => conversation.workspaceId === origin.workspaceId && visibleConversation(conversation))
      .map((conversation) => ({
        ...conversationListItem(conversation, isConversationBusy(conversation.id)),
        self: conversation.id === origin.id,
        dispatchEligible: conversation.id !== origin.id && !conversation.archivedAt && !conversation.sideTask && !conversation.resumeUnavailable,
      }))
  }
  if (request.command === 'read') {
    const target = data.conversations.find((item) => item.id === request.args[0] && item.workspaceId === origin.workspaceId && visibleConversation(item))
    if (!target) throw new Error('目标对话不存在或不在当前工作区。')
    return conversationReadout(target, isConversationBusy(target.id))
  }
  if (request.command === 'agents') {
    const { effective } = await readDelegatedAgents(app.getPath('userData'), workspaceForConversation(origin).path)
    return effective.filter((agent) => agent.enabled && agent.allowDelegation)
      .map(({ id, name, mode, scope, maxMinutes, maxSteps, allowedTools, remoteAccess }) => ({ id, name, mode, scope, maxMinutes, maxSteps, allowedTools, remoteAccess }))
  }
  if (request.command === 'dispatch-agent') {
    const [agentId, ...instruction] = request.args
    if (!agentId) throw new Error('请指定 Agent ID。')
    return dispatchConversationInstruction(origin.id, null, instruction.join(' '), request.requestId, undefined, undefined, agentId, true)
  }
  if (request.command === 'dispatch' || request.command === 'dispatch-write') {
    return dispatchConversationInstruction(origin.id, null, request.args.join(' '), request.requestId, undefined, request.command === 'dispatch-write' ? 'worktree' : 'read-only')
  }
  if (request.command === 'send') {
    return dispatchConversationInstruction(origin.id, String(request.args[0] || ''), request.args.slice(1).join(' '), request.requestId)
  }
  if (request.command === 'status') {
    const task = data.collaborationTasks.find((item) => item.id === request.args[0] && item.originConversationId === origin.id)
    if (!task) throw new Error('协作任务不存在或不属于当前对话。')
    return task
  }
  throw new Error('未知协作命令。')
}

async function startCollaborationServer(): Promise<void> {
  if (collaborationServer) return
  if (collaborationServerStart) return collaborationServerStart
  collaborationServiceStatus = { state: 'starting', detail: '协作服务正在启动。', updatedAt: new Date().toISOString() }
  const operation = (async () => {
    const socketPath = path.join(app.getPath('userData'), 'conversation-collaboration.sock')
    const cli = await ensureCollaborationCli(app.getPath('userData'))
    const server = new ConversationCollaborationServer(socketPath, handleCollaborationRequest, (error) => {
      collaborationServiceStatus = { state: 'error', detail: errorText(error), updatedAt: new Date().toISOString() }
      collaborationSocket = ''
      collaborationCli = ''
      if (collaborationServer === server) collaborationServer = null
      void server.stop()
      void broadcast()
    })
    try {
      await server.start()
    } catch (error) {
      collaborationServiceStatus = { state: 'error', detail: errorText(error), updatedAt: new Date().toISOString() }
      collaborationServer = null
      collaborationSocket = ''
      collaborationCli = ''
      throw error
    }
    collaborationSocket = socketPath
    collaborationCli = cli
    collaborationServer = server
    collaborationServiceStatus = { state: 'running', detail: '本机协作服务运行正常。', updatedAt: new Date().toISOString() }
  })()
  collaborationServerStart = operation
  try {
    await operation
  } finally {
    if (collaborationServerStart === operation) collaborationServerStart = null
  }
}

async function retryCollaborationService(): Promise<CapabilityCenterSnapshot> {
  const server = collaborationServer
  collaborationServer = null
  collaborationSocket = ''
  collaborationCli = ''
  if (server) await server.stop()
  await startCollaborationServer()
  await capabilityEventStore().append({
    source: '协作服务',
    action: '重新启动',
    status: 'success',
    detail: '本机协作服务已恢复。',
  })
  await broadcast()
  return getCapabilityCenter()
}

async function recoverCollaborationTasksAfterRestart(): Promise<void> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  for (const conversation of data.conversations) {
    if (interruptRecoveredConversationRuntime(conversation)) await conversationPersistence.save(conversation)
  }
  const plan = planCollaborationRecovery(data.conversations, data.collaborationTasks)
  for (const task of plan.interruptTasks) {
    if (task.reason === COLLABORATION_RESTART_INTERRUPT_REASON) {
      const record = data.collaborationTasks.find((item) => item.id === task.taskId)
      if (record) record.restartRecovery = {}
    }
    await finishCollaborationTask(task.taskId, 'interrupted', undefined, task.reason)
  }
  if (plan.resumeConversationIds.length > 0) {
    await capabilityEventStore().append({
      source: '协作服务',
      action: '恢复排队任务',
      status: 'success',
      detail: `发现 ${plan.resumeConversationIds.length} 个包含未开始协作任务的目标对话。`,
    })
  }
  if (!executable) return
  await Promise.allSettled(plan.resumeConversationIds.map((conversationId) => drainQueuedMessages(conversationId)))
}

async function createConversation(target = selectedConversationTarget(), revision = authRevision): Promise<Conversation> {
  const data = await store.load()
  const observed = await requireRuntimeAuth(revision)
  const workspace = data.workspaces.find((item) => item.id === target.workspaceId)
  if (!workspace) throw new Error('工作区已不存在。')
  const activate = (id: string) => {
    if (conversationTargetKey(selectedConversationTarget()) !== conversationTargetKey(target)) return
    data.settings.activeWorkspaceId = workspace.id
    data.settings.activeConversationId = id
  }
  const pending = conversationCreations.get(workspace.id)
  if (pending) return pending
  const creation = (async (): Promise<Conversation> => {
    await conversationPersistence.hydrate()
    const busyIds = new Set(runningConversationIds())
    const empty = findEmptyConversation(data.conversations.filter(visibleConversation), workspace.id, target.conversationId, busyIds)
    if (empty) {
      empty.unread = false
      activate(empty.id)
      await store.save()
      await broadcast()
      return empty
    }
    const selection = conversationModel(null, data.settings, models)
    const id = await startNativeThreadId(workspace, observed.session, revision, resolveTurnExecutionContext(data.settings, undefined, selection))
    if (!data.workspaces.some((item) => item.id === workspace.id)) throw new Error('工作区已不存在。')
    const now = new Date().toISOString()
    const conversation: Conversation = {
      id,
      workspaceId: workspace.id,
      title: 'New conversation',
      model: selection.model,
      modelSelection: selection,
      messages: [],
      createdAt: now,
      updatedAt: now,
      source: 'astra',
      resumeUnavailable: false,
      moiOwner: moiOwner(observed.session),
    }
    data.conversations.unshift(conversation)
    activate(id)
    await store.save()
    await broadcast()
    return conversation
  })()
  conversationCreations.set(workspace.id, creation)
  try {
    return await creation
  } finally {
    if (conversationCreations.get(workspace.id) === creation) conversationCreations.delete(workspace.id)
  }
}

async function startTurn(
  conversation: Conversation,
  prompt: string,
  attachments: FileAttachment[],
  queuedMessageId?: string,
  freshRuntime = false,
  execution?: TurnExecutionContext,
  onMessageRecorded?: () => void,
  revision = authRevision,
): Promise<void> {
  const conversationId = conversation.id
  assertCollaborationWorkspaceAvailable(conversation)
  if (conversation.snapshotReadError) throw new Error(conversation.snapshotReadError)
  if (pausingForQuit) throw new Error('Astra Desktop 正在暂停任务并退出。')
  if (isConversationBusy(conversationId)) throw new Error('This conversation is still working on the previous task.')
  interruptedTurns.delete(conversationId)
  const findDraft = () => conversation.messages.find((message) => (
    message.id === queuedMessageId && message.role === 'user' && message.status === 'queued'
  ))
  let queuedMessage = queuedMessageId ? findDraft() : undefined
  if (queuedMessageId && !queuedMessage) return
  const queuedBeforeStart = new Set(conversation.messages.filter(isQueuedInterjection).map((message) => message.id))
  startingTurns.add(conversationId)
  let current: AstraProcess | null = null
  let pendingUserMessageId: string | undefined
  let assistantMessage: ChatMessage | undefined
  let turnCheckpointId: string | undefined
  let changeBaseline: WorkspaceTreeSnapshot | null = null
  const scheduledRunId = execution?.scheduledRunId
  let finishAdmission: (() => void) | undefined
  let baselineTransferred = false
  try {
    const observed = await requireRuntimeAuth(revision)
    if (!visibleConversation(conversation)) {
      throw new Error('此任务属于另一个 MOI 账号或会话，请使用提交时的会话。')
    }
    if (queuedMessage && queuedMessage.moiGeneration !== observed.session?.generation) {
      if (scheduledRunId) throw new Error('此任务属于另一个 MOI 账号或会话，请使用提交时的会话。')
      // Never rebind stale input to the current login. Mark it unsent so the drain can advance.
      queuedMessage.status = 'failed'
      const now = new Date().toISOString()
      conversation.messages.push({
        id: crypto.randomUUID(),
        role: 'system',
        text: '一条排队消息因 MOI 登录会话已变化而未发送。请复制原消息内容，并在当前会话中重新发送。',
        createdAt: now,
        status: 'failed',
        tools: [],
      })
      conversation.updatedAt = now
      await conversationPersistence.save(conversation)
      await store.save()
      await finishCollaborationTask(queuedMessage.collaborationTaskId, 'failed', undefined, 'MOI 登录会话已变化，排队消息未发送。')
      return
    }
    const data = await store.load()
    const effectiveExecution = resolveTurnExecutionContext(data.settings, execution, conversationModel(conversation, data.settings, models))
    const delegatedAgent = conversation.delegatedAgent
    if (delegatedAgent?.model) {
      effectiveExecution.model = delegatedAgent.model
      effectiveExecution.reasoningEffort = delegatedAgent.reasoningEffort
    }
    applyDelegatedWorkspacePermission(effectiveExecution, conversation.delegatedWorkspace)
    if (effectiveExecution.scheduledRunId) assertScheduledRunActive(effectiveExecution.scheduledRunId)
    const collaborationTaskId = queuedMessage?.collaborationTaskId
    const continuationTaskId = queuedMessage?.continuationOfTaskId
    const collaborationTask = collaborationTaskId ? data.collaborationTasks.find((task) => task.id === collaborationTaskId) : undefined
    const continuationTask = continuationTaskId ? data.collaborationTasks.find((task) => task.id === continuationTaskId) : undefined
    const origin = collaborationTask ? data.conversations.find((item) => item.id === collaborationTask.originConversationId) : undefined
    const continuationTarget = continuationTask ? data.conversations.find((item) => item.id === continuationTask.targetConversationId) : undefined
    const importedHistorySeed = isImportedConversationSource(conversation.source) && !conversation.contextSeeded
    const branchSeed = conversation.branchSeed && !conversation.contextSeeded
    const sideTaskParent = conversation.sideTask && conversation.parentId && !conversation.contextSeeded
      ? data.conversations.find((item) => item.id === conversation.parentId)
      : undefined
    let includedLegacyReferences: Conversation['references']
    const withReferences = (text: string) => {
      const selected = queuedMessage?.conversationReferences || []
      const selectedIds = new Set(selected.map((reference) => reference.conversationId))
      const legacy = conversation.referencesSeeded ? [] : conversation.references || []
      const references = [...legacy.filter((reference) => !selectedIds.has(reference.conversationId)), ...selected]
        .slice(-MAX_CONVERSATION_REFERENCES)
      const includedIds = new Set(references.map((reference) => reference.conversationId))
      includedLegacyReferences = legacy.length && legacy.every((reference) => includedIds.has(reference.conversationId))
        ? legacy : undefined
      return references.length ? referencedConversationsPrompt(references, text) : text
    }
    const workspace = workspaceForConversation(conversation)
    const workspaceDigest = (conversation.source ?? 'astra') === 'astra'
      && workspace.conversationContextMode === 'digest'
      && !conversation.sideTask && !conversation.subagent && !conversation.scheduledTaskId
      && !effectiveExecution.scheduledRunId && !collaborationTask && !continuationTask
      && !delegatedAgent && !conversation.delegatedWorkspace
      ? buildWorkspaceConversationDigest(conversation, workspace, data.conversations.filter(visibleConversation))
      : undefined
    const withWorkspaceDigest = (text: string) => workspaceDigest ? workspaceConversationDigestPrompt(workspaceDigest, text) : text
    changeBaseline = await captureWorkspaceTree(workspace.path).catch(() => null)
    if (changeBaseline) startingTurnBaselines.set(conversationId, changeBaseline)
    if (collaborationTask && conversation.delegatedWorkspace?.mode === 'worktree') {
      collaborationTask.deliveryBase = await taskCheckoutHead(conversation.delegatedWorkspace)
      if (collaborationTask.deliveryBase) await store.save()
    }
    const instructions = workspace.instructionsEnabled === false ? null : await readWorkspaceInstructions(workspace)
    const project = data.workspaces.find((item) => item.id === conversation.workspaceId)
    const savedRole = delegatedAgent && project
      ? (await roleMemories().list(moiOwner(observed.session) ?? 'local', project.id).catch(() => []))
        .find((item) => item.roleKey === delegatedAgent.scope + ':' + delegatedAgent.id)
      : undefined
    await requireRuntimeAuth(revision)
    const turnInstructions = [
      instructions?.content,
      delegatedAgent?.prompt,
      savedRole && project
        ? savedRole.workspacePath === project.path
          ? roleMemoryInstructions(savedRole)
          : 'The project directory has changed. If asked to reuse a saved role workflow, ask the user to review it for the current directory before applying it.'
        : '',
      !delegatedAgent && !effectiveExecution.scheduledRunId && !conversation.delegatedWorkspace
        ? 'When you choose to delegate related parts of a user task to multiple subagents, put the same short assignment roster in each spawn brief: named roles, each responsibility, inputs they depend on, and recipients of their deliverables. Give each dependent agent exact active peer handles as soon as available through the native agent messaging tool. Ask senders to share confirmed findings and evidence references with the agents that need them, and each recipient to acknowledge the usable result. If direct delivery is unavailable or a peer is no longer active, collect the outcome and relay it in the dependent child brief or report the blocked handoff. Use only the existing delegation scope, avoid sharing full transcripts, and keep independent delegations independent.'
        : '',
      collaborationServer && !effectiveExecution.scheduledRunId && !conversation.delegatedWorkspace ? collaborationInstructions() : '',
    ].filter(Boolean).join('\n\n')

    let requestText = ''
    let titleSource = ''
    const recordTurn = () => {
      const now = new Date().toISOString()
      if (queuedMessage) {
        prompt = queuedMessage.text
        attachments = queuedMessage.attachments || []
        pendingUserMessageId = queuedMessage.id
        // Claim the draft without adding returned guidance to history before the CLI admits it.
        queuedMessage.status = isReturnedGuidanceFollowUp(queuedMessage) ? 'interrupted' : 'completed'
      } else {
        const userMessage: ChatMessage = {
          id: crypto.randomUUID(),
          role: 'user',
          text: prompt,
          createdAt: now,
          status: 'completed',
          tools: [],
          ...(attachments.length ? { attachments } : {}),
        }
        pendingUserMessageId = userMessage.id
        conversation.messages.push(userMessage)
      }
      if (collaborationTask) {
        collaborationTask.status = 'running'
        collaborationTask.updatedAt = now
      }
      requestText = collaborationTask && !queuedMessage?.collaborationFollowUp
        ? collaborationInstructionPrompt(collaborationTask, origin?.title || '来源对话')
        : continuationTask
          ? collaborationContinuationPrompt(continuationTask, continuationTarget?.title || '目标对话', prompt)
          : queuedMessage?.updateRecoveryTurnId
            ? UPDATE_RECOVERY_PROMPT
            : prompt || (queuedMessage?.conversationReferences?.length ? '请根据引用的对话摘要接续工作。' : '请阅读这些文件，总结关键内容。')
      if (queuedMessage?.replaceActiveTask) {
        requestText = `用户已切换到一项独立的新任务。请只处理下面的请求，等用户明确要求再恢复上一项任务。\n\n${requestText}`
      }
      conversation.model = effectiveExecution.model
      seedConversationContext(
        conversation,
        models.find((model) => model.name === effectiveExecution.model),
        [
          ...attachments.map((attachment) => attachment.name),
          ...(instructions?.content.trim() ? [instructions.path] : []),
        ],
        new Date(now),
      )
      assistantMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: '',
        createdAt: now,
        status: 'streaming',
        tools: [],
        steps: [],
        model: effectiveExecution.model,
        ...(workspaceDigest ? { workspaceDigestSources: workspaceDigest.sources } : {}),
      }
      conversation.messages.push(assistantMessage)
      onMessageRecorded?.()
      titleSource = prompt || `文件附件 × ${attachments.length}`
      if (!conversation.titleOverride && conversation.title === 'New conversation') {
        conversation.title = fallbackConversationTitle(titleSource)
      }
      conversation.updatedAt = now
    }

    const persistRecordedTurn = async (message: ChatMessage) => {
      const checkpoint = await createTaskCheckpoint(conversation, {
        messageId: message.id,
        kind: 'turn_started',
        label: `开始 · ${titleSource.slice(0, 80)}`,
        status: 'running',
        runtimeId: conversation.runtimeId,
      })
      turnCheckpointId = checkpoint.id
      await conversationPersistence.save(conversation)
      await store.save()
      await broadcast()
    }

    if (!queuedMessageId) {
      recordTurn()
      await persistRecordedTurn(assistantMessage!)
    }

    let historyReseeded = false
    let queuedPersistence: Promise<void> | undefined
    const retryPolicy = activeRunRetryPolicy(Boolean(scheduledRunId))
    const dispatched = await withActiveRunRetry(async () => {
      if (current) {
        await stopProcessInstance(current)
        current = null
      }
      const bound = await bindConversation(conversation, freshRuntime, effectiveExecution, observed.session, revision)
      current = bound.current
      if (observed.session && !conversation.moiOwner) {
        conversation.moiOwner = moiOwner(observed.session)
        await store.save()
      }
      if (effectiveExecution.scheduledRunId) await assertScheduledRunActive(effectiveExecution.scheduledRunId)
      await requireRuntimeAuth(revision)
      if (queuedMessageId && !assistantMessage) {
        // Keep the draft editable during preparation. Claim the current value at the RPC boundary.
        queuedMessage = findDraft()
        if (!queuedMessage || pausingForQuit) {
          await stopProcessInstance(bound.current)
          current = null
          return null
        }
        recordTurn()
      }

      const priorMessages = conversation.messages.filter((message) => (
        (message.id !== pendingUserMessageId || Boolean(queuedMessage?.updateRecoveryTurnId))
        && message.id !== assistantMessage?.id && isAdmittedConversationMessage(message)
      ))
      const priorConversation = { ...conversation, messages: priorMessages }
      const useRestartHistory = bound.restartedRuntime && priorMessages.length > 0 && !importedHistorySeed && !branchSeed && !sideTaskParent
      historyReseeded ||= useRestartHistory
      const promptWithHistory = () => {
        if (importedHistorySeed || branchSeed || useRestartHistory) {
          const historyPrompt = codexContinuationPrompt(priorConversation, requestText)
          return withReferences(historyPrompt)
        }
        if (sideTaskParent) {
          const continuation = buildSideTaskContinuation(sideTaskParent, requestText)
          conversation.sideTaskContext = continuation.context
          return withReferences(continuation.prompt)
        }
        return withReferences(requestText)
      }
      const turnText = withFilePrompt(withWorkspaceDigest(promptWithHistory()), attachments)
      if (scheduledRunId) {
        assertScheduledRunActive(scheduledRunId)
        if (!finishAdmission) {
          scheduledAdmissions.set(scheduledRunId, new Promise<void>((resolve) => { finishAdmission = resolve }))
        }
      }
      const admission = current.request('turn/start', turnParams(bound.threadId, turnText, {
        model: effectiveExecution.model,
        permissionMode: effectiveExecution.permissionMode,
        reasoningEffort: models.find((model) => model.name === effectiveExecution.model)?.reasoningEfforts.includes(effectiveExecution.reasoningEffort || '')
          ? effectiveExecution.reasoningEffort
          : undefined,
        workspaceInstructions: turnInstructions,
        developerInstructions: [
          subagentModelInstructions(models),
          effectiveExecution.scheduledRunId || conversation.delegatedWorkspace ? undefined : automationInstructions(),
        ].filter(Boolean).join('\n\n'),
      }))
      if (queuedMessageId) queuedPersistence ??= persistRecordedTurn(assistantMessage!)
      // Finish the draft write before retrying or recording an admission failure.
      const [result, persistence] = await Promise.allSettled([admission, queuedPersistence])
      if (result.status === 'rejected') throw result.reason
      const id = (result.value.turn as { id?: unknown })?.id
      if (typeof id !== 'string' || !id) throw new Error('Astra did not return a task ID.')
      return {
        ...bound,
        turnId: id,
        localSaveError: persistence.status === 'rejected' ? errorText(persistence.reason) : undefined,
      }
    }, retryPolicy.attempts, retryPolicy.delayMs)
    if (!dispatched) return
    const acceptedFollowUp = queuedMessage && isReturnedGuidanceFollowUp(queuedMessage) ? queuedMessage : undefined
    if (acceptedFollowUp) acceptedFollowUp.status = 'completed'
    scheduleConversationTitle(conversation, observed.session, revision)
    const { turnId, notifications, current: acceptedProcess, threadId, localSaveError } = dispatched
    if (localSaveError !== undefined) {
      conversation.messages.push({
        id: crypto.randomUUID(),
        role: 'system',
        text: `Astra 已接收这条消息，但本地会话保存失败：${localSaveError}`,
        createdAt: new Date().toISOString(),
        status: 'failed',
        tools: [],
      })
    }
    activeTurns.set(conversationId, {
      conversationId,
      workspaceId: conversation.workspaceId,
      threadId,
      turnId,
      userMessageId: pendingUserMessageId!,
      process: acceptedProcess,
      lastActivityAt: Date.now(),
      quiet: false,
      collaborationTaskId: queuedMessage?.collaborationTaskId,
      changeBaseline: changeBaseline || undefined,
      checkpointId: turnCheckpointId,
      scheduledTaskId: effectiveExecution.scheduledTaskId,
      scheduledRunId: effectiveExecution.scheduledRunId,
      permissionMode: effectiveExecution.permissionMode,
    })
    const active = activeTurns.get(conversationId)!
    if (collaborationTask && assistantMessage) {
      collaborationTask.executionReceipt = {
        threadId, turnId, messageId: assistantMessage.id, workspace: workspace.path, generation: observed.session?.generation,
      }
      await store.save().catch(console.error)
    }
    if (delegatedAgent) {
      active.budgetTimer = setTimeout(() => {
        if (activeTurns.get(conversationId) !== active) return
        // Close the exact local process group before another task can take over this session.
        void stopProcessInstance(active.process).then(() => {
          if (activeTurns.get(conversationId) === active) return failTurn(conversationId, '已达到 Agent 的运行时间上限。')
        }).catch(console.error)
      }, (delegatedAgent?.maxMinutes ?? 15) * 60_000)
    }
    baselineTransferred = true
    const runningCheckpoint = conversation.checkpoints?.find((item) => item.id === turnCheckpointId)
    if (runningCheckpoint) runningCheckpoint.runtimeId = conversation.runtimeId
    if (importedHistorySeed || branchSeed || sideTaskParent || historyReseeded) {
      conversation.contextSeeded = true
    }
    const referenceSeed = Boolean(includedLegacyReferences && conversation.references === includedLegacyReferences)
    if (referenceSeed) conversation.referencesSeeded = true
    startingTurns.delete(conversationId)
    setRunning()
    notifications.activate(turnId)
    if (conversation.messages.some((message) => isQueuedInterjection(message) && !queuedBeforeStart.has(message.id))) {
      void interruptForInterjection(conversation)
    }
    void broadcast()
    if (acceptedFollowUp) await conversationPersistence.save(conversation).catch(console.error)
    if (importedHistorySeed || branchSeed || sideTaskParent || historyReseeded || referenceSeed) {
      await store.save().catch((error) => console.error('Could not save active turn metadata:', error))
    }
  } catch (error) {
    startingTurns.delete(conversationId)
    if (scheduledRunId && (scheduledCancellations.has(scheduledRunId)
      || store.getCurrent().scheduledRuns.some((run) => run.id === scheduledRunId && run.status === 'interrupted'))) {
      interruptedTurns.add(conversationId)
    }
    if (pendingUserMessageId) {
      if (queuedMessage && isReturnedGuidanceFollowUp(queuedMessage) && queuedMessage.status === 'interrupted') {
        queuedMessage.status = 'failed'
      }
      await failTurn(conversationId, describeTurnError(error), { assistantMessageId: assistantMessage?.id })
      await finishCollaborationTask(queuedMessage?.collaborationTaskId, 'failed', undefined, describeTurnError(error))
    } else if (conversation.delegatedWorkspace && queuedMessage?.status === 'queued') {
      queuedMessage.status = 'failed'
      await conversationPersistence.save(conversation)
      await finishCollaborationTask(queuedMessage.collaborationTaskId, 'failed', undefined, describeTurnError(error))
    }
    if (current) await stopProcessInstance(current)
    if (conversation.messages.some(isQueuedInterjection)) {
      setImmediate(() => void drainQueuedMessages(conversationId).catch(() => undefined))
    }
    throw error
  } finally {
    if (scheduledRunId && finishAdmission) {
      scheduledAdmissions.delete(scheduledRunId)
      finishAdmission()
    }
    startingTurns.delete(conversationId)
    startingTurnBaselines.delete(conversationId)
    if (!baselineTransferred) {
      await disposeWorkspaceTree(changeBaseline).catch(() => undefined)
      setRunning()
      void broadcast()
    }
  }
}

async function compactConversation(id: string): Promise<void> {
  const revision = authRevision
  const { session } = await requireRuntimeAuth(revision)
  await conversationPersistence.hydrate()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === id && visibleConversation(item))
  if (!conversation) throw new Error('Conversation not found.')
  assertCollaborationWorkspaceAvailable(conversation)
  if (isConversationBusy(id)) throw new Error('请先停止运行中的任务，再手动压缩上下文。')
  if (conversation.source === 'codex' && !conversation.runtimeId) throw new Error('Codex 导入会话需要先接续一次，才能手动压缩。')
  if (conversation.resumeUnavailable) throw new Error('这个历史会话只读，无法手动压缩。')
  if (conversation.messages.length === 0) throw new Error('空会话没有可压缩的上下文。')
  const workspace = workspaceForConversation(conversation)
  const sessionId = conversation.runtimeId || conversation.id
  const saved = await runCli(executable, [...moiCliArgs(session), 'session', 'save-continuation', sessionId], workspace.path, 120_000)
    .catch((error) => { throw new Error(`保存 Astra 会话 ${sessionId} 的续接点失败。${cliError(error).message}`, { cause: error }) })
  parseSavedContinuation(saved.stdout, sessionId)
  await requireRuntimeAuth(revision)
  const now = new Date().toISOString()
  const existing = conversation.context
  conversation.context = {
    contextWindow: existing?.contextWindow || 0,
    effectiveInputLimit: existing?.effectiveInputLimit || 0,
    includedFiles: [],
    compressionTriggered: true,
    lastCompactedAt: now,
    updatedAt: now,
  }
  conversation.messages.push({
    id: crypto.randomUUID(),
    role: 'system',
    text: '上下文已手动压缩。较早细节保留在压缩续接中，后续请求将使用压缩后的当前上下文。',
    createdAt: now,
    status: 'completed',
    tools: [],
  })
  conversation.updatedAt = now
  await conversationPersistence.save(conversation)
  await store.save()
  await broadcast()
}

async function drainQueuedMessages(conversationId: string): Promise<void> {
  if (pausingForQuit || isConversationBusy(conversationId) || queuedTurnDrains.has(conversationId)) return
  queuedTurnDrains.add(conversationId)
  try {
    while (!pausingForQuit && !isConversationBusy(conversationId)) {
      const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId)
      if (!conversation) return
      const recalled = recalledQueueMessages(conversation)
      const queued = conversation.messages.find((message) => isQueuedInterjection(message) && !recalled.has(message.id))
        || conversation.messages.find((message) => message.role === 'user' && message.status === 'queued' && !recalled.has(message.id))
      if (!queued) return
      await startTurn(conversation, '', [], queued.id)
    }
  } catch (error) {
    await store.save()
    await broadcast()
    throw error
  } finally {
    queuedTurnDrains.delete(conversationId)
  }
}

function isQueuedInterjection(message: ChatMessage): boolean {
  return message.role === 'user' && message.status === 'queued' && message.interjection === true
}

async function interruptForInterjection(conversation: Conversation): Promise<void> {
  const active = activeTurns.get(conversation.id)
  if (!active || pausingForQuit || interruptedTurns.has(conversation.id)
    || interjectionInterrupts.has(active) || !conversation.messages.some(isQueuedInterjection)) return
  interjectionInterrupts.add(active)
  try {
    await interruptConversation(conversation.id)
  } catch (error) {
    if (activeTurns.get(conversation.id) !== active) return
    interjectionInterrupts.delete(active)
    for (const message of conversation.messages.filter(isQueuedInterjection)) message.interruptionDeferred = true
    conversation.messages.push({
      id: crypto.randomUUID(),
      role: 'system',
      text: `未能停止当前执行，插话已保留。
${errorText(error)}`,
      createdAt: new Date().toISOString(),
      status: 'failed',
      tools: [],
    })
    await conversationPersistence.save(conversation).catch(console.error)
    await broadcast().catch(console.error)
  }
}

async function deliverLiveGuidance(conversation: Conversation, message: ChatMessage, active: ActiveTurn): Promise<void> {
  if (message.guidance?.status !== 'submitting') return
  const isCurrent = () => !pausingForQuit && !active.terminalOutcome && activeTurns.get(conversation.id) === active
    && !interruptedTurns.has(conversation.id) && !recoveryOperations.has(active)
  if (!isCurrent()) {
    updateGuidance(message, 'returned')
  } else {
    const index = conversation.messages.indexOf(message)
    if (index < 0) return
    const earlier = conversation.messages.slice(0, index).filter((entry) => guidanceOwners.get(entry) === active)
    attemptedGuidance.add(message)
    await submitGuidance(active, message, earlier, isCurrent)
  }
  const queuedFollowUp = active.terminalOutcome
    ? releaseSettledGuidance(conversation, active.turnId, active.terminalOutcome, (entry) => guidanceOwners.get(entry) === active)
    : false
  await conversationPersistence.save(conversation).catch(console.error)
  await broadcast().catch(console.error)
  if (queuedFollowUp) await drainQueuedMessages(conversation.id).catch(console.error)
}

async function sendMessage(
  text: string,
  files: FileAttachmentInput[] = [],
  target = selectedConversationTarget(),
  mode: SendMessageMode = 'steer',
  revision = authRevision,
  referenceIds: string[] = [],
  draftAttempt?: string,
): Promise<SendMessageResult> {
  let recorded = false
  let draftTarget: ConversationTarget | undefined
  try {
    const observed = await requireRuntimeAuth(revision)
    if (draftAttempt !== undefined && (typeof draftAttempt !== 'string' || !/^[\da-f-]{36}$/i.test(draftAttempt))) throw new Error('草稿数据无效。')
    const key = conversationTargetKey(target)
    const owner = draftAttempt ? composerDraftOwner(revision) : undefined
    const consumeDraft = () => {
      if (owner && draftAttempt) {
        try { composerDrafts().consume(owner, key, draftAttempt) } catch (error) { console.error('Could not clear recorded draft:', errorText(error)) }
      }
    }
    if (owner && draftAttempt) composerDrafts().begin(owner, key, draftAttempt)
    const prompt = text.trim()
    await conversationPersistence.hydrate()
    let conversation = resolveConversationTarget(target)
    if (conversation) {
      assertCollaborationWorkspaceAvailable(conversation)
    }
    const initialReferences = resolveConversationReferences(referenceIds, conversation?.id)
    if (!prompt && files.length === 0 && initialReferences.length === 0) throw new Error('请输入消息或添加附件、对话引用。')
    if (conversation?.snapshotReadError) throw new Error(conversation.snapshotReadError)
    if (conversation?.source === 'codex' && conversation.resumeUnavailable) {
      throw new Error('此 Codex 会话仅可查看。可重新导入该工作区后续聊。')
    }
    if (!conversation || conversation.resumeUnavailable) {
      conversation = await createConversation(target, revision)
      if (!target.conversationId) draftTarget = { workspaceId: conversation.workspaceId, conversationId: conversation.id }
    }
    const attachments = await saveFileAttachments(files)
    await requireRuntimeAuth(revision)
    // Attachment I/O can overlap a conversation deletion or workspace switch.
    resolveConversationTarget({ workspaceId: conversation.workspaceId, conversationId: conversation.id })
    assertCollaborationWorkspaceAvailable(conversation)
    const references = resolveConversationReferences(referenceIds, conversation.id)
    const legacy = conversation.referencesSeeded ? [] : conversation.references || []
    if (new Set([...legacy, ...references].map((reference) => reference.conversationId)).size > MAX_CONVERSATION_REFERENCES) {
      throw new Error(`本轮最多引用 ${MAX_CONVERSATION_REFERENCES} 个会话，请减少选择后重试。`)
    }
    const previousTitle = conversation.title
    const previousArchivedAt = conversation.archivedAt
    const previousUpdatedAt = conversation.updatedAt
    if (conversation.archivedAt) delete conversation.archivedAt
    const now = new Date().toISOString()
    const intent = interjectionIntent(prompt, mode)
    const busy = isConversationBusy(conversation.id)
    if (busy && intent === 'stop' && !attachments.length && !references.length) {
      await interruptConversation(conversation.id)
      consumeDraft()
      return { ok: true, receipt: { action: 'stop' } }
    }
    const interjection = busy && (intent === 'redirect' || intent === 'replace')
    const active = activeTurns.get(conversation.id)
    const textOnlyFollowUp = intent === 'guide' && !attachments.length && !references.length
    const live = active && !active.scheduledRunId && textOnlyFollowUp && active.process.supportsActiveRunGuidance
      && !active.terminalOutcome && !interruptedTurns.has(conversation.id) && !recoveryOperations.has(active) ? active : undefined
    const message: ChatMessage = {
      id: draftAttempt ?? crypto.randomUUID(),
      role: 'user',
      text: prompt,
      createdAt: now,
      ...(live ? { guidance: { turnId: live.turnId, status: 'submitting' } } : { status: 'queued' }),
      tools: [],
      moiGeneration: observed.session?.generation,
      ...(!live && active && textOnlyFollowUp ? { queuedFollowUpToTurnId: active.turnId } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(references.length ? { conversationReferences: references } : {}),
      ...(interjection ? { interjection, replaceActiveTask: intent === 'replace' } : {}),
    }
    if (live) guidanceOwners.set(message, live)
    const assistantIndex = live ? conversation.messages.lastIndexOf(streamingMessage(conversation)) : -1
    if (assistantIndex >= 0) conversation.messages.splice(assistantIndex, 0, message)
    else conversation.messages.push(message)
    const titleSource = prompt || (references.length ? `接续 ${references[0].title}` : `文件附件 × ${attachments.length}`)
    if (!conversation.titleOverride && conversation.title === 'New conversation') {
      const fallbackTitle = fallbackConversationTitle(titleSource)
      conversation.title = fallbackTitle
      if (prompt) pendingConversationTitles.set(conversation.id, { messageId: message.id, text: prompt, fallbackTitle })
    }
    conversation.updatedAt = now
    try {
      await conversationPersistence.save(conversation)
    } catch (error) {
      // No CLI request has been made; let the originating composer keep this input.
      conversation.messages = conversation.messages.filter((entry) => entry.id !== message.id)
      const candidate = pendingConversationTitles.get(conversation.id)
      if (candidate?.messageId === message.id) pendingConversationTitles.delete(conversation.id)
      if (conversation.updatedAt === now) {
        if (!conversation.titleOverride) conversation.title = previousTitle
        if (previousArchivedAt) conversation.archivedAt = previousArchivedAt
        conversation.updatedAt = previousUpdatedAt
      }
      throw error
    }
    recorded = true
    consumeDraft()
    if (live) {
      live.guidanceDelivery = (live.guidanceDelivery ?? Promise.resolve())
        .then(() => deliverLiveGuidance(conversation, message, live))
      await broadcast()
      return { ok: true, receipt: { action: 'guidance', messageId: message.id } }
    }
    if (interjection) void interruptForInterjection(conversation)
    await store.save()
    await broadcast()
    await drainQueuedMessages(conversation.id)
    return busy
      ? { ok: true, receipt: { action: interjection ? 'switch' : 'queued', messageId: message.id } }
      : { ok: true }
  } catch (error) {
    const failure = isActiveRunError(error) ? describeTurnError(error) : errorText(error)
    return { ok: false, error: failure, recorded, ...(!recorded && draftTarget ? { draftTarget } : {}) }
  }
}

async function updateConversationModel(target: ConversationTarget, patch: Partial<ConversationModelSelection>): Promise<void> {
  await store.load()
  const conversation = resolveConversationTarget(target)
  if (!conversation) throw new Error('请先新建会话。')
  if (isConversationBusy(conversation.id)) throw new Error('任务运行中，结束后可以更换模型。')
  const current = conversationModel(conversation, store.getCurrent().settings, models)
  const model = patch.model ?? current.model
  const available = models.find((entry) => entry.name === model)
  if (!available) throw new Error('所选模型当前不可用。')
  const reasoningEffort = patch.reasoningEffort ?? (model === current.model ? current.reasoningEffort : undefined)
  if (reasoningEffort && !available.reasoningEfforts.includes(reasoningEffort)) throw new Error('模型不支持这个推理强度。')
  conversation.modelSelection = { model, reasoningEffort }
  conversation.model = model
  if (model !== current.model) applyModelContextChange(conversation, available)
  await store.save()
  await broadcast()
}

async function updateQueuedMessage(conversationId: string, messageId: string, text: string): Promise<void> {
  const prompt = text.trim()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  const message = conversation?.messages.find((item) => item.id === messageId && item.role === 'user' && item.status === 'queued')
  if (!conversation || !message) throw new Error('Queued message not found.')
  if (!prompt && !(message.attachments?.length) && !(message.conversationReferences?.length)) throw new Error(message.interjection === true ? '插话内容不能为空。' : '排队消息内容不能为空。')
  const candidate = pendingConversationTitles.get(conversation.id)
  if (candidate?.messageId === message.id) {
    const referencedTitle = message.conversationReferences?.[0]?.title
    const titleSource = prompt || (referencedTitle ? `接续 ${referencedTitle}` : `文件附件 × ${message.attachments?.length || 0}`)
    const fallbackTitle = fallbackConversationTitle(titleSource)
    if (conversation.title === candidate.fallbackTitle) conversation.title = fallbackTitle
    candidate.text = titleSource
    candidate.fallbackTitle = fallbackTitle
  }
  message.text = prompt
  conversation.updatedAt = new Date().toISOString()
  await conversationPersistence.save(conversation)
  await store.save()
  await broadcast()
}

async function recallQueuedMessage(revision: number, conversationId: string, messageId: string): Promise<ComposerDraft> {
  const owner = composerDraftOwner(revision)
  await conversationPersistence.hydrate()
  const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId && visibleConversation(item))
  const message = conversation?.messages.find((entry) => entry.id === messageId && entry.role === 'user')
  if (!conversation || !message || message.status !== 'queued' || message.collaborationTaskId) {
    throw new Error(ui("这条消息已不可撤回。"))
  }
  const target = conversationTargetKey({ workspaceId: conversation.workspaceId, conversationId })
  const files = await Promise.all((message.attachments ?? []).map(async (file) => {
    if (!isAttachmentPath(file.path)) throw new Error(ui("排队消息的附件已不可用。"))
    const resolved = await resolveDocumentFile(attachmentRoot(), file.path)
    const contents = await readFile(resolved)
    return { name: file.name, mimeType: file.mimeType, size: contents.length,
      dataUrl: 'data:' + file.mimeType + ';base64,' + contents.toString('base64') }
  }))
  composerDraftOwner(revision)
  if (!store.getCurrent().conversations.includes(conversation) || !conversation.messages.includes(message)
    || message.status !== 'queued' || recalledQueueMessages(conversation).has(messageId)) {
    throw new Error(ui("这条消息已不可撤回。"))
  }
  const saved = composerDrafts().list(owner).find((row) => row.target === target)
  if (saved?.attempt || saved?.unavailableFiles.length) throw new Error(ui("请先处理输入框中的草稿，再撤回排队消息。"))
  const references = [...new Map([...(saved?.draft.references ?? []), ...(message.conversationReferences ?? [])]
    .map(({ conversationId, title, workspaceName }) => [conversationId, { conversationId, title, workspaceName }])).values()]
  const previewReferences = saved?.draft.previewReferences ?? []
  const draft = {
    text: [saved?.draft.text, message.text].filter(Boolean).join('\n\n'),
    files: [...(saved?.draft.files ?? []), ...files],
    references,
    previewReferences,
  }
  const attachmentCount = draft.files.length + previewReferences.filter((reference) => reference.kind === 'image').length
  if (attachmentCount > MAX_FILE_ATTACHMENTS || draft.references.length > MAX_CONVERSATION_REFERENCES) {
    throw new Error(ui("撤回会超过草稿的附件或引用数量限制，请先处理现有草稿。"))
  }
  // The draft and queue exclusion are durable before changing the history.
  // If the snapshot write fails, the marker still prevents the queue from dispatching after restart.
  composerDrafts().recall(owner, target, messageId, draft)
  try {
    await removeQueuedMessage(conversation, message)
    composerDrafts().finishRecall(owner, target, messageId)
  } catch (error) {
    console.error('Could not compact recalled queue history:', error)
    void broadcast()
  }
  return draft
}

async function cancelQueuedMessage(conversationId: string, messageId: string): Promise<void> {
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  const message = conversation?.messages.find((item) => item.id === messageId && item.role === 'user')
  if (!conversation || !message) return
  if (message.status !== 'queued') throw new Error('消息已开始发送，可停止正在运行的任务。')
  await removeQueuedMessage(conversation, message)
}

async function removeQueuedMessage(conversation: Conversation, message: ChatMessage): Promise<void> {
  const data = store.getCurrent()
  const messageId = message.id
  const candidate = pendingConversationTitles.get(conversation.id)
  if (candidate?.messageId === messageId) {
    pendingConversationTitles.delete(conversation.id)
    if (conversation.title === candidate.fallbackTitle) conversation.title = 'New conversation'
  }
  conversation.messages = conversation.messages.filter((item) => item.id !== messageId)
  const referenced = new Set(data.conversations.flatMap((item) => (
    item.messages.flatMap((entry) => entry.attachments?.map((attachment) => attachment.path) || [])
  )))
  for (const attachment of message.attachments || []) {
    if (referenced.has(attachment.path) || !isAttachmentPath(attachment.path)) continue
    await unlink(attachment.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
  }
  await conversationPersistence.save(conversation)
  await store.save()
  await finishCollaborationTask(message.collaborationTaskId, 'interrupted', undefined, '排队中的协作任务已取消。')
  await broadcast()
}

function normalizeMetadataPatch(input: ConversationMetadataPatch): ConversationMetadataPatch {
  const patch: ConversationMetadataPatch = {}
  if (input.title !== undefined) {
    const title = input.title.trim()
    if (!title) throw new Error('会话名称不能为空。')
    if (title.length > 120) throw new Error('会话名称不能超过 120 个字符。')
    patch.title = title
  }
  for (const key of ['pinnedGlobal', 'pinnedWorkspace', 'unread'] as const) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') throw new Error('会话状态无效。')
      patch[key] = input[key]
    }
  }
  if (input.groupName !== undefined) {
    const groupName = input.groupName?.trim() || ''
    if (groupName.length > 40) throw new Error('分组名称不能超过 40 个字符。')
    patch.groupName = groupName || null
  }
  if (input.archivedAt !== undefined) {
    if (input.archivedAt === null) patch.archivedAt = null
    else {
      const date = new Date(input.archivedAt)
      if (Number.isNaN(date.getTime())) throw new Error('归档时间无效。')
      patch.archivedAt = date.toISOString()
    }
  }
  return patch
}

async function updateConversationMetadata(ids: string[], input: ConversationMetadataPatch): Promise<void> {
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) throw new Error('请选择至少一个会话。')
  const patch = normalizeMetadataPatch(input)
  if (patch.archivedAt) await conversationPersistence.hydrate()
  const data = await store.load()
  const targets = uniqueIds.map((id) => data.conversations.find((conversation) => conversation.id === id))
  if (targets.some((conversation) => !conversation)) throw new Error('部分会话不存在。')
  if (patch.archivedAt && targets.some((conversation) => conversation && (isConversationBusy(conversation.id)))) {
    throw new Error('请先停止运行中的任务，再归档会话。')
  }
  const interruptedTaskIds: string[] = []
  for (const conversation of targets) {
    if (!conversation) continue
    if (patch.archivedAt) {
      for (const message of conversation.messages) {
        if (message.status !== 'queued' || !message.collaborationTaskId) continue
        message.status = 'interrupted'
        interruptedTaskIds.push(message.collaborationTaskId)
      }
    }
    if (patch.title !== undefined) {
      conversation.title = patch.title
      conversation.titleOverride = patch.title
    }
    if (patch.pinnedGlobal !== undefined) conversation.pinnedGlobal = patch.pinnedGlobal
    if (patch.pinnedWorkspace !== undefined) conversation.pinnedWorkspace = patch.pinnedWorkspace
    if (patch.unread !== undefined) conversation.unread = patch.unread
    if (patch.groupName !== undefined) {
      if (patch.groupName) conversation.groupName = patch.groupName
      else delete conversation.groupName
    }
    if (patch.archivedAt !== undefined) {
      if (patch.archivedAt) conversation.archivedAt = patch.archivedAt
      else delete conversation.archivedAt
    }
  }
  if (patch.archivedAt) {
    for (const conversation of targets) {
      if (conversation && !conversation.snapshotReadError) await conversationPersistence.save(conversation)
    }
  }
  for (const taskId of interruptedTaskIds) {
    await finishCollaborationTask(taskId, 'interrupted', undefined, '目标对话已归档。')
  }
  const active = data.conversations.find((conversation) => conversation.id === data.settings.activeConversationId)
  if (!active || active.archivedAt) {
    data.settings.activeConversationId = data.conversations.find((conversation) => (
      conversation.workspaceId === data.settings.activeWorkspaceId && !conversation.archivedAt
    ))?.id || null
  }
  await store.save()
  if (patch.archivedAt === null || patch.title !== undefined) {
    for (const conversation of targets) {
      if (conversation) indexConversationForSearch(conversation)
    }
  }
  await broadcast()
}

function removeSubagentsForParents(parentIds: ReadonlySet<string>): string[] {
  const data = store.getCurrent()
  const removed = data.subagents.filter((item) => item.parentId && parentIds.has(item.parentId))
  if (removed.length === 0) return []
  data.subagents = data.subagents.filter((item) => !removed.includes(item))
  const files: string[] = []
  for (const subagent of removed) {
    conversationPersistence.forget(subagent.id)
    if (!subagent.sourcePath || !isAstraConversationPath(subagent.sourcePath)) continue
    files.push(subagent.sourcePath)
  }
  return files
}

async function deleteConversations(ids: string[]): Promise<void> {
  const uniqueIds = [...new Set(ids)]
  if (uniqueIds.length === 0) throw new Error('请选择至少一个会话。')
  if (uniqueIds.some((id) => isConversationBusy(id))) {
    throw new Error('请先停止运行中的任务，再永久删除会话。')
  }
  await conversationPersistence.hydrate()
  const data = await store.load()
  const idSet = new Set(uniqueIds)
  const targets = data.conversations.filter((conversation) => idSet.has(conversation.id))
  if (targets.length === 0) return
  const subagentPaths = removeSubagentsForParents(idSet)
  data.deletedConversationIds = [...new Set([...data.deletedConversationIds, ...targets.map((conversation) => conversation.id)])]
  data.conversations = data.conversations.filter((conversation) => !idSet.has(conversation.id))
  data.collaborationTasks = data.collaborationTasks.filter((task) => !idSet.has(task.originConversationId) && !idSet.has(task.targetConversationId))
  for (const conversation of targets) {
    conversationBrowsers?.remove({ workspaceId: conversation.workspaceId, conversationId: conversation.id })
  }
  for (const id of uniqueIds) {
    pendingConversationTitles.delete(id)
    const titleProcess = conversationTitleProcesses.get(id)
    if (titleProcess) await stopProcessInstance(titleProcess)
    workspaceMemories().deleteConversation(id)
    conversationPersistence.forget(id)
    clearApprovals(id)
    notificationCenter.markConversationRead(id)
  }
  if (idSet.has(data.settings.activeConversationId || '')) {
    data.settings.activeConversationId = data.conversations.find((conversation) => (
      conversation.workspaceId === data.settings.activeWorkspaceId && !conversation.archivedAt
    ))?.id || null
  }
  // Commit tombstones before cleanup: an unreadable file must not resurrect a deleted chat on restart.
  await store.save()
  await broadcast()
  const cleanupError = (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') console.warn('会话记录已删除，部分本地缓存未能清理：', error)
  }
  const snapshotPaths = new Set([...subagentPaths, ...targets.flatMap((conversation) => [conversation.sourcePath, conversation.astraSnapshotPath].filter((value): value is string => Boolean(value)))])
  for (const snapshotPath of snapshotPaths) {
    if (!isAstraConversationPath(snapshotPath) && !isCodexImportConversationPath(snapshotPath)) continue
    await unlink(snapshotPath).catch(cleanupError)
  }
  await Promise.all(targets.flatMap((conversation) => conversation.checkpoints || []).map((checkpoint) => removeTaskCheckpointData(checkpoint).catch(cleanupError)))
  const referencedAttachments = new Set(data.conversations.flatMap((conversation) => (
    conversation.messages.flatMap((message) => message.attachments?.map((attachment) => attachment.path) || [])
  )))
  const attachmentPaths = new Set(targets.flatMap((conversation) => (
    conversation.messages.flatMap((message) => message.attachments?.map((attachment) => attachment.path) || [])
  )))
  for (const attachmentPath of attachmentPaths) {
    if (referencedAttachments.has(attachmentPath) || !isAttachmentPath(attachmentPath)) continue
    await unlink(attachmentPath).catch(cleanupError)
  }
}

async function startSideTask(id: string): Promise<Conversation> {
  const revision = authRevision
  const observed = await requireRuntimeAuth(revision)
  await conversationPersistence.hydrate()
  const data = await store.load()
  const parent = data.conversations.find((conversation) => conversation.id === id && visibleConversation(conversation))
  if (!parent) throw new Error('Conversation not found.')
  assertCollaborationWorkspaceAvailable(parent)
  const workspace = workspaceForConversation(parent)
  const selection = conversationModel(parent, data.settings, models)
  const threadId = await startNativeThreadId(workspace, observed.session, revision, resolveTurnExecutionContext(data.settings, undefined, selection))
  const now = new Date().toISOString()
  const title = `侧边任务 · ${parent.title.length > 36 ? `${parent.title.slice(0, 36)}…` : parent.title}`
  const conversation: Conversation = {
    id: threadId,
    workspaceId: parent.workspaceId,
    title,
    model: selection.model,
    modelSelection: selection,
    messages: [],
    createdAt: now,
    updatedAt: now,
    source: 'astra',
    resumeUnavailable: false,
    sideTask: true,
    moiOwner: moiOwner(observed.session),
    parentId: parent.id,
    sideTaskContext: buildSideTaskContinuation(parent, '').context,
    contextSeeded: false,
  }
  data.conversations.unshift(conversation)
  data.settings.activeWorkspaceId = parent.workspaceId
  data.settings.activeConversationId = threadId
  await store.save()
  await broadcast()
  return conversation
}

async function createMessageBranch(
  conversationId: string,
  messageId: string,
  action: BranchAction,
  promptOverride?: string,
  messageSnapshot?: ChatMessage,
): Promise<{ conversation: Conversation; prompt?: string; attachments: FileAttachment[] }> {
  const revision = authRevision
  const observed = await requireRuntimeAuth(revision)
  await conversationPersistence.hydrate()
  const data = await store.load()
  const parent = data.conversations.find((conversation) => conversation.id === conversationId && visibleConversation(conversation))
  if (!parent) throw new Error('Conversation not found.')
  assertCollaborationWorkspaceAvailable(parent)
  const plan = action === 'branch'
    ? planConversationBranch(parent, messageId, action)
    : action === 'checkpoint'
      ? planConversationCheckpoint(parent, messageId)
      : planConversationBranch(parent, messageId, action, promptOverride)
  if (messageSnapshot) {
    const index = plan.messages.findIndex((message) => message.id === messageId)
    if (index >= 0) plan.messages[index] = structuredClone(messageSnapshot)
  }
  const workspace = workspaceForConversation(parent)
  const selection = conversationModel(parent, data.settings, models)
  const id = await startNativeThreadId(workspace, observed.session, revision, resolveTurnExecutionContext(data.settings, undefined, selection))
  const now = new Date().toISOString()
  const conversation: Conversation = {
    id,
    workspaceId: parent.workspaceId,
    title: branchTitle(parent.title, plan),
    model: selection.model,
    modelSelection: selection,
    messages: plan.messages,
    createdAt: now,
    updatedAt: now,
    source: 'astra',
    resumeUnavailable: false,
    sideTask: true,
    moiOwner: moiOwner(observed.session),
    parentId: parent.id,
    contextSeeded: false,
    branchSeed: action === 'regenerate' || plan.messages.length > 0,
    branchPointId: messageId,
  }
  data.conversations.unshift(conversation)
  data.settings.activeWorkspaceId = parent.workspaceId
  data.settings.activeConversationId = id
  await conversationPersistence.save(conversation)
  await store.save()
  await broadcast()
  return { conversation, prompt: plan.prompt, attachments: plan.attachments || [] }
}

async function branchFromMessage(conversationId: string, messageId: string): Promise<Conversation> {
  const { conversation } = await createMessageBranch(conversationId, messageId, 'branch')
  return conversation
}

async function createManualTaskCheckpoint(conversationId: string, label?: string): Promise<TaskCheckpoint> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  if (!conversation) throw new Error('当前对话不存在。')
  if (isConversationBusy(conversationId)) throw new Error('请先停止当前任务，再保存检查点。')
  const message = [...conversation.messages].reverse().find((item) => item.role === 'assistant' || item.role === 'user')
  if (!message) throw new Error('空会话没有可保存的检查点。')
  const checkpoint = await createTaskCheckpoint(conversation, {
    messageId: message.id,
    kind: 'manual',
    label: label?.trim().slice(0, 80) || `手动检查点 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    status: 'completed',
    runtimeId: conversation.runtimeId,
  })
  await persistCheckpointState(conversation)
  return checkpoint
}

async function performTaskCheckpointRepair(conversationId: string) {
  const revision = authRevision
  await requireRuntimeAuth(revision)
  await conversationPersistence.hydrate()
  const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId && visibleConversation(item))
  if (revision !== authRevision || authChange || !conversation) throw new Error('当前对话不存在。')
  if (isConversationBusy(conversationId)) throw new Error('请先停止当前任务，再修复检查点。')
  if (conversation.snapshotReadError) throw new Error(conversation.snapshotReadError)
  const queuedBeforeRepair = new Set(conversation.messages.filter((message) => message.status === 'queued').map((message) => message.id))
  const originalMessages = [...conversation.messages]
  repairingCheckpoints.add(conversationId)
  try {
    const repaired = structuredClone(conversation)
    const result = await repairTaskCheckpointAnchors(repaired, repaired.runtimeId || repaired.id)
    const reasonsChanged = JSON.stringify(conversation.checkpoints) !== JSON.stringify(repaired.checkpoints)
    if (!result.repairedCount && !reasonsChanged) return result
    if (revision !== authRevision || !visibleConversation(conversation)
      || !store.getCurrent().conversations.includes(conversation)) throw new Error('当前对话不存在。')
    if (conversation.messages.length !== originalMessages.length
      || conversation.messages.some((message, index) => message !== originalMessages[index])) {
      throw new Error('对话内容已变更，请刷新后重试。')
    }
    conversation.messages = repaired.messages
    conversation.checkpoints = repaired.checkpoints
    await persistCheckpointState(conversation)
    return result
  } finally {
    repairingCheckpoints.delete(conversationId)
    if (conversation.messages.some((message) => message.status === 'queued' && !queuedBeforeRepair.has(message.id))) {
      void drainQueuedMessages(conversationId).catch(console.error)
    }
  }
}

const taskCheckpointRepairs = new Map<string, ReturnType<typeof performTaskCheckpointRepair>>()

function repairTaskCheckpoints(conversationId: string): ReturnType<typeof performTaskCheckpointRepair> {
  const pending = taskCheckpointRepairs.get(conversationId)
  if (pending) return pending
  const operation = performTaskCheckpointRepair(conversationId)
    .finally(() => { taskCheckpointRepairs.delete(conversationId) })
  taskCheckpointRepairs.set(conversationId, operation)
  return operation
}

async function branchFromTaskCheckpoint(conversationId: string, checkpointId: string): Promise<Conversation> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  const checkpoint = conversation?.checkpoints?.find((item) => item.id === checkpointId)
  if (!conversation || !checkpoint) throw new Error('没有找到这个检查点。')
  if (isConversationBusy(conversationId)) throw new Error('请先停止当前任务，再从检查点创建分支。')
  const history = await checkpointHistory(conversation, checkpoint)
  const messageSnapshot = await readTaskCheckpointMessage(checkpoint)
  const { conversation: branch } = await createMessageBranch(conversationId, checkpoint.messageId, 'branch', undefined, messageSnapshot || undefined)
  checkpoint.branchConversationId = branch.id
  checkpoint.updatedAt = new Date().toISOString()
  await persistCheckpointState(conversation)
  await startTurn(branch, checkpointContinuationPrompt(checkpoint, messageSnapshot?.text || history.at(-1)?.text || ''), [])
  return branch
}

async function resumeTaskCheckpoint(
  conversationId: string,
  checkpointId: string,
  options: { restoreFiles?: boolean } = {},
): Promise<Conversation> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  const checkpoint = conversation?.checkpoints?.find((item) => item.id === checkpointId)
  if (!conversation || !checkpoint) throw new Error('没有找到这个检查点。')
  if (isConversationBusy(conversationId)) throw new Error('请先停止当前任务，再从检查点继续。')
  if (options.restoreFiles) throw new Error('预览版只能从会话检查点继续，无法恢复工作区文件。')
  if (conversation.resumeUnavailable || conversation.snapshotReadError) throw new Error('此会话当前无法从检查点继续。')
  const message = conversation.messages.find((item) => item.id === checkpoint.messageId)
  if (!message) throw new Error('检查点对应的消息已不存在。')
  const snapshot = await readTaskCheckpointMessage(checkpoint)
  await startTurn(conversation, checkpointContinuationPrompt(checkpoint, snapshot?.text ?? message.text), [])
  checkpoint.resumedAt = new Date().toISOString()
  checkpoint.updatedAt = checkpoint.resumedAt
  await persistCheckpointState(conversation)
  return conversation
}

async function resendMessage(conversationId: string, messageId: string, text: string): Promise<void> {
  await conversationPersistence.hydrate()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  if (!conversation) throw new Error('Conversation not found.')
  if (isConversationBusy(conversationId)) {
    throw new Error('请先停止当前任务，再编辑并重发消息。')
  }
  const plan = planConversationBranch(conversation, messageId, 'resend', text)
  const { prompt, attachments } = applyConversationResend(conversation, plan)
  if (!prompt && attachments.length === 0) throw new Error('Resent message cannot be empty.')
  await conversationPersistence.save(conversation)
  await store.save()
  await broadcast()
  await startTurn(conversation, prompt || '', attachments, undefined, true)
}

async function regenerateMessage(conversationId: string, messageId: string): Promise<void> {
  const { conversation, prompt, attachments } = await createMessageBranch(conversationId, messageId, 'regenerate')
  if (!prompt && attachments.length === 0) throw new Error('Original message cannot be empty.')
  await startTurn(conversation, prompt || '', attachments)
}

async function exportConversation(conversationId: string, format: ConversationExportFormat): Promise<string | null> {
  if (format !== 'markdown' && format !== 'json') throw new Error('Unsupported export format.')
  await conversationPersistence.hydrate()
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === conversationId)
  if (!conversation) throw new Error('Conversation not found.')
  const content = format === 'markdown'
    ? conversationToMarkdown(conversation)
    : conversationToJson(conversation)
  const result = await dialog.showSaveDialog(window!, {
    title: format === 'markdown' ? '导出会话 Markdown' : '导出会话 JSON',
    buttonLabel: '导出',
    defaultPath: path.join(app.getPath('downloads'), conversationExportFileName(conversation, format)),
    filters: format === 'markdown'
      ? [{ name: 'Markdown', extensions: ['markdown', 'md'] }]
      : [{ name: 'JSON', extensions: ['json'] }],
  })
  if (result.canceled || !result.filePath) return null
  await mkdir(path.dirname(result.filePath), { recursive: true })
  await writeFile(result.filePath, content, 'utf8')
  return result.filePath
}

async function openExternalUrl(value: string): Promise<void> {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('链接格式不正确。')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('只支持 HTTP 和 HTTPS 链接。')
  await shell.openExternal(url.href)
}

async function getCapabilityCenter(): Promise<CapabilityCenterSnapshot> {
  const data = await store.load()
  const operationLogs = await capabilityEventStore().list()
  const visible = data.conversations.filter(visibleConversation)
  const visibleIds = new Set(visible.map((conversation) => conversation.id))
  const center = await readCapabilityCenter(executable, activeWorkspace().path,
    [...visible, ...data.subagents.filter((conversation) => Boolean(conversation.parentId && visibleIds.has(conversation.parentId)))], operationLogs, codexImportRoot())
  return { ...center, collaborationService: { ...collaborationServiceStatus } }
}

async function activateMainWindow(): Promise<void> {
  await mainWindowLifecycle.activate()
  if (!window) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

async function markAllNotificationsRead(): Promise<void> {
  await conversationPersistence.hydrate()
  const data = store.getCurrent()
  const visible = data.conversations.filter(visibleConversation)
  const currentApprovals = [...approvals.values()].map(({ approval }) => approval)
  if (markTaskInboxResultsRead(visible, data.workspaces, currentApprovals)) await store.save()
  notificationCenter.clear()
  await snapshot(true)
}

async function markDisplayedTaskRead(): Promise<void> {
  if (!displayedConversationId || !window?.isFocused() || !window.isVisible() || window.isMinimized()) return
  const conversation = activeConversation()
  if (conversation?.id !== displayedConversationId) return
  notificationCenter.markConversationRead(conversation.id, 'completed')
  const result = resolveTaskInboxResult(conversation)
  if (!conversation.unread || !result || result.status === 'interrupted') return
  conversation.unread = false
  await store.save()
  await broadcast()
}

async function revealNotification(target: NotificationTarget): Promise<void> {
  const data = await store.load()
  const conversation = data.conversations.find((item) => item.id === target.conversationId && visibleConversation(item))
  const task = data.scheduledTasks.find((item) => item.id === target.scheduledTaskId && item.moiOwner === moiOwner(auth.session))
  if (!conversation && !task) throw new Error('当前账号下没有这条通知对应的会话或定时任务。')
  if (conversation) {
    data.settings.activeWorkspaceId = conversation.workspaceId
    data.settings.activeConversationId = conversation.id
    conversation.unread = false
    await store.save()
  }
  await activateMainWindow()
  await broadcast()
  window?.webContents.send('astra:notificationNavigate', target)
}

async function toggleNotificationDoNotDisturb(): Promise<void> {
  const data = await store.load()
  data.settings.notificationDoNotDisturb = data.settings.notificationDoNotDisturb !== true
  notificationCenter.setPreferences(data.settings)
  await store.save()
  await broadcast()
}

async function saveWorkObservationFailure(existing: WorkRecord, cause: unknown): Promise<WorkRecord | null> {
  const data = await store.load()
  const current = data.works.find((item) => item.id === existing.id)
  if (!current || current.localAttemptId !== existing.localAttemptId) return current || null
  const work: WorkRecord = {
    ...current,
    status: 'unknown',
    recoveryRequired: true,
    error: `无法确认原 Work 状态：${sanitizeWorkDiagnostic(errorText(cause))}\n请先同步状态，不要直接重试。`,
    updatedAt: new Date().toISOString(),
  }
  data.works = data.works.map((item) => item.id === work.id ? work : item)
  await store.save()
  await broadcast()
  return work
}

async function settleWorkProcess(record: WorkRecord, outcome: WorkProcessOutcome): Promise<WorkRecord | null> {
  const tracked = workProcesses.get(record.id)
  if (tracked && tracked.attemptId !== record.localAttemptId) {
    return store.getCurrent().works.find((item) => item.id === record.id) || null
  }
  if (tracked) workProcesses.delete(record.id)
  const data = await store.load()
  const existing = data.works.find((item) => item.id === record.id)
  if (!existing) return null
  if (existing.localAttemptId !== record.localAttemptId || existing.activity !== 'working') return existing
  const diagnostic = sanitizeWorkDiagnostic(outcome.stderr)
  const work: WorkRecord = {
    ...existing,
    status: outcome.code === 0 ? existing.status : 'unknown',
    activity: 'idle',
    recoveryRequired: true,
    processNote: outcome.code === 0 ? undefined : `本地 Astra Work 进程已退出（${outcome.code ?? outcome.signal ?? 'unknown'}）。${diagnostic ? `\n${diagnostic}` : ''}`,
    error: undefined,
    updatedAt: new Date().toISOString(),
  }
  data.works = data.works.map((item) => item.id === record.id ? work : item)
  await store.save()
  await broadcast()
  if (record.moiOwner !== moiOwner(auth.session)) return work
  try {
    return await observeWork(work, authRevision)
  } catch (cause) {
    return await saveWorkObservationFailure(work, cause)
  }
}

async function observeWork(existing: WorkRecord, revision: number): Promise<WorkRecord> {
  const data = store.getCurrent()
  const workspace = data.workspaces.find((item) => item.id === existing.workspaceId)
  if (!workspace) throw new Error('工作区不存在。')
  const { session } = await requireRuntimeAuth(revision)
  const work = await showAstraWork(executable, workspace.path, existing.id, workspace.id, existing, session)
  await requireRuntimeAuth(revision)
  const current = data.works.find((item) => item.id === existing.id)
  if (!current) throw new Error('没有找到这个 Work。')
  if (current !== existing) return current
  data.works = data.works.map((item) => item.id === existing.id ? work : item)
  await store.save()
  await broadcast()
  return work
}

function trackWorkProcess(work: WorkRecord, process: ChildProcessWithoutNullStreams): void {
  if (process.exitCode !== null || process.signalCode !== null) return
  workProcesses.set(work.id, { process, attemptId: work.localAttemptId })
}

async function startWork(input: WorkStartInput, revision = authRevision): Promise<WorkRecord> {
  const data = await store.load()
  const workspace = input.workspaceId
    ? data.workspaces.find((item) => item.id === input.workspaceId)
    : activeWorkspace()
  if (!workspace) throw new Error('工作区不存在。')
  const workspaceEntry = await stat(workspace.path).catch(() => undefined)
  if (!workspaceEntry?.isDirectory()) throw new Error(`工作区目录不可访问：${workspace.path}`)
  const operationKey = `start:${workspace.id}`
  if (workOperations.has(operationKey)) throw new Error('这个工作区正在创建 Work。')
  workOperations.add(operationKey)
  try {
    const { session } = await requireRuntimeAuth(revision)
    const owner = moiOwner(session)
    const unresolved = data.works.find((item) => item.moiOwner === owner && item.workspaceId === workspace.id && isUnresolvedWorkStart(item))
    if (unresolved) throw new Error('上一次 Work 创建结果尚未确认，已阻止重复创建。请先核对原 Work 状态。')
    const launched = await launchAstraWorkStart(executable, workspace.path, input, workspace.id, session, {
      onClose: (record, outcome) => { void settleWorkProcess(record, outcome).catch((error) => console.error('Work settlement failed:', error)) },
    })
    launched.record.moiOwner = owner
    trackWorkProcess(launched.record, launched.process)
    data.works = [launched.record, ...data.works.filter((item) => item.id !== launched.record.id)]
    await store.save()
    if (launched.outcome) await settleWorkProcess(launched.record, launched.outcome)
    await broadcast()
    await requireRuntimeAuth(revision)
    return data.works.find((work) => work.id === launched.record.id) ?? launched.record
  } finally {
    workOperations.delete(operationKey)
  }
}

async function refreshWork(id: string): Promise<WorkRecord> {
  const revision = authRevision
  const data = await store.load()
  const existing = data.works.find((item) => item.id === id && item.moiOwner === moiOwner(auth.session))
  if (!existing) throw new Error('没有找到这个 Work。')
  const operationKey = `work:${id}`
  if (workOperations.has(operationKey)) throw new Error('这个 Work 正在更新。')
  workOperations.add(operationKey)
  try {
    const observed = existing.activity === 'working' && !workProcesses.has(id) ? markWorkInterrupted(existing) : existing
    return await observeWork(observed, revision)
  } finally {
    workOperations.delete(operationKey)
  }
}

async function continueWork(input: WorkContinueInput, revision = authRevision): Promise<WorkRecord> {
  const data = await store.load()
  const existing = data.works.find((item) => item.id === input.id && item.moiOwner === moiOwner(auth.session))
  if (!existing) throw new Error('没有找到这个 Work。')
  const workspace = data.workspaces.find((item) => item.id === existing.workspaceId)
  if (!workspace) throw new Error('工作区不存在。')
  if (existing.recoveryRequired || existing.status === 'unknown') throw new Error('原 Work 的结果尚未确认，请先同步状态，再决定是否继续。')
  if (existing.activity === 'working' || existing.status === 'preparing' || existing.status === 'running' || workProcesses.has(input.id)) {
    throw new Error('这个 Work 正在运行，请等待当前轮次结束并完成状态同步。')
  }
  const operationKey = `work:${input.id}`
  if (workOperations.has(operationKey)) throw new Error('这个 Work 正在更新。')
  workOperations.add(operationKey)
  try {
    const { session } = await requireRuntimeAuth(revision)
    const launched = await launchAstraWorkContinue(executable, workspace.path, existing, input.message, session, {
      onClose: (record, outcome) => { void settleWorkProcess(record, outcome).catch((error) => console.error('Work settlement failed:', error)) },
    })
    launched.record.moiOwner = moiOwner(session)
    trackWorkProcess(launched.record, launched.process)
    data.works = data.works.map((item) => item.id === input.id ? launched.record : item)
    await store.save()
    if (launched.outcome) await settleWorkProcess(launched.record, launched.outcome)
    await broadcast()
    await requireRuntimeAuth(revision)
    return data.works.find((work) => work.id === launched.record.id) ?? launched.record
  } finally {
    workOperations.delete(operationKey)
  }
}

function desktopCommands(): DesktopCommands {
  const browsers = () => {
    if (!conversationBrowsers) throw new Error('桌面窗口尚未就绪。')
    return conversationBrowsers
  }
  const browser = (target: ConversationTarget) => {
    resolveConversationTarget(target)
    return browsers().get(target)
  }
  const browserApi: DesktopCommands['browser'] = {
    open: (target, url) => {
      resolveConversationTarget(target)
      if (conversationTargetKey(target) !== conversationTargetKey(selectedConversationTarget())) {
        throw new Error('浏览器所在的会话已切换。')
      }
      return browsers().open(target, url)
    },
    close: (target) => browsers().close(target),
    navigate: (target, url) => browser(target).navigate(url),
    back: (target) => browser(target).back(),
    forward: (target) => browser(target).forward(),
    reload: (target) => browser(target).reload(),
    stop: (target) => browser(target).stop(),
    resize: (target, bounds) => browser(target).resize(bounds),
  }
  return {
    loadComposerDrafts: async (revision) => {
      const owner = composerDraftOwner(revision)
      await conversationPersistence.hydrate()
      composerDraftOwner(revision)
      const conversations = store.getCurrent().conversations.filter(visibleConversation)
      return composerDrafts().list(owner).flatMap((row) => {
        let target: ConversationTarget
        try { target = composerDraftTarget(row.target) } catch { return [] }
        if (row.attempt && conversations.some((conversation) => conversation.messages.some((item) => item.id === row.attempt))) {
          composerDrafts().consume(owner, row.target, row.attempt)
          return []
        }
        return [{ key: conversationTargetKey(target), draft: row.draft, unavailableFiles: row.unavailableFiles }]
      })
    },
    saveComposerDraft: async (revision, key, patch) => {
      const owner = composerDraftOwner(revision)
      composerDrafts().save(owner, conversationTargetKey(composerDraftTarget(key)), patch)
    },
    suggestNextMessage: async (revision, conversationId, messageId) => {
      const conversation = activeConversation()
      const available = () => Boolean(
        executable && !pausingForQuit && !authChange && revision === authRevision
        && displayedConversationId === conversationId && activeConversation() === conversation
        && store.getCurrent().settings.nextMessageSuggestions !== false
        && !isConversationBusy(conversationId) && !conversation?.archivedAt
        && !conversation?.delegatedWorkspace?.releasedAt && !conversation?.snapshotReadError,
      )
      if (!conversation || conversation.id !== conversationId || !available()
        || nextMessageCompletions.get(conversation) !== messageId) return null
      nextMessageCompletions.delete(conversation)
      const prompt = nextMessagePrompt(conversation.messages, messageId)
      const model = conversation.messages.find((item) => item.id === messageId)?.model || conversation.model
      if (!prompt || !models.some((item) => item.name === model && item.active !== false)) return null
      try {
        const observed = await requireRuntimeAuth(revision)
        if (!available()) return null
        const result = await requestNextMessageSuggestion(executable, observed.session, model, prompt)
        if (!result || !available()) return null
        await requireRuntimeAuth(revision)
        return available() ? result : null
      } catch {
        return null
      }
    },
    getSnapshot: () => snapshot(),
    refreshSnapshot: broadcast,
    requestDocumentsAccess,
    openFileAccessSettings: async () => {
      if (process.platform === 'darwin') await openFilesAndFoldersSettings((url) => shell.openExternal(url))
    },
    dismissFileAccessGuide,
    startVoiceInput: (locale) => {
      if (!voiceInputService) throw new Error('语音输入服务尚未就绪。')
      return voiceInputService.start(locale)
    },
    stopVoiceInput: () => {
      if (!voiceInputService) throw new Error('语音输入服务尚未就绪。')
      return voiceInputService.stop()
    },
    cancelVoiceInput: async () => {
      await voiceInputService?.cancel()
    },
    getVoiceInputState: async () => voiceInputService?.snapshot() || { status: 'idle', locale: 'zh-CN', elapsedMs: 0 },
    checkVoicePermissions: async () => {
      if (!voiceInputService) throw new Error('语音输入服务尚未就绪。')
      return voiceInputService.checkPermissions()
    },
    requestVoicePermissions: async () => {
      if (!voiceInputService) throw new Error('语音输入服务尚未就绪。')
      return voiceInputService.requestPermissions()
    },
    openVoicePrivacySettings: (section) => openVoicePrivacySettings(section, (url) => shell.openExternal(url)),
    checkForUpdates: () => requireUpdateService().check(),
    downloadUpdate: () => requireUpdateService().download(),
    installUpdate: async () => {
      if (hasActiveUpdateOperations()) throw new Error('请等待本机任务和收尾操作完成后再安装更新。')
      const service = requireUpdateService()
      const installation = service.installation()
      if (!installation) throw new Error('更新尚未下载完成。')
      service.markInstalling()
      const helperPath = path.join(process.resourcesPath, 'app.asar.unpacked', 'out', 'main', 'update-restart.mjs')
      const appPath = path.dirname(path.dirname(path.dirname(process.execPath)))
      try {
        await access(helperPath)
        const restart = spawn(process.execPath, [
          helperPath,
          appPath,
          String(process.pid),
          installation.version,
          installation.file,
          installation.sha512,
          installation.signing,
          path.join(app.getPath('userData'), 'update-install-error.log'),
          ...updateLaunchArgs(process.argv.slice(1), app.getPath('userData')),
        ], {
          detached: true,
          stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
          env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        })
        try {
          await new Promise<void>((resolve, reject) => {
            restart.once('message', (reply: string | { error: string; detail: string }) => {
              if (reply === 'prepared') resolve()
              else if (typeof reply === 'object') reject(new Error(reply.error, { cause: reply.detail }))
              else reject(new Error(`安装进程返回了未知状态：${String(reply)}`))
            })
            restart.once('error', reject)
            restart.once('exit', (code, signal) => reject(new Error(`安装进程在准备完成前退出（${code ?? signal}）。`)))
          })
          const recoveryTurns = new Map<string, ActiveTurn>()
          await pauseTasksForQuit(recoveryTurns)
          await queueTurnsForUpdateRecovery([...recoveryTurns.values()])
          if (hasActiveUpdateOperations()) throw new Error('请等待账号切换或授权完成后再安装更新。')
          restart.send('commit')
          restart.unref()
          app.quit()
        } catch (error) {
          if (restart.connected) restart.disconnect()
          throw error
        }
      } catch (error) {
        console.error('Astra Desktop 无法准备更新：', error)
        service.installationFailed(error)
        pausingForQuit = false
        await drainUpdateRecoveryTasks()
        throw error
      }
    },
    chooseWorkspace: async () => {
      const result = await dialog.showOpenDialog(window!, {
        title: 'Choose an Astra project',
        properties: ['openDirectory', 'createDirectory'],
      })
      const selected = result.canceled ? null : result.filePaths[0]
      if (!selected) return null
      return addWorkspace(selected)
    },
    addWorkspace,
    createWorkspace: (name) => createWorkspace(name),
    updateWorkspace: async (id, input) => {
      const data = await store.load()
      const index = data.workspaces.findIndex((item) => item.id === id)
      if (index < 0) throw new Error('工作区不存在。')
      const original = data.workspaces[index]
      const updated = applyWorkspaceMetadata(original, input)
      data.workspaces[index] = updated
      data.workspaces = orderWorkspaces(data.workspaces)
      await store.save()
      if (updated.name !== original.name) {
        try {
          workspaceMemories().renameWorkspace(id, updated.name)
        } catch {
          console.warn('Could not update the workspace name in local conversation search.')
        }
      }
      await broadcast()
      return updated
    },
    getWorkspaceInstructions: async (id) => {
      const data = await store.load()
      const workspace = data.workspaces.find((item) => item.id === id)
      if (!workspace) throw new Error('工作区不存在。')
      return readWorkspaceInstructions(workspace)
    },
    saveWorkspaceInstructions: async (id, input) => {
      const data = await store.load()
      const index = data.workspaces.findIndex((item) => item.id === id)
      if (index < 0) throw new Error('工作区不存在。')
      const saved = await saveWorkspaceInstructions(data.workspaces[index], input)
      data.workspaces[index] = { ...data.workspaces[index], instructionsEnabled: saved.enabled }
      await store.save()
      await broadcast()
      return saved
    },
    archiveWorkspace: async (id) => {
      const data = await store.load()
      if (!data.workspaces.some((item) => item.id === id)) throw new Error('工作区不存在。')
      const ids = activeWorkspaceConversationIds(data.conversations, id)
      if (ids.length === 0) throw new Error('这个工作区没有可归档的会话。')
      await updateConversationMetadata(ids, { archivedAt: new Date().toISOString() })
      return ids.length
    },
    getExternalCapabilities: async () => getExternalCapabilities(activeWorkspace().path),
    getCapabilityCenter,
    retryCollaborationService,
    configureWechatMcp: async (token) => {
      try {
        const result = await configureWechatMcp(executable, activeWorkspace().path, app.getPath('userData'), String(token || ''))
        await capabilityEventStore().append({
          source: 'MCP · wechatide',
          action: '添加配置',
          status: 'success',
          detail: '微信开发者工具 Token 已保存到本机钥匙串，配置在新建对话加载。',
        })
        return result
      } catch (error) {
        await capabilityEventStore().append({
          source: 'MCP · wechatide',
          action: '添加配置',
          status: 'failed',
          detail: errorText(error),
        })
        throw error
      }
    },
    saveMcpServer: async (input) => {
      const workspace = activeWorkspace().path
      try {
        await saveMcpServerConfig(workspace, input)
        await capabilityEventStore().append({
          source: `MCP · ${input.name}`,
          action: '添加或更新配置',
          status: 'success',
          detail: `${input.scope === 'project' ? '项目级' : '用户级'}配置已保存。连接配置在新建对话加载。`,
        })
        return getCapabilityCenter()
      } catch (error) {
        await capabilityEventStore().append({
          source: `MCP · ${input.name}`,
          action: '添加或更新配置',
          status: 'failed',
          detail: errorText(error),
        })
        throw error
      }
    },
    configureMcpCredential: async (input) => {
      try {
        await configureMcpCredentialConfig(activeWorkspace().path, input)
        await capabilityEventStore().append({
          source: `MCP · ${input.name}`,
          action: '配置访问密钥',
          status: 'success',
          detail: '凭据已保存到当前用户可读的 MCP 配置，列表仅显示配置状态。',
        })
        return getCapabilityCenter()
      } catch (error) {
        await capabilityEventStore().append({ source: `MCP · ${input.name}`, action: '配置访问密钥', status: 'failed', detail: errorText(error) })
        throw error
      }
    },
    startMcpOAuth: async (input) => {
      if (oauthFlows.has(input.name)) throw new Error('此 MCP 已有等待中的 OAuth 授权。')
      const controller = new AbortController()
      oauthFlows.set(input.name, controller)
      try {
        const tokenType = await authorizeAndSaveMcpOAuth(input, input.scope === 'project' ? activeWorkspace() : undefined,
          (id) => store.getCurrent().workspaces.find((workspace) => workspace.id === id), {
            openExternal: (url) => shell.openExternal(url),
            signal: controller.signal,
          })
        await capabilityEventStore().append({
          source: `MCP · ${input.name}`,
          action: 'OAuth 授权',
          status: 'success',
          detail: `OAuth ${tokenType} 授权已完成并保存。`,
        })
        return getCapabilityCenter()
      } catch (error) {
        await capabilityEventStore().append({ source: `MCP · ${input.name}`, action: 'OAuth 授权', status: 'failed', detail: errorText(error) })
        throw error
      } finally {
        if (oauthFlows.get(input.name) === controller) oauthFlows.delete(input.name)
      }
    },
    cancelMcpOAuth: async (name) => {
      oauthFlows.get(String(name))?.abort()
      oauthFlows.delete(String(name))
    },
    setMcpServerEnabled: async (name, scope, enabled) => {
      const workspace = activeWorkspace().path
      try {
        await setMcpServerEnabledConfig(workspace, String(name), scope, enabled)
        await capabilityEventStore().append({
          source: `MCP · ${name}`,
          action: enabled ? '启用' : '停用',
          status: 'success',
          detail: `${scope === 'project' ? '项目级' : '用户级'}连接器已${enabled ? '启用' : '停用'}，配置会在新建对话加载。`,
        })
        return getCapabilityCenter()
      } catch (error) {
        await capabilityEventStore().append({
          source: `MCP · ${name}`,
          action: enabled ? '启用' : '停用',
          status: 'failed',
          detail: errorText(error),
        })
        throw error
      }
    },
    testMcpServer: async (name, scope) => {
      const result = await testMcpServer(executable, activeWorkspace().path, String(name), scope === 'project' ? 'project' : 'user')
      await capabilityEventStore().append({
        source: `MCP · ${name}`,
        action: '测试并读取工具',
        status: result.ok ? 'success' : 'failed',
        detail: `${result.detail}${result.tools.length ? `\\n工具：${result.tools.map((tool) => tool.name).join(', ')}` : ''}`,
      })
      return result
    },
    removeMcpServer: async (name, scope) => {
      try {
        const result = await removeMcpServer(executable, activeWorkspace().path, String(name), scope === 'project' ? 'project' : 'user')
        await capabilityEventStore().append({
          source: `MCP · ${name}`,
          action: '移除配置',
          status: 'success',
          detail: `${scope === 'project' ? '项目级' : '用户级'}连接器已移除。`,
        })
        return result
      } catch (error) {
        await capabilityEventStore().append({
          source: `MCP · ${name}`,
          action: '移除配置',
          status: 'failed',
          detail: errorText(error),
        })
        throw error
      }
    },
    removeWorkspace: async (id) => {
      const data = await store.load()
      if (data.workspaces.length <= 1) throw new Error('Keep at least one project folder.')
      const workspaceBusy = [...activeTurns.values()].some((turn) => turn.workspaceId === id)
        || data.conversations.some((conversation) => conversation.workspaceId === id && startingTurns.has(conversation.id))
        || workOperations.has(`start:${id}`)
        || data.works.some((work) => work.workspaceId === id && workProcesses.has(work.id))
      if (workspaceBusy) throw new Error('Stop the tasks in this project before removing it.')
      data.workspaces = data.workspaces.filter((item) => item.id !== id)
      const removedConversationIds = removeWorkspaceConversations(data, id).map((item) => item.id)
      data.collaborationTasks = data.collaborationTasks.filter((task) => task.workspaceId !== id)
      data.works = data.works.filter((item) => item.workspaceId !== id)
      data.scheduledTasks = data.scheduledTasks.filter((item) => item.workspaceId !== id)
      data.scheduledRuns = data.scheduledRuns.filter((item) => item.workspaceId !== id)
      conversationBrowsers?.remove({ workspaceId: id, conversationId: null })
      for (const conversationId of removedConversationIds) {
        conversationBrowsers?.remove({ workspaceId: id, conversationId })
        workspaceMemories().deleteConversation(conversationId)
      }
      workspaceMemories().clearMemories(id)
      if (data.settings.activeWorkspaceId === id) {
        data.settings.activeWorkspaceId = data.workspaces[0].id
        const active = data.conversations.find((item) => item.workspaceId === data.workspaces[0].id && !item.archivedAt)
        data.settings.activeConversationId = active?.id || null
        if (active) active.unread = false
      }
      await store.save()
      await broadcast()
    },
    activateWorkspace: async (id) => {
      const data = await store.load()
      const workspace = data.workspaces.find((item) => item.id === id)
      if (!workspace) throw new Error('Project not found.')
      data.settings.activeWorkspaceId = id
      const active = data.conversations.find((item) => item.workspaceId === id && !item.archivedAt)
      data.settings.activeConversationId = active?.id || null
      if (active) {
        active.unread = false
        notificationCenter.markConversationRead(active.id)
      }
      await store.save()
      await broadcast()
    },
    updateSettings: async (input) => {
      const data = await store.load()
      if (input.uiLanguage !== undefined && !isUiLanguage(input.uiLanguage)) throw new Error('Unsupported interface language.')
      if (input.reasoningEffort !== undefined && typeof input.reasoningEffort !== 'string') throw new Error('推理强度无效。')
      if (input.themePreset !== undefined && !isThemePreset(input.themePreset)) throw new Error('界面主题无效。')
      if (input.themeMode !== undefined && !isThemeMode(input.themeMode)) throw new Error('主题模式无效。')
      if (input.notificationsEnabled !== undefined && typeof input.notificationsEnabled !== 'boolean') throw new Error('通知设置无效。')
      if (input.notificationDoNotDisturb !== undefined && typeof input.notificationDoNotDisturb !== 'boolean') throw new Error('免打扰设置无效。')
      if (input.completionSound !== undefined && !isCompletionSound(input.completionSound)) throw new Error('消息完成提示音设置无效。')
      if (input.nextMessageSuggestions !== undefined && typeof input.nextMessageSuggestions !== 'boolean') throw new Error(ui('下一条消息建议设置无效。'))
      if (input.sendShortcut !== undefined && input.sendShortcut !== 'enter' && input.sendShortcut !== 'command-enter') {
        throw new Error(ui("发送快捷键设置无效。"))
      }
      const selectedModel = models.find((model) => model.name === (input.model || data.settings.model))
      if (input.reasoningEffort && !selectedModel?.reasoningEfforts.includes(input.reasoningEffort)) {
        throw new Error('当前模型未声明这个推理强度，已保持模型默认设置。')
      }
      data.settings = { ...data.settings, ...input }
      setUiLanguage(data.settings.uiLanguage)
      notificationCenter.setPreferences(data.settings)
      await store.save()
      await broadcast()
    },
    actOnSubagent,
    saveTaskTemplate: async (workspaceId, id, input) => {
      await saveWorkspaceTaskTemplate(moiOwner(auth.session), workspaceId, id, input)
      await broadcast()
    },
    deleteTaskTemplate: async (workspaceId, id) => {
      await deleteWorkspaceTaskTemplate(moiOwner(auth.session), workspaceId, id)
      await broadcast()
    },
    setMessageBookmark: async (conversationId, messageId, saved) => {
      const data = await store.load()
      await conversationPersistence.hydrate()
      const owner = moiOwner(auth.session)
      const match = (item: (typeof data.messageBookmarks)[number]) =>
        item.owner === owner && item.conversationId === conversationId && item.messageId === messageId
      if (saved === false) data.messageBookmarks = data.messageBookmarks.filter((item) => !match(item))
      else if (saved === true && !data.messageBookmarks.some(match)) {
        const conversation = data.conversations.find((item) => item.id === conversationId && visibleConversation(item))
        const message = conversation?.messages.find((item) => item.id === messageId)
        if (!conversation || !message?.text.trim() || message.status === 'streaming' || message.status === 'queued') {
          throw new Error('找不到可收藏的消息。')
        }
        data.messageBookmarks.unshift({
          conversationId, messageId, owner, conversationTitle: conversation.title,
          preview: message.text.replace(/\s+/g, ' ').trim().slice(0, 220), createdAt: new Date().toISOString(),
        })
      }
      await store.save()
      await broadcast()
    },
    readMessageBookmark: async (conversationId, messageId) => {
      const data = await store.load()
      await conversationPersistence.hydrate()
      const owner = moiOwner(auth.session)
      const saved = data.messageBookmarks.find((item) => item.owner === owner && item.conversationId === conversationId && item.messageId === messageId)
      const conversation = saved && data.conversations.find((item) => item.id === conversationId && visibleConversation(item))
      const message = conversation && conversation.messages.find((item) => item.id === messageId)
      if (!conversation || !message) throw new Error('收藏的原消息已不可用。')
      return `[引用消息 · ${conversation.title} · ${messageId}]\n${message.text.slice(0, 8000)}${message.text.length > 8000 ? '\n[内容较长，已截断]' : ''}`
    },
    newConversation: () => createConversation(),
    getWorkspaceBriefing,
    getUsageSummary,
    startWork,
    refreshWork,
    continueWork,
    createScheduledTask: async (input) => {
      const observed = await requireRuntimeAuth()
      const task = await requireScheduledTaskService().create(input, moiOwner(observed.session))
      await broadcast()
      return task
    },
    updateScheduledTask: async (id, patch) => {
      const task = await requireScheduledTaskService().update(id, patch)
      await broadcast()
      return task
    },
    setScheduledTaskEnabled: async (id, enabled) => {
      const task = await requireScheduledTaskService().setEnabled(id, enabled)
      await broadcast()
      return task
    },
    deleteScheduledTask: async (id) => {
      await requireScheduledTaskService().delete(id)
      await broadcast()
    },
    runScheduledTaskNow: async (id) => {
      await requireRuntimeAuth()
      const run = await requireScheduledTaskService().runNow(id)
      await broadcast()
      return run
    },
    cancelScheduledRun,
    listWorkspaceMemories: async (workspaceId) => {
      const data = await store.load()
      const id = workspaceId || activeWorkspace().id
      if (!data.workspaces.some((workspace) => workspace.id === id)) throw new Error('工作区不存在。')
      const visibleIds = new Set(data.conversations.filter(visibleConversation).map((conversation) => conversation.id))
      return workspaceMemories().listMemories(id)
        .filter((memory) => !memory.sourceConversationId || visibleIds.has(memory.sourceConversationId))
    },
    createWorkspaceMemory: async (workspaceId, kind, content) => {
      const data = await store.load()
      if (!data.workspaces.some((workspace) => workspace.id === workspaceId)) throw new Error('工作区不存在。')
      return workspaceMemories().createMemory(workspaceId, kind, content)
    },
    updateWorkspaceMemory: async (id, patch) => workspaceMemories().updateMemory(id, patch),
    confirmWorkspaceMemory: async (id) => workspaceMemories().confirmMemory(id),
    deleteWorkspaceMemory: async (id) => workspaceMemories().deleteMemory(id),
    clearWorkspaceMemories: async (workspaceId) => workspaceMemories().clearMemories(workspaceId),
    searchConversations,
    searchConversationArtifacts: async (revision, query) => {
      checkArtifactSearchAccount(revision)
      await conversationPersistence.hydrate()
      checkArtifactSearchAccount(revision)
      const data = store.getCurrent()
      return findConversationArtifacts(data.conversations.filter(visibleConversation), data.workspaces, String(query || '').slice(0, 500))
    },
    previewConversationArtifact: async (revision, target) => {
      const { file, resolved } = await resolveConversationArtifact(revision, target)
      if ((file.kind === 'image' || !file.kind) && file.url) {
        return { kind: 'image', url: attachmentProtocolUrl(path.basename(resolved)) }
      }
      const preview = await readDocumentPreview(attachmentRoot(), resolved).catch(() => null)
      checkArtifactSearchAccount(revision)
      return preview && preview.kind !== 'viewer' ? { kind: 'text', content: preview.content } : { kind: 'external' }
    },
    openConversationArtifact: async (revision, target) => {
      const { resolved } = await resolveConversationArtifact(revision, target)
      const error = await shell.openPath(resolved)
      if (error) throw new Error(error)
    },
    referenceConversations,
    attachConversationReferences,
    dispatchConversationInstruction: (origin, target, instruction, requestId, scope, agentId) => dispatchConversationInstruction(origin, target, instruction, requestId, undefined, scope, agentId),
    readDelegatedAgents: async (workspaceId) => {
      const workspace = (await store.load()).workspaces.find((item) => item.id === workspaceId)
      if (!workspace) throw new Error('工作区不存在。')
      return readDelegatedAgents(app.getPath('userData'), workspace.path)
    },
    readRoleMemories: async (revision, workspaceId) => {
      const owner = composerDraftOwner(revision)
      const result = await readWorkspaceRoleMemories(owner, workspaceId)
      composerDraftOwner(revision)
      return result
    },
    saveRoleMemory: async (revision, workspaceId, roleKey, input) => {
      const owner = composerDraftOwner(revision)
      await saveWorkspaceRoleMemory(owner, workspaceId, roleKey, input)
      composerDraftOwner(revision)
    },
    saveDelegatedAgents: async (workspaceId, scope, input) => {
      const workspace = (await store.load()).workspaces.find((item) => item.id === workspaceId)
      if (!workspace) throw new Error('工作区不存在。')
      return saveDelegatedAgents(app.getPath('userData'), workspace.path, scope, input)
    },
    cancelCollaborationTask,
    retryCollaborationTask,
    inspectCollaborationRecovery,
    resolveCollaborationRecovery,
    getTaskDelivery: async (taskId) => {
      await conversationPersistence.hydrate()
      return taskDelivery(deliveryContext(taskId))
    },
    readTaskDeliveryDiff: async (taskId, id) => {
      await conversationPersistence.hydrate()
      return taskDeliveryDiff(deliveryContext(taskId), id)
    },
    receiveTaskDelivery: async (taskId, request) => {
      await conversationPersistence.hydrate()
      const context = deliveryContext(taskId)
      const revision = authRevision
      const workspaceId = context.origin.workspaceId
      const check = () => {
        if (revision !== authRevision || authChange) throw new Error('当前会话已变更，请重新打开任务。')
        const current = deliveryContext(taskId)
        if (current.targetPath !== context.targetPath || current.child !== context.child || current.origin !== context.origin
          || isConversationBusy(context.child.id) || store.getCurrent().conversations.some((item) =>
            item.workspaceId === workspaceId && !item.delegatedWorkspace && isConversationBusy(item.id))) {
          throw new Error('请先结束目标工作区或子任务正在运行的操作。')
        }
      }
      if (receivingTaskWorkspaces.has(workspaceId)) throw new Error('目标工作区正在接收改动。')
      check()
      receivingTaskWorkspaces.add(workspaceId)
      try { return await receiveTaskDelivery(context, request, check) }
      finally { receivingTaskWorkspaces.delete(workspaceId) }
    },
    releaseCollaborationWorkspace,
    continueCollaborationTask,
    importHistory,
    listAstraHistory,
    importCodex: (options) => withCodexImportMutation(() => importCodex(options)),
    resetCodexImport: () => withCodexImportMutation(resetCodexImport),
    detectCodex: async (options) => detectCodexResources((await store.load()).restrictWorkspaces, options?.includeArchived),
    importAgent: (source, options) => withCodexImportMutation(() => importAgentData(checkedAgentImportSource(source), options)),
    resetAgentImport: (source) => withCodexImportMutation(() => resetAgentData(checkedAgentImportSource(source))),
    detectAgentImport: async (source, options) => detectAgentSource(checkedAgentImportSource(source), (await store.load()).restrictWorkspaces, options?.includeArchived),
    openCodexImport: async () => {
      await shell.openPath(codexImportRoot())
    },
    reportDisplayedConversation: async (id, revision) => {
      if (revision !== authRevision) return
      displayedConversationId = id === store.getCurrent().settings.activeConversationId ? id : null
      await markDisplayedTaskRead()
    },
    selectConversation: async (id) => {
      const data = await store.load()
      const conversation = data.conversations.find((item) => item.id === id && visibleConversation(item))
      if (!conversation) throw new Error('Conversation not found.')
      data.settings.activeWorkspaceId = conversation.workspaceId
      data.settings.activeConversationId = id
      conversation.unread = false
      notificationCenter.markConversationRead(id)
      await store.save()
      return (await snapshot(true)).revision
    },
    openNotification: (id) => notificationCenter.open(String(id)),
    markAllNotificationsRead,
    openTaskInboxItem: async (revision, id) => {
      await conversationPersistence.hydrate()
      if (revision !== authRevision || authChange) throw new Error('MOI 会话已变更。请在当前账号下重新操作。')
      const data = store.getCurrent()
      const visible = data.conversations.filter(visibleConversation)
      const item = buildTaskInbox(visible, data.workspaces, [...approvals.values()].map(({ approval }) => approval))
        .find((entry) => entry.id === id)
      if (!item) return
      await revealNotification(item)
      notificationCenter.dismiss(item.approvalId
        ? `approval:${item.approvalId}`
        : `turn:${item.conversationId}:${item.messageId || item.kind}:${item.kind}`)
    },
    updateConversationMetadata,
    deleteConversations,
    deleteConversation: (id) => deleteConversations([id]),
    startSideTask,
    compactConversation,
    createTaskCheckpoint: (conversationId, label) => createManualTaskCheckpoint(String(conversationId), label),
    repairTaskCheckpoints: (conversationId) => repairTaskCheckpoints(String(conversationId)),
    resumeTaskCheckpoint: (conversationId, checkpointId, options) => resumeTaskCheckpoint(String(conversationId), String(checkpointId), options),
    branchFromTaskCheckpoint: (conversationId, checkpointId) => branchFromTaskCheckpoint(String(conversationId), String(checkpointId)),
    branchFromMessage,
    resendMessage,
    regenerateMessage,
    sendMessage,
    updateConversationModel,
    updateQueuedMessage,
    cancelQueuedMessage,
    recallQueuedMessage,
    flushQueuedMessages: (id) => drainQueuedMessages(String(id)),
    interrupt: async (conversationId = selectedConversationTarget().conversationId || undefined) => {
      if (!conversationId) return
      await interruptConversation(conversationId)
    },
    respondApproval: async (id, decision) => {
      await requireRuntimeAuth()
      const entry = approvals.get(id)
      if (!entry || !store.getCurrent().conversations.some((item) => item.id === entry.approval.conversationId && visibleConversation(item))) {
        throw new Error('This approval is no longer available. Your response was not applied.')
      }
      if (entry.approval.scheduledRunId && decision === 'always') throw new Error('定时任务只允许单次批准或拒绝。')
      const result = await respondToApproval(entry.process, id, decision, async () => {
        if (entry.approval.scheduledRunId) {
          await scheduledTaskService?.clearApproval(id, decision === 'allow_once' ? 'allowed_once' : 'denied')
        }
      })
      if (result === 'closed') void scheduledTaskService?.clearApproval(id, 'closed').catch(console.error)
      approvals.delete(id)
      notificationCenter.dismiss(`approval:${id}`)
      void broadcast()
      if (result === 'closed') throw new Error('This approval has already closed. Your response was not applied.')
    },
    getAutomationState: async () => currentAutomationState(),
    takeoverAutomation: async () => requireDesktopDriver().takeover(),
    resumeAutomation: async () => requireDesktopDriver().resume(),
    stopAutomation: async () => requireDesktopDriver().stop(),
    refreshAuth: async () => {
      const connection = await refreshCliConnection()
      await broadcast()
      return connection
    },
    startLogin: () => changeMoiLogin('login'),
    logoutMoi: () => changeMoiLogin('logout'),
    openWorkspace: async (id) => {
      const data = await store.load()
      const selected = id
        ? data.workspaces.find((item) => item.id === id)
        : data.workspaces.find((item) => item.id === data.settings.activeWorkspaceId) || data.workspaces[0]
      if (!selected) throw new Error('工作区不存在。')
      if (selected.available === false) throw new Error(`项目目录不存在：${selected.path}`)
      await shell.openPath(selected.path)
    },
    openAttachment: async (filePath) => {
      if (!isAttachmentPath(filePath)) throw new Error('只能打开 Astra Desktop 的附件文件。')
      const error = await shell.openPath(filePath)
      if (error) throw new Error(error)
    },
    openExternal: (url) => openExternalUrl(String(url)),
    searchProjectFiles: async (revision, target, query) => {
      const workspace = projectFileWorkspace(revision, target)
      const files = await searchProjectFiles(workspace.path, String(query).slice(0, 500))
      projectFileWorkspace(revision, target)
      return files
    },
    openProjectFile: async (revision, target, file) => {
      const workspace = projectFileWorkspace(revision, target)
      const resolved = await resolveDocumentFile(workspace.path, String(file))
      const info = await stat(resolved)
      if (supportsDocumentPreview(resolved, info.size)) {
        const preview = await readDocumentPreview(workspace.path, resolved, documentPreviewOptions())
        projectFileWorkspace(revision, target)
        return preview
      }
      projectFileWorkspace(revision, target)
      const error = await shell.openPath(resolved)
      if (error) throw new Error(error)
      return null
    },
    readDocument: (filePath) => {
      const value = String(filePath)
      if (isPreviewableRemoteDocument(value)) return readRemoteDocumentPreview(value)
      const workspace = activeDocumentWorkspace()
      if (workspace.available === false) throw new Error('项目目录不存在。')
      const root = isAttachmentPath(value) ? attachmentRoot() : workspace.path
      return readDocumentPreview(root, value, documentPreviewOptions())
    },
    openDocument: async (filePath, target = 'default') => {
      const workspace = activeDocumentWorkspace()
      const resolved = await resolveDocumentFile(workspace.path, String(filePath))
      let application: string | undefined
      if (target === 'choose') {
        const result = await dialog.showOpenDialog(window!, {
          title: '选择打开方式',
          defaultPath: '/Applications',
          properties: ['openFile'],
        })
        if (result.canceled || !result.filePaths[0]) return
        application = result.filePaths[0]
      }
      const command = documentOpenCommand(target, resolved, application)
      if (command) {
        await runCli(command.executable, command.args, workspace.path)
        return
      }
      const error = await shell.openPath(resolved)
      if (error) throw new Error(error)
    },
    saveDocumentAs: async (filePath, displayName) => {
      const value = String(filePath)
      const remote = isPreviewableRemoteDocument(value)
      const attachment = !remote && isAttachmentPath(value)
      const workspacePath = remote ? '' : activeDocumentWorkspace().path
      const resolved = remote || attachment ? value : await resolveDocumentFile(workspacePath, value)
      const sourceName = remote ? new URL(value).pathname : resolved
      const result = await dialog.showSaveDialog(window!, {
        title: '另存为',
        buttonLabel: '保存',
        defaultPath: path.join(app.getPath('downloads'), documentDownloadName(sourceName, typeof displayName === 'string' ? displayName : undefined)),
      })
      if (result.canceled || !result.filePath) return null
      if (remote) {
        const document = await readRemoteDocumentPreview(value)
        await writeFile(result.filePath, documentPreviewBytes(document))
        return result.filePath
      }
      if (attachment) {
        await copyFile(resolved, result.filePath)
        return result.filePath
      }
      return copyWorkspaceDocument(workspacePath, resolved, result.filePath)
    },
    readDocumentContent: (filePath) => readWorkspaceDocumentContent(activeDocumentWorkspace().path, String(filePath)),
    revealDocument: async (filePath) => {
      const resolved = await resolveDocumentFile(activeDocumentWorkspace().path, String(filePath))
      shell.showItemInFolder(resolved)
    },
    writeClipboard: async (text) => {
      clipboard.writeText(String(text))
    },
    exportMessageSelection: async (revision, id, messageIds) => {
      await conversationPersistence.hydrate()
      const checkCurrent = () => {
        if (revision !== authRevision || authChange || activeConversation()?.id !== id) {
          throw new Error(ui("会话已切换，请重新选择要导出的消息。"))
        }
      }
      checkCurrent()
      if (!Array.isArray(messageIds) || !messageIds.length || messageIds.some((entry) => typeof entry !== 'string')) throw new Error(ui("请选择要导出的消息。"))
      const conversation = activeConversation()!
      const selected = new Set(messageIds)
      const messages = conversation.messages.filter((item) => selected.has(item.id) && item.status !== 'queued' && item.status !== 'streaming')
      if (messages.length !== selected.size) throw new Error(ui("部分消息已不可用，请重新选择。"))
      const { canceled, filePaths: [parent] } = await dialog.showOpenDialog(window!, {
        title: ui("选择导出目录"), properties: ['openDirectory', 'createDirectory'], defaultPath: app.getPath('downloads'),
      })
      if (canceled || !parent) return null
      return exportMessageSelection(parent, { ...conversation, messages }, attachmentRoot(), checkCurrent)
    },
    exportConversation,
    reviewConversationChanges: async (conversationId, messageId) => {
      const { changes } = conversationChangeSet(conversationId, messageId)
      return { patch: await readWorkspaceChangeSetPatch(changes) }
    },
    listConversationChangeFiles: (conversationId, messageId, page) =>
      listWorkspaceReviewFiles(conversationChangeSet(conversationId, messageId).changes, page),
    readConversationChangeChunk: (conversationId, messageId, file, chunk) =>
      readWorkspaceReviewChunk(conversationChangeSet(conversationId, messageId).changes, file, chunk),
    browser: browserApi,
  }
}

async function addWorkspace(workspacePath: string): Promise<Workspace> {
  const resolved = path.resolve(workspacePath)
  const definition = workspaceDefinition(resolved)
  const data = await store.load()
  if (data.restrictWorkspaces && !isAllowedWorkspacePath(resolved)) {
    throw new Error('此工作区不在 Astra Desktop 的保留列表中。')
  }
  await mkdir(resolved, { recursive: true })
  const existing = data.workspaces.find((item) => item.path === resolved)
  if (existing) {
    if (!existing.nameCustomized) existing.name = definition.name
    existing.available = true
    await store.save()
    return existing
  }
  const workspace: Workspace = { id: crypto.randomUUID(), path: resolved, name: definition.name, available: true }
  data.workspaces.push(workspace)
  if (data.restrictWorkspaces) {
    const policy = applyWorkspacePolicy(data)
    data.workspaces = policy.workspaces
    data.conversations = policy.conversations
    data.settings = policy.settings
    if (policy.changed) await rebuildConversationSearch()
  }
  await store.save()
  return workspace
}

async function createWorkspace(name: string): Promise<Workspace> {
  const normalized = normalizeWorkspaceName(name)
  const root = path.join(app.getPath('userData'), 'workspaces')
  const data = await store.load()
  const definition = DESKTOP_WORKSPACES.find((item) => item.name === normalized || item.directory === normalized)
  const resolved = path.resolve(root, definition?.directory || normalized)
  if (path.dirname(resolved) !== root) throw new Error('工作区路径无效。')
  const existing = data.workspaces.find((item) => item.path === resolved)
  if (existing) {
    existing.available = true
    existing.managed = true
    await store.save()
    return existing
  }
  await mkdir(resolved, { recursive: true })
  const workspace: Workspace = {
    id: crypto.randomUUID(),
    path: resolved,
    name: normalized,
    available: true,
    managed: true,
  }
  data.workspaces.push(workspace)
  if (data.restrictWorkspaces) {
    const policy = applyWorkspacePolicy(data)
    data.workspaces = policy.workspaces
    data.conversations = policy.conversations
    data.settings = policy.settings
    if (policy.changed) await rebuildConversationSearch()
  }
  await store.save()
  return workspace
}

async function publishConversationArtifact(conversationId: string, sourcePath: string): Promise<unknown> {
  await conversationPersistence.hydrate()
  const data = store.getCurrent()
  const conversation = [...data.conversations, ...data.subagents].find((item) => item.id === conversationId)
  if (!conversation) throw new Error('发布目标会话不存在或已关闭。')
  const workspace = workspaceForConversation(conversation)
  if (workspace.available === false) throw new Error('发布目标会话的项目目录不存在。')
  const attachment = await publishFileAttachment(workspace.path, sourcePath)
  const now = new Date().toISOString()
  const message: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'assistant',
    text: attachment.kind === 'image' ? `已发布图片附件：${attachment.name}` : `已发布文件附件：${attachment.name}`,
    createdAt: now,
    status: 'completed',
    tools: [],
    attachments: [attachment],
  }
  conversation.messages.push(message)
  conversation.updatedAt = now
  try {
    await conversationPersistence.save(conversation)
  } catch (error) {
    conversation.messages = conversation.messages.filter((item) => item.id !== message.id)
    await unlink(attachment.path).catch(() => undefined)
    throw error
  }
  await store.save()
  await broadcast()
  return { conversationId, messageId: message.id, attachment }
}

async function setupAutomation(): Promise<void> {
  await automationBridge?.stop()
  automationBridge = null
  automationService = null
  desktopDriver = null
  if (!conversationBrowsers) return
  const browsers = conversationBrowsers
  desktopDriver = new DesktopAutomationDriver((state) => {
    window?.webContents.send('astra:automationState', state)
  })
  automationService = new AutomationService((conversationId) => {
    const data = store.getCurrent()
    const conversation = [...data.conversations, ...data.subagents].find((item) => item.id === conversationId)
    if (!conversation) throw new Error('浏览器所属会话已不存在。')
    return browsers.get({ workspaceId: conversation.workspaceId, conversationId })
  }, desktopDriver, publishConversationArtifact, async (conversationId, profileId, signal) => {
    const conversation = store.getCurrent().conversations.find((item) => item.id === conversationId && visibleConversation(item))
    const process = automationProcesses.get(conversationId)
    if (!conversation || !process || authChange || conversation.delegatedWorkspace) throw new Error('此会话不可运行本地界面验收。')
    if (localUiRuns.has(conversationId)) throw new Error('当前会话已有界面验收在运行。')
    const revision = authRevision
    const controller = new AbortController()
    localUiRuns.set(conversationId, controller)
    try {
      const result = await verifyLocalUi({
        project: workspaceForConversation(conversation).path,
        evidenceRoot: path.join(automationRoot(), 'ui-checks'),
        profileId,
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        publish: async (file) => {
          if (revision !== authRevision || automationProcesses.get(conversationId) !== process) throw new Error('验收所属会话已变更。')
          return publishConversationArtifact(conversationId, file)
        },
      })
      const assistant = conversation.messages.find((message) => message.role === 'assistant' && message.status === 'streaming')
      if (assistant && revision === authRevision && automationProcesses.get(conversationId) === process) {
        const now = new Date().toISOString()
        messageSteps(assistant).push({
          id: crypto.randomUUID(), kind: 'command', title: '本地界面验收',
          detail: 'astra-desktop-automate verify_local_ui ' + JSON.stringify({ id: profileId }),
          status: result.passed ? 'completed' : 'failed', exitCode: result.passed ? 0 : 1, startedAt: now, completedAt: now,
        })
        await conversationPersistence.save(conversation)
      }
      return result
    } finally {
      localUiRuns.delete(conversationId)
    }
  })
  automationBridge = new AutomationBridge(automationService, async (conversationId) => automationProcesses.has(conversationId))
  try {
    await automationBridge.start()
  } catch (error) {
    desktopDriver.reportError(errorText(error))
  }
}

async function setupFeatureServices(): Promise<void> {
  const data = await store.load()
  if (data.works.some((work) => work.activity === 'working')) {
    data.works = data.works.map(markWorkInterrupted)
    await store.save()
  }
  voiceInputService?.dispose()
  voiceInputService = new VoiceInputService({ packaged: app.isPackaged })
  voiceInputService.subscribe((state) => {
    window?.webContents.send('astra:voiceState', state)
  })
  updateService = new UpdateService({
    packaged: app.isPackaged,
    currentVersion: app.getVersion(),
    defaultFeedUrl: buildInfo.updateFeedUrl,
    preview: buildInfo.updatePreview,
    runtimeFeedUrl: buildInfo.updateTest ? process.env.ASTRA_DESKTOP_UPDATE_FEED_URL : undefined,
    allowLoopback: buildInfo.updateTest,
    updater: electronUpdater.autoUpdater,
  })
  updateService.subscribe((state) => desktopIpc.send('astra:updateState', state))
  scheduledTaskService = new ScheduledTaskService({
    store,
    launcher: launchScheduledTask,
    busyChecker: scheduledWorkspaceBusy,
    authScope: () => !authChange && (auth.state === 'signed_in' || auth.state === 'not_configured')
      ? { owner: moiOwner(auth.session), generation: auth.session?.generation }
      : null,
    callbacks: {
      onRunChange: (run) => {
        if (TERMINAL_SCHEDULED_STATUSES.has(run.status)) {
          scheduledRunWaiters.get(run.id)?.()
          scheduledRunWaiters.delete(run.id)
          if (run.status === 'failed' || run.status === 'interrupted') {
            void denyScheduledApprovals(run.id)
          }
        }
        void broadcast()
      },
      onApprovalRequired: () => void broadcast(),
      onError: (error) => console.error('Scheduled task error:', errorText(error)),
    },
  })
}

function requireUpdateService(): UpdateService {
  if (!updateService) throw new Error('更新服务尚未就绪。')
  return updateService
}

function requireScheduledTaskService(): ScheduledTaskService {
  if (!scheduledTaskService) throw new Error('定时任务服务尚未就绪。')
  return scheduledTaskService
}

async function cancelScheduledRun(runId: string): Promise<ScheduledTaskRun> {
  const pending = scheduledCancellations.get(runId)
  if (pending) return pending
  const service = requireScheduledTaskService()
  const operation = (async () => {
    // A dispatched RPC may already be running. Wait for its ID before deciding how to cancel.
    const admission = scheduledAdmissions.get(runId)
    if (admission) await admission
    const run = service.listRuns().find((item) => item.id === runId)
    if (!run) throw new Error('定时任务运行不存在。')
    if (TERMINAL_SCHEDULED_STATUSES.has(run.status)) return run
    const active = run.conversationId ? activeTurns.get(run.conversationId) : undefined
    if (active?.scheduledRunId !== runId) return service.cancelRun(runId)
    if (!interruptedTurns.has(active.conversationId)) {
      await active.process.request('turn/interrupt', { threadId: active.threadId, turnId: active.turnId })
      if (activeTurns.get(active.conversationId) === active) interruptedTurns.add(active.conversationId)
    }
    return service.listRuns().find((item) => item.id === runId) ?? run
  })()
  scheduledCancellations.set(runId, operation)
  try {
    return await operation
  } finally {
    scheduledCancellations.delete(runId)
  }
}

async function createWindow(): Promise<void> {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 390,
    minHeight: 620,
    title: 'Astra Desktop',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: '#f7f8fa',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  conversationBrowsers = new ConversationBrowsers(window)
  window.on('close', (event) => {
    if (!waitForAuthBeforeQuit(event)) closeGuard.handleClose(event)
  })
  window.on('focus', () => {
    void markDisplayedTaskRead().catch(console.error)
    if (executable && !authChange) void readDesktopAuth()
  })
  window.on('closed', () => {
    displayedConversationId = null
    conversationBrowsers?.destroy()
    conversationBrowsers = null
    void automationBridge?.stop()
    automationBridge = null
    automationService = null
    desktopDriver = null
    window = null
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    await window.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  await setupAutomation()
}

function checkForUpdatesInBackground(trigger: 'timer' | 'foreground' = 'timer'): void {
  void updateService?.checkAutomatically(trigger).catch((error) => console.error('自动检查更新失败：', error))
}

if (!singleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!window || window.isDestroyed()) return
    window.show()
    window.focus()
  })

  app.whenReady().then(async () => {
    setUiLanguage((await store.load()).settings.uiLanguage)
    registerAttachmentProtocol()
    await rebuildConversationSearch()
    await startCollaborationServer().catch(() => undefined)
    desktopIpc.register(desktopCommands())
    await setupFeatureServices()
    mainWindowLifecycle.markReady()
    await mainWindowLifecycle.createWindow()
    checkForUpdatesInBackground()
    updateCheckTimer = setInterval(checkForUpdatesInBackground, 60_000)
    const updateFailurePath = path.join(app.getPath('userData'), 'update-install-error.log')
    try {
      await access(updateFailurePath)
      const previousFailurePath = path.join(app.getPath('userData'), 'update-last-error.log')
      await rename(updateFailurePath, previousFailurePath)
      const failure = await readFile(previousFailurePath, 'utf8')
      console.error('Astra Desktop 上次更新失败：', failure)
      requireUpdateService().reportRestartFailure(`${failure.split('\n', 1)[0]}。诊断记录在 ${previousFailurePath}`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    notificationCenter.setPreferences((await store.load()).settings)
    notificationCenter.start()
    await ensureImportedResourcesActivated(
      codexImportRoot(),
      path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex')),
    ).catch(() => undefined)
    const deployment = process.env.ASTRA_API_URL
    if (deployment) {
      try {
        configuredMoiDeployment = moiDeploymentUrl(deployment)
      } catch (error) {
        await publishAuth({ ...auth, operationError: 'ASTRA_API_URL。' + errorText(error) })
      }
    }
    await refreshCliConnection()
    await recoverCollaborationTasksAfterRestart()
    await drainUpdateRecoveryTasks()
    await scheduledTaskService?.start()
    await broadcast()
    if (updateReadyPath) await writeFile(updateReadyPath, `${process.pid}:${app.getVersion()}`, { flag: 'wx', mode: 0o600 })
  }).catch((error) => {
    console.error('Astra Desktop failed to start:', error)
    dialog.showErrorBox('Astra Desktop could not start', errorText(error))
    app.quit()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
  powerMonitor.on('resume', () => {
    checkForUpdatesInBackground('foreground')
    void scheduledTaskService?.tick().catch((error) => console.error('Scheduled task catch-up failed:', errorText(error)))
  })
  app.on('browser-window-focus', () => checkForUpdatesInBackground('foreground'))
  app.on('before-quit', (event) => {
    if (waitForAuthBeforeQuit(event) || closeGuard.handleClose(event)) return
    clearInterval(turnStallWatchdog)
    clearInterval(updateCheckTimer)
    void collaborationServer?.stop()
    collaborationServer = null
    composerDraftStore?.close()
    composerDraftStore = undefined
    memoryStore?.close()
    memoryStore = null
    for (const conversationId of subagentPollers.keys()) stopSubagentPolling(conversationId)
    for (const current of liveProcesses) void stopProcessInstance(current)
    for (const current of workProcesses.values()) current.process.kill()
    workProcesses.clear()
    void automationBridge?.stop()
    void scheduledTaskService?.stop()
    voiceInputService?.dispose()
    updateService?.dispose()
    notificationCenter.destroy()
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length !== 0) return
    void mainWindowLifecycle.activate().catch((error) => {
      console.error('Astra Desktop failed to activate main window:', error)
    })
  })
}
