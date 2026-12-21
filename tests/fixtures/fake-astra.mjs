#!/usr/bin/env node
import path from 'node:path'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import readline from 'node:readline'

const args = process.argv.slice(2)
const requestedDeployment = args[0] === '--api-url' ? args.splice(0, 2)[1] : undefined
const deployment = requestedDeployment || process.env.ASTRA_FAKE_MOI_DEPLOYMENT
const expectedGeneration = args[0] === '--expected-auth-generation' ? args.splice(0, 2)[1] : undefined
const moiStatePath = process.env.ASTRA_FAKE_MOI_STATE
if (args.includes('--help')) {
  if (moiStatePath && JSON.parse(readFileSync(moiStatePath, 'utf8')).unsupportedGeneration) {
    console.error("unexpected argument '--expected-auth-generation'")
    process.exit(2)
  }
  console.log('Usage: astra [--expected-auth-generation <GENERATION>]')
  process.exit(0)
}
const readMoi = () => moiStatePath ? JSON.parse(readFileSync(moiStatePath, 'utf8')) : { version: 1, state: 'not_configured' }
if (args.includes('--version')) {
  console.log('astra 0.2.15-test')
  process.exit(0)
}
if (args.join(' ') === 'auth status --json') {
  console.log(JSON.stringify(readMoi()))
  process.exit(0)
}
if (args[0] === 'login' && moiStatePath) {
  const before = readMoi()
  process.stdin.resume()
  process.stdin.once('end', () => setTimeout(() => {
    if (before.deny) {
      console.error('Open https://uc.example.test/authorize?code_challenge=fake-private-challenge')
      console.error('UC authorization denied')
      process.exit(7)
    }
    writeFileSync(moiStatePath, JSON.stringify({
      version: 1, state: 'signed_in', astra_url: deployment,
      environment: 'test-deployment', subject: before.nextSubject || 'account-a', generation: randomUUID(),
      revokeError: before.revokeError,
    }))
    process.exit(0)
  }, before.delay || 0))
} else if (args[0] === 'logout' && moiStatePath) {
  const before = readMoi()
  writeFileSync(moiStatePath, JSON.stringify({ version: 1, state: 'signed_out' }))
  if (before.revokeError) {
    console.error('UC revocation unavailable')
    process.exit(8)
  }
  process.exit(0)
}
const protectedCommand = ['refresh', 'work start', 'work continue', 'session save-continuation'].find(
  (command) => args.slice(0, command.split(' ').length).join(' ') === command,
) || (args.slice(-2).join(' ') === 'serve stdio' ? 'serve stdio' : undefined)
if (protectedCommand) {
  const status = readMoi()
  if ((expectedGeneration !== undefined && expectedGeneration !== status.generation)
    || (expectedGeneration !== undefined && status.astra_url !== deployment)) {
    console.error('MOI account or environment changed; restart Astra')
    process.exit(1)
  }
}

