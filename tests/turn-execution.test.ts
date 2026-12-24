import { describe, expect, it, vi } from 'vitest'
import { applyDelegatedWorkspacePermission, autoRespondToApproval, bindConversationThread, markQuietTurns, resolveTurnExecutionContext, respondToApproval, scheduledTaskExecution, TurnNotifications } from '../src/main/turn-execution'
import type { DesktopSnapshot, ScheduledTask } from '../src/shared/types'

const settings: DesktopSnapshot['settings'] = {
  model: 'global-model',
  permissionMode: 'bypass',
  reasoningEffort: 'high',
  activeWorkspaceId: 'workspace-a',
  activeConversationId: 'conversation-a',
}

const task: ScheduledTask = {
  id: 'task-1',
  name: '每日检查',
  prompt: '检查项目',
  workspaceId: 'workspace-b',
  model: 'task-model',
  reasoningEffort: 'low',
  permissionMode: 'plan',
  schedule: { kind: 'daily', time: '09:00' },
  enabled: true,
  nextRunAt: '2026-11-29T09:00:00+08:00',
  createdAt: '2026-11-28T09:00:00+08:00',
  updatedAt: '2026-11-28T09:00:00+08:00',
}

describe('turn execution context', () => {
  it('uses global settings for interactive turns', () => {
    expect(resolveTurnExecutionContext(settings)).toEqual({
      model: 'global-model',
      permissionMode: 'bypass',
      reasoningEffort: 'high',
    })
  })

  it('keeps scheduled model and permissions isolated from global settings', () => {
    const execution = scheduledTaskExecution(task, 'run-1')
    expect(execution).toEqual({
      model: 'task-model',
      permissionMode: 'plan',
      reasoningEffort: 'low',
      scheduledTaskId: 'task-1',
      scheduledRunId: 'run-1',
    })
    expect(settings.model).toBe('global-model')
    expect(settings.permissionMode).toBe('bypass')
  })
})

describe('automatic permission handling', () => {
  it('preserves bypass for writable worktrees and keeps read-only delegation restricted', () => {
    const writable = resolveTurnExecutionContext(settings)
    applyDelegatedWorkspacePermission(writable, { mode: 'worktree' })
    expect(writable.permissionMode).toBe('bypass')

    const automatic = { ...writable, permissionMode: 'auto' as const }
    applyDelegatedWorkspacePermission(automatic, { mode: 'worktree' })
    expect(automatic.permissionMode).toBe('prompt')

    const readOnly = resolveTurnExecutionContext(settings)
    applyDelegatedWorkspacePermission(readOnly, { mode: 'read-only' })
    expect(readOnly.permissionMode).toBe('plan')
  })

  it('normalizes legacy scheduled prompt execution to auto', () => {
    expect(scheduledTaskExecution({ ...task, permissionMode: 'prompt' }, 'run-legacy').permissionMode).toBe('auto')
  })

  it('automatically allows approvals for bypass turns and scheduled auto runs', async () => {
    const process = { request: vi.fn().mockResolvedValue({}) }
    await expect(autoRespondToApproval(process, 'approval-main', { permissionMode: 'bypass' })).resolves.toBe('accepted')
    await expect(autoRespondToApproval(process, 'approval-scheduled', { permissionMode: 'auto', scheduledRunId: 'run-1' })).resolves.toBe('accepted')
    expect(process.request).toHaveBeenNthCalledWith(1, 'approval/respond', { approvalId: 'approval-main', decision: 'allow_once' })
    expect(process.request).toHaveBeenNthCalledWith(2, 'approval/respond', { approvalId: 'approval-scheduled', decision: 'allow_once' })
  })

  it('keeps interactive auto and restricted scheduled runs manual', async () => {
    const process = { request: vi.fn() }
    await expect(autoRespondToApproval(process, 'approval-auto', { permissionMode: 'auto' })).resolves.toBe('manual')
    await expect(autoRespondToApproval(process, 'approval-plan', { permissionMode: 'plan', scheduledRunId: 'run-1' })).resolves.toBe('manual')
    await expect(autoRespondToApproval(process, 'approval-deny', { permissionMode: 'deny', scheduledRunId: 'run-1' })).resolves.toBe('manual')
    expect(process.request).not.toHaveBeenCalled()
  })
})

