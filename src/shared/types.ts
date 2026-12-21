import type { UiLanguage } from '@shared/ui-language'
import type { FileAttachmentKind } from '@shared/files'
import type { AutomationState } from '@shared/automation'
import type { ThemeMode, ThemePreset } from '@shared/appearance'
import type { CompletionSound } from '@shared/completion-sound'
import type { UsageRange, UsageSummary } from './usage'

export type {
  AutomationMode,
  AutomationState,
  BrowserDownloadResult,
  BrowserPageContent,
  BrowserScreenshotResult,
  DesktopScreenshotResult,
} from '@shared/automation'

export const PERMISSION_MODES = ['prompt', 'accept_edits', 'plan', 'deny', 'auto', 'bypass'] as const
export type PermissionMode = (typeof PERMISSION_MODES)[number]
export const VISIBLE_PERMISSION_MODES = ['prompt', 'auto', 'bypass'] as const
export type ConversationTarget = { workspaceId: string; conversationId: string | null }

export type SendShortcut = 'enter' | 'command-enter'

export type SendMessageMode = 'steer' | 'queue' | 'redirect' | 'replace'

export type InterjectionReceipt =
  | { action: 'stop' }
  | { action: 'queued' | 'guidance' | 'switch'; messageId: string }

export type ComposerPreviewRegion = { x: number; y: number; width: number; height: number }

export type ComposerPreviewReference =
  | { id: string; kind: 'text'; path: string; name: string; text: string; viewMode?: 'rendered' | 'source' }
  | { id: string; kind: 'image'; path: string; name: string; file: FileAttachmentInput; region: ComposerPreviewRegion }

export type ComposerDraft = {
  text: string
  files: FileAttachmentInput[]
  references: Array<Pick<ConversationSearchResult, 'conversationId' | 'title' | 'workspaceName'>>
  previewReferences: ComposerPreviewReference[]
}
export type ComposerDraftPatch = Partial<ComposerDraft>
export type RecoveredComposerDraft = { key: string; draft: ComposerDraft; unavailableFiles: string[] }

export type SendMessageResult =
  | { ok: true; receipt?: InterjectionReceipt }
  | { ok: false; error: string; recorded: boolean; draftTarget?: ConversationTarget }

export type ConversationModelSelection = { model: string; reasoningEffort?: string }

export function conversationTargetKey(target: ConversationTarget): string {
  return JSON.stringify([target.workspaceId, target.conversationId])
}
export const WORKSPACE_COLORS = ['terracotta', 'blue', 'green', 'gold', 'purple', 'cyan', 'pink', 'slate'] as const
export type WorkspaceColor = (typeof WORKSPACE_COLORS)[number]
export const WORKSPACE_SHAPES = ['rounded', 'circle', 'square', 'diamond'] as const
export type WorkspaceShape = (typeof WORKSPACE_SHAPES)[number]
export const WORKSPACE_EMOJIS = ['📁', '🚀', '🎮', '📚', '🧪', '🤖', '💼', '🎨', '🛠️', '🌱', '🔬', '💡'] as const

export interface ModelInfo {
  name: string
  offeringId?: string
  description: string
  contextWindow: number
  maxCompletionTokens: number
  reasoningEfforts: string[]
  active: boolean
}

export interface MoiSession {
  environment: string
  astraUrl: string
  subject: string
  generation: string
  generationSupported?: boolean
}

export interface AuthInfo {
  state: 'checking' | 'no_cli' | 'not_configured' | 'signed_out' | 'authorizing' | 'signing_out'
    | 'signed_in' | 'refresh_in_progress' | 'reauthentication_required' | 'error'
  session?: MoiSession
  summary?: string
  operationError?: string
}

export interface Workspace {
  id: string
  path: string
  name: string
  available?: boolean
  managed?: boolean
  codexSourcePath?: string
  codexWorkspaceMode?: 'local' | 'worktree' | 'legacy' | 'history'
  retainEmpty?: boolean
  instructionsEnabled?: boolean
  nameCustomized?: boolean
  pinned?: boolean
  emoji?: string
  color?: WorkspaceColor
  shape?: WorkspaceShape
}

export interface WorkspaceTaskTemplate {
  id: string
  workspaceId: string
  name: string
  steps: string
  roles: string
  access: 'read-only' | 'workspace'
  deliverables: string
}

export type WorkspaceTaskTemplateInput = Omit<WorkspaceTaskTemplate, 'id' | 'workspaceId'>

export type WorkspaceMetadataPatch = {
  name?: string
  pinned?: boolean
  instructionsEnabled?: boolean
  emoji?: string | null
  color?: WorkspaceColor
  shape?: WorkspaceShape
}

export interface WorkspaceInstructions {
  path: string
  workspacePath: string
  exists: boolean
  enabled: boolean
  content: string
}

export type MessageRole = 'user' | 'assistant' | 'system'
export type ToolStatus = 'running' | 'completed' | 'failed'
export type RunStepKind = 'thinking' | 'read' | 'search' | 'command' | 'edit' | 'web' | 'tool' | 'message' | 'subagent'
export type SubagentStatus = 'running' | 'completed' | 'failed' | 'stopped'

export interface RunStep {
  id: string
  kind: RunStepKind
  title: string
  detail?: string
  status: ToolStatus
  startedAt: string
  completedAt?: string
  durationMs?: number
  toolName?: string
  exitCode?: number
  subagentConversationId?: string
}

export interface ToolCall {
  id: string
  name: string
  description: string
  status: ToolStatus
  durationMs?: number
}

export type LiveGuidanceStatus = 'submitting' | 'accepted' | 'applied' | 'returned' | 'unconfirmed'

export interface MessageBookmark {
  conversationId: string
  messageId: string
  conversationTitle: string
  preview: string
  createdAt: string
  unavailable?: boolean
}

