import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isUnresolvedWorkStart, launchAstraWorkContinue, launchAstraWorkStart, markWorkInterrupted, normalizeWorkRecord, parseWorkStartLine, sanitizeWorkDiagnostic, showAstraWork } from '../src/main/work'

const fixture = fileURLToPath(new URL('./fixtures/fake-astra.mjs', import.meta.url))

describe('Astra Work adapter', () => {
  let root = ''
  let statePath = ''
  let previousEnv: Record<string, string | undefined> = {}
  const envKeys = [
    'ASTRA_FAKE_WORK_STATE',
    'ASTRA_FAKE_WORK_BEHAVIOR',
    'ASTRA_FAKE_WORK_SHOW_PAYLOAD',
    'ASTRA_DESKTOP_WORK_LAUNCH_TIMEOUT_MS',
  ]

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-work-test-'))
    statePath = path.join(root, 'work-state.json')
    previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
    process.env.ASTRA_FAKE_WORK_STATE = statePath
  })

  afterEach(async () => {
    for (const key of envKeys) {
      const value = previousEnv[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(root, { recursive: true, force: true })
  })

  it('parses the incremental Work identity line from stderr', () => {
    expect(parseWorkStartLine('Work work-123 · branch feat/login\r')).toEqual({ workId: 'work-123', branchId: 'feat/login' })
    expect(parseWorkStartLine('Starting work...')).toBeNull()
  })

  it('launches, observes, and continues a durable Work', async () => {
    const started = await launchAstraWorkStart(fixture, root, {
      goal: '完成登录改造',
      doneWhen: ['所有测试通过', '完成窄屏验收'],
      permissionMode: 'auto',
    }, 'workspace-1')
    expect(started.record).toMatchObject({
      id: 'work-test-1',
      branchId: 'branch-test-1',
      workspaceId: 'workspace-1',
      goal: '完成登录改造',
      doneWhen: ['所有测试通过', '完成窄屏验收'],
      activity: 'working',
      status: 'preparing',
      recoveryRequired: false,
    })
    expect(started.record.localAttemptId).toBeTruthy()
    expect(JSON.parse(await readFile(statePath, 'utf8'))).toMatchObject({
      goal: '完成登录改造',
      doneWhen: ['所有测试通过', '完成窄屏验收'],
      workspace: root,
      permissionMode: 'auto',
    })
    await once(started.process, 'exit')

    const observed = await showAstraWork(fixture, root, started.record.id, 'workspace-1', { ...started.record, activity: 'idle' })
    expect(observed.status).toBe('blocked')
    expect(observed.deliveryStatus).toBe('verification_required')
    expect(observed.totalCriteria).toBe(2)
    expect(observed.tasks).toHaveLength(2)
    expect(observed.tasks[1].dependsOn).toEqual(['task-1'])

    const continued = await launchAstraWorkContinue(fixture, root, observed, '补充回归测试')
    expect(continued.record.activity).toBe('working')
    await once(continued.process, 'exit')

    const completed = await showAstraWork(fixture, root, observed.id, 'workspace-1', { ...continued.record, activity: 'idle' })
    expect(completed.status).toBe('ready_for_review')
    expect(completed.satisfiedCriteria).toBe(2)
    expect(completed.tasks.every((task) => task.status === 'completed')).toBe(true)
    expect(JSON.parse(await readFile(statePath, 'utf8')).continued).toBe(true)
  })

  it('normalizes the canonical observation and graph wire shape', () => {
    const record = normalizeWorkRecord({
      work: {
        overview: {
          work_id: 'work-1',
          goal: { goal: '发布新版本' },
          delivery_branch: { branch_id: 'release-1' },
          delivery: { status: 'ready_for_review', required_criterion_count: 1, satisfied_criterion_count: 1 },
        },
      },
      task_graph: {
        entries: [{ item_id: 'task-1', objective: '构建', execution: { status: 'completed' }, delivery: { status: 'delivered' } }],
        dependencies: { entries: [] },
      },
    }, { id: 'work-1', workspaceId: 'workspace-1', activity: 'idle' })
    expect(record).toMatchObject({
      goal: '发布新版本',
      branchId: 'release-1',
      status: 'ready_for_review',
      totalCriteria: 1,
      satisfiedCriteria: 1,
    })
    expect(record.tasks[0]).toMatchObject({ id: 'task-1', title: '构建', status: 'completed' })
  })

  it('reads the real CLI graph page and keeps delivery blockers visible', async () => {
    const graph = JSON.parse(await readFile(fileURLToPath(new URL('../fixtures/contracts/work_task_graph_v2.json', import.meta.url)), 'utf8'))
    const record = normalizeWorkRecord({
      work: { overview: { work_id: 'work-1', goal: { goal: '发布新版本' }, delivery: { status: 'verification_required' } } },
      task_graph: graph,
    }, { id: 'work-1', workspaceId: 'workspace-1', activity: 'idle' })
    expect(record.tasks).toHaveLength(graph.items.entries.length)
    expect(record.tasks[0]).toMatchObject({ id: 'task-a', title: 'Implement task-a', status: 'completed' })

    const blocked = normalizeWorkRecord({
      work: {},
      task_graph: {
        items: {
          entries: [{ item_id: 'task-blocked', objective: '验证交付', execution: { status: 'completed' }, delivery: { status: 'blocked', summary: '证据不可用' } }],
        },
        dependencies: { entries: [] },
      },
    }, { id: 'work-1', workspaceId: 'workspace-1', activity: 'idle' })
    expect(blocked.tasks[0]).toMatchObject({ id: 'task-blocked', status: 'blocked', detail: '验证交付\n证据不可用' })
  })

  it('preserves the CLI delivery blocker while a local process is working or exits', () => {
    const observation = {
      work: {
        overview: { delivery: { status: 'verification_required' } },
        finding: { fact_code: 'verification_required', cause_code: 'delivery_evidence_missing' },
      },
    }
    const context = { id: 'work-1', workspaceId: 'workspace-1' }
    const running = normalizeWorkRecord(observation, { ...context, activity: 'working' })
    expect(running).toMatchObject({ status: 'blocked', summary: 'delivery_evidence_missing', activity: 'working' })
    const exited = normalizeWorkRecord(observation, {
      ...context, existing: { ...running, activity: 'idle', processNote: 'process exited (1)' },
    })
    expect(exited).toMatchObject({ status: 'blocked', summary: 'delivery_evidence_missing', activity: 'idle', processNote: 'process exited (1)' })
    expect(normalizeWorkRecord({}, { ...context, activity: 'working' }).status).toBe('unknown')
  })

  it('rejects invisible interactive approval before spawning or recording a Work', async () => {
    await expect(launchAstraWorkStart(fixture, root, {
      goal: '需要人工审批', doneWhen: [], permissionMode: 'prompt',
    }, 'workspace-1')).rejects.toThrow(/无法等待不可见的人工审批/)
    await expect(readFile(statePath, 'utf8')).rejects.toThrow()
  })

  it('preserves fast-close outcomes and removes terminal control sequences from diagnostics', async () => {
    process.env.ASTRA_FAKE_WORK_BEHAVIOR = 'fast-fail'
    const started = await launchAstraWorkStart(fixture, root, {
      goal: '快速失败', doneWhen: [], permissionMode: 'auto',
    }, 'workspace-1')
    if (!started.outcome) await once(started.process, 'close')
    expect(started.outcome).toMatchObject({ code: 3 })
    expect(started.outcome?.stderr).toContain('Server error: outcome unavailable')
    const diagnostic = sanitizeWorkDiagnostic(started.outcome?.stderr || '')
    expect(diagnostic).toContain('Server error: outcome unavailable')
    expect(diagnostic).not.toContain('\u001b')
  })

  it('recovers an identity emitted after the launch timeout and keeps it gated for reconciliation', async () => {
    process.env.ASTRA_FAKE_WORK_BEHAVIOR = 'late-id'
    process.env.ASTRA_DESKTOP_WORK_LAUNCH_TIMEOUT_MS = '100'
    const started = await launchAstraWorkStart(fixture, root, {
      goal: '迟到标识', doneWhen: [], permissionMode: 'auto',
    }, 'workspace-1')
    expect(started.record).toMatchObject({ id: 'work-test-1', status: 'unknown', recoveryRequired: true })
    expect(isUnresolvedWorkStart(started.record)).toBe(false)
    if (!started.outcome) await once(started.process, 'close')
    expect(started.outcome).toMatchObject({ code: 0 })
  })

  it('returns an unresolved start record when the process closes without an identity', async () => {
    process.env.ASTRA_FAKE_WORK_BEHAVIOR = 'no-id'
    process.env.ASTRA_DESKTOP_WORK_LAUNCH_TIMEOUT_MS = '100'
    const started = await launchAstraWorkStart(fixture, root, {
      goal: '未知创建结果', doneWhen: [], permissionMode: 'auto',
    }, 'workspace-1')
    expect(started.record).toMatchObject({ status: 'unknown', activity: 'idle', recoveryRequired: true })
    expect(started.record.localAttemptId).toBeTruthy()
    expect(started.record.id).toBe(`pending:${started.record.localAttemptId}`)
    expect(isUnresolvedWorkStart(started.record)).toBe(true)
    expect(started.record.error).toContain('启动超时')
    expect(started.outcome).toMatchObject({ code: 0 })
  })

  it('rejects error payloads and mismatched observations instead of marking them synchronized', async () => {
    process.env.ASTRA_FAKE_WORK_SHOW_PAYLOAD = JSON.stringify({ error: 'unavailable' })
    await expect(showAstraWork(fixture, root, 'work-test-1', 'workspace-1')).rejects.toThrow(/匹配标识或有效状态/)

    process.env.ASTRA_FAKE_WORK_SHOW_PAYLOAD = JSON.stringify({
      work: { overview: { work_id: 'work-other', delivery: { status: 'ready_for_review' } } },
    })
    await expect(showAstraWork(fixture, root, 'work-test-1', 'workspace-1')).rejects.toThrow(/匹配标识或有效状态/)
  })

  it('marks interrupted local attempts as unknown and requires reconciliation', () => {
    const running = normalizeWorkRecord({
      work: { overview: { delivery: { status: 'verification_required' } } },
    }, { id: 'work-1', workspaceId: 'workspace-1', activity: 'working' })
    const interrupted = markWorkInterrupted({ ...running, localAttemptId: 'attempt-1' })
    expect(interrupted).toMatchObject({
      id: 'work-1', localAttemptId: 'attempt-1', status: 'unknown', activity: 'idle', recoveryRequired: true,
    })
    expect(interrupted.processNote).toContain('实际结果尚未确认')
  })
})
