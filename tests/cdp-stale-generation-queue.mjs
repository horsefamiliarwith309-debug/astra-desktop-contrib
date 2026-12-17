import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-stale-generation-queue-'))
const userData = path.join(root, 'user')
const workspace = path.join(root, 'workspace')
const stateRoot = path.join(root, 'astra')
const astraSnapshots = path.join(userData, 'conversations', 'astra')
const turnLog = path.join(root, 'turns.jsonl')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const currentGeneration = 'current-generation'
const owner = JSON.stringify(['test-deployment', 'account-a'])
const now = '2026-12-17T00:00:00.000Z'
await Promise.all([mkdir(workspace, { recursive: true }), mkdir(astraSnapshots, { recursive: true })])
await writeFile(moiState, JSON.stringify({
  version: 1,
  state: 'signed_in',
  environment: 'test-deployment',
  subject: 'account-a',
  generation: currentGeneration,
  astra_url: deployment,
}))

const queued = (id, text, moiGeneration) => ({
  id,
  role: 'user',
  text,
  createdAt: now,
  status: 'queued',
  tools: [],
  moiGeneration,
})
const makeConversation = async (id, prefix, conversationOwner = owner) => {
  const sourcePath = path.join(astraSnapshots, `${id}.json`)
  const conversation = {
    moiOwner: conversationOwner,
    id,
    title: id,
    workspaceId: 'workspace',
    model: 'test-model',
    createdAt: now,
    updatedAt: now,
    messages: [],
    source: 'astra',
    sourcePath,
  }
  const messages = [
    queued(`${prefix}-stale`, `${prefix}-stale-must-not-send`, 'old-generation'),
    queued(`${prefix}-current-1`, `${prefix}-current-1`, currentGeneration),
    queued(`${prefix}-current-2`, `${prefix}-current-2`, currentGeneration),
  ]
  await writeFile(sourcePath, JSON.stringify({ ...conversation, version: 1, messages }))
  return conversation
}
const flushChat = await makeConversation('stale-generation-flush', 'flush')
const sendChat = await makeConversation('stale-generation-send', 'send')
const foreignChat = await makeConversation('foreign-generation-queue', 'foreign', JSON.stringify(['test-deployment', 'account-b']))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Test workspace', path: workspace }],
  conversations: [flushChat, sendChat, foreignChat],
  fileAccessGuideCompleted: true,
  settings: {
    model: 'test-model',
    permissionMode: 'prompt',
    activeWorkspaceId: 'workspace',
    activeConversationId: flushChat.id,
    notificationsEnabled: false,
  },
}))

const listener = createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const child = spawn(electron, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: undefined,
    TMPDIR: root,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-notifications-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: stateRoot,
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    ASTRA_QA_TURN_LOG: turnLog,
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-4_000) })
let socket
const waitFor = async (read, description) => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await delay(100)
  }
  assert.fail(`Timed out waiting for ${description}\n${output}`)
}
try {
  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch {
      return undefined
    }
  }, 'desktop renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(event.data)
    const resolve = pending.get(frame.id)
    if (!resolve) return
    pending.delete(frame.id)
    resolve(frame)
  })
  const cdp = (method, params = {}) => new Promise((resolve) => {
    const id = ++sequence
    pending.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const frame = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    const result = frame.result
    if (result?.exceptionDetails || frame.error) throw new Error(JSON.stringify(result?.exceptionDetails || frame.error))
    return result.result.value
  }
  const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  const snapshot = () => call('getSnapshot')
  const conversation = async (id) => (await snapshot()).conversations.find((item) => item.id === id)
  const settled = (id, assistantCount) => waitFor(async () => {
    const state = await snapshot()
    const chat = state.conversations.find((item) => item.id === id)
    return chat && !state.runningConversationIds.includes(id)
      && chat.messages.filter((message) => message.role === 'assistant' && message.status === 'completed').length >= assistantCount
      ? chat
      : undefined
  }, `${id} draining all current-generation messages`)

  await waitFor(async () => evaluate('window.astraDesktop?.getSnapshot().then((value) => value.astraVersion && value.auth.state === "signed_in")'), 'ready CLI fixture')
  for (const id of [flushChat.id, sendChat.id]) {
    await call('selectConversation', id)
    const chat = await waitFor(async () => {
      const candidate = await conversation(id)
      return candidate?.messages.length === 3 ? candidate : undefined
    }, `${id} fixture hydration`)
    assert.equal(chat.messages.filter((message) => message.status === 'queued').length, 3, `${id} fixture must start queued`)
  }
  await assert.rejects(readFile(turnLog, 'utf8'), { code: 'ENOENT' }, 'fixture must not auto-dispatch before an entry point is invoked')

  await call('selectConversation', flushChat.id)
  await call('flushQueuedMessages', flushChat.id)
  const flushed = await settled(flushChat.id, 2)
  assert.equal(flushed.messages.find((message) => message.id === 'flush-stale').status, 'failed')
  assert.equal(flushed.messages.find((message) => message.id === 'flush-stale').moiGeneration, 'old-generation')
  assert.ok(flushed.messages.some((message) => message.role === 'system' && message.status === 'failed' && message.text.includes('未发送')))

  await call('selectConversation', sendChat.id)
  const sent = await call('sendMessage', 'send-current-new', [], { workspaceId: 'workspace', conversationId: sendChat.id }, 'queue')
  assert.equal(sent.ok, true)
  const completed = await settled(sendChat.id, 3)
  assert.equal(completed.messages.find((message) => message.id === 'send-stale').status, 'failed')
  assert.equal(completed.messages.find((message) => message.id === 'send-stale').moiGeneration, 'old-generation')
  assert.ok(completed.messages.some((message) => message.role === 'system' && message.status === 'failed' && message.text.includes('未发送')))

  const turns = (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line)[0].text)
  assert.deepEqual(turns, [
    'flush-current-1',
    'flush-current-2',
    'send-current-1',
    'send-current-2',
    'send-current-new',
  ])
  for (const chat of [flushed, completed]) {
    assert.equal(chat.messages.some((message) => message.status === 'queued'), false)
    assert.equal(chat.messages.some((message) => message.text.includes('must-not-send') && message.status !== 'failed'), false)
  }
  await assert.rejects(call('flushQueuedMessages', foreignChat.id), /另一个 MOI 账号/)
  const foreign = JSON.parse(await readFile(foreignChat.sourcePath, 'utf8'))
  assert.equal(foreign.messages.every((message) => message.status === 'queued'), true)
  assert.equal(turns.some((text) => text.includes('foreign-')), false)
  console.log(JSON.stringify({ ok: true, entryPoints: ['flushQueuedMessages', 'sendMessage'], foreignAccountBlocked: true, turns }))
} finally {
  socket?.close()
  child.kill('SIGTERM')
  await Promise.race([once(child, 'exit'), delay(5_000)])
  if (child.exitCode === null) child.kill('SIGKILL')
  await rm(root, { recursive: true, force: true })
}