export type ChatMessage = {
  id: string
  role: MessageRole
  text: string
  createdAt: string
  status?: 'streaming' | 'queued' | 'completed' | 'failed' | 'interrupted'
  tools: ToolCall[]
  steps?: RunStep[]
  usage?: TokenUsage
  model?: string
  collaborationTaskId?: string
  collaborationFollowUp?: boolean
  replaceActiveTask?: boolean
  moiGeneration?: string
  continuationOfTaskId?: string
  interjection?: boolean
  interruptionDeferred?: boolean
  guidance?: { turnId: string; status: LiveGuidanceStatus }
  queuedFollowUpToTurnId?: string
  changes?: WorkspaceChangeSet
  checkpointIds?: string[]
  conversationReferences?: ConversationReference[]
  attachments?: FileAttachment[]
}

export type TokenUsage = {
  input: number
  output: number
}

export type ConversationContextState = {
  contextWindow: number
  effectiveInputLimit: number
  usedTokens?: number
  estimatedInputTokens?: number
  estimatedCacheEligibleTokens?: number
  tokenPressure?: number
  compactionTier?: string
  compressionTriggered?: boolean
  measuredAt?: string
  lastCompactedAt?: string
  updatedAt: string
  includedFiles: string[]
}

// --------------------------- Chat attachments ------------

/** A renderer-side file waiting to be persisted by the main process. */
export type FileAttachmentInput = {
  name: string
  mimeType: string
  size: number
  dataUrl: string
}

export type ArchiveAttachment = {
  extractionRoot: string
  fileCount: number
  totalBytes: number
}

/** An app-owned file attachment displayed in a persisted chat message. */
export type FileAttachment = {
  id: string
  name: string
  mimeType: string
  size: number
  path: string
  kind: FileAttachmentKind
  url?: string
  extractedText?: string
  imageLabels?: string[]
  pageCount?: number
  archive?: ArchiveAttachment
}

// --------------------------- Embedded browser ------------

/** Current navigation state for the isolated Electron browser panel. */
export type BrowserSnapshot = {
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: string
}

/** Browser viewport bounds relative to the desktop window content area. */
export type BrowserBounds = {
  x: number
  y: number
  width: number
  height: number
}

export const AGENT_IMPORT_SOURCES = ['workbuddy', 'pi', 'qoder'] as const
export type AgentImportSource = (typeof AGENT_IMPORT_SOURCES)[number]
export type ConversationSource = 'astra' | 'codex' | AgentImportSource

export function isAgentImportSource(source: unknown): source is AgentImportSource {
  return AGENT_IMPORT_SOURCES.some((candidate) => candidate === source)
}

export function isImportedConversationSource(source: ConversationSource | undefined): boolean {
  return source === 'codex' || isAgentImportSource(source)
}

export const WORKSPACE_MEMORY_KINDS = ['preference', 'convention', 'verification', 'decision'] as const
export type WorkspaceMemoryKind = (typeof WORKSPACE_MEMORY_KINDS)[number]
export type WorkspaceMemoryStatus = 'candidate' | 'confirmed'

export interface WorkspaceMemory {
  id: string
  workspaceId: string
  kind: WorkspaceMemoryKind
  content: string
  status: WorkspaceMemoryStatus
  enabled: boolean
  sourceConversationId?: string
  sourceMessageId?: string
  createdAt: string
  updatedAt: string
}

export type WorkspaceMemoryPatch = {
  kind?: WorkspaceMemoryKind
  content?: string
  enabled?: boolean
}

export interface ConversationReference {
  conversationId: string
  workspaceId: string
  workspaceName: string
  title: string
  sourceUpdatedAt: string
  referencedAt: string
  summary: string
}

export type CollaborationTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'interrupted'

export type DelegatedAgentScope = 'user' | 'project'

export interface DelegatedAgent {
  id: string
  name: string
  prompt: string
  enabled: boolean
  allowDelegation: boolean
  mode: DelegatedTaskWorkspace['mode']
  maxMinutes: number
  model?: string
  reasoningEffort?: string
}

export type ResolvedDelegatedAgent = DelegatedAgent & { scope: DelegatedAgentScope }

export type RoleMemorySource = {
  conversationId: string
  messageId: string
  title: string
  verifiedAt: string
  commands: string[]
  verification?: 'legacy-requires-confirmation' | 'user-confirmed-legacy'
}

export type RoleMemoryInput = {
  sourceConversationId: string
  sourceMessageId: string
  steps: string
  acceptance: string
  delivery: string
}

export type RoleMemory = Pick<RoleMemoryInput, 'steps' | 'acceptance' | 'delivery'> & {
  owner: string
  workspaceId: string
  workspacePath: string
  roleKey: string
  source: RoleMemorySource
  updatedAt: string
}

export interface DelegatedAgentCatalog {
  user: DelegatedAgent[]
  project: DelegatedAgent[]
  effective: ResolvedDelegatedAgent[]
}

export interface DelegatedTaskWorkspace {
  mode: 'read-only' | 'worktree'
  path: string
  checkout?: string
  repositoryRoot?: string
  branch?: string
  baseCommit?: string
  releasedAt?: string
}

export interface TaskDelivery {
  targetRoot: string
  targetHead: string
  sourceHead: string
  targetBranch: string
  sourceBranch: string
  dirty: string[]
  busy: boolean
  commits: Array<{ id: string; subject: string; merge: boolean; received: boolean }>
}
export type TaskDeliveryRequest = Pick<TaskDelivery, 'targetHead' | 'targetBranch' | 'sourceHead'> & { commits: string[] }

export type CollaborationRecoveryAction = 'continue' | 'redispatch' | 'dismiss' | 'recover-result'

export interface CollaborationRecoveryInspection {
  state: 'unknown' | 'active' | 'stopped' | 'completed'
  detail: string
  workspace?: string
  head?: string
  runId?: string
  turnId?: string
  lastTool?: { name: string; status: ToolStatus }
  result?: string
  actions: CollaborationRecoveryAction[]
}

