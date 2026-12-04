import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation } from './cdp-navigation.mjs'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-continuity-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const turnLog = path.join(root, 'turns.jsonl')
const rpcLog = path.join(root, 'rpc.jsonl')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
const evidence = path.join(appRoot, 'test-evidence', 'conversation-continuity')
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'continuity-generation', astra_url: deployment }))
const now = new Date().toISOString()
const message = (id, role, text) => ({ id, role, text, status: 'completed', createdAt: now, tools: [] })
const parent = {
  id: 'parent-a', workspaceId: 'workspace', runtimeId: 'runtime-parent-a', title: '来源会话 A', model: 'test-model',
  createdAt: now, updatedAt: now, source: 'astra', moiOwner: owner, sourcePath: path.join(snapshots, 'parent-a.json'),
  messages: [message('a-user', 'user', 'Initial task at checkpoint'), message('a-answer', 'assistant', 'ANCHOR_CONTEXT_A')],
}
const other = { ...parent, id: 'normal-b', runtimeId: 'runtime-b', title: '普通会话 B', sourcePath: path.join(snapshots, 'normal-b.json'), messages: [message('b-answer', 'assistant', 'Normal unrelated task')] }
for (const chat of [parent, other]) await writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1 }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Continuity QA', path: workspace }], conversations: [parent, other],
  collaborationTasks: [], subagents: [], works: [], scheduledTasks: [], scheduledRuns: [], fileAccessGuideCompleted: true,
  settings: { activeWorkspaceId: 'workspace', activeConversationId: parent.id, model: 'test-model', permissionMode: 'prompt', notificationsEnabled: false, themeMode: 'light' },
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
      ASTRA_QA_TURN_LOG: turnLog, ASTRA_QA_RPC_LOG: rpcLog, MOI_AUTH_DIR: path.join(root, 'moi'),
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
const snapshot = () => call('getSnapshot')
const logs = async () => (await readFile(rpcLog, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line))
const idle = (id) => waitFor(async () => !(await snapshot()).runningConversationIds.includes(id), `idle ${id}`)
const checkpointButton = (id, text) => evaluate(`(() => {
  const row = document.querySelector('[data-checkpoint-id=' + CSS.escape(${JSON.stringify(id)}) + ']');
  const button = [...row.querySelectorAll('button')].find((item) => item.textContent.trim() === ${JSON.stringify(text)});
  if (!button || button.disabled) throw new Error('Checkpoint action unavailable'); button.click();
})()`)
const showCheckpoint = async (id) => {
  if (!await evaluate(`Boolean(document.querySelector('[data-checkpoint-id=' + CSS.escape(${JSON.stringify(id)}) + ']'))`)) {
    await evaluate(`document.querySelectorAll('button[aria-label="展开任务检查点"]').forEach(button => button.click())`)
  }
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-checkpoint-id=' + CSS.escape(${JSON.stringify(id)}) + ']'))`), 'checkpoint visible')
}
const screenshot = async (name, width = 1440, height = 900) => {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await new Promise((resolve) => setTimeout(resolve, 250))
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `${name} horizontal overflow`)
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name + '.png'), Buffer.from(image.data, 'base64'))
}
const results = {}
try {
  await launch()
  const checkpoint = await call('createTaskCheckpoint', parent.id, '初始任务断点')
  const target = { workspaceId: 'workspace', conversationId: parent.id }
  const firstSend = await call('sendMessage', 'LATER_CONTEXT_MARKER', [], target, 'queue')
  assert(firstSend.ok, JSON.stringify(firstSend))
  await idle(parent.id)
  const beforeContinue = await snapshot()
  const beforeMessages = beforeContinue.conversations.find((item) => item.id === parent.id).messages.map((item) => item.id)
  const beforeLog = (await logs()).length
  await showCheckpoint(checkpoint.id)
  await checkpointButton(checkpoint.id, '继续')
  await waitFor(async () => (await logs()).length > beforeLog, 'continue request')
  await idle(parent.id)
  const continued = await snapshot()
  assert.equal(continued.conversations.length, beforeContinue.conversations.length)
  assert.equal(continued.settings.activeConversationId, parent.id)
  const continuedChat = continued.conversations.find((item) => item.id === parent.id)
  assert(beforeMessages.every((id) => continuedChat.messages.some((item) => item.id === id)))
  assert.equal((await logs()).at(-1).params.threadId, parent.runtimeId)
  await screenshot('checkpoint-continue-original-1440')
  results.oldCheckpointContinuesInOriginalConversation = true

  assert((await call('sendMessage', '失败', [], target, 'queue')).ok)
  await idle(parent.id)
  const failure = (await snapshot()).conversations.find((item) => item.id === parent.id).checkpoints.find((item) => item.status === 'failed')
  assert(failure)
  const countBeforeFailureResume = (await snapshot()).conversations.length
  const logBeforeFailureResume = (await logs()).length
  await showCheckpoint(failure.id)
  await checkpointButton(failure.id, '继续')
  await waitFor(async () => (await logs()).length > logBeforeFailureResume, 'failed checkpoint continue')
  await idle(parent.id)
  assert.equal((await snapshot()).conversations.length, countBeforeFailureResume)
  assert.equal((await logs()).at(-1).params.threadId, parent.runtimeId)
  results.failedCheckpointContinuesWithoutBranch = true

  const originalMessageIds = (await snapshot()).conversations.find((item) => item.id === parent.id).messages.map((item) => item.id)
  const countBeforeBranch = (await snapshot()).conversations.length
  await showCheckpoint(checkpoint.id)
  await checkpointButton(checkpoint.id, '分支')
  const branch = await waitFor(async () => (await snapshot()).conversations.find((item) => item.parentId === parent.id), 'new checkpoint branch')
  await idle(branch.id)
  const branched = await snapshot()
  assert.equal(branched.conversations.length, countBeforeBranch + 1)
  assert.equal(branched.settings.activeConversationId, branch.id)
  const branchChat = branched.conversations.find((item) => item.id === branch.id)
  assert(branchChat.messages.some((item) => item.role === 'user' && item.text.includes('请从任务检查点继续')))
  assert(!branchChat.messages.some((item) => item.text.includes('LATER_CONTEXT_MARKER')))
  const branchInput = (await logs()).at(-1).params
  assert.notEqual(branchInput.threadId, parent.runtimeId)
  assert(branchInput.input[0].text.includes('ANCHOR_CONTEXT_A'))
  assert(!branchInput.input[0].text.includes('LATER_CONTEXT_MARKER'))
  assert.deepEqual(JSON.parse(await readFile(parent.sourcePath, 'utf8')).messages.map((item) => item.id), originalMessageIds)
  results.checkpointBranchStartsFromSelectedHistory = true

  await call('updateConversationMetadata', [other.id], { title: '最近更新的普通会话 B' })
  const recentSend = await call('sendMessage', 'Normal task updated after the branch', [], { workspaceId: 'workspace', conversationId: other.id }, 'queue')
  assert(recentSend.ok, JSON.stringify(recentSend))
  await idle(other.id)
  await waitFor(() => evaluate(`(() => {
    const rows = [...document.querySelectorAll('.desktop-sidebar [data-conversation-id]')].map(item => item.dataset.conversationId);
    return rows.indexOf('normal-b') < rows.indexOf('parent-a') && rows.indexOf(${JSON.stringify(branch.id)}) === rows.indexOf('parent-a') + 1;
  })()`), 'parent-adjacent branch ordering')
  assert(await evaluate(`document.querySelector('.desktop-sidebar [data-conversation-id=' + CSS.escape(${JSON.stringify(branch.id)}) + ']').classList.contains('branch-depth-1')`))
  await screenshot('branch-under-source-1440')
  await screenshot('checkpoint-actions-390', 390, 844)
  results.branchFollowsParentWithoutImplicitPin = true

  const project = await call('createWorkspace', 'periodic-continuity')
  const task = await call('createScheduledTask', { name: '同一对话周期检查', prompt: 'Periodic success', workspaceId: project.id,
    model: 'test-model', permissionMode: 'auto', schedule: { kind: 'interval', everyMinutes: 30, anchorAt: now }, enabled: false })
  const runOnce = async (status = 'completed') => {
    const run = await call('runScheduledTaskNow', task.id)
    const settled = await waitFor(async () => {
      const state = await snapshot()
      const item = state.scheduledRuns.find((item) => item.id === run.id)
      return item?.status === status && !state.runningConversationIds.includes(item.conversationId) && item
    }, `scheduled ${status}`)
    return settled
  }
  const first = await runOnce(), second = await runOnce()
  assert.equal(first.conversationId, second.conversationId)
  assert.notEqual(first.id, second.id)
  assert.equal((await snapshot()).conversations.filter((item) => item.scheduledTaskId === task.id).length, 1)
  assert.equal((await snapshot()).scheduledTasks.find((item) => item.id === task.id).conversationId, first.conversationId)
  await call('updateScheduledTask', task.id, { prompt: '失败' })
  const failedRun = await runOnce('failed')
  await call('updateScheduledTask', task.id, { prompt: 'Periodic recovery success' })
  const recoveredRun = await runOnce()
  assert.equal(failedRun.conversationId, first.conversationId)
  assert.equal(recoveredRun.conversationId, first.conversationId)
  const recoveredId = recoveredRun.conversationId
  const scheduledInputs = (await logs()).filter((item) => item.method === 'turn/start' && item.params.input[0].text.startsWith('Periodic'))
  assert.equal(new Set(scheduledInputs.map((item) => item.params.threadId)).size, 1)
  results.scheduledRunsShareConversationAndKeepSeparateOutcomes = true

  await stop()
  await launch()
  const afterRestart = await runOnce()
  assert.equal(afterRestart.conversationId, recoveredId)
  await call('selectConversation', recoveredId)
  const final = await snapshot()
  assert.equal(final.conversations.filter((item) => item.scheduledTaskId === task.id).length, 1)
  assert.equal(final.conversations.find((item) => item.id === recoveredId).messages.filter((item) => item.role === 'user').length, 5)
  results.scheduledConversationSurvivesRestart = true
  await openAppNavigation(evaluate, (expression) => waitFor(() => evaluate(expression), expression), '定时任务')
  await screenshot('scheduled-runs-one-conversation-1440')
  await screenshot('scheduled-runs-one-conversation-390', 390, 844)
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify({ results, evidence }, null, 2))
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
