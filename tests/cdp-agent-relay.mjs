import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const runningInElectron = Boolean(process.versions.electron)

const appRoot = fileURLToPath(new URL('..', import.meta.url))
// The automation runner can belong to a different installed build; always test this worktree.
const electron = runningInElectron ? path.join(appRoot, 'node_modules', '.bin', 'electron') : (await import('electron')).default
const root = await mkdtemp('/tmp/astra-agent-relay-removal-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'agent-relay-removal')
const workspaceFile = path.join(userData, 'workspace.json')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))


const authDirectory = path.join(root, 'moi')
await mkdir(authDirectory, { mode: 0o700 })
await writeFile(path.join(authDirectory, 'auth.json'), '{}', { mode: 0o600 })
await writeFile(path.join(authDirectory, 'auth.lock'), '', { mode: 0o600 })
const git = (...args) => execFileSync('git', ['-C', workspace, ...args], { stdio: 'pipe' })
git('init')
await writeFile(path.join(workspace, 'result.txt'), 'baseline')
git('add', 'result.txt')
git('-c', 'user.name=Acceptance', '-c', 'user.email=qa@example.test', 'commit', '-m', 'Fixture baseline')

const now = new Date().toISOString()
const chats = ['draft-a', 'draft-b'].map((id) => ({
  id, workspaceId: 'workspace', runtimeId: id, title: id, model: 'test-model', createdAt: now, updatedAt: now,
  source: 'astra', moiOwner: owner, sourcePath: path.join(snapshots, id + '.json'),
  messages: [{ id: id + '-old', role: 'assistant', text: 'previous history', createdAt: now, status: 'completed', tools: [] }],
}))
await Promise.all(chats.map((chat) => writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1 }))))
await writeFile(workspaceFile, JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Draft QA', path: workspace }], conversations: chats, fileAccessGuideCompleted: true,
  agentRelays: [{
    id: 'legacy-relay', originId: 'draft-a', workspaceId: 'workspace', goal: 'Historical relay', acceptance: 'Preserve local history',
    state: 'completed', retries: 0, steps: [{ stage: 'implement', taskId: 'legacy-relay-task' }],
  }],
  collaborationTasks: [{
    id: 'legacy-relay-task', originConversationId: 'draft-a', targetConversationId: 'draft-b', workspaceId: 'workspace',
    instruction: 'Historical relay task', status: 'completed', depth: 1, createdAt: now, updatedAt: now,
  }],
  settings: { activeWorkspaceId: 'workspace', activeConversationId: 'draft-a', model: 'test-model', permissionMode: 'prompt', completionSound: 'off', notificationsEnabled: false, themeMode: 'light' },
}))

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
await new Promise((resolve) => server.close(resolve))
let child, socket, evaluate, send
let output = ''
let build = 'unconfirmed'
const checks = []
const screenshots = []
const record = (name, passed, width, height, actual) => checks.push({ name, passed, width, height, actual })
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
  const env = { ...process.env, ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests/fixtures/fake-notifications-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra'), CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment }
  delete env.ELECTRON_RUN_AS_NODE
  child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], {
    cwd: appRoot, stdio: ['ignore', 'ignore', 'pipe'], env,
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
  await waitFor(() => evaluate('window.astraDesktop.getSnapshot().then(value => Boolean(value.astraVersion && value.auth.signedIn))'), 'fixture CLI connected')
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
const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => arg === undefined ? 'undefined' : JSON.stringify(arg)).join(',')})`)

async function capture(name, width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 650))
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(capture.data, 'base64'))
  screenshots.push(name)
  record('移除入口后界面无横向溢出', true, width, height)
}

try {
  await launch()
  const current = () => call('getSnapshot')
  const initial = await current()
  build = initial.build ? initial.build.appVersion + ' @ ' + initial.build.commit : 'unconfirmed'
  assert.equal(initial.agentRelays, undefined)
  assert(initial.collaborationTasks.some((task) => task.id === 'legacy-relay-task'))
  assert.equal(await evaluate('typeof window.astraDesktop.startAgentRelay'), 'undefined')
  assert.equal(await evaluate('typeof window.astraDesktop.cancelAgentRelay'), 'undefined')
  assert.equal(await evaluate('typeof window.astraDesktop.dispatchConversationInstruction'), 'function')
  await waitFor(() => evaluate('Boolean(document.querySelector(".chat-scroll-region"))'), 'ordinary conversation')
  assert.equal(await evaluate('document.querySelector(".agent-relay-panel") !== null'), false)
  assert.equal(await evaluate('document.body.innerText.includes("多 Agent 接力")'), false)
  const viewport = await evaluate('({ width: innerWidth, height: innerHeight })')
  record('接力 UI 与 API 已移除', true, viewport.width, viewport.height)

  const dispatched = await call('dispatchConversationInstruction', 'draft-a', null, 'Read the existing result and report it without changing files.', undefined, 'read-only')
  const ordinary = await waitFor(async () => {
    const task = (await current()).collaborationTasks.find((item) => item.id === dispatched.id)
    return task && ['completed', 'failed', 'interrupted'].includes(task.status) ? task : false
  }, 'ordinary collaboration completion', 45_000)
  assert.equal(ordinary.status, 'completed', JSON.stringify(ordinary))
  assert.equal(await readFile(path.join(workspace, 'result.txt'), 'utf8'), 'baseline')
  const after = await current()
  assert.equal(after.agentRelays, undefined)
  assert(after.collaborationTasks.some((task) => task.id === ordinary.id && task.status === 'completed'))
  record('普通只读协作仍可完成', true, viewport.width, viewport.height, ordinary.id)
  const persisted = JSON.parse(await readFile(workspaceFile, 'utf8'))
  assert.equal(persisted.agentRelays[0].id, 'legacy-relay')
  assert(persisted.collaborationTasks.some((task) => task.id === 'legacy-relay-task'))
  record('历史接力与会话数据在写入后保留', true, viewport.width, viewport.height)

  await capture('agent-relay-removed-desktop.png', 1440, 900)
  await capture('agent-relay-removed-narrow.png', 390, 844)
} catch (error) {
  record('接力移除本地 Electron 验收', false, 390, 844, error instanceof Error ? error.message : String(error))
} finally {
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({ build, checks, screenshots }, null, 2) + '\n')
  await stop()
  await rm(root, { recursive: true, force: true })
}
console.log(JSON.stringify({ build, checks, screenshots }, null, 2))
process.exitCode = checks.length > 0 && checks.every((item) => item.passed) ? 0 : 1