export interface CollaborationTask {
  id: string
  originConversationId: string
  targetConversationId: string
  workspaceId: string
  instruction: string
  status: CollaborationTaskStatus
  depth: number
  createdAt: string
  updatedAt: string
  result?: string
  error?: string
  retryOf?: string
  executionReceipt?: { threadId: string; turnId: string; runId?: string; messageId: string; workspace: string; generation?: string }
  restartRecovery?: { resolved?: CollaborationRecoveryAction }
  deliveryBase?: string
  deliveryHead?: string
  executionWorkspace?: DelegatedTaskWorkspace
  agent?: ResolvedDelegatedAgent
}

export interface CollaborationServiceStatus {
  state: 'starting' | 'running' | 'error'
  detail: string
  updatedAt: string
}

export interface ConversationSearchResult {
  conversationId: string
  workspaceId: string
  workspaceName: string
  title: string
  updatedAt: string
  snippet: string
  hits?: Array<{ messageId: string; snippet: string }>
  archived: boolean
}

export type ConversationArtifactResult = {
  conversationId: string
  messageId: string
  attachmentId: string
  name: string
  conversationTitle: string
  workspaceName: string
  createdAt: string
}

export type ConversationArtifactPreview =
  | { kind: 'image'; url: string }
  | { kind: 'text'; content: string }
  | { kind: 'external' }

export interface AstraHistoryItem {
  id: string
  sourcePath: string
  title: string
  preview: string
  createdAt: string
  updatedAt: string
  messageCount: number
  status: 'new' | 'update' | 'running' | 'unclaimed'
}

export interface WorkspaceChange {
  status: string
  path: string
}

export interface WorkspaceFileChange {
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  path: string
  previousPath?: string
  additions: number
  deletions: number
}

export interface WorkspaceChangeSet {
  id: string
  messageId: string
  workspaceId: string
  createdAt: string
  files: WorkspaceFileChange[]
  fileCount: number
  additions: number
  deletions: number
  patchPath: string
  fileReview?: { id: string; unavailable: number }
  unavailableReason?: string
  undoneAt?: string
}

export interface WorkspaceReviewFile extends WorkspaceFileChange {
  index: number
  chunks: number
  unavailable?: 'binary' | 'encoding' | 'file-limit' | 'snapshot-limit' | 'unreadable'
}

export interface WorkspaceReviewPage {
  files: WorkspaceReviewFile[]
  total: number
  pageSize: number
}

export type AgentReviewScope = { kind: 'head' | 'working' } | { kind: 'revision'; target: string }
export type AgentReviewStatus = 'running' | 'completed' | 'failed' | 'cancelled'
export type AgentReviewOutcome = 'pending' | 'findings' | 'no_findings' | 'unstructured' | 'failed' | 'cancelled'
export type AgentReviewSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'unrated'

export interface AgentReviewFinding {
  id: string
  severity: AgentReviewSeverity
  reason: string
  raw: string
  filePath?: string
  line?: number
  state: 'open' | 'dispatched' | 'rechecked'
  dispatch?: {
    conversationId: string
    prompt: string
    dispatchedAt: string
  }
  verification?: {
    reviewId: string
    outcome: AgentReviewOutcome
    completedAt: string
  }
}

export interface AgentReviewCheckpoint {
  id: string
  capturedAt: string
  resolvedRevision?: string
  patchPath: string
  sha256: string
}

export interface AgentReviewRecord {
  id: string
  workspaceId: string
  workId?: string
  owner?: string
  parentReviewId?: string
  findingId?: string
  kind: 'initial' | 'reverification'
  cliVersion: string
  command: string[]
  scope: AgentReviewScope
  status: AgentReviewStatus
  outcome: AgentReviewOutcome
  verdict?: 'lgtm' | 'needs_changes' | 'unavailable'
  findings: AgentReviewFinding[]
  rawOutput: string
  error?: string
  startedAt: string
  completedAt?: string
  acceptedAt?: string
  cancelRequested?: boolean
  before: AgentReviewCheckpoint
  after?: AgentReviewCheckpoint
}

export interface AgentReviewStartInput {
  workspaceId: string
  workId?: string
  scope: AgentReviewScope
  parentReviewId?: string
  findingId?: string
}

export interface AgentReviewDiffExcerpt {
  patch: string
  filePath?: string
  line?: number
  lineFound: boolean
  targetIndex?: number
  truncated: boolean
}

export type TaskCheckpointKind = 'turn_started' | 'step_completed' | 'turn_completed' | 'turn_failed' | 'turn_interrupted' | 'manual'
export type TaskCheckpointStatus = 'running' | 'completed' | 'failed' | 'interrupted'

export interface TaskCheckpoint {
  id: string
  conversationId: string
  messageId: string
  stepId?: string
  kind: TaskCheckpointKind
  label: string
  status: TaskCheckpointStatus
  createdAt: string
  updatedAt: string
  messageCount: number
  runtimeId?: string
  messageSnapshotPath?: string
  messageSnapshot?: ChatMessage
  fileCount?: number
  additions?: number
  deletions?: number
  unavailableReason?: string
  resumedAt?: string
  branchConversationId?: string
}

export type TaskCheckpointResumeOptions = {
  restoreFiles?: boolean
}

export type TaskCheckpointRepairResult = {
  repairedCount: number
  remainingCount: number
}

export type WorkStatus = 'preparing' | 'running' | 'waiting' | 'paused' | 'ready_for_review' | 'completed' | 'failed' | 'blocked' | 'unknown'
export type WorkActivity = 'working' | 'waiting' | 'paused' | 'idle' | 'unknown'
export type WorkTaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'blocked' | 'cancelled' | 'unknown'

export interface WorkTask {
  id: string
  title: string
  status: WorkTaskStatus
  detail?: string
  dependsOn?: string[]
}

export interface WorkArtifact {
  id: string
  name: string
  path?: string
  kind?: string
  createdAt?: string
}

