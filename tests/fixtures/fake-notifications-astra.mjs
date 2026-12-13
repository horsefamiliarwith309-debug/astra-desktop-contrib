#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import readline from 'node:readline'
import { execFile } from 'node:child_process'

const args = process.argv.slice(2)
for (const flag of ['--api-url', '--expected-auth-generation']) {
  const index = args.indexOf(flag)
  if (index >= 0) args.splice(index, 2)
}
if (args.includes('--help')) {
  console.log('Usage: astra [--expected-auth-generation <GENERATION>]')
  process.exit(0)
}
if (args.includes('--version')) {
  console.log('astra 0.2.15-notifications-test')
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  const gate = process.env.ASTRA_QA_AUTH_GATE
  const deadline = Date.now() + 8_000
  while (gate && existsSync(gate) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  console.log(process.env.ASTRA_FAKE_MOI_STATE ? readFileSync(process.env.ASTRA_FAKE_MOI_STATE, 'utf8') : JSON.stringify({ version: 1, state: 'not_configured' }))
  process.exit(0)
}
if (args[0] === 'model' && args[1] === 'list') {
  if (process.env.ASTRA_QA_MODEL_CATALOG_FILE) {
    console.log(readFileSync(process.env.ASTRA_QA_MODEL_CATALOG_FILE, 'utf8'))
    process.exit(0)
  }
  console.log(JSON.stringify({
    items: [
      { name: 'test-model', description: 'Notification acceptance model', context_window: 128000, is_active: true },
      { name: 'alternate-model', supported_reasoning_efforts: ['high'], context_window: 128000, is_active: true },
    ],
  }))
  process.exit(0)
}
if (args.includes('chat') && args.includes('--no-resume')) {
  const log = process.env.ASTRA_QA_SUGGESTION_LOG
  if (!log) process.exit(1)
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const prompt = Buffer.concat(chunks).toString()
  appendFileSync(log, JSON.stringify({ args, prompt }) + '\n')
  const gate = process.env.ASTRA_QA_SUGGESTION_GATE
  while (gate && existsSync(gate)) await new Promise((resolve) => setTimeout(resolve, 20))
  const messages = JSON.parse(prompt.split('\n').at(-1))
  const latestRequest = messages.filter((message) => message.role === 'user').at(-1)?.text
  if (latestRequest === '模拟模型暂不可用') process.exit(1)
  const suggestion = latestRequest === '没有合适的建议' ? '' : '把报告里的核心结论和后续待办整理成一条可以发到工作群里的消息。'
  console.log(JSON.stringify({ success: true, tool_calls_count: 0, text: JSON.stringify({ suggestion }) }))
  process.exit(0)
}

let turnSequence = 0
const liveGuidance = process.env.ASTRA_QA_LIVE_GUIDANCE === '1'
let activeTurn
const pendingApprovals = new Map()
const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
const promptText = (params) => (params.input || []).map((item) => item.text || '').join('\n')

function complete(turnId, text) {
  send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: text } })
  send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'agentMessage', text } } })
  send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'completed', turn: { id: turnId } } })
}

