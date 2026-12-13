import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-draft-recovery-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'draft-recovery')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))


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
  const dataFile = (name, content) => ({ name, mimeType: 'text/plain', size: content.length, dataUrl: 'data:text/plain;base64,' + Buffer.from(content).toString('base64') })
  const sendDraft = async (id, draft) => {
    const state = await call('getSnapshot')
    await call('saveComposerDraft', state.authRevision, JSON.stringify(['workspace', id]), draft)
  }
  await sendDraft('draft-a', { text: 'Draft Alpha', files: [dataFile('alpha.txt', 'alpha')], references: [{ conversationId: 'draft-b', title: 'draft-b', workspaceName: 'Draft QA' }] })
  await sendDraft('draft-b', { text: 'Draft Beta', files: [dataFile('beta.txt', 'beta')], references: [] })
  await sendDraft(null, { text: 'Before the first send', files: [], references: [] })
  await stop()
  await launch()
  const editorValue = () => evaluate('document.querySelector(".composer-input")?.value')
  await waitFor(async () => await editorValue() === 'Draft Alpha', 'first draft restored')
  assert(await evaluate('document.querySelector(".attachment-preview")?.textContent.includes("alpha.txt")'))
  assert(await evaluate('document.querySelector(".composer-reference-tags")?.textContent.includes("draft-b")'))
  await capture('desktop.png', 1440, 900)
  await capture('narrow.png', 390, 844)
  await call('selectConversation', 'draft-b')
  await waitFor(async () => await editorValue() === 'Draft Beta', 'second draft restored')
  await evaluate('document.querySelector(".composer-input").focus()')
  await send('Input.insertText', { text: ' edited' })
  await waitFor(async () => {
    const state = await call('getSnapshot')
    const drafts = await call('loadComposerDrafts', state.authRevision)
    return drafts.some((row) => row.draft.text.includes(' edited'))
  }, 'typing persists')
  const state = await call('getSnapshot')
  const pending = await call('loadComposerDrafts', state.authRevision)
  assert(pending.some((row) => row.key === JSON.stringify(['workspace', null]) && row.draft.text === 'Before the first send'))
  await call('selectConversation', 'draft-a')
  await waitFor(async () => await editorValue() === 'Draft Alpha', 'original selected')
  await evaluate('document.querySelector(".composer-send").click()')
  await waitFor(async () => {
    const fresh = await call('getSnapshot')
    const drafts = await call('loadComposerDrafts', fresh.authRevision)
    return !drafts.some((row) => row.key === JSON.stringify(['workspace', 'draft-a']))
  }, 'successfully sent draft removed')
  await stop()
  await launch()
  assert.equal((await call('getSnapshot')).conversations.find((chat) => chat.id === 'draft-a').messages.filter((entry) => entry.text === 'Draft Alpha').length, 1)

  await call('selectConversation', 'draft-a')
  await waitFor(async () => (await editorValue()) === '', 'active empty draft')
  await evaluate('document.querySelector(".composer-input").focus()')
  await send('Input.insertText', { text: '已有真实草稿' })
  const target = { workspaceId: 'workspace', conversationId: 'draft-a' }
  assert.equal((await call('sendMessage', '本轮演示需要审批', [], target, 'queue')).ok, true)
  const approval = await waitFor(async () => (await call('getSnapshot')).approvals.find((item) => item.conversationId === 'draft-a'), 'first task is waiting for approval')
  const revision = (await call('getSnapshot')).authRevision
  const queued = await call('sendMessage', '撤回这条排队指令', [dataFile('recalled.txt', 'recalled attachment')], target, 'queue', revision, ['draft-b'])
  assert.equal(queued.ok, true, JSON.stringify(queued))
  await waitFor(() => evaluate('Boolean(document.querySelector(\'button[aria-label="撤回到草稿"]\'))'), 'queue recall action is available')
  await capture('queue-recall-1440.png', 1440, 900)
  await evaluate('document.querySelector(\'button[aria-label="撤回到草稿"]\').click()')
  await waitFor(async () => (await editorValue()) === '已有真实草稿\n\n撤回这条排队指令', 'queue and existing draft merged')
  assert(await evaluate('document.querySelector(".attachment-preview")?.textContent.includes("recalled.txt")'))
  assert(await evaluate('document.querySelector(".composer-reference-tags")?.textContent.includes("draft-b")'))
  await capture('queue-restored-390.png', 390, 844)
  await call('respondApproval', approval.id, 'allow_once')
  await waitFor(async () => !(await call('getSnapshot')).runningConversationIds.includes('draft-a'), 'running task completes')
  assert(!(await call('getSnapshot')).conversations.find((chat) => chat.id === 'draft-a').messages.some((entry) => entry.text === '撤回这条排队指令'))
  await stop()
  await launch()
  await waitFor(async () => (await editorValue()) === '已有真实草稿\n\n撤回这条排队指令', 'recalled draft survives restart')
  assert(await evaluate('document.querySelector(".attachment-preview")?.textContent.includes("recalled.txt")'))

  console.log('PASS:', evidence)
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
