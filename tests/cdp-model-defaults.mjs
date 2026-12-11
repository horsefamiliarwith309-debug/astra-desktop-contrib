import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-model-defaults-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'model-defaults')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))


const now = new Date().toISOString()
const legacy = {
  id: 'legacy', workspaceId: 'workspace', runtimeId: 'legacy-runtime', title: '已有会话',
  model: 'legacy-model', createdAt: now, updatedAt: now, source: 'astra', moiOwner: owner,
  sourcePath: path.join(snapshots, 'legacy.json'),
  messages: [{ id: 'legacy-record', role: 'assistant', text: '已有历史', createdAt: now, status: 'completed', tools: [] }],
}
const modelCatalog = path.join(root, 'model-catalog.json')
const legacyModel = { name: 'legacy-model', is_active: true }
const catalog = [
  legacyModel,
  { name: 'kimi-k3.1-pro', offering_id: 'offering-kimi', is_active: true },
  { name: 'manual-model', supported_reasoning_efforts: ['high'], is_active: true },
]
await writeFile(modelCatalog, JSON.stringify({ items: catalog }))
await writeFile(legacy.sourcePath, JSON.stringify({ ...legacy, version: 1 }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Model QA', path: workspace }],
  conversations: [legacy], fileAccessGuideCompleted: true,
  settings: { activeWorkspaceId: 'workspace', activeConversationId: null, permissionMode: 'prompt', notificationsEnabled: false, themeMode: 'light' },
}))

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
await new Promise((resolve) => server.close(resolve))
let child, socket, evaluate, send
let output = ''
async function waitFor(test, label, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await test()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timeout: ${label}\n${output}`)
}
async function launch() {
  child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], {
    cwd: appRoot, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ASTRA_QA_MODEL_CATALOG_FILE: modelCatalog, ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests/fixtures/fake-notifications-astra.mjs'),
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra'), CODEX_HOME: path.join(root, 'codex'),
      ASTRA_QA_TURN_LOG: path.join(root, 'turns.jsonl'), ASTRA_QA_RPC_LOG: path.join(root, 'rpc.jsonl'), MOI_AUTH_DIR: path.join(root, 'moi'),
      ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment },
  })
  child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-5000) })
  const target = await waitFor(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())).find((item) => item.title === 'Astra Desktop') }
    catch { return false }
  }, 'Electron renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const result = JSON.parse(String(event.data))
    if (!pending.has(result.id)) return
    const request = pending.get(result.id)
    pending.delete(result.id)
    result.error ? request.reject(new Error(JSON.stringify(result.error))) : request.resolve(result.result)
  })
  send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }))
  })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  await waitFor(() => evaluate('Boolean(document.querySelector(".desktop-shell"))'), 'app shell')
  await waitFor(() => evaluate('window.astraDesktop.getSnapshot().then(value => Boolean(value.astraVersion && value.auth.signedIn && value.modelCatalogLoaded))'), 'fixture CLI connected')
}
async function stop() {
  socket?.close()
  if (child && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))])
    if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await exited }
  }
}
const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)

async function runMessage(conversationId, text) {
  const result = await call('sendMessage', text, [], { workspaceId: 'workspace', conversationId }, 'queue')
  assert.equal(result.ok, true, JSON.stringify(result))
  await waitFor(async () => {
    const snapshot = await call('getSnapshot')
    const chat = snapshot.conversations.find((item) => item.id === conversationId)
    return !snapshot.runningConversationIds.includes(conversationId) && chat?.messages.some((message) => message.text === text)
  }, text)
  const records = (await readFile(path.join(root, 'rpc.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  const frame = records.find((entry) => entry.method === 'turn/start' && entry.params.input[0].text.includes(text))
  assert(frame)
  return frame.params
}
try {
  await launch()
  assert.equal((await call('getSnapshot')).settings.model, 'kimi-k3.1-pro')
  const created = await call('newConversation')
  assert.equal(created.modelSelection.model, 'kimi-k3.1-pro')
  assert.deepEqual(Object.keys(created.modelSelection).sort(), ['model'])
  const actual = await runMessage(created.id, '新会话默认模型')
  assert.equal(actual.model, 'kimi-k3.1-pro')
  assert.match(actual.developerInstructions, /offering-kimi/)
  await call('updateConversationModel', { workspaceId: 'workspace', conversationId: created.id }, { model: 'manual-model' })
  const manual = await runMessage(created.id, '手动模型')
  assert.equal(manual.model, 'manual-model')
  assert.match(manual.developerInstructions, /offering-kimi/)

  await call('selectConversation', legacy.id)
  const previous = await runMessage(legacy.id, '已有会话继续')
  assert.equal(previous.model, 'legacy-model')
  await call('updateSettings', { model: 'manual-model', reasoningEffort: 'high' })
  await stop()

  await writeFile(modelCatalog, JSON.stringify({ items: [legacyModel] }))
  await launch()
  const preserved = await call('getSnapshot')
  assert.equal(preserved.settings.model, 'manual-model')
  assert.equal(preserved.conversations.find((item) => item.id === created.id).model, 'manual-model')
  const fallback = await call('newConversation')
  assert.equal(fallback.modelSelection.model, 'legacy-model')
  assert.equal(fallback.modelSelection.reasoningEffort, undefined)
  const fallbackWire = await runMessage(fallback.id, '模型暂不可用时的会话')
  assert.equal(fallbackWire.model, 'legacy-model')
  assert.doesNotMatch(fallbackWire.developerInstructions, /offering-kimi|requested_model_policy/)

  await evaluate(`document.querySelector('button[aria-label="设置"]').click()`)
  await waitFor(() => evaluate(`[...document.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent.trim() === '账户与模型')`), 'model settings tab')
  await evaluate(`[...document.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent.trim() === '账户与模型').click()`)

  await waitFor(() => evaluate('document.body.textContent.includes("kimi-k3.1-pro 当前不可用") && document.body.textContent.includes("新会话暂用 legacy-model")'), 'fallback notice in model settings')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 500))
  const clip = await evaluate(`(() => {
    const section = [...document.querySelectorAll('.settings-section')]
      .find((item) => item.querySelector('h3')?.textContent === '默认模型');
    const { x, y, width, height } = section.getBoundingClientRect();
    return { x, y, width, height, scale: 1 };
  })()`)
  const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip })
  await writeFile(path.join(evidence, 'kimi-unavailable-1440.png'), Buffer.from(screenshot.data, 'base64'))
  await stop()

  await writeFile(modelCatalog, JSON.stringify({ items: catalog }))
  await launch()
  const restored = await call('newConversation')
  assert.deepEqual(restored.modelSelection, { model: 'manual-model', reasoningEffort: 'high' })
  const snapshot = await call('getSnapshot')
  assert.equal(snapshot.conversations.find((item) => item.id === fallback.id).model, 'legacy-model')
  console.log('PASS Kimi defaults, manual and legacy models, and temporary catalog fallback')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
