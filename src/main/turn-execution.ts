import type { Conversation, ConversationModelSelection, DesktopSnapshot, PermissionMode, ScheduledTask } from '@shared/types'
import { isImportedConversationSource } from '@shared/types'
import type { AstraProcess } from './astra-process'
import { canRestartUnrestorableThread } from './conversation-context'

export async function bindConversationThread(
  process: Pick<AstraProcess, 'request'>,
  conversation: Pick<Conversation, 'id' | 'runtimeId' | 'source' | 'branchSeed' | 'contextSeeded' | 'delegatedByConversationId'>,
  startThread: () => Promise<string>,
  freshRuntime: boolean,
): Promise<{ threadId: string; created: boolean; restartedRuntime: boolean }> {
  if (freshRuntime || (!conversation.runtimeId
    && (isImportedConversationSource(conversation.source) || conversation.delegatedByConversationId || (conversation.branchSeed && !conversation.contextSeeded)))) {
    return { threadId: await startThread(), created: true, restartedRuntime: false }
  }
  const threadId = conversation.runtimeId || conversation.id
  try {
    await process.request('thread/resume', { threadId })
    return { threadId, created: false, restartedRuntime: false }
  } catch (error) {
    if (!canRestartUnrestorableThread(error instanceof Error ? error.message : String(error))) throw error
    return { threadId: await startThread(), created: true, restartedRuntime: true }
  }
}

export interface TurnExecutionContext {
  model: string
  permissionMode: PermissionMode
  reasoningEffort?: string
  scheduledTaskId?: string
  scheduledRunId?: string
}

export async function respondToApproval(
  process: Pick<AstraProcess, 'request'>,
  approvalId: string,
  decision: 'allow_once' | 'always' | 'deny',
  afterAccepted?: () => Promise<void>,
): Promise<'accepted' | 'closed'> {
  try {
    await process.request('approval/respond', { approvalId, decision })
  } catch (error) {
    const cause = error instanceof Error ? error.cause as { data?: { code?: unknown } } | undefined : undefined
    if (cause?.data?.code === 'approval_closed') return 'closed'
    throw error
  }
  await afterAccepted?.()
  return 'accepted'
}

export function resolveTurnExecutionContext(
  settings: DesktopSnapshot['settings'],
  execution?: TurnExecutionContext,
  selection: ConversationModelSelection = settings,
): TurnExecutionContext {
  return execution || {
    model: selection.model,
    permissionMode: settings.permissionMode,
    reasoningEffort: selection.reasoningEffort,
  }
}

export function scheduledTaskExecution(task: ScheduledTask, runId: string): TurnExecutionContext {
  return {
    model: task.model,
    permissionMode: task.permissionMode,
    reasoningEffort: task.reasoningEffort,
    scheduledTaskId: task.id,
    scheduledRunId: runId,
  }
}

interface TurnNotification {
  method: string
  params: Record<string, unknown>
}

export class TurnNotifications {
  private readonly buffered: TurnNotification[] = []
  private pending = Promise.resolve()
  private turnId = ''
  private disconnected = false
  private exitError?: Error
  private settled = false

  constructor(
    private readonly handle: (method: string, params: Record<string, unknown>) => Promise<void>,
    private readonly handleExit: (error?: Error) => Promise<void>,
    private readonly trackSettlement: (settlement: Promise<void>) => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  attach(process: Pick<AstraProcess, 'events'>, release: () => void): void {
    process.events.on('notification', (method: string, params: Record<string, unknown>) => this.receive(method, params))
    process.events.once('exit', (error?: Error) => {
      release()
      this.exit(error)
    })
  }

  activate(turnId: string): void {
    this.turnId = turnId
    for (const { method, params } of this.buffered) this.receive(method, params)
    this.buffered.length = 0
    if (this.disconnected) this.exit(this.exitError)
  }

  receive(method: string, params: Record<string, unknown>): void {
    if (this.settled) return
    if (!this.turnId) {
      this.buffered.push({ method, params })
      return
    }
    const id = (params.turn as { id?: string } | undefined)?.id
      || (params.approval as { turnId?: string } | undefined)?.turnId || params.turnId
    const terminal = method === 'turn/completed'
    if ((id && id !== this.turnId) || (terminal && id !== this.turnId)) return
    this.enqueue(() => this.handle(method, params), terminal)
  }

  exit(error?: Error): void {
    if (this.settled) return
    this.disconnected = true
    this.exitError = error
    if (this.turnId) this.enqueue(() => this.handleExit(error), true)
  }

  private enqueue(operation: () => Promise<void>, terminal: boolean): void {
    this.settled = terminal
    const handling = this.pending.then(operation)
    this.pending = handling.catch(this.onError)
    if (terminal) this.trackSettlement(handling)
  }
}

export function markQuietTurns(
  turns: Iterable<{ lastActivityAt: number; quiet: boolean }>,
  now: number,
  quietAfterMs: number,
): boolean {
  let changed = false
  for (const turn of turns) {
    if (turn.quiet || now - turn.lastActivityAt < quietAfterMs) continue
    turn.quiet = true
    changed = true
  }
  return changed
}