describe('approval response ordering', () => {
  it('keeps scheduled cleanup pending when the CLI rejects the response', async () => {
    const process = { request: vi.fn().mockRejectedValue(new Error('response failed')) }
    const afterAccepted = vi.fn()
    await expect(respondToApproval(process, 'approval-1', 'allow_once', afterAccepted)).rejects.toThrow('response failed')
    expect(afterAccepted).not.toHaveBeenCalled()
  })

  it('clears scheduled approval state only after CLI acceptance', async () => {
    const process = { request: vi.fn().mockResolvedValue({}) }
    const afterAccepted = vi.fn().mockResolvedValue(undefined)
    await respondToApproval(process, 'approval-1', 'allow_once', afterAccepted)
    expect(afterAccepted).toHaveBeenCalledOnce()
  })

  it('recognizes a closed approval without recording an approval decision', async () => {
    const closed = new Error('approval is no longer pending', { cause: { data: { code: 'approval_closed' } } })
    const process = { request: vi.fn().mockRejectedValue(closed) }
    const afterAccepted = vi.fn()
    await expect(respondToApproval(process, 'approval-1', 'allow_once', afterAccepted)).resolves.toBe('closed')
    expect(afterAccepted).not.toHaveBeenCalled()
  })
})

describe('bindConversationThread', () => {
  it('uses the acknowledged CLI session for an imported conversation', async () => {
    const request = vi.fn()
    const startThread = vi.fn(async () => 'cli-session')
    await expect(bindConversationThread({ request }, { id: 'import', source: 'codex' }, startThread, false))
      .resolves.toEqual({ threadId: 'cli-session', created: true, restartedRuntime: false })
    expect(request).not.toHaveBeenCalled()
  })

  it('binds to the existing server session after the CLI acknowledges resume', async () => {
    const request = vi.fn(async () => ({}))
    const startThread = vi.fn()
    await expect(bindConversationThread({ request }, { id: 'desktop-id', runtimeId: 'existing' }, startThread, false))
      .resolves.toEqual({ threadId: 'existing', created: false, restartedRuntime: false })
    expect(request).toHaveBeenCalledWith('thread/resume', { threadId: 'existing' })
    expect(startThread).not.toHaveBeenCalled()
  })

  it('creates a replacement session only after a definitive missing-session response', async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error('selected Server session has no restorable canonical state'))
      .mockRejectedValueOnce(new Error('resume authentication failed'))
    const startThread = vi.fn(async () => 'replacement')
    await expect(bindConversationThread({ request }, { id: 'missing' }, startThread, false))
      .resolves.toEqual({ threadId: 'replacement', created: true, restartedRuntime: true })
    await expect(bindConversationThread({ request }, { id: 'existing' }, startThread, false))
      .rejects.toThrow('resume authentication failed')
    expect(startThread).toHaveBeenCalledTimes(1)
  })
})

describe('turn notification delivery', () => {
  it('buffers a same-chunk terminal notification until the acknowledged turn is active', async () => {
    const handled: string[] = []
    const settlements: Array<Promise<void>> = []
    const notifications = new TurnNotifications(
      async (method) => { handled.push(method) },
      async () => { handled.push('exit') },
      (settlement) => { settlements.push(settlement) },
      vi.fn(),
    )

    notifications.receive('turn/completed', { turn: { id: 'turn-1' }, status: 'completed' })
    expect(handled).toEqual([])
    notifications.activate('turn-1')
    await Promise.all(settlements)
    notifications.receive('turn/completed', { turn: { id: 'turn-1' }, status: 'completed' })
    notifications.receive('turn/completed', { turn: { id: 'older-turn' }, status: 'failed' })

    expect(handled).toEqual(['turn/completed'])
    expect(settlements).toHaveLength(1)
  })

  it('marks a quiet turn without interrupting the owning CLI process', () => {
    const interrupt = vi.fn()
    const turn = { lastActivityAt: 1_000, quiet: false, interrupt }

    expect(markQuietTurns([turn], 301_001, 300_000)).toBe(true)
    expect(turn.quiet).toBe(true)
    expect(interrupt).not.toHaveBeenCalled()
    expect(markQuietTurns([turn], 600_000, 300_000)).toBe(false)
  })
})