input.on('line', (line) => {
  if (!line.trim()) return
  const frame = JSON.parse(line)
  if (process.env.ASTRA_QA_RPC_LOG && ['turn/start', 'turn/interrupt', 'turn/guide'].includes(frame.method)) {
    appendFileSync(process.env.ASTRA_QA_RPC_LOG, `${JSON.stringify(frame)}\n`)
  }
  if (frame.method === 'initialize' && liveGuidance) {
    send({ id: frame.id, result: { capabilities: { activeRunGuidance: true } } })
    return
  }
  const gate = process.env.ASTRA_QA_BIND_GATE
  if (frame.method === 'thread/resume' && gate && existsSync(gate)) {
    const token = String(process.pid)
    appendFileSync(`${gate}.log`, `${token}\n`)
    const timer = setInterval(() => {
      if (!existsSync(`${gate}.${token}`)) return
      clearInterval(timer)
      send({ jsonrpc: '2.0', id: frame.id, result: {} })
    }, 20)
    return
  }
  if (frame.method === 'thread/start') {
    send({ jsonrpc: '2.0', id: frame.id, result: { thread: { id: `fake-thread-${randomUUID()}` } } })
    return
  }
  if (frame.method === 'turn/start') {
    if (process.env.ASTRA_QA_TURN_LOG) appendFileSync(process.env.ASTRA_QA_TURN_LOG, `${JSON.stringify(frame.params.input)}\n`)
    turnSequence += 1
    const turnId = `fake-turn-${turnSequence}`
    const prompt = promptText(frame.params || {})
    const rejectReturnedAdmissionGate = process.env.ASTRA_QA_RETURNED_ADMISSION_GATE
    if (rejectReturnedAdmissionGate && prompt === '拒绝投递且回退启动失败的测试输入') {
      const timer = setInterval(() => {
        if (!existsSync(rejectReturnedAdmissionGate)) return
        clearInterval(timer)
        send({ jsonrpc: '2.0', id: frame.id, error: { code: -32001, message: 'Synthetic follow-up admission denied.' } })
      }, 20)
      return
    }
    activeTurn = { turnId, threadId: frame.params.threadId, delayedStop: /验证实时补充|验证明确停止/.test(prompt), completeOnStop: liveGuidance && /验证实时补充/.test(prompt), approvalClosedOnResponse: prompt === '[qa:approval-response-closed]' }
    send({ jsonrpc: '2.0', id: frame.id, result: { turn: { id: turnId } } })
    if (process.env.ASTRA_QA_UI_FLOW && prompt === '使用桌面验收用例检查收件箱') {
      execFile('astra-desktop-automate', ['verify_local_ui', '{"id":"desktop-inbox"}'], { timeout: 155_000 }, (error, stdout, stderr) => {
        const result = error ? '验收桥接失败：' + (stdout || stderr || error.message) : stdout
        appendFileSync(process.env.ASTRA_QA_UI_FLOW, result)
        complete(turnId, result)
      })
      return
    }
    if (prompt.includes('Task objective:') && prompt.includes('[relay-qa:')) {
      const scenario = /\[relay-qa:([a-z]+)\]/.exec(prompt)?.[1]
      const file = 'result.txt'
      if (scenario === 'cancel') return
      if (prompt.includes('Independently verify')) {
        const observed = readFileSync(file, 'utf8')
        if (observed === 'draft') complete(turnId, 'VERDICT: FAIL\nExpected corrected output. Reproduce by reading result.txt.')
        else complete(turnId, 'VERDICT: PASS\nRead result.txt and confirmed corrected output.')
      } else {
        const repair = prompt.includes('Fix the issues reported')
        if (repair && !prompt.includes('Reproduce by reading result.txt.')) {
          complete(turnId, 'Missing evidence from reviewer.')
          return
        }
        writeFileSync(file, repair || scenario === 'pass' ? 'corrected' : 'draft')
        complete(turnId, repair ? 'Updated result.txt from review evidence.' : 'Wrote result.txt.')
      }
      return
    }
    if (prompt.includes('按上次方式验收')) {
      const instructions = frame.params.workspaceInstructions ?? frame.params.developerInstructions ?? ''
      const ok = instructions.includes('User-confirmed workflow memory') && instructions.includes('390px') && instructions.includes('pnpm test')
      complete(turnId, ok ? 'Workflow verified: pnpm test; 390px and 1440px' : 'Workflow memory missing')
      return
    }
    if (prompt.includes('验证实时补充')) {
      send({ method: 'item/started', params: { turnId, item: { type: 'reasoning' } } })
      send({ method: 'item/reasoning/textDelta', params: { turnId, delta: 'Check the sample output. ' } })
      send({ method: 'item/reasoning/textDelta', params: { turnId, delta: 'Then verify the result.' } })
      send({ method: 'item/completed', params: { turnId, item: { type: 'reasoning' } } })
    }
    const longToolGate = process.env.ASTRA_QA_LONG_TOOL_GATE
    if (longToolGate && prompt === '等待长工具完成') {
      const item = { id: 'long-tool', type: 'dynamicToolCall', name: 'shell', arguments: { description: 'run the long test fixture' } }
      activeTurn.awaitingTool = true
      activeTurn.guidance = []
      send({ method: 'item/started', params: { turnId, item } })
      const timer = setInterval(() => {
        if (activeTurn?.turnId !== turnId) { clearInterval(timer); return }
        if (!existsSync(longToolGate)) return
        clearInterval(timer)
        send({ method: 'item/completed', params: { turnId, item } })
        for (const intent of activeTurn.guidance) {
          send({ method: 'turn/userIntentApplied', params: { ...intent, status: 'applied' } })
        }
        complete(turnId, activeTurn.guidance.length ? 'The running task applied the follow-up.' : 'The long task finished.')
      }, 25)
      return
    }
    const completeTurn = () => {
      if (activeTurn?.turnId !== turnId) return
      if (prompt.includes('请从任务检查点继续：')) {
        // Checkpoint context can quote the fixture's earlier approval prompts.
        complete(turnId, '已从检查点继续任务。')
      } else if (prompt.includes('审批') || prompt.startsWith('[qa:approval-')) {
        for (const [id, command] of [['prepare', 'pwd'], ['inspect', 'git status --short']]) {
          const item = { id, type: 'dynamicToolCall', name: 'shell', arguments: { description: command } }
          send({ jsonrpc: '2.0', method: 'item/started', params: { item } })
          send({ jsonrpc: '2.0', method: 'item/completed', params: { item } })
        }

        const approval = {
          id: `approval-${turnId}`,
          threadId: frame.params.threadId,
          turnId,
          tool: 'shell',
          header: '运行发布检查命令',
          reason: '命令需要你的确认',
          args: { command: 'pnpm check' },
        }
        pendingApprovals.set(approval.id, turnId)
        send({ jsonrpc: '2.0', method: 'approval/requested', params: { approval } })
      } else if (prompt.includes('失败')) {
        send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'failed', turn: { id: turnId }, error: { message: 'Intentional acceptance failure.' } } })
      } else {
        complete(turnId, prompt.includes('协作') ? '协作结果已整理并返回。' : '任务已完成，通知验收消息已生成。')
      }
    }
    const terminalGate = process.env.ASTRA_QA_TERMINAL_GATE
    if (terminalGate && prompt === '草稿乙的最新内容') {
      const timer = setInterval(() => {
        if (!existsSync(terminalGate)) return
        clearInterval(timer)
        completeTurn()
      }, 20)
    } else {
      setTimeout(completeTurn, 60)
    }
    return
  }
  if (frame.method === 'turn/guide' && liveGuidance) {
    const { threadId, turnId, intentId, text } = frame.params
    if (activeTurn?.threadId !== threadId || activeTurn?.turnId !== turnId || text.includes('拒绝投递')) {
      send({ id: frame.id, error: { message: 'Guidance was not admitted.', data: { code: 'guidance_not_sent' } } })
      return
    }
    const result = { intentId, runId: 'fixture-run', status: 'accepted_remote', eventIndex: 3 }
    if (text.includes('回执异常')) {
      send({ id: frame.id, result: { ...result, intentId: 'wrong-intent' } })
      return
    }
    send({ id: frame.id, result })
    const rest = { intentId, turnId, content: text, delivery: 'guide_current_run' }
    if (text === '[qa:wrong-approval-owner]' || text === '[qa:close-approval]') {
      const approvalId = `approval-${turnId}`
      if (text === '[qa:close-approval]') pendingApprovals.delete(approvalId)
      send({ method: 'approval/closed', params: {
        threadId: text === '[qa:wrong-approval-owner]' ? 'another-thread' : threadId, turnId, approvalId,
      } })
      send({ method: 'turn/userIntentApplied', params: { ...rest, status: 'applied' } })
      return
    }
    if (activeTurn.awaitingTool) {
      activeTurn.guidance.push(rest)
      return
    }
    setTimeout(() => {
      if (activeTurn?.turnId !== turnId) return
      if (text.includes('未能采纳')) {
        send({ method: 'turn/userIntentReturned', params: { ...rest, status: 'returned' } })
        return
      }
      send({ method: 'turn/userIntentApplied', params: { ...rest, status: 'applied' } })
      if (text.includes('顺便问')) {
        send({ method: 'item/agentMessage/delta', params: { turnId, delta: '简答：检查会保留现有测试。任务继续执行。' } })
      }
      send({ method: 'warning', params: { turnId, message: '运行时状态：停止 当前无须等待' } })
    }, 180)
    return
  }
  if (frame.method === 'turn/interrupt') {
    const { threadId, turnId } = frame.params
    if (activeTurn?.threadId !== threadId || activeTurn?.turnId !== turnId) {
      send({ jsonrpc: '2.0', id: frame.id, error: { message: 'Wrong turn to interrupt.' } })
      return
    }
    const delay = activeTurn.delayedStop ? 450 : 0
    const status = activeTurn.completeOnStop ? 'completed' : 'interrupted'
    activeTurn = undefined
    pendingApprovals.delete(`approval-${turnId}`)
    send({ jsonrpc: '2.0', id: frame.id, result: {} })
    setTimeout(() => send({ jsonrpc: '2.0', method: 'turn/completed', params: { status, turn: { id: turnId } } }), delay)
    return
  }
  if (frame.method === 'approval/respond') {
    const approvalId = frame.params.approvalId
    const turnId = pendingApprovals.get(approvalId)
    pendingApprovals.delete(approvalId)
    if (activeTurn?.approvalClosedOnResponse) {
      send({ id: frame.id, error: { message: 'approval is no longer pending', data: { code: 'approval_closed' } } })
      return
    }
    send({ jsonrpc: '2.0', id: frame.id, result: {} })
    if (turnId) setTimeout(() => complete(turnId, '审批已通过，任务完成。'), 40)
    return
  }
  send({ jsonrpc: '2.0', id: frame.id, result: {} })
})

input.on('close', () => process.exit(0))
process.stdin.resume()
