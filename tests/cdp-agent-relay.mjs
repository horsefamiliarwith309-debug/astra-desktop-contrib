import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-agent-relay-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'agent-relay')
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
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Draft QA', path: workspace }], conversations: chats, fileAccessGuideCompleted: true,
  settings: { activeWorkspaceId: 'workspace', activeConversationId: 'draft-a', model: 'test-model', permissionMode: 'prompt' },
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
    env: { ...process.env, ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests/fixtures/fake-notifications-astra.mjs'),
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra'), CODEX_HOME: path.join(root, 'codex'),
      MOI_AUTH_DIR: path.join(root, 'moi'),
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
const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)

async function capture(name, width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 650))
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(capture.data, 'base64'))
}

try {
  await launch()
  const current = () => call('getSnapshot')
  const revision = (await current()).authRevision
  const start = (scenario) => call('startAgentRelay', revision, 'draft-a', '[relay-qa:' + scenario + '] Update result', 'result.txt should contain corrected')
  const relay = async () => (await current()).agentRelays[0]
  await start('pass')
  await waitFor(async () => (await relay()).state !== 'running', 'successful relay', 45_000)
  let result = await relay()
  assert.equal(result.state, 'completed', JSON.stringify(result))
  assert.deepEqual(result.steps.map((step) => [step.stage, step.verdict ?? null]), [['implement', null], ['review', 'pass']])

  await start('repair')
  await waitFor(async () => (await relay()).state !== 'running', 'repair and reverification', 60_000)
  result = await relay()
  assert.equal(result.state, 'completed', JSON.stringify(result))
  assert.equal(result.retries, 1)
  assert.deepEqual(result.steps.map((step) => [step.stage, step.verdict ?? null]),
    [['implement', null], ['review', 'fail'], ['repair', null], ['review', 'pass']])
  assert.notEqual(result.steps[1].commit, result.steps[3].commit)
  assert.equal(await readFile(path.join(workspace, 'result.txt'), 'utf8'), 'baseline')
  await waitFor(() => evaluate('Boolean(document.querySelector(".agent-relay-panel li:nth-child(4)"))'), 'handoff panel')
  await capture('relay-desktop.png', 1440, 900)
  await capture('relay-narrow.png', 390, 844)

  await start('cancel')
  await waitFor(async () => {
    const [run] = (await current()).agentRelays
    const status = (await current()).collaborationTasks.find((item) => item.id === run.steps.at(-1)?.taskId)?.status
    return status === 'running'
  }, 'active relay stage')
  await call('cancelAgentRelay', revision, (await relay()).id)
  await waitFor(async () => (await current()).runningConversationIds.length === 0, 'stage stopped')
  result = await relay()
  assert.equal(result.state, 'cancelled')
  assert.equal(result.steps.length, 1)
  console.log('PASS: automatic handoff, failure and repair, revised Git tree, cancellation')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