if (args[0] === 'refresh') {
  if (process.env.ASTRA_FAKE_PROFILE_LOG) appendFileSync(process.env.ASTRA_FAKE_PROFILE_LOG, 'refresh\n')
  if (process.env.ASTRA_FAKE_PROFILE_STATE) writeFileSync(process.env.ASTRA_FAKE_PROFILE_STATE, 'ready')
  console.log('MOI credential is ready')
  process.exit(0)
}
if (args[0] === 'model' && args[1] === 'list') {
  console.log(JSON.stringify({ items: [
    { name: 'test-model', description: 'Deterministic acceptance model', context_window: 128000, is_active: true },
    { name: 'scheduled-model', description: 'Isolated scheduled task model', context_window: 128000, supported_reasoning_efforts: ['low', 'high'], is_active: true },
  ] }))
  process.exit(0)
}
if (args[0] === 'skill' && args[1] === 'list') {
  console.log(JSON.stringify({ skills: [], total: 0, next_cursor: null }))
  process.exit(0)
}
if (args[0] === 'session' && args[1] === 'show' && process.env.ASTRA_FAKE_SUBAGENT_STATE) {
  console.log(readFileSync(process.env.ASTRA_FAKE_SUBAGENT_STATE, 'utf8'))
  process.exit(0)
}
if (args[0] === 'permissions' && args[1] === 'trace') {
  process.exit(0)
}
if (args[0] === 'work') {
  const statePath = process.env.ASTRA_FAKE_WORK_STATE
  if (!statePath) process.exit(1)
  const doneWhen = []
  for (let index = 2; index < args.length; index += 1) {
    if (args[index] === '--done-when' && args[index + 1]) {
      doneWhen.push(args[index + 1])
      index += 1
    }
  }
  if (args[1] === 'start') {
    const goal = []
    let workspace = ''
    let permissionMode = ''
    for (let index = 2; index < args.length; index += 1) {
      if (['--workspace', '--permission-mode', '--done-when'].includes(args[index]) && args[index + 1]) {
        if (args[index] === '--workspace') workspace = args[index + 1]
        if (args[index] === '--permission-mode') permissionMode = args[index + 1]
        index += 1
      } else {
        goal.push(args[index])
      }
    }
    const state = { workId: 'work-test-1', branchId: 'branch-test-1', goal: goal.join(' '), doneWhen, workspace, permissionMode, continued: false }
    const behavior = process.env.ASTRA_FAKE_WORK_BEHAVIOR || ''
    writeFileSync(statePath, JSON.stringify(state))
    const writeIdentity = () => process.stderr.write(`Work ${state.workId} · branch ${state.branchId}\n`)
    if (behavior === 'fast-fail') {
      writeIdentity()
      process.stderr.write('\\u001b[38;5;9mServer error: outcome unavailable\\u001b[39m\n')
      setTimeout(() => process.exit(3), 0)
      await new Promise(() => {})
    } else if (behavior === 'late-id') {
      process.on('SIGTERM', () => {})
      setTimeout(() => {
        writeIdentity()
        setTimeout(() => process.exit(0), 20)
      }, 250)
      // Do not fall through to the stdin lifecycle below before the delayed identity is emitted.
      await new Promise(() => {})
    } else if (behavior === 'no-id') {
      setTimeout(() => process.exit(0), 250)
      await new Promise(() => {})
    } else {
      writeIdentity()
      setTimeout(() => process.exit(0), 80)
    }
  } else if (args[1] === 'show') {
    const payload = process.env.ASTRA_FAKE_WORK_SHOW_PAYLOAD
    if (payload) {
      console.log(payload)
      process.exit(0)
    }
    if (process.env.ASTRA_FAKE_WORK_BEHAVIOR === 'fast-fail') {
      console.log(JSON.stringify({ error: 'work outcome unavailable' }))
      process.exit(0)
    }
    const state = JSON.parse(readFileSync(statePath, 'utf8'))
    console.log(JSON.stringify({
      work: {
        overview: {
          work_id: state.workId,
          goal: { goal: state.goal },
          criteria: { member_count: state.doneWhen.length },
          delivery_branch: { branch_id: state.branchId },
          delivery: {
            status: state.continued ? 'ready_for_review' : 'verification_required',
            required_criterion_count: state.doneWhen.length,
            satisfied_criterion_count: state.continued ? state.doneWhen.length : 0,
          },
        },
      },
      task_graph: {
        entries: [
          {
            item_id: 'task-1',
            objective: '实现核心改动',
            expected_result: '核心逻辑完成并通过单元测试',
            execution: { status: state.continued ? 'completed' : 'running' },
            delivery: { status: state.continued ? 'delivered' : 'unreported', summary: state.continued ? '单元测试通过' : '' },
            verification: { status: state.continued ? 'evidence_available' : 'unknown' },
          },
          {
            item_id: 'task-2',
            objective: '完成验收',
            expected_result: '窄屏与桌面验收通过',
            execution: { status: state.continued ? 'completed' : 'not_started' },
            delivery: { status: state.continued ? 'delivered' : 'unreported', summary: state.continued ? '验收完成' : '' },
            verification: { status: state.continued ? 'evidence_available' : 'unknown' },
          },
        ],
        dependencies: { entries: [{ predecessor_item_id: 'task-1', successor_item_id: 'task-2', kind: 'dependency' }] },
      },
    }))
    process.exit(0)
  } else if (args[1] === 'continue') {
    const state = JSON.parse(readFileSync(statePath, 'utf8'))
    state.continued = true
    writeFileSync(statePath, JSON.stringify(state))
    process.stderr.write(`Work ${state.workId} · branch ${state.branchId}\n`)
    setTimeout(() => process.exit(0), 80)
  } else {
    process.exit(1)
  }
}

