import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation } from './cdp-navigation.mjs'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-role-memory-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'role-memory')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))


const authDirectory = path.join(root, 'moi')
const otherProject = path.join(root, 'other')
await mkdir(otherProject)
await mkdir(authDirectory, { mode: 0o700 })
await writeFile(path.join(authDirectory, 'auth.json'), '{}', { mode: 0o600 })
await writeFile(path.join(authDirectory, 'auth.lock'), '', { mode: 0o600 })
const now = new Date().toISOString()
const chats = ['draft-a', 'draft-b'].map((id) => ({
  id, workspaceId: 'workspace', runtimeId: id, title: id, model: 'test-model', createdAt: now, updatedAt: now,
  source: 'astra', moiOwner: owner, sourcePath: path.join(snapshots, id + '.json'),
  messages: [{ id: id + '-old', role: 'assistant', text: 'previous history', createdAt: now, status: 'completed', tools: [] }],
}))
chats[0].messages[0].steps = [
  { id: 'tested', kind: 'command', detail: 'pnpm test', title: 'Tests', status: 'completed', exitCode: 0, startedAt: now },
]
chats[1].messages[0].steps = [
  { id: 'unknown', kind: 'command', detail: 'pnpm lint', title: 'Lint', status: 'completed', startedAt: now },
]
await Promise.all(chats.map((chat) => writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1 }))))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Role Memory QA', path: workspace }, { id: 'other', name: 'Other project', path: otherProject }], conversations: chats, fileAccessGuideCompleted: true,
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
  const layout = await evaluate(`({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    offenders: Array.from(document.querySelectorAll('body *')).map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.right > innerWidth + 1).slice(0, 8)
      .map(({ el, rect }) => ({ tag: el.tagName, className: String(el.className).slice(0, 120), right: rect.right, width: rect.width })) })`)
  assert(layout.scrollWidth <= layout.width, JSON.stringify(layout))
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(capture.data, 'base64'))
}

