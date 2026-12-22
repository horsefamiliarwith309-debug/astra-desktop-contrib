#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import readline from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('astra 0.2.15-artifact-publishing')
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ version: 1, state: 'signed_in', astra_url: 'https://moi.example.test', environment: 'test', subject: 'artifact-test', generation: 'artifact-generation' }))
  process.exit(0)
}
if (args[0] === 'model' && args[1] === 'list') {
  console.log(JSON.stringify({ items: [{ name: 'test-model', description: 'Artifact fixture', context_window: 128000, is_active: true }] }))
  process.exit(0)
}

let sequence = 0
const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
const log = (value) => {
  if (process.env.ASTRA_QA_ARTIFACT_LOG) appendFileSync(process.env.ASTRA_QA_ARTIFACT_LOG, `${JSON.stringify(value)}\n`)
}
const complete = (turnId, text) => {
  send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: text } })
  send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'agentMessage', text } } })
  send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'completed', turn: { id: turnId } } })
}

input.on('line', (line) => {
  if (!line.trim()) return
  const frame = JSON.parse(line)
  if (frame.method === 'thread/start' || frame.method === 'thread/resume') {
    send({ jsonrpc: '2.0', id: frame.id, result: { thread: { id: `artifact-thread-${randomUUID()}` } } })
    return
  }
  if (frame.method === 'turn/start') {
    const turnId = `artifact-turn-${++sequence}`
    const prompt = (frame.params?.input || []).map((item) => item.text || '').join('\n')
    send({ jsonrpc: '2.0', id: frame.id, result: { turn: { id: turnId } } })
    const fileLinks = prompt.trimStart().match(/^\[file-link-preview\]\s+([^\n]+)/)
    if (fileLinks) {
      const files = JSON.parse(fileLinks[1])
      complete(turnId, files.map((file) => `[${path.basename(file)}](${pathToFileURL(file).href})`).join('\n\n'))
      return
    }
    const publish = prompt.trimStart().match(/^\[publish-artifact\]\s+([^\n]+)/)
    if (publish) {
      const sourcePath = publish[1].trim()
      const runtimePath = process.env.ASTRA_DESKTOP_AUTOMATION_RUNTIME
      const wrapper = process.env.ASTRA_QA_AUTOMATION_WRAPPER || (runtimePath
        ? path.join(path.dirname(runtimePath), '..', 'bin', 'astra-desktop-automate')
        : 'astra-desktop-automate')
      const context = {
        wrapper,
        runtimePath,
        pathEntries: (process.env.PATH || '').split(path.delimiter).slice(0, 3),
        conversationId: process.env.ASTRA_DESKTOP_AUTOMATION_CONVERSATION || '',
        hasToken: Boolean(process.env.ASTRA_DESKTOP_AUTOMATION_TOKEN),
      }
      try {
        const stdout = execFileSync(wrapper, ['publish_artifact', JSON.stringify({ path: sourcePath })], {
          env: process.env,
          encoding: 'utf8',
          timeout: 30_000,
        })
        log({ ok: true, sourcePath, ...context, result: JSON.parse(stdout) })
        if (sourcePath === '回归报告.md') {
          for (const [index, command, failed] of [[1, 'pnpm test', false], [2, 'pnpm lint', true]]) {
            const item = { id: 'recap-check-' + index, type: 'dynamicToolCall', name: 'shell', arguments: { command } }
            send({ method: 'item/started', params: { item } })
            send({ method: 'item/completed', params: { item: { ...item, exitCode: failed ? 1 : 0 } } })
          }
        }

        complete(turnId, /\.(png|jpe?g|webp|gif)$/i.test(sourcePath) ? '图片已发布。' : '文件已发布。')
      } catch (error) {
        log({ ok: false, sourcePath, ...context, error: String(error.stderr || error.stdout || error.message) })
        complete(turnId, '图片发布失败。')
      }
      return
    }
    complete(turnId, 'Artifact test conversation')
    return
  }
  if (frame.method === 'turn/interrupt') {
    send({ jsonrpc: '2.0', id: frame.id, result: {} })
    send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'interrupted', turn: { id: frame.params.turnId } } })
    return
  }
  send({ jsonrpc: '2.0', id: frame.id, result: {} })
})
input.on('close', () => process.exit(0))
process.stdin.resume()