if (args[0] === 'login') {
  // Browser work is emulated above. Do not start the stdio RPC fixture.
  await new Promise(() => {})
}

let turnSequence = 0
const approvalsByTurn = new Map()
const streamingPrefixes = new Map()
const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
function send(frame) {
  process.stdout.write(`${JSON.stringify(frame)}\n`)
}
function recordTurn(params) {
  if (!process.env.ASTRA_FAKE_TURN_LOG) return
  const text = (params.input || []).map((item) => item.text || '').join('\n')
  if (process.env.ASTRA_FAKE_AUTOMATION_TOKEN_LOG && process.env.ASTRA_DESKTOP_AUTOMATION_TOKEN) {
    appendFileSync(process.env.ASTRA_FAKE_AUTOMATION_TOKEN_LOG, `${JSON.stringify({
      conversationId: process.env.ASTRA_DESKTOP_AUTOMATION_CONVERSATION,
      token: process.env.ASTRA_DESKTOP_AUTOMATION_TOKEN,
    })}\n`)
  }
  const isolated = process.env.ASTRA_FAKE_ISOLATED_LOG === '1' && path.basename(process.env.ASTRA_LOCAL_STATE_ROOT ?? '') === 'scratch'
  const log = isolated ? path.join(process.env.ASTRA_LOCAL_STATE_ROOT, 'qa-turns.jsonl') : process.env.ASTRA_FAKE_TURN_LOG
  appendFileSync(log, `${JSON.stringify({
    threadId: params.threadId,
    text,
    cwd: process.cwd(),
    model: params.model,
    permissionMode: params.permissionMode,
    automationToken: process.env.ASTRA_DESKTOP_AUTOMATION_TOKEN || '',
    collaborationSocket: process.env.ASTRA_DESKTOP_COLLABORATION_SOCKET || '',
    collaborationToken: process.env.ASTRA_DESKTOP_COLLABORATION_TOKEN || '',
    developerInstructions: params.developerInstructions || '',
    recordedAt: new Date().toISOString(),
    args,
  })}\n`)
}
function emitToolStep(turnId, name, description, at) {
  const item = { type: 'dynamicToolCall', id: `${turnId}-${name}-${at}`, name, tool: name }
  const input = { description }
  setTimeout(() => send({ jsonrpc: '2.0', method: 'item/started', params: { item: { ...item, arguments: input, input } } }), at)
  setTimeout(() => send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { ...item, durationMs: 30 } } }), at + 60)
}

function emitStepScenario(turnId, checkpointOnly, includeInvestigation = false) {
  const steps = checkpointOnly
    ? [['write', 'Edit src/checkpoint.ts'], ['bash', '$ pnpm test'], ['read', 'Read src/checkpoint.ts'], ['search', 'Search checkpoint coverage']]
    : [['write', 'Edit src/feature.ts'], ['read', 'Read src/feature.ts'], ['grep', 'Search feature references'], ['shell', 'Run local inspection'], ['browser', 'Open preview'], ['desktop', 'Inspect desktop result']]
  if (includeInvestigation) steps.unshift(['read', 'Read src/checkpoint.ts'], ['search', 'Find verification targets'])
  const boundary = checkpointOnly && !includeInvestigation ? 2 : 4
  steps.slice(0, boundary).forEach(([name, description], index) => emitToolStep(turnId, name, description, 30 + index * 120))
  setTimeout(() => {
    steps.slice(boundary).forEach(([name, description], index) => emitToolStep(turnId, name, description, index * 120))
    setTimeout(() => completeTurn(turnId), steps.slice(boundary).length * 120 + 200)
  }, 1800)
}