try {
  await launch()
  const role = { id: 'release-qa', name: '发版验收员', prompt: 'Run the checks relevant to the task.', enabled: true, allowDelegation: false, mode: 'read-only', maxMinutes: 5 }
  const definition = JSON.stringify({ version: 1, agents: [role] })
  await call('saveDelegatedAgents', 'workspace', 'project', definition)
  await call('saveDelegatedAgents', 'other', 'project', definition)

  const revision = (await call('getSnapshot')).authRevision
  const original = await call('readRoleMemories', revision, 'workspace')
  assert.deepEqual(original.sources.map(({ messageId }) => messageId), ['draft-a-old'])
  assert.deepEqual(original.legacySources.map(({ messageId }) => messageId), ['draft-b-old'])
  const legacyFields = { sourceConversationId: 'draft-b', sourceMessageId: 'draft-b-old', steps: 'pnpm lint',
    acceptance: '历史记录经过用户明确确认', delivery: '标记 legacy 来源并保留证据' }
  const legacyAttempt = (input) => 'window.astraDesktop.saveRoleMemory(' + [revision, 'workspace', 'project:release-qa', input]
    .map((arg) => JSON.stringify(arg)).join(',') + ').then(() => false, (error) => String(error))'
  assert.match(await evaluate(legacyAttempt(legacyFields)), /confirmLegacySource/)
  await evaluate(legacyAttempt({ ...legacyFields, confirmLegacySource: true }))
  const legacySaved = await call('readRoleMemories', revision, 'workspace')
  assert.equal(legacySaved.memories[0].source.verification, 'user-confirmed-legacy')
  await call('saveRoleMemory', revision, 'workspace', 'project:release-qa', null)
  const fields = { sourceConversationId: 'draft-a', sourceMessageId: 'draft-a-old', steps: 'pnpm test',
    acceptance: '在 390px 和 1440px 上验收', delivery: '交付两张截图和断言记录' }
  assert(await evaluate('window.astraDesktop.saveRoleMemory(' + [revision, 'workspace', 'project:release-qa', { ...fields, steps: 'API_KEY=sample' }]
    .map((arg) => JSON.stringify(arg)).join(',') + ').then(() => false, () => true)'))
  await call('saveRoleMemory', revision, 'workspace', 'project:release-qa', fields)
  assert.equal((await call('readRoleMemories', revision, 'other')).memories.length, 0)
  await stop()
  await launch()

  const after = (await call('getSnapshot')).authRevision
  const saved = (await call('readRoleMemories', after, 'workspace')).memories[0]
  assert.equal(saved.source.messageId, 'draft-a-old')
  assert.equal(saved.steps, 'pnpm test')
  const opened = await call('dispatchConversationInstruction', 'draft-a', null, '按上次方式验收', 'role-memory-fixture', 'read-only', 'release-qa')
  await waitFor(async () => (await call('getSnapshot')).collaborationTasks.some((item) => item.id === opened.id && item.status === 'completed'), 'saved role invoked in new conversation')
  const settled = (await call('getSnapshot')).collaborationTasks.find((item) => item.id === opened.id)
  assert.equal(settled.result, 'Workflow verified: pnpm test; 390px and 1440px')

  const see = (selector) => waitFor(() => evaluate(selector), selector)
  const key = async (name, code) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code })
  }
  const roleInput = '[aria-label="项目角色"]'
  const primarySave = 'Array.from(document.querySelectorAll(".ant-modal button")).find((b) => b.textContent === "确认保存流程")'
  const openEditor = async () => {
    await see('Array.from(document.querySelectorAll(".memory-scroll [role=tab]")).some((b) => b.textContent.trim() === "项目角色记忆")')
    await evaluate('Array.from(document.querySelectorAll(".memory-scroll [role=tab]")).find((b) => b.textContent.trim() === "项目角色记忆").click()')
    await see('Array.from(document.querySelectorAll("button")).some((b) => b.textContent === "项目角色记忆")')
    await evaluate('Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "项目角色记忆").click()')
    await see('Boolean(document.querySelector(\'[aria-label="项目角色"]\'))')
  }
  const selectRole = async () => {
    await evaluate('document.querySelector(' + JSON.stringify(roleInput) + ').focus()')
    await key('ArrowDown', 40)
    await see('Array.from(document.querySelectorAll(".ant-select-item-option")).some((item) => item.textContent === "发版验收员")')
    await evaluate('Array.from(document.querySelectorAll(".ant-select-item-option")).find((item) => item.textContent === "发版验收员").click()')
    await see('document.querySelector(\'[aria-label="验证来源"]\') && !document.querySelector(\'[aria-label="验证来源"]\').disabled')
  }
  const replaceText = async (selector, text) => {
    await evaluate('(() => { const input = document.querySelector(' + JSON.stringify(selector) + '); input.focus(); input.select() })()')
    await send('Input.insertText', { text })
  }
  const clickSave = async (label) => {
    await see(primarySave + ' && !' + primarySave + '.disabled')
    await evaluate(primarySave + '.click()')
    await waitFor(() => evaluate('!document.querySelector(\'[aria-label="项目角色"]\')'), label)
  }

  await openAppNavigation(evaluate, see, '项目资料')
  await openEditor()
  await selectRole()
  await see('document.querySelector(\'textarea[aria-label="执行步骤"]\')?.value === "pnpm test"')
  assert(await evaluate('!document.querySelector(\'[aria-label="确认历史来源"]\')'))
  await capture('role-memory-desktop.png', 1440, 900)
  await capture('role-memory-narrow.png', 390, 844)
  await replaceText('textarea[aria-label="交付格式"]', '仅交付 Markdown')
  await clickSave('save confirmed source through UI')
  const normalSaved = (await call('readRoleMemories', after, 'workspace')).memories[0]
  assert.equal(normalSaved.delivery, '仅交付 Markdown')
  assert.equal(normalSaved.source.messageId, 'draft-a-old')

  await openEditor()
  await selectRole()
  await evaluate('document.querySelector(\'[aria-label="验证来源"]\').focus()')
  await key('ArrowDown', 40)
  await see('Array.from(document.querySelectorAll(".ant-select-item-option")).some((item) => item.textContent.includes("draft-b") && item.textContent.includes("历史来源，待确认"))')
  await evaluate('Array.from(document.querySelectorAll(".ant-select-item-option")).find((item) => item.textContent.includes("draft-b") && item.textContent.includes("历史来源，待确认")).click()')
  await see('document.querySelector(\'textarea[aria-label="执行步骤"]\')?.value === "pnpm lint"')
  await see('document.querySelector(\'[aria-label="确认历史来源"]\') && !document.querySelector(\'[aria-label="确认历史来源"]\').checked')
  assert(await evaluate(primarySave + '.disabled'))
  await capture('role-memory-legacy-unconfirmed-desktop.png', 1440, 900)
  await capture('role-memory-legacy-unconfirmed-narrow.png', 390, 844)
  await evaluate('document.querySelector(\'[aria-label="确认历史来源"]\').focus()')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
  await see('document.querySelector(\'[aria-label="确认历史来源"]\').checked')
  await see(primarySave + ' && !' + primarySave + '.disabled')
  await capture('role-memory-legacy-confirmed-desktop.png', 1440, 900)
  await clickSave('save confirmed legacy source through UI')
  const legacyUiSaved = (await call('readRoleMemories', after, 'workspace')).memories[0]
  assert.equal(legacyUiSaved.source.messageId, 'draft-b-old')
  assert.equal(legacyUiSaved.source.verification, 'user-confirmed-legacy')
  assert.equal(legacyUiSaved.steps, 'pnpm lint')

  await openEditor()
  await selectRole()
  await see('document.querySelector(\'textarea[aria-label="执行步骤"]\')?.value === "pnpm lint"')
  await see('document.querySelector(".ant-modal")?.textContent.includes("历史来源，已确认")')
  await see('!document.querySelector(".ant-modal")?.textContent.includes("历史来源，待确认")')
  await see('document.querySelector(\'[aria-label="确认历史来源"]\').checked')
  await see(primarySave + ' && !' + primarySave + '.disabled')
  await replaceText('textarea[aria-label="交付格式"]', '历史来源再次编辑成功')
  await clickSave('edit confirmed legacy source through UI')
  const legacyEdited = (await call('readRoleMemories', after, 'workspace')).memories[0]
  assert.equal(legacyEdited.delivery, '历史来源再次编辑成功')
  assert.equal(legacyEdited.source.verification, 'user-confirmed-legacy')
  await call('saveRoleMemory', after, 'workspace', 'project:release-qa', null)
  assert.equal((await call('readRoleMemories', after, 'workspace')).memories.length, 0)
  console.log('PASS: verified and legacy provenance, explicit UI confirmation, secret rejection, project scope, durable memory, prompt reuse, editing and deletion')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