export interface WorkRecord {
  id: string
  moiOwner?: string
  workspaceId: string
  goal: string
  doneWhen: string[]
  status: WorkStatus
  activity?: WorkActivity
  localAttemptId?: string
  recoveryRequired?: boolean
  processNote?: string
  deliveryStatus?: string
  summary?: string
  branch?: string
  branchId?: string
  totalCriteria?: number
  satisfiedCriteria?: number
  tasks: WorkTask[]
  artifacts: WorkArtifact[]
  error?: string
  createdAt: string
  updatedAt: string
  lastSyncedAt?: string
}

export interface WorkStartInput {
  workspaceId?: string
  goal: string
  doneWhen: string[]
}

export interface WorkContinueInput {
  id: string
  message: string
}

export type ScheduledTaskPermissionMode = 'plan' | 'deny' | 'prompt' | 'auto'

export type ScheduledTaskSchedule =
  | { kind: 'daily'; time: string }
  | { kind: 'weekly'; dayOfWeek: number; time: string }
  | { kind: 'interval'; everyMinutes: number; anchorAt: string }

export type ScheduledTaskRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'interrupted'
  | 'skipped'

export type ScheduledTaskRunTrigger = 'scheduled' | 'catch_up' | 'manual'

export interface ScheduledTask {
  id: string
  conversationId?: string
  name: string
  prompt: string
  workspaceId: string
  model: string
  reasoningEffort?: string
  permissionMode: ScheduledTaskPermissionMode
  schedule: ScheduledTaskSchedule
  enabled: boolean
  nextRunAt: string
  createdAt: string
  updatedAt: string
  lastRunAt?: string
  moiOwner?: string
  lastError?: string
}

export interface ScheduledTaskRun {
  id: string
  taskId: string
  workspaceId: string
  model: string
  reasoningEffort?: string
  permissionMode: ScheduledTaskPermissionMode
  trigger: ScheduledTaskRunTrigger
  moiGeneration?: string
  scheduledFor?: string
  status: ScheduledTaskRunStatus
  createdAt: string
  startedAt?: string
  finishedAt?: string
  conversationId?: string
  summary?: string
  error?: string
  missedCount?: number
  approvalOutcome?: 'allowed_once' | 'denied' | 'timed_out'
}

export interface ScheduledTaskInput {
  name: string
  prompt: string
  workspaceId: string
  model: string
  reasoningEffort?: string
  permissionMode: ScheduledTaskPermissionMode
  schedule: ScheduledTaskSchedule
  enabled?: boolean
}

export type ScheduledTaskPatch = Partial<Omit<ScheduledTaskInput, 'workspaceId'>> & {
  workspaceId?: string
}

export type VoiceInputStatus = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'error'
export type VoiceInputLocale = 'zh-CN' | 'en-US'
export type VoicePermissionStatus = 'unknown' | 'granted' | 'denied' | 'notDetermined' | 'restricted' | 'unavailable'
export type VoiceDictationStatus = 'unknown' | 'enabled' | 'disabled'

export interface VoicePermissionSnapshot {
  supported: boolean
  microphone: VoicePermissionStatus
  speech: VoicePermissionStatus
  dictation: VoiceDictationStatus
  ready: boolean
  error?: string
}

export interface VoiceInputState {
  status: VoiceInputStatus
  locale: VoiceInputLocale
  elapsedMs: number
  partialText?: string
  error?: string
  code?: string
}

export interface VoiceInputResult {
  text: string
  durationMs: number
}

export interface ProjectKnowledge {
  checkedAt: string
  isGit: boolean
  branch?: string
  changes: WorkspaceChange[]
  changeCount: number
  changesTruncated: boolean
  diffStat: string
  topLevelEntries: string[]
  entriesTruncated: boolean
  testCommands: string[]
  error?: string
}

export interface WorkspaceBriefingItem {
  conversationId: string
  title: string
  summary: string
  updatedAt: string
}

export interface WorkspaceBriefing {
  workspaceId: string
  workspaceName: string
  workspacePath: string
  generatedAt: string
  memories: WorkspaceMemory[]
  recentCompleted: WorkspaceBriefingItem[]
  unresolved: WorkspaceBriefingItem[]
  project: ProjectKnowledge
}

export type SubagentHandoff = {
  id: string
  from: string
  to: string
  received: boolean
  unavailable?: 'rejected' | 'unconfirmed' | 'finished'
  summary?: string
}

export type SubagentAction =
  | { action: 'guide'; intentId: string; text: string }
  | { action: 'stop' }
  | { action: 'retry'; scope: 'read-only' | 'worktree' }

export type SubagentActionResult =
  | { status: 'accepted' | 'stopping' | 'stopped' }
  | { status: 'retried'; conversationId: string }

export type SubagentMetadata = {
  name: string
  description: string
  status: SubagentStatus
  stepId: string
  runId?: string
  parentRunId?: string
  resolvedModel?: string
  handoffs?: SubagentHandoff[]
  result?: string
  error?: string
}

export type DocumentPreview = {
  name: string
  path: string
  content: string
  kind: 'markdown' | 'html' | 'latex' | 'text' | 'viewer'
  truncated: boolean
  dataUrl?: string
  pdfDataUrl?: string
  pdfStale?: boolean
  compileError?: string
  mimeType?: string
}

export type DocumentOpenTarget = 'default' | 'preview' | 'choose'

export interface Conversation {
  taskInboxResult?: TaskInboxResult
  id: string
  workspaceId: string
  title: string
  titleOverride?: string
  model: string
  modelSelection?: ConversationModelSelection
  messages: ChatMessage[]
  snapshotMessageCount?: number
  messageCount?: number
  preview?: string
  lastUserMessageAt?: string
  collaborationNoticeIds?: string[]
  createdAt: string
  updatedAt: string
  source?: ConversationSource
  sourcePath?: string
  astraSnapshotPath?: string
  runtimeId?: string
  context?: ConversationContextState
  contextSeeded?: boolean
  references?: ConversationReference[]
  referencesSeeded?: boolean
  resumeUnavailable?: boolean
  snapshotReadError?: string
  pinnedGlobal?: boolean
  pinnedWorkspace?: boolean
  groupName?: string
  unread?: boolean
  archivedAt?: string
  sideTask?: boolean
  parentId?: string
  branchSeed?: boolean
  delegatedByConversationId?: string
  delegatedWorkspace?: DelegatedTaskWorkspace
  delegatedAgent?: ResolvedDelegatedAgent
  branchPointId?: string
  checkpoints?: TaskCheckpoint[]
  subagent?: SubagentMetadata
  scheduledTaskId?: string
  scheduledRunId?: string
  moiOwner?: string
}

