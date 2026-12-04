#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import readline from 'node:readline'

const args = process.argv.slice(2)
for (const flag of ['--api-url', '--expected-auth-generation']) {
  const index = args.indexOf(flag)
  if (index >= 0) args.splice(index, 2)
}
const file = process.env.ASTRA_QA_RECOVERY_STATE
const log = (value) => appendFileSync(`${file}.log`, JSON.stringify(value) + '\n')
const read = () => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
const save = (value) => writeFileSync(file, JSON.stringify(value))
if (args[0] === 'session' && args[1] === 'show') {
  const state = read(), run = state[args[2]]
  if (!run) { console.error('network: original run not yet available'); process.exit(1) }
  run.probes++; save(state); log({ kind: 'probe', thread: args[2], probe: run.probes })
  if (run.mode === 'offline' || (run.mode === 'flap' && run.probes <= 2)) {
    console.error('network ECONNRESET fixture'); process.exit(1)
  }
  console.log(JSON.stringify({
    run_tree: { runs: [{ run_id: run.id, depth: 0, status: Date.now() >= run.finishAt ? 'completed' : 'running', created_at: run.createdAt }] },
    transcript: { items: [{ run_id: run.id, session_id: args[2], source_event_id: 'recovered-answer', role: 'assistant',
      content: '已完成前半段，网络恢复后完成原任务。', created_at: run.createdAt,
      tool_calls: [{ id: 'once-tool', name: 'read_file', description: '已执行一次' }] }] },
  }))
} else if (args[0] === 'session' && args[1] === 'cancel') {
  const state = read(), run = state[args[2]]
  if (run?.rejectCancelOnce) {
    run.rejectCancelOnce = false; save(state)
    console.error('Synthetic cancellation rejected once'); process.exit(1)
  }
  log({ kind: 'cancel', thread: args[2] }); console.log('{}')
} else if (args.slice(-2).join(' ') === 'serve stdio') {
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  const send = (value) => process.stdout.write(JSON.stringify(value) + '\n')
  let turnId
  input.on('line', (line) => {
    const frame = JSON.parse(line)
    if (frame.method === 'thread/start' || frame.method === 'thread/resume') {
      send({ id: frame.id, result: { thread: { id: frame.params.threadId || randomUUID() } } }); return
    }
    if (frame.method === 'turn/start') {
      turnId = randomUUID()
      const text = frame.params.input.map((item) => item.text || '').join('\n')
      log({ kind: 'turn/start', ...frame.params })
      send({ id: frame.id, result: { turn: { id: turnId } } })
      if (/\[(flap|offline|drop|cancel-reconnect)\]/.test(text)) {
        const run = { id: `run-${turnId}`, probes: 0, mode: text.includes('[flap]') ? 'flap' : text.includes('[drop]') ? 'drop' : 'offline',
          createdAt: new Date().toISOString(), finishAt: Date.now() + 3_000, rejectCancelOnce: text.includes('[cancel-reconnect]') }
        const state = read(); state[frame.params.threadId] = run; save(state)
        setTimeout(() => {
          send({ method: 'turn/runtimeFeedback', params: { runtimeFeedback: { identity: { run_id: run.id } } } })
          send({ method: 'item/agentMessage/delta', params: { delta: '已完成前半段' } })
          send({ method: 'item/started', params: { item: { type: 'dynamicToolCall', name: 'read_file', arguments: { description: '只执行一次' } } } })
          send({ method: 'item/completed', params: { item: { type: 'dynamicToolCall', name: 'read_file' } } })
          if (run.mode === 'drop') process.exit(2)
          else send({ method: 'turn/completed', params: { turn: { id: turnId }, status: 'failed', error: { message: 'network connection reset' } } })
        }, 100)
      } else if (!text.includes('[hold]')) setTimeout(() => {
        send({ method: 'item/agentMessage/delta', params: { delta: '普通任务完成。' } })
        send({ method: 'turn/completed', params: { turn: { id: turnId }, status: 'completed' } })
      }, 100)
      return
    }
    send({ id: frame.id, result: {} })
    if (frame.method === 'turn/interrupt') send({ method: 'turn/completed', params: { turn: { id: turnId }, status: 'interrupted' } })
  })
  input.on('close', () => process.exit(0))
} else await import('./fake-astra.mjs')