function emitSubagentCheckpointScenario(turnId, statePath) {
  const createdAt = new Date().toISOString()
  const runs = [
    { run_id: 'parent-run', depth: 0, status: 'running', created_at: createdAt },
    { run_id: 'child-run', parent_run_id: 'parent-run', depth: 1, status: 'running', agent_name: 'Inspect layout', created_at: createdAt },
  ]
  const saveState = () => writeFileSync(statePath, JSON.stringify({ run_tree: { runs }, transcript: { items: [] } }))
  saveState()
  send({ jsonrpc: '2.0', method: 'turn/runtimeFeedback', params: { runtimeFeedback: { identity: { run_id: 'parent-run' } } } })
  emitToolStep(turnId, 'agent', 'Spawn agent: Inspect layout', 30)
  emitToolStep(turnId, 'write', 'Edit synthetic-preview.ts', 200)
  emitToolStep(turnId, 'bash', '$ pnpm test', 400)
  setTimeout(() => {
    runs[1].status = 'completed'
    saveState()
  }, 1200)
  setTimeout(() => completeTurn(turnId), 6500)
}

function completeTurn(turnId, status = 'completed', responseText = '') {
  const text = responseText || (status === 'completed' ? '已完成测试任务。' : '定时任务审批被拒绝。')
  const prefix = streamingPrefixes.get(turnId) || ''
  streamingPrefixes.delete(turnId)
  const remaining = text.startsWith(prefix) ? text.slice(prefix.length) : text
  if (status === 'completed' && process.env.ASTRA_FAKE_STREAM_CHUNKS === '1') {
    const characters = Array.from(remaining)
    const chunks = Array.from({ length: Math.ceil(characters.length / 3) }, (_, index) => characters.slice(index * 3, index * 3 + 3).join(''))
    for (const [index, chunk] of chunks.entries()) {
      setTimeout(() => send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: chunk } }), index * 160)
    }
    setTimeout(() => {
      send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'agentMessage', text } } })
      send({ jsonrpc: '2.0', method: 'turn/completed', params: { status, turn: { id: turnId } } })
    }, chunks.length * 160)
    return
  }
  send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: text } })
  send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'agentMessage', text } } })
  send({ jsonrpc: '2.0', method: 'turn/completed', params: { status, turn: { id: turnId } } })
}