export type ConversationMetadataPatch = {
  title?: string
  pinnedGlobal?: boolean
  pinnedWorkspace?: boolean
  groupName?: string | null
  unread?: boolean
  archivedAt?: string | null
}

export type McpScope = 'user' | 'project'

export interface McpToolInfo {
  name: string
  description: string
}

export interface McpServerInfo {
  name: string
  scope: McpScope
  transport: 'stdio' | 'http' | 'sse' | 'ws'
  enabled: boolean
  credentialsConfigured: boolean
  configurationRequired?: boolean
  editableConfig: string
}

export interface McpServerInput {
  name: string
  scope: McpScope
  config: string
  enabled: boolean
}

export type McpCredentialKind = 'env' | 'header' | 'auth_token'

export interface McpCredentialConfigurationInput extends McpServerInput {
  credential: {
    kind: McpCredentialKind
    name: string
    value: string
    prefix?: string
  }
}

export interface McpOAuthConfigurationInput extends McpServerInput {
  oauth: {
    authorizationUrl: string
    tokenUrl: string
    clientId: string
    clientSecret?: string
    scope?: string
  }
}

export interface ExternalCapabilities {
  shell: boolean
  fileEditing: boolean
  browserControl: boolean
  guiAutomation: boolean
  wechatCli: boolean
  wechatMcp: boolean
  mcpServers: McpServerInfo[]
}

export interface McpTestResult {
  ok: boolean
  detail: string
  tools: McpToolInfo[]
  checkedAt: string
}

export interface SkillInfo {
  id: string
  name: string
  version: string
  source: string
  status: string
  description: string
}

export interface CodexResourceActivation {
  skills: { total: number; activated: number; conflicts: string[] }
  mcpServers: { total: number; activated: number; pending: string[]; conflicts: string[] }
  plugins: { total: number; builtinEquivalent: number; unsupported: number; ready?: number; needsSetup?: number; partial?: number }
  automations: { total: number; schedulable: number }
  warnings: string[]
}

export interface PluginCompatibilityCheck {
  capability: 'package' | 'skills' | 'mcp' | 'hooks' | 'apps' | 'browser' | 'desktop'
  status: 'ready' | 'needs_setup' | 'builtin' | 'unsupported'
  detail: string
}

export interface ImportedPluginInfo {
  id: string
  enabled: boolean
  status: 'ready' | 'needs_setup' | 'partial' | 'builtin_equivalent' | 'unsupported'
  detail: string
  version?: string
  checks?: PluginCompatibilityCheck[]
}

export interface ImportedAutomationInfo {
  id: string
  name: string
  schedule: string
  sourceStatus: string
  detail: string
}

export type CapabilityEventStatus = 'success' | 'failed' | 'running'

export interface CapabilityOperationEvent {
  id: string
  source: string
  action: string
  status: CapabilityEventStatus
  detail: string
  createdAt: string
}

export interface CapabilityAuditEvent {
  id: string
  summary: string
  createdAt: string
}

export interface CapabilityCallLog {
  id: string
  source: string
  tool: string
  conversationId: string
  conversationTitle: string
  status: ToolStatus
  startedAt: string
  completedAt?: string
  durationMs?: number
  failureReason?: string
}

export interface CapabilityCenterSnapshot {
  loadedAt: string
  collaborationService: CollaborationServiceStatus
  mcpServers: McpServerInfo[]
  skills: SkillInfo[]
  importedPlugins: ImportedPluginInfo[]
  importedAutomations: ImportedAutomationInfo[]
  resourceActivation?: CodexResourceActivation
  callLogs: CapabilityCallLog[]
  operationLogs: CapabilityOperationEvent[]
  permissionAudit: CapabilityAuditEvent[]
  mcpError?: string
  skillError?: string
  auditError?: string
  resourceError?: string
}

export type CodexResourceKey = 'automations' | 'memories' | 'skills' | 'mcpServers' | 'plugins'

export interface CodexImportItem {
  id: string
  label: string
  detail?: string
}

export interface CodexDetection {
  available: boolean
  conversations: number
  allowedConversations: number
  fullConversations: number
  metadataOnlyConversations: number
  workspaces: number
  allowedWorkspaces: number
  automations: number
  memories: number
  skills: number
  mcpServers: number
  plugins: number
  unavailableWorkspaces: number
  workspaceItems: Array<{ path: string; name: string; conversations: number; available: boolean }>
  conversationItems?: Array<CodexImportItem & { workspacePath: string }>
  resourceItems?: Record<CodexResourceKey, CodexImportItem[]>
  warnings?: string[]
}

export interface CodexImportSummary {
  importedAt: string
  conversations: number
  fullConversations: number
  metadataOnlyConversations: number
  workspaces: number
  automations: number
  memories: number
  skills: number
  mcpServers: number
  plugins: number
  unavailableWorkspaces: number
  resources?: CodexResourceActivation
}

export interface CodexImportOptions {
  includeArchived?: boolean
  includeConversations?: boolean
  includeWorkspaces?: boolean
  includeWorkspaceSkills?: boolean
  selectedWorkspaces?: string[]
  selectedConversationIds?: string[]
  resources?: Partial<Record<CodexResourceKey, boolean>>
  selectedResources?: Partial<Record<CodexResourceKey, string[]>>
}

export interface CodexImportResult extends CodexImportSummary {
  imported: number
  updated: number
  unchanged: number
  failed: number
}

export interface CodexImportResetResult {
  removedWorkspaces: number
  removedConversations: number
  worktreeWarnings: string[]
}

