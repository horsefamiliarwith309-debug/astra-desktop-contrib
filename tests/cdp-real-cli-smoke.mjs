import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const port = process.env.CDP_PORT || '9361'
const repo = process.env.QA_REPO
const evidence = process.env.QA_EVIDENCE
if (!repo || !evidence) throw new Error('QA_REPO and QA_EVIDENCE are required.')
await mkdir(evidence, { recursive: true })

const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
const target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
if (!target) throw new Error('Astra Electron renderer not found.')
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})
let nextId = 1
const pending = new Map()
const errors = []
socket.addEventListener('message', (event) => {
  const frame = JSON.parse(String(event.data))
  if (frame.id && pending.has(frame.id)) {
    const { resolve, reject } = pending.get(frame.id)
    pending.delete(frame.id)
    frame.error ? reject(new Error(JSON.stringify(frame.error))) : resolve(frame.result)
  }
  if (frame.method === 'Runtime.exceptionThrown') errors.push(frame.params)
  if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') errors.push(frame.params)
})
function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function waitFor(expression, timeout = 180_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`Timed out: ${expression}`)
}
async function screenshot(name, width = 1440, height = 900) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 250))
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
}

try {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)', 30_000)
  await evaluate(`(() => {
    const later = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === '稍后设置')
    later?.click()
  })()`)
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.signedIn)', 30_000)
  const initial = await evaluate('window.astraDesktop.getSnapshot()')
  assert.equal(initial.build.appVersion, '0.1.8')
  assert(initial.models.some((model) => model.name === 'deepseek-v4.1-flash' && model.active !== false))
  const workspace = await evaluate(`window.astraDesktop.addWorkspace(${JSON.stringify(repo)})`)
  await evaluate(`window.astraDesktop.activateWorkspace(${JSON.stringify(workspace.id)})`)
  await evaluate('window.astraDesktop.updateSettings({ model: "deepseek-v4.1-flash", permissionMode: "prompt" })')
  const conversation = await evaluate('window.astraDesktop.newConversation()')
  await evaluate(`(() => {
    const input = document.querySelector('.composer-input')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '只回复“Astra Desktop 0.1.8 首轮连接成功”，不要调用任何工具。')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.composer-send').click()
  })()`)
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => {
    if (value.runningConversationIds.includes(${JSON.stringify(conversation.id)})) return false
    const current = value.conversations.find((item) => item.id === ${JSON.stringify(conversation.id)})
    return current?.messages.some((message) => message.role === 'assistant' && message.status === 'completed' && message.text.includes('首轮连接成功'))
  })`)
  const completed = await evaluate('window.astraDesktop.getSnapshot()')
  const current = completed.conversations.find((item) => item.id === conversation.id)
  const assistant = current.messages.find((message) => message.role === 'assistant')
  assert(current.runtimeId)
  assert(!current.messages.some((message) => message.status === 'failed' || message.status === 'interrupted'))
  assert(!completed.runningConversationIds.includes(conversation.id))
  assert.deepEqual(errors, [])
  await screenshot('real-cli-first-turn-1440')
  await screenshot('real-cli-first-turn-390', 390, 844)
  const narrow = await evaluate('({ viewport: innerWidth, body: document.body.scrollWidth, root: document.documentElement.scrollWidth })')
  assert.equal(narrow.viewport, 390)
  assert(narrow.body <= 390 && narrow.root <= 390)

  const result = {
    verified: true,
    appVersion: completed.build.appVersion,
    cliVersion: completed.astraVersion,
    model: current.model,
    runtimeCreated: Boolean(current.runtimeId),
    firstTurnCompleted: true,
    responseLength: assistant.text.length,
    narrow,
    errors,
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
} finally {
  socket.close()
}