input.on('line', (line) => {
  if (!line.trim()) return
  const frame = JSON.parse(line)
  if (frame.method === 'thread/start') {
    const profileState = process.env.ASTRA_FAKE_PROFILE_STATE
    if (profileState && existsSync(profileState) && readFileSync(profileState, 'utf8') === 'pending') {
      if (process.env.ASTRA_FAKE_PROFILE_LOG) appendFileSync(process.env.ASTRA_FAKE_PROFILE_LOG, 'rejected\n')
      send({ jsonrpc: '2.0', id: frame.id, error: { message: "profile 'moi-test-ext_account' is not logged in" } })
      return
    }
    if (process.env.ASTRA_FAKE_PROFILE_LOG) appendFileSync(process.env.ASTRA_FAKE_PROFILE_LOG, 'started\n')
    send({ jsonrpc: '2.0', id: frame.id, result: { thread: { id: `fake-thread-${randomUUID()}` } } })
    return
  }
  if (frame.method === 'turn/start') {
    turnSequence += 1
    const turnId = `fake-turn-${turnSequence}`
    recordTurn(frame.params || {})
    const prompt = (frame.params?.input || []).map((item) => item.text || '').join('\n')
    const respond = () => send({ jsonrpc: '2.0', id: frame.id, result: { turn: { id: turnId } } })
    if (prompt.includes('[hold-title]')) setTimeout(respond, 8000)
    else respond()
    if (prompt.includes('[hold] 重启前运行') && process.env.ASTRA_FAKE_SUBAGENT_STATE) {
      send({ jsonrpc: '2.0', method: 'turn/runtimeFeedback',
        params: { runtimeFeedback: { identity: { run_id: 'restart-recovery-run' } } } })
    }
    let responseText = ''
    if (prompt.includes('[conversation-title]')) {
      responseText = process.env.ASTRA_FAKE_TITLE || '首条消息任务概述'
    }
    if (prompt.includes('[collaboration-cli-list]')) {
      responseText = execFileSync(process.execPath, [process.env.ASTRA_DESKTOP_COLLABORATION_CLI, 'list'], {
        env: process.env,
        encoding: 'utf8',
        timeout: 10_000,
      })
    }
    const scheduleCommand = prompt.match(/\[schedule-cli\] ([^\n]+)/)?.[1]
    if (scheduleCommand) {
      try {
        responseText = execFileSync(process.execPath, [process.env.ASTRA_DESKTOP_COLLABORATION_CLI, 'schedule', ...JSON.parse(scheduleCommand)], {
          env: process.env, encoding: 'utf8', timeout: 10_000,
        })
      } catch (error) {
        responseText = JSON.stringify({ error: error.stderr?.trim() || error.message })
      }
    }
       if (process.env.ASTRA_FAKE_APPROVAL === '1' && !prompt.includes('[no-approval]')) {
      const approvalId = `fake-approval-${turnSequence}`
      approvalsByTurn.set(approvalId, turnId)
      if (process.env.ASTRA_FAKE_STREAM_CHUNKS === '1') {
        streamingPrefixes.set(turnId, '已完成')
        setTimeout(() => send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: '已完成' } }), 20)
      }
      setTimeout(() => send({ jsonrpc: '2.0', method: 'approval/requested', params: { approval: {
        id: approvalId,
        threadId: frame.params?.threadId,
        turnId,
        tool: 'shell',
        header: '运行项目检查',
        detail: '定时任务请求执行只读检查命令。',
        reason: '需要确认工具调用。',
        args: { command: 'pnpm test' },
      } } }), process.env.ASTRA_FAKE_STREAM_CHUNKS === '1' ? 180 : 25)
      return
    }
    if (prompt.includes('[subagent-checkpoint]') && !prompt.includes('[conversation-title]') && process.env.ASTRA_FAKE_SUBAGENT_STATE) {
      emitSubagentCheckpointScenario(turnId, process.env.ASTRA_FAKE_SUBAGENT_STATE)
      return
    }
    const phaseCheckpoints = prompt.includes('[phase-checkpoints]')
    if (prompt.includes('[steps]') || prompt.includes('[checkpoint]') || phaseCheckpoints) {
      emitStepScenario(turnId, phaseCheckpoints || prompt.includes('[checkpoint]'), phaseCheckpoints)
      return
    }
    const release = prompt.includes('[hold-recent]') ? process.env.ASTRA_FAKE_RECENT_REPLY_RELEASE
      : prompt.includes('[hold-title]') ? process.env.ASTRA_FAKE_FIRST_TURN_RELEASE : undefined
    if (release && !prompt.includes('[conversation-title]')) {
      const timer = setInterval(() => {
        if (!existsSync(release)) return
        clearInterval(timer)
        completeTurn(turnId, 'completed', responseText)
      }, 100)
      timer.unref()
      return
    }
    const titleDelay = prompt.includes('[conversation-title]') ? Number(process.env.ASTRA_FAKE_TITLE_DELAY_MS || 0) : 0
    const delay = titleDelay || (prompt.includes('[hold-title]') ? 10_000 : prompt.includes('[brief-hold]') ? 3_000 : prompt.includes('[hold]') ? 60_000 : Number(process.env.ASTRA_FAKE_TURN_DELAY_MS || 40))
    setTimeout(() => {
      if (prompt.includes('[conversation-title]') && prompt.includes('[title-delta]')) {
        send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: responseText } })
        send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'completed', turn: { id: turnId } } })
      } else {
        completeTurn(turnId, 'completed', responseText)
      }
    }, delay)
    return
  }
  if (frame.method === 'turn/interrupt') {
    send({ jsonrpc: '2.0', id: frame.id, result: {} })
    send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'interrupted', turn: { id: frame.params.turnId } } })
    return
  }
  if (frame.method === 'approval/respond') {
    const turnId = approvalsByTurn.get(frame.params?.approvalId)
    if (turnId) {
      approvalsByTurn.delete(frame.params.approvalId)
      setTimeout(() => completeTurn(turnId, frame.params.decision === 'deny' ? 'failed' : 'completed'), 40)
    }
    send({ jsonrpc: '2.0', id: frame.id, result: {} })
    return
  }
  send({ jsonrpc: '2.0', id: frame.id, result: {} })
})
input.on('close', () => process.exit(0))
process.stdin.resume()