export type CodexImportProgressPhase = 'preparing' | 'conversations' | 'workspaces' | 'resources' | 'saving' | 'finalizing' | 'completed'

export interface CodexImportProgress {
  phase: CodexImportProgressPhase
  current: number
  total?: number
  phaseCurrent?: number
  phaseTotal?: number
  startedAt: string
}

export type AgentImportProgress = CodexImportProgress & { source: AgentImportSource }

export interface Approval {
  id: string
  conversationId: string
  threadId: string
  turnId: string
  tool: string
  header: string
  detail?: string
  reason: string
  args: unknown
  scheduledTaskId?: string
  scheduledRunId?: string
}

export type DesktopNotificationKind = 'completed' | 'failed' | 'approval' | 'collaboration'

export interface NotificationTarget {
  conversationId: string
  messageId?: string
  approvalId?: string
  scheduledTaskId?: string
  scheduledRunId?: string
}

export type TaskInboxResult = {
  status: 'completed' | 'failed' | 'interrupted'
  messageId?: string
  createdAt: string
}

export interface TaskInboxItem extends NotificationTarget {
  id: string
  kind: 'approval' | 'failed' | 'completed'
  title: string
  workspaceName: string
  createdAt: string
  detail?: string
}

export interface DesktopNotificationItem extends NotificationTarget {
  id: string
  kind: DesktopNotificationKind
  title: string
  body: string
  createdAt: string
}

export interface DesktopNotificationSnapshot {
  unreadCount: number
  items: DesktopNotificationItem[]
}

export interface AstraEvent {
  conversationId: string
  method: string
  params: Record<string, unknown>
  messageDelta?: MessageStreamDelta & { revision: number }
}

export interface MessageStreamDelta {
  messageId: string
  updatedAt: string
  offset: number
  text: string
  stepId?: string
  steps?: RunStep[]
}

export type DocumentsAccessStatus = 'unknown' | 'granted' | 'denied' | 'unavailable'

export interface FileAccessSnapshot {
  supported: boolean
  documents: DocumentsAccessStatus
  showGuide: boolean
}

export type UpdatePhase = 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'installing' | 'up-to-date' | 'unconfigured' | 'unsupported' | 'error'

export interface UpdateProgressSnapshot {
  percent: number
  bytesPerSecond: number
  transferred: number
  total: number
}

export interface UpdateSnapshot {
  phase: UpdatePhase
  currentVersion: string
  availableVersion?: string
  releaseNotes?: string
  progress?: UpdateProgressSnapshot
  checkedAt?: string
  error?: string
  restartError?: string
  feedConfigured: boolean
  canDownload: boolean
  canInstall: boolean
}

export interface DesktopSnapshot {
  auth: AuthInfo & { signedIn: boolean }
  authRevision: number
  moiDeployment?: string
  modelError?: string
  collaborationTasks?: CollaborationTask[]
  build?: {
    commit: string
    time: string
    appVersion: string
  }
  astraVersion: string
  astraPath: string
  models: ModelInfo[]
  modelCatalogLoaded?: boolean
  workspaces: Workspace[]
  taskTemplates?: WorkspaceTaskTemplate[]
  conversations: Conversation[]
  messageBookmarks?: MessageBookmark[]
  subagents: Conversation[]
  subagentRetryTargets?: Record<string, string>
  controllableSubagentIds?: string[]
  works?: WorkRecord[]
  reviews?: AgentReviewRecord[]
  scheduledTasks?: ScheduledTask[]
  scheduledRuns?: ScheduledTaskRun[]
  voice?: VoiceInputState
  update?: UpdateSnapshot
  runningConversationIds: string[]
  stoppingConversationIds?: string[]
  liveGuidanceConversationIds?: string[]
  quietConversationIds?: string[]
  unclaimedConversationCount?: number
  reconnectingConversations?: Array<{ conversationId: string; attempt: number; maxAttempts: number }>
  revision?: number
  approvals: Approval[]
  notifications: DesktopNotificationSnapshot
  taskInbox?: TaskInboxItem[]
  automation: AutomationState
  codexImport: CodexImportSummary | null
  fileAccess: FileAccessSnapshot
  settings: {
    model: string
    reasoningEffort?: string
    permissionMode: PermissionMode
    themePreset?: ThemePreset
    themeMode?: ThemeMode
    uiLanguage?: UiLanguage
    activeWorkspaceId: string
    activeConversationId: string | null
    notificationsEnabled?: boolean
    notificationDoNotDisturb?: boolean
    completionSound?: CompletionSound
    nextMessageSuggestions?: boolean
    sendShortcut?: SendShortcut
    moiDeployment?: string
  }
}

export type DesktopApi = {
  saveTaskTemplate(workspaceId: string, id: string | null, input: WorkspaceTaskTemplateInput): Promise<void>
  deleteTaskTemplate(workspaceId: string, id: string): Promise<void>
  setMessageBookmark(conversationId: string, messageId: string, saved: boolean): Promise<void>
  readMessageBookmark(conversationId: string, messageId: string): Promise<string>
  loadComposerDrafts(revision: number): Promise<RecoveredComposerDraft[]>
  saveComposerDraft(revision: number, key: string, patch: ComposerDraftPatch): Promise<void>
  suggestNextMessage(revision: number, conversationId: string, messageId: string): Promise<string | null>
  getSnapshot(): Promise<DesktopSnapshot>
  refreshSnapshot(): Promise<void>
  requestDocumentsAccess(): Promise<FileAccessSnapshot>
  openFileAccessSettings(): Promise<void>
  dismissFileAccessGuide(): Promise<FileAccessSnapshot>
  startVoiceInput(locale?: VoiceInputLocale): Promise<VoiceInputState>
  stopVoiceInput(): Promise<VoiceInputResult>
  cancelVoiceInput(): Promise<void>
  getVoiceInputState(): Promise<VoiceInputState>
  checkVoicePermissions(): Promise<VoicePermissionSnapshot>
  requestVoicePermissions(): Promise<VoicePermissionSnapshot>
  openVoicePrivacySettings(section: 'microphone' | 'speech' | 'dictation'): Promise<void>
  checkForUpdates(): Promise<UpdateSnapshot>
  downloadUpdate(): Promise<UpdateSnapshot>
  installUpdate(): Promise<void>
  chooseWorkspace(): Promise<Workspace | null>
  addWorkspace(path: string): Promise<Workspace>
  createWorkspace(name: string): Promise<Workspace>
  updateWorkspace(id: string, input: WorkspaceMetadataPatch): Promise<Workspace>
  getWorkspaceInstructions(id: string): Promise<WorkspaceInstructions>
  saveWorkspaceInstructions(id: string, input: { content?: string; enabled?: boolean }): Promise<WorkspaceInstructions>
  archiveWorkspace(id: string): Promise<number>
  getExternalCapabilities(): Promise<ExternalCapabilities>
  getCapabilityCenter(): Promise<CapabilityCenterSnapshot>
  retryCollaborationService(): Promise<CapabilityCenterSnapshot>
  configureWechatMcp(token: string): Promise<ExternalCapabilities>
  saveMcpServer(input: McpServerInput): Promise<CapabilityCenterSnapshot>
  configureMcpCredential(input: McpCredentialConfigurationInput): Promise<CapabilityCenterSnapshot>
  startMcpOAuth(input: McpOAuthConfigurationInput): Promise<CapabilityCenterSnapshot>
  cancelMcpOAuth(name: string): Promise<void>
  setMcpServerEnabled(name: string, scope: McpScope, enabled: boolean): Promise<CapabilityCenterSnapshot>
  testMcpServer(name: string, scope: McpScope): Promise<McpTestResult>
  removeMcpServer(name: string, scope: 'user' | 'project'): Promise<ExternalCapabilities>
  removeWorkspace(id: string): Promise<void>
  activateWorkspace(id: string): Promise<void>
  updateSettings(input: Partial<DesktopSnapshot['settings']>): Promise<void>
  newConversation(): Promise<Conversation>
  getWorkspaceBriefing(workspaceId?: string): Promise<WorkspaceBriefing>
  getUsageSummary(range: UsageRange, workspaceId?: string): Promise<UsageSummary>
  startWork(input: WorkStartInput, revision: number): Promise<WorkRecord>
  refreshWork(id: string): Promise<WorkRecord>
  continueWork(input: WorkContinueInput, revision: number): Promise<WorkRecord>
  startAgentReview(input: AgentReviewStartInput, revision: number): Promise<AgentReviewRecord>
  cancelAgentReview(id: string): Promise<AgentReviewRecord>
  acceptAgentReview(id: string): Promise<AgentReviewRecord>
  markAgentReviewFindingDispatched(id: string, findingId: string, dispatch: { conversationId: string; prompt: string }): Promise<AgentReviewRecord>
  readAgentReviewDiff(id: string, findingId?: string, phase?: 'before' | 'after'): Promise<AgentReviewDiffExcerpt>
  createScheduledTask(input: ScheduledTaskInput): Promise<ScheduledTask>
  updateScheduledTask(id: string, patch: ScheduledTaskPatch): Promise<ScheduledTask>
  setScheduledTaskEnabled(id: string, enabled: boolean): Promise<ScheduledTask>
  deleteScheduledTask(id: string): Promise<void>
  runScheduledTaskNow(id: string): Promise<ScheduledTaskRun>
  cancelScheduledRun(runId: string): Promise<ScheduledTaskRun>
  listWorkspaceMemories(workspaceId?: string): Promise<WorkspaceMemory[]>
  createWorkspaceMemory(workspaceId: string, kind: WorkspaceMemoryKind, content: string): Promise<WorkspaceMemory>
  updateWorkspaceMemory(id: string, patch: WorkspaceMemoryPatch): Promise<WorkspaceMemory>
  confirmWorkspaceMemory(id: string): Promise<WorkspaceMemory>
  deleteWorkspaceMemory(id: string): Promise<void>
  clearWorkspaceMemories(workspaceId: string): Promise<number>
  searchConversationArtifacts(revision: number, query: string): Promise<ConversationArtifactResult[]>
  previewConversationArtifact(revision: number, target: ConversationArtifactResult): Promise<ConversationArtifactPreview>
  openConversationArtifact(revision: number, target: ConversationArtifactResult): Promise<void>
  searchConversations(query: string, allWorkspaces?: boolean): Promise<ConversationSearchResult[]>
  referenceConversations(ids: string[]): Promise<Conversation>
  attachConversationReferences(conversationId: string, ids: string[]): Promise<Conversation>
  dispatchConversationInstruction(originConversationId: string, targetConversationId: string | null, instruction: string, requestId?: string, scope?: DelegatedTaskWorkspace['mode'], agentId?: string): Promise<CollaborationTask>
  readDelegatedAgents(workspaceId: string): Promise<DelegatedAgentCatalog>
  readRoleMemories(revision: number, workspaceId: string): Promise<{ memories: Omit<RoleMemory, 'owner' | 'workspacePath'>[]; sources: RoleMemorySource[]; legacySources: RoleMemorySource[] }>
  saveRoleMemory(revision: number, workspaceId: string, roleKey: string, input: (RoleMemoryInput & { confirmLegacySource?: boolean }) | null): Promise<void>
  saveDelegatedAgents(workspaceId: string, scope: DelegatedAgentScope, input: string): Promise<void>
  cancelCollaborationTask(taskId: string): Promise<CollaborationTask>
  retryCollaborationTask(taskId: string): Promise<CollaborationTask>
  inspectCollaborationRecovery(taskId: string): Promise<CollaborationRecoveryInspection>
  resolveCollaborationRecovery(taskId: string, action: CollaborationRecoveryAction): Promise<CollaborationTask>
  getTaskDelivery(taskId: string): Promise<TaskDelivery>
  readTaskDeliveryDiff(taskId: string, id: string): Promise<string>
  receiveTaskDelivery(taskId: string, request: TaskDeliveryRequest): Promise<{ count: number; conflicts: string[] }>
  releaseCollaborationWorkspace(taskId: string): Promise<void>
  continueCollaborationTask(taskId: string): Promise<Conversation>
  listAstraHistory(): Promise<AstraHistoryItem[]>
  importHistory(sourcePaths: string[], revision?: number): Promise<{ imported: number; updated: number }>
  importCodex(options?: CodexImportOptions): Promise<CodexImportResult>
  resetCodexImport(): Promise<CodexImportResetResult>
  detectCodex(options?: CodexImportOptions): Promise<CodexDetection>
  openCodexImport(): Promise<void>
  importAgent(source: AgentImportSource, options?: CodexImportOptions): Promise<CodexImportResult>
  resetAgentImport(source: AgentImportSource): Promise<CodexImportResetResult>
  detectAgentImport(source: AgentImportSource, options?: CodexImportOptions): Promise<CodexDetection>
  selectConversation(id: string): Promise<number>
  reportDisplayedConversation(id: string | null, authRevision: number): Promise<void>
  openNotification(id: string): Promise<void>
  markAllNotificationsRead(): Promise<void>
  openTaskInboxItem(revision: number, id: string): Promise<void>
  updateConversationMetadata(ids: string[], patch: ConversationMetadataPatch): Promise<void>
  deleteConversations(ids: string[]): Promise<void>
  deleteConversation(id: string): Promise<void>
  startSideTask(id: string): Promise<Conversation>
  compactConversation(id: string): Promise<void>
  createTaskCheckpoint(conversationId: string, label?: string): Promise<TaskCheckpoint>
  repairTaskCheckpoints(conversationId: string): Promise<TaskCheckpointRepairResult>
  resumeTaskCheckpoint(conversationId: string, checkpointId: string, options?: TaskCheckpointResumeOptions): Promise<Conversation>
  branchFromTaskCheckpoint(conversationId: string, checkpointId: string): Promise<Conversation>
  branchFromMessage(conversationId: string, messageId: string): Promise<Conversation>
  resendMessage(conversationId: string, messageId: string, text: string): Promise<void>
  regenerateMessage(conversationId: string, messageId: string): Promise<void>
  sendMessage(text: string, files?: FileAttachmentInput[], target?: ConversationTarget, mode?: SendMessageMode, revision?: number, referenceIds?: string[], draftAttempt?: string): Promise<SendMessageResult>
  updateConversationModel(target: ConversationTarget, patch: Partial<ConversationModelSelection>): Promise<void>
  updateQueuedMessage(conversationId: string, messageId: string, text: string): Promise<void>
  recallQueuedMessage(revision: number, conversationId: string, messageId: string): Promise<ComposerDraft>
  cancelQueuedMessage(conversationId: string, messageId: string): Promise<void>
  flushQueuedMessages(conversationId: string): Promise<void>
  openAttachment(path: string): Promise<void>
  openExternal(url: string): Promise<void>
  searchProjectFiles(revision: number, target: ConversationTarget, query: string): Promise<string[]>
  openProjectFile(revision: number, target: ConversationTarget, file: string): Promise<DocumentPreview | null>
  readDocument(path: string): Promise<DocumentPreview>
  openDocument(path: string, target?: DocumentOpenTarget): Promise<void>
  saveDocumentAs(path: string, displayName?: string): Promise<string | null>
  readDocumentContent(path: string): Promise<string>
  revealDocument(path: string): Promise<void>
  writeClipboard(text: string): Promise<void>
  exportMessageSelection(revision: number, id: string, messageIds: string[]): Promise<string | null>
  exportConversation(id: string, format: 'markdown' | 'json'): Promise<string | null>
  reviewConversationChanges(conversationId: string, messageId: string): Promise<{ patch: string }>
  listConversationChangeFiles(conversationId: string, messageId: string, page: number): Promise<WorkspaceReviewPage>
  readConversationChangeChunk(conversationId: string, messageId: string, file: number, chunk: number): Promise<string>
  interrupt(conversationId?: string): Promise<void>
  actOnSubagent(parentId: string, childId: string, action: SubagentAction): Promise<SubagentActionResult>
  respondApproval(id: string, decision: 'allow_once' | 'always' | 'deny'): Promise<void>
  getAutomationState(): Promise<AutomationState>
  takeoverAutomation(): Promise<AutomationState>
  resumeAutomation(): Promise<AutomationState>
  stopAutomation(): Promise<AutomationState>
  refreshAuth(): Promise<AuthInfo>
  startLogin(): Promise<AuthInfo>
  logoutMoi(): Promise<AuthInfo>
  openWorkspace(id?: string): Promise<void>
  browser: {
    open(target: ConversationTarget, url?: string): Promise<BrowserSnapshot>
    close(target: ConversationTarget): Promise<void>
    navigate(target: ConversationTarget, url: string): Promise<BrowserSnapshot>
    back(target: ConversationTarget): Promise<void>
    forward(target: ConversationTarget): Promise<void>
    reload(target: ConversationTarget): Promise<void>
    stop(target: ConversationTarget): Promise<void>
    resize(target: ConversationTarget, bounds: BrowserBounds): Promise<void>
  }
  onEvent(listener: (event: AstraEvent) => void): () => void
  onRunningChange(listener: (runningConversationIds: string[]) => void): () => void
  onApproval(listener: (approval: Approval) => void): () => void
  onNotificationNavigate(listener: (target: NotificationTarget) => void): () => void
  onSnapshot(listener: (snapshot: DesktopSnapshot) => void): () => void
  onBrowserState(listener: (event: { scope: string; state: BrowserSnapshot }) => void): () => void
  onAutomationState(listener: (state: AutomationState) => void): () => void
  onUpdateState(listener: (state: UpdateSnapshot) => void): () => void
  onVoiceState(listener: (state: VoiceInputState) => void): () => void
  onCodexImportProgress(listener: (progress: CodexImportProgress) => void): () => void
  onAgentImportProgress(listener: (progress: AgentImportProgress) => void): () => void
}
