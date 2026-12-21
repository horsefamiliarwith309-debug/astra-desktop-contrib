import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation, sendSelectedMessage } from './cdp-navigation.mjs'

const worktree = fileURLToPath(new URL('../', import.meta.url))
const repo = process.env.QA_REPO
const evidence = process.env.QA_EVIDENCE
const scheduleOnly = process.argv.includes('--schedule-only')
const workspaceConfigOnly = process.argv.includes('--workspace-config-only')
const port = Number(process.env.CDP_PORT || 9376)
assert(repo, 'QA_REPO must point to an isolated test workspace.')
assert(evidence, 'QA_EVIDENCE must point to a new isolated evidence directory.')
const userData = path.join(evidence, 'user-data')
const stateRoot = path.join(evidence, 'local-state')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const deployment = 'https://synthetic.example.test'
const moiState = path.join(evidence, 'auth.json')
const moiDir = path.join(evidence, 'moi')
const moiOwner = JSON.stringify(['test-deployment', 'account-a'])
const turnLog = path.join(evidence, 'turns.jsonl')
const socketPath = path.join(userData, 'conversation-collaboration.sock')
const fakeAstra = path.join(worktree, 'tests/fixtures/fake-astra.mjs')
const now = new Date().toISOString()
const conversations = ['origin-a', 'origin-b', 'target-c', 'target-d'].map((id) => ({
  id,
  workspaceId: 'workspace',
  moiOwner,
  title: id,
  model: 'test-model',
  messages: [{
    id: `${id}-ready`,
    role: 'assistant',
    text: `${id} 已就绪。`,
    createdAt: now,
    status: 'completed',
    tools: [],
  }, ...(id === 'origin-a' ? [{
    id: 'historic-receipt', role: 'system', text: '协作回传 · 历史任务',
    createdAt: now, status: 'completed', tools: [],
  }, {
    id: 'verified-source', role: 'assistant', text: 'verified', createdAt: now, status: 'completed', tools: [],
    steps: [{ id: 'verified-step', kind: 'command', detail: 'pnpm test', status: 'completed', exitCode: 0, startedAt: now }],
  }, {
    id: 'legacy-source', role: 'assistant', text: 'legacy', createdAt: now, status: 'completed', tools: [],
    steps: [{ id: 'legacy-step', kind: 'command', detail: 'pnpm lint', status: 'completed', startedAt: now }],
  }] : [])],
  createdAt: now,
  updatedAt: now,
  source: 'astra',
  sourcePath: path.join(conversationRoot, `${id}.json`),
}))

await mkdir(conversationRoot, { recursive: true })
await mkdir(userData, { recursive: true })
await mkdir(moiDir, { mode: 0o700 })
await writeFile(path.join(moiDir, 'auth.json'), '{}', { mode: 0o600 })
await writeFile(path.join(moiDir, 'auth.lock'), '', { mode: 0o600 })
await writeFile(moiState, JSON.stringify({
  version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a',
  generation: 'collaboration-fixture', astra_url: deployment,
}))
await mkdir(repo, { recursive: true })
assert.deepEqual(await readdir(repo), [], 'Use an empty test workspace.')
const git = (...args) => execFileSync('git', args, { cwd: repo })
git('init', '-q')
await writeFile(path.join(repo, 'fixture.txt'), 'baseline\n')
git('add', 'fixture.txt')
git('-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'baseline')
for (const conversation of conversations) {
  await writeFile(conversation.sourcePath, `${JSON.stringify({
    version: 1,
    source: 'astra',
    id: conversation.id,
    title: conversation.title,
    model: conversation.model,
    createdAt: now,
    updatedAt: now,
    messages: conversation.messages,
  }, null, 2)}\n`)
}
await writeFile(path.join(userData, 'workspace.json'), `${JSON.stringify({
  workspaces: [{ id: 'workspace', path: repo, name: 'collaboration-reliability', available: true }],
  conversations,
  collaborationTasks: [],
  subagents: [],
  works: [],
  scheduledTasks: [],
  scheduledRuns: [],
  codexImport: null,
  fileAccessGuideCompleted: true,
  restrictWorkspaces: false,
  deletedConversationIds: [],
  settings: {
    model: 'test-model',
    permissionMode: 'prompt',
    activeWorkspaceId: 'workspace',
    activeConversationId: 'origin-a',
    notificationsEnabled: false,
    notificationDoNotDisturb: true,
  },
}, null, 2)}\n`)
// A directory at the socket path deterministically forces the first startup to fail.
if (!scheduleOnly && !workspaceConfigOnly) await mkdir(socketPath, { recursive: true })

let child
let socket
let nextId = 1
const pending = new Map()
const rendererErrors = []
let mainLog = ''
let settingsChecked = false

async function clickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

async function pressKey(key, code, windowsVirtualKeyCode, modifiers = 0) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers })
}

async function resizeNativeWindow(width, height) {
  const inspector = mainLog.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/)?.[1]
  assert(inspector, 'Isolated Electron main process inspector is unavailable')
  const mainSocket = new WebSocket(inspector)
  await once(mainSocket, 'open')
  try {
    const reply = once(mainSocket, 'message')
    mainSocket.send(JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: {
        expression: `(() => {
          const require = process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(worktree, 'package.json'))});
          const window = require('electron').BrowserWindow.getAllWindows().find((item) => item.isVisible());
          window.setContentSize(${width}, ${height});
        })()`,
      },
    }))
    const [event] = await reply
    const frame = JSON.parse(event.data)
    assert(!frame.error && !frame.result?.exceptionDetails, JSON.stringify(frame))
  } finally {
    mainSocket.close()
  }
  await waitFor(`innerWidth === ${width} && innerHeight === ${height}`, 5_000, `native window ${width}×${height}`)
}

async function checkSettingsDrawer() {
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.signedIn)')
  const closeButton = `document.querySelector('.workbench-settings-close')`
  const visible = `Boolean(${closeButton}?.checkVisibility({ visibilityProperty: true }))`
  const position = `(() => {
    const button = ${closeButton};
    const rect = button.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, hit: hit?.outerHTML.slice(0, 220), hitsButton: button.contains(hit),
      settled: button.closest('.workbench-settings-drawer').getBoundingClientRect().right <= innerWidth + 0.1,
      region: getComputedStyle(button).webkitAppRegion };
  })()`
  const open = async () => {
    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))`)
    await waitFor(visible, 5_000, 'settings drawer opened')
    try {
      await waitFor(`(() => {
        const close = ${position};
        return close.settled && close.hitsButton;
      })()`, 5_000, 'settings drawer has finished opening and accepts pointer input')
    } catch (error) {
      throw new Error(`Settings close hit test: ${JSON.stringify(await evaluate(position))}`, { cause: error })
    }
  }
  const closed = async () => {
    await waitFor(`!${visible}`, 5_000, 'settings drawer closed')
    const state = await snapshot()
    assert.deepEqual(state.settings, initial.settings)
    assert(await evaluate('document.querySelector(".composer-input")?.checkVisibility()'))
  }
  const initial = await snapshot()
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await resizeNativeWindow(width, height)
    await open()
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `settings-close-${width}.png`), Buffer.from(shot.data, 'base64'))
    const close = await evaluate(position)
    assert(close.hitsButton, `Settings Close button must receive pointer input at ${width}×${height}`)
    assert.equal(close.region, 'no-drag')
    assert(close.x >= 88, 'Settings Close button must clear the native window controls')
    await clickAt(close.x, close.y)
    await closed()
    await open()
    await pressKey('Escape', 'Escape', 27)
    await closed()
  }
  await resizeNativeWindow(1440, 900)
  await open()
  await clickAt(200, 200)
  await closed()
  console.log(JSON.stringify({ settingsPointerClose: true, settingsEscapeClose: true, settingsMaskClose: true }))
}

async function launch() {
  child = spawn(electron, ['.', '--inspect=127.0.0.1:0', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: worktree,
    detached: true,
    env: {
      ...process.env,
      ASTRA_DESKTOP_BIN: fakeAstra,
      ASTRA_LOCAL_STATE_ROOT: stateRoot,
      ASTRA_DESKTOP_AUTOMATION_CONVERSATION: '',
      ASTRA_DESKTOP_AUTOMATION_TOKEN: '',
      ASTRA_DESKTOP_CONVERSATION_ID: '',
      ASTRA_DESKTOP_COLLABORATION_SOCKET: '',
      ASTRA_DESKTOP_COLLABORATION_TOKEN: '',
      ASTRA_CLI_CREDENTIALS_DIR: path.join(evidence, 'credentials'),
      CODEX_HOME: path.join(evidence, 'codex'),
      MOI_AUTH_DIR: moiDir,
      ASTRA_FAKE_MOI_STATE: moiState,
      ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
      ASTRA_FAKE_TURN_LOG: turnLog,
      ASTRA_FAKE_ISOLATED_LOG: '1',
      ASTRA_FAKE_TURN_DELAY_MS: '1200',
      ASTRA_FAKE_SUBAGENT_STATE: path.join(evidence, 'recovery-run.json'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (chunk) => { mainLog = `${mainLog}${chunk}`.slice(-12_000) })
  child.stderr.on('data', (chunk) => { mainLog = `${mainLog}${chunk}`.slice(-12_000) })
  let targets
  const deadline = Date.now() + 45_000
  while (Date.now() < deadline) {
    try {
      targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      if (targets.some((item) => item.type === 'page' && item.title === 'Astra Desktop')) break
    } catch {
      // Electron is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  const target = targets?.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
  if (!target) throw new Error(`Astra Electron renderer not found.\n${mainLog}`)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.id && pending.has(frame.id)) {
      const handlers = pending.get(frame.id)
      pending.delete(frame.id)
      frame.error ? handlers.reject(new Error(JSON.stringify(frame.error))) : handlers.resolve(frame.result)
    }
    if (frame.method === 'Runtime.exceptionThrown') rendererErrors.push(frame.params)
    if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') rendererErrors.push(frame.params)
  })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  await waitFor('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)', 45_000, 'desktop shell')
  if (!settingsChecked && !scheduleOnly && !workspaceConfigOnly) {
    await checkSettingsDrawer()
    settingsChecked = true
  }
}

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

async function waitFor(expression, timeout = 30_000, label = expression) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function screenshot(name, width = 1440, height = 900, selector) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 250))
  const clip = selector ? await evaluate(`(() => {
    const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 };
  })()`) : undefined
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip })
  await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
}

async function stop(signal = 'SIGTERM') {
  socket?.close()
  socket = undefined
  if (!child || child.exitCode !== null || child.signalCode) return
  const exited = new Promise((resolve) => child.once('exit', resolve))
  try { process.kill(-child.pid, signal) } catch { return }
  if (signal === 'SIGKILL') {
    await exited
    return
  }
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
  if (child.exitCode === null && !child.signalCode) {
    try { process.kill(-child.pid, 'SIGKILL') } catch { /* Already exited. */ }
    await exited
  }
}

async function snapshot() {
  return evaluate('window.astraDesktop.getSnapshot()')
}

async function watchHandshakeMoments() {
  await evaluate(`(() => {
    window.handshakeMoments = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && (node.matches('.wyccc-handshake-icons') || node.querySelector('.wyccc-handshake-icons'))) {
            window.handshakeMoments++;
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  })()`)
}

async function dispatch(origin, target, instruction, requestId, mode, agentId) {
  const args = JSON.stringify([origin, target, instruction, requestId, mode, agentId])
  return evaluate(`(() => {
    const [origin, target, instruction, requestId, mode, agentId] = ${args};
    return window.astraDesktop.dispatchConversationInstruction(origin, target, instruction, requestId ?? undefined, mode ?? undefined, agentId ?? undefined);
  })()`)
}

async function waitTask(id, status, timeout = 30_000) {
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => value.collaborationTasks.some((task) => task.id === ${JSON.stringify(id)} && task.status === ${JSON.stringify(status)}))`, timeout, `${id} ${status}`)
  const value = await snapshot()
  return value.collaborationTasks.find((task) => task.id === id)
}

async function turns() {
  const text = await readFile(turnLog, 'utf8').catch(() => '')
  return text.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
}

async function rawCollaborationRequest(request) {
  return new Promise((resolve, reject) => {
    const connection = net.createConnection(socketPath)
    let buffer = ''
    connection.setEncoding('utf8')
    connection.on('connect', () => connection.write(`${JSON.stringify(request)}\n`))
    connection.on('data', (chunk) => { buffer += chunk })
    connection.on('error', reject)
    connection.on('close', () => {
      try { resolve(JSON.parse(buffer)) } catch (error) { reject(error) }
    })
    connection.setTimeout(10_000, () => {
      connection.destroy()
      reject(new Error('Raw collaboration request timed out.'))
    })
  })
}

async function verifyScheduling() {
  const saved = path.join(userData, 'workspace.json')
  const issueCommand = async (args) => {
    const count = (await snapshot()).conversations.find((item) => item.id === 'origin-a').messages.length
    await sendSelectedMessage(evaluate, `[schedule-cli] ${JSON.stringify(args)}`)
    await waitFor(`window.astraDesktop.getSnapshot().then((value) => value.conversations.find((item) => item.id === 'origin-a')
      .messages.slice(${count}).some((message) => message.role === 'assistant' && message.status === 'completed'
        && (message.text.trim().startsWith('{') || message.text.trim().startsWith('['))))`)
    const result = (await snapshot()).conversations.find((item) => item.id === 'origin-a').messages
      .slice(count).findLast((message) => message.role === 'assistant' && message.status === 'completed')
    return JSON.parse(result.text)
  }
  await evaluate('window.astraDesktop.selectConversation("origin-a")')
  const created = await issueCommand(['create', JSON.stringify({
    name: 'Fixture hourly schedule', prompt: 'Check the fixture status', enabled: false,
    schedule: { kind: 'interval', everyMinutes: 30 },
  })])
  assert.equal(created.enabled, false)
  assert.equal(created.permissionMode, 'prompt')
  assert.equal(created.schedule.everyMinutes, 30)
  const autoCreateCommand = ['create', JSON.stringify({
    name: 'Fixture auto schedule', prompt: 'Check with explicit full access', enabled: false,
    permissionMode: 'auto', schedule: { kind: 'daily', time: '09:00' },
  })]
  const denied = await issueCommand(autoCreateCommand)
  assert.match(denied.error, /手动开启自动审批/)
  assert.equal((await snapshot()).scheduledTasks.length, 1)
  await evaluate('window.astraDesktop.updateSettings({permissionMode: "auto"})')
  const autoCreated = await issueCommand(autoCreateCommand)
  assert.equal(autoCreated.permissionMode, 'auto')
  const listed = await issueCommand(['list'])
  assert.equal(listed.find((task) => task.id === created.taskId).permissionMode, 'prompt')
  assert.equal(listed.find((task) => task.id === autoCreated.taskId).permissionMode, 'auto')
  const updated = await issueCommand(['update', created.taskId, '{"enabled":true,"permissionMode":"auto","schedule":{"kind":"interval","everyMinutes":60}}'])
  assert.equal(updated.enabled, true)
  assert.equal(updated.permissionMode, 'auto')
  assert.equal(updated.schedule.everyMinutes, 60)
  assert.ok(Date.parse(updated.nextRunAt) - Date.now() > 59 * 60_000)
  const onDisk = async () => JSON.parse(await readFile(saved, 'utf8')).scheduledTasks.find((task) => task.id === updated.taskId)
  assert.equal((await onDisk()).nextRunAt, updated.nextRunAt)
  assert.equal((await onDisk()).permissionMode, 'auto')
  await evaluate('window.astraDesktop.updateSettings({permissionMode: "prompt"})')
  assert.match((await issueCommand(['update', autoCreated.taskId, '{"enabled":true}'])).error, /手动开启自动审批/)
  await stop()
  await launch()
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => value.scheduledTasks.some((task) => task.id === ${JSON.stringify(updated.taskId)}
    && task.enabled && task.permissionMode === "auto" && task.nextRunAt === ${JSON.stringify(updated.nextRunAt)}))`)
  await openAppNavigation(evaluate, waitFor, '定时任务')
  await waitFor('document.body.innerText.includes("Fixture hourly schedule")')
  await screenshot('conversation-schedule-restarted')
  console.log('PASS: conversation CLI preserves prompt defaults, creates and updates auto tasks, and restores permissions after restart')
}

async function verifyWorkspaceConfig() {
  const initialService = await evaluate('window.astraDesktop.getCapabilityCenter().then((value) => value.collaborationService)')
  if (initialService.state !== 'running') await evaluate('window.astraDesktop.retryCollaborationService()')
  await waitFor('window.astraDesktop.getCapabilityCenter().then((value) => value.collaborationService.state === "running")', 30_000, 'collaboration service ready')
  await evaluate('window.astraDesktop.updateSettings({ permissionMode: "plan" })')
  await evaluate('window.astraDesktop.selectConversation("origin-b")')
  await sendSelectedMessage(evaluate, '[hold] workspace configuration plan denial')
  let planToken = ''
  for (let attempt = 0; attempt < 60 && !planToken; attempt += 1) {
    const turn = (await turns()).find((item) => item.text.includes('workspace configuration plan denial'))
    planToken = turn?.collaborationToken || ''
    if (!planToken) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert(planToken, 'plan collaboration token')
  const planDenied = await rawCollaborationRequest({ originConversationId: 'origin-b', sessionToken: planToken, command: 'template', args: ['create', '{"name":"禁止写入","steps":"不应保存","access":"read-only"}'], requestId: randomUUID() })
  assert.equal(planDenied.ok, false)
  assert.match(planDenied.error, /权限模式/)
  assert.equal((await snapshot()).taskTemplates.length, 0)
  await evaluate('window.astraDesktop.updateSettings({ permissionMode: "prompt" })')
  await evaluate('window.astraDesktop.selectConversation("origin-a")')
  await sendSelectedMessage(evaluate, '[hold] workspace configuration acceptance')
  let collaborationToken = ''
  for (let attempt = 0; attempt < 60 && !collaborationToken; attempt += 1) {
    const turn = (await turns()).find((item) => item.text.includes('workspace configuration acceptance'))
    collaborationToken = turn?.collaborationToken || ''
    if (!collaborationToken) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert(collaborationToken, 'isolated collaboration token')
  const issueCommand = async (command, args) => {
    const response = await rawCollaborationRequest({ originConversationId: 'origin-a', sessionToken: collaborationToken, command, args, requestId: randomUUID() })
    assert(response.ok, response.error)
    return response.data
  }
  const created = await issueCommand('template', ['create', JSON.stringify({
    name: 'Fixture 只读验收', steps: '1. 读取指定文件\\n2. 核对证据', roles: '',
    access: 'read-only', deliverables: '附证据的结论',
  })])
  assert.equal(created.name, 'Fixture 只读验收')
  assert.equal(created.access, 'read-only')
  const updated = await issueCommand('template', ['update', created.id, '{"deliverables":"更新后的证据清单"}'])
  assert.equal(updated.steps, '1. 读取指定文件\\n2. 核对证据')
  assert.equal(updated.deliverables, '更新后的证据清单')
  const listed = await issueCommand('template', ['list'])
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, created.id)
  assert.equal((await snapshot()).taskTemplates[0].deliverables, '更新后的证据清单')
  const roles = await issueCommand('role-memory', ['list'])
  assert(Array.isArray(roles.memories) && Array.isArray(roles.sources) && Array.isArray(roles.legacySources))
  assert.deepEqual(roles.sources.map(({ messageId }) => messageId), ['verified-source'])
  assert.deepEqual(roles.legacySources.map(({ messageId }) => messageId), ['legacy-source'])
  const agentDefinition = JSON.stringify({ version: 1, agents: [{ id: 'release-qa', name: '发版验收员', prompt: 'Run relevant checks.', enabled: true, allowDelegation: false, mode: 'read-only', maxMinutes: 5 }] })
  await evaluate(`window.astraDesktop.saveDelegatedAgents("workspace", "project", ${JSON.stringify(agentDefinition)})`)
  const legacyInput = { roleKey: 'project:release-qa', sourceConversationId: 'origin-a', sourceMessageId: 'legacy-source', steps: 'pnpm lint', acceptance: '用户确认历史来源', delivery: '保留 legacy 标记' }
  const unconfirmed = await rawCollaborationRequest({ originConversationId: 'origin-a', sessionToken: collaborationToken, command: 'role-memory', args: ['save', JSON.stringify(legacyInput)], requestId: randomUUID() })
  assert.equal(unconfirmed.ok, false)
  assert.match(unconfirmed.error, /confirmLegacySource/)
  const savedMemory = await issueCommand('role-memory', ['save', JSON.stringify({ ...legacyInput, confirmLegacySource: true })])
  assert.equal(savedMemory.source.verification, 'user-confirmed-legacy')
  const listedMemories = await issueCommand('role-memory', ['list'])
  assert.equal(listedMemories.memories.length, 1)
  assert.equal(listedMemories.memories[0].roleKey, 'project:release-qa')
  await issueCommand('role-memory', ['delete', 'project:release-qa'])
  assert.equal((await issueCommand('role-memory', ['list'])).memories.length, 0)
  await openAppNavigation(evaluate, waitFor, '项目资料')
  await evaluate(`(() => {
    const tab = [...document.querySelectorAll('.memory-scroll [role="tab"]')].find((item) => item.textContent === '工作区任务模板');
    tab?.click();
    return Boolean(tab);
  })()`)
  await waitFor('document.querySelector(".workspace-task-template-content")?.textContent.includes("Fixture 只读验收")')
  await waitFor('document.querySelector(".workspace-task-template-content")?.textContent.includes("更新后的证据清单") === false')
  await screenshot('workspace-config-template-live')
  const deleted = await issueCommand('template', ['delete', created.id])
  assert.equal(deleted.deleted, true)
  assert.equal((await issueCommand('template', ['list'])).length, 0)
  assert.equal((await snapshot()).taskTemplates.length, 0)
  console.log('PASS: collaboration socket creates, updates, reads, renders and deletes workspace templates without restart')
}

async function verifyCollaboration() {
  await watchHandshakeMoments()
  assert.equal(await evaluate("localStorage.getItem('astra.wyccc.discoveries.v1')?.includes('handshake') ?? false"), false)
  await openAppNavigation(evaluate, waitFor, '能力中心')
  await waitFor('Boolean(document.querySelector(".capability-view"))')
  await waitFor('window.astraDesktop.getCapabilityCenter().then((value) => value.collaborationService.state === "error")', 30_000, 'visible collaboration failure')
  await waitFor('document.querySelector(".capability-view")?.textContent.includes("协作服务不可用")')
  await screenshot('collaboration-service-error-1440')
  await screenshot('collaboration-service-error-390', 390, 844)
  const narrowOverflow = await evaluate('document.body.scrollWidth - window.innerWidth')
  assert(narrowOverflow <= 1, `Unexpected narrow overflow: ${narrowOverflow}`)
  await screenshot('collaboration-service-error-1440')
  await evaluate('window.astraDesktop.updateSettings({ themePreset: "ocean", themeMode: "dark" })')
  await waitFor('document.documentElement.dataset.themeMode === "dark"')
  await screenshot('collaboration-service-error-dark-1440')
  await screenshot('collaboration-service-error-dark-390', 390, 844)
  await evaluate('window.astraDesktop.updateSettings({ themePreset: "terracotta", themeMode: "light" })')
  await waitFor('document.documentElement.dataset.themeMode === "light"')

  await rm(socketPath, { recursive: true, force: true })
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 48 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 48 })
  await evaluate('document.querySelector(\'[aria-label="重试协作服务"]\').focus()')
  await screenshot('collaboration-service-retry-focus-1440')
  assert.equal(await evaluate('document.activeElement?.getAttribute("aria-label")'), '重试协作服务')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await waitFor('window.astraDesktop.getCapabilityCenter().then((value) => value.collaborationService.state === "running")', 30_000, 'collaboration service recovered')
  await waitFor('document.querySelector(".capability-summary")?.textContent.includes("协作服务") && document.querySelector(".capability-summary")?.textContent.includes("正常")')
  await screenshot('collaboration-service-running-1440')

  const rejected = await rawCollaborationRequest({
    originConversationId: 'origin-a',
    sessionToken: 'forged-token',
    command: 'list',
    args: [],
    requestId: randomUUID(),
  })
  assert.equal(rejected.ok, false)
  assert.match(rejected.error, /身份验证失败/)

  await evaluate('window.astraDesktop.selectConversation("origin-a")')
  await sendSelectedMessage(evaluate, "[collaboration-cli-list]")
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => {
    const conversation = value.conversations.find((item) => item.id === 'origin-a');
    return conversation?.messages.some((message) => message.role === 'assistant' && message.status === 'completed' && message.text.includes('"self": true'));
  })`, 30_000, 'authenticated CLI list')

  await evaluate('document.querySelector(\'[aria-label="返回聊天"]\').click()')
  await evaluate('window.astraDesktop.selectConversation("origin-a")')
  await evaluate(`document.querySelector('[aria-label="会话操作"]').click()`)
  await waitFor(`[...document.querySelectorAll('[role="menuitem"]')].some((item) => item.textContent.includes('派发到新会话'))`)
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent.includes('派发到新会话')).click()`)
  await waitFor('document.body.textContent.includes("新建独立子会话")')
  await screenshot('independent-dispatch-1440', 1440, 900, '.ant-modal')
  await screenshot('independent-dispatch-390', 390, 844, '.ant-modal')
  await evaluate('document.querySelector(".ant-modal-close").click()')
  await screenshot('independent-dispatch-closed-1440')

  const [parallelA, parallelB] = await Promise.all([
    dispatch('origin-a', 'target-c', '并发协作 A'),
    dispatch('origin-b', 'target-d', '并发协作 B'),
  ])
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => ['target-c', 'target-d'].every((id) => value.runningConversationIds.includes(id)))`, 10_000, 'simultaneous target execution')
  await Promise.all([waitTask(parallelA.id, 'completed'), waitTask(parallelB.id, 'completed')])
  await waitFor('window.handshakeMoments === 1')
  await screenshot('collaboration-handshake-first-1440')
  await waitFor('!document.querySelector(".wyccc-handshake-icons")', 5_000)
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('astra.wyccc.discoveries.v1')).includes('handshake')"), true)

  const [queuedA, queuedB] = await Promise.all([
    dispatch('origin-a', 'target-c', '同目标排队 A'),
    dispatch('origin-b', 'target-c', '同目标排队 B'),
  ])
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => {
    const ids = ${JSON.stringify([queuedA.id, queuedB.id])};
    const statuses = value.collaborationTasks.filter((task) => ids.includes(task.id)).map((task) => task.status).sort();
    return statuses.join(',') === 'queued,running';
  })`, 10_000, 'same-target tasks enter the CLI one at a time')
  await Promise.all([waitTask(queuedA.id, 'completed'), waitTask(queuedB.id, 'completed')])
  assert.equal(await evaluate('window.handshakeMoments'), 1, 'Additional receipts must not replay the handshake')

  await evaluate('window.astraDesktop.updateConversationModel({ workspaceId: "workspace", conversationId: "target-d" }, { model: "scheduled-model", reasoningEffort: "high" })')
  const alternate = await dispatch('origin-a', 'target-d', '备用模型协作')
  await waitTask(alternate.id, 'completed')
  const alternateTurn = (await turns()).find((turn) => turn.text.includes('备用模型协作'))
  assert.equal(alternateTurn?.model, 'scheduled-model(thinking:high)')
  await evaluate('window.astraDesktop.updateSettings({ model: "test-model" })')

  const redirected = await dispatch('origin-a', 'target-c', '[hold] 原协作任务')
  await waitTask(redirected.id, 'running')
  await evaluate(`window.astraDesktop.sendMessage('请立即改为新的协作方向', [], { workspaceId: 'workspace', conversationId: 'target-c' })`)
  await waitTask(redirected.id, 'completed')
  const redirectTurns = await turns()
  assert.equal(redirectTurns.filter(({ text }) => text.includes('[hold] 原协作任务')).length, 1)
  assert.equal(redirectTurns.filter(({ text }) => text === '请立即改为新的协作方向').length, 1)
  const monitor = (await snapshot()).conversations.find((conversation) => conversation.id === 'origin-a')
  assert.equal(monitor.messages.filter((message) => message.collaborationTaskId === redirected.id).length, 1)

  const requestId = randomUUID()
  const [isolatedA, duplicateA, isolatedB] = await Promise.all([
    dispatch('origin-a', null, '子任务输入 A', requestId, 'worktree'),
    dispatch('origin-a', null, '子任务输入 A', requestId, 'worktree'),
    dispatch('origin-a', null, '子任务输入 B', randomUUID(), 'worktree'),
  ])
  assert.equal(isolatedA.targetConversationId, duplicateA.targetConversationId)
  assert.notEqual(isolatedA.targetConversationId, isolatedB.targetConversationId)
  for (const [task, expected, absent] of [[isolatedA, '子任务输入 A', '子任务输入 B'], [isolatedB, '子任务输入 B', '子任务输入 A']]) {
    assert(!conversations.some((conversation) => conversation.id === task.targetConversationId))
    await waitTask(task.id, 'completed')
    await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(task.targetConversationId)})`)
    const chat = (await snapshot()).conversations.find((item) => item.id === task.targetConversationId)
    assert.equal(chat.delegatedByConversationId, 'origin-a')
    assert.equal(chat.messages.filter((item) => item.role === 'user').length, 1)
    assert.equal(chat.messages.find((item) => item.role === 'user').text, expected)
    const log = await readFile(path.join(userData, 'delegated-tasks', task.targetConversationId, 'scratch', 'qa-turns.jsonl'), 'utf8')
    assert(log.includes(expected) && !log.includes(absent) && !log.includes('origin-a 已就绪'))
    assert.equal(JSON.parse(log.trim()).cwd, task.executionWorkspace.path)
  }
  assert.notEqual(isolatedA.executionWorkspace.path, isolatedB.executionWorkspace.path)
  const checkoutA = isolatedA.executionWorkspace.checkout
  const checkoutB = isolatedB.executionWorkspace.checkout
  await writeFile(path.join(checkoutA, 'local-result.txt'), 'uncommitted result\n')
  const releaseA = `window.astraDesktop.releaseCollaborationWorkspace(${JSON.stringify(isolatedA.id)})`
  const dirtyRelease = await evaluate(`${releaseA}.catch((error) => error.message)`)
  assert.match(dirtyRelease, /worktree 含未提交或本地文件/)
  assert.equal(await readFile(path.join(checkoutA, 'local-result.txt'), 'utf8'), 'uncommitted result\n')
  await rm(path.join(checkoutA, 'local-result.txt'))
  await openAppNavigation(evaluate, waitFor, '协作中心')
  await waitFor('Boolean(document.querySelector(".collaboration-view"))')
  await evaluate(`document.querySelector('[data-task-id="${isolatedA.id}"] button[aria-label^="查看结果"]').click()`)
  await waitFor('document.querySelector(".collaboration-result-drawer")?.textContent.includes("释放 worktree")')
  await evaluate(`[...document.querySelectorAll('.collaboration-result-drawer button')].find((button) => button.textContent.trim() === '释放 worktree').click()`)
  await waitFor('document.querySelector(".ant-popconfirm")?.textContent.includes("释放此协作 worktree")')
  await screenshot('collaboration-release-worktree-1440')
  await screenshot('collaboration-release-worktree-390', 390, 844)
  await evaluate(`[...document.querySelectorAll('.ant-popconfirm button')].find((button) => button.textContent.trim() === '释放 worktree').click()`)
  await waitFor('document.querySelector(".collaboration-result-drawer")?.textContent.includes("worktree 已释放")')
  await assert.rejects(readFile(path.join(checkoutA, 'fixture.txt')), { code: 'ENOENT' })
  assert.equal(await readFile(path.join(checkoutB, 'fixture.txt'), 'utf8'), 'baseline\n')
  assert.equal(await readFile(path.join(repo, 'fixture.txt'), 'utf8'), 'baseline\n')
  await evaluate('document.querySelector(".collaboration-result-drawer .ant-drawer-close").click()')
  await screenshot('collaboration-release-worktree-done-1440')

  const reviewer = { id: 'reviewer', name: 'QA Reviewer', mode: 'read-only', enabled: true, allowDelegation: false, maxMinutes: 1, maxSteps: 7,
    allowedTools: ['read_file', 'grep'], remoteAccess: 'deny', model: 'scheduled-model', reasoningEffort: 'high', prompt: 'QA 确认 Agent 使用定义里的提示词' }
  await evaluate(`window.astraDesktop.saveDelegatedAgents('workspace', 'user', ${JSON.stringify(JSON.stringify({ version: 1, agents: [reviewer] }))})`)
  const reviewed = await dispatch('origin-a', null, '检查测试项目', randomUUID(), 'worktree', 'reviewer')
  await waitTask(reviewed.id, 'completed')
  const reviewTurn = JSON.parse((await readFile(path.join(userData, 'delegated-tasks', reviewed.targetConversationId, 'scratch', 'qa-turns.jsonl'), 'utf8')).trim())
  assert.equal(reviewed.executionWorkspace.mode, 'read-only')
  assert.equal(reviewed.agent.maxSteps, 7)
  assert.deepEqual(reviewed.agent.allowedTools, ['read_file', 'grep'])
  assert.equal(reviewed.agent.remoteAccess, 'deny')
  assert.equal(reviewTurn.permissionMode, 'plan')
  assert.equal(reviewTurn.model, 'scheduled-model(thinking:high)')
  assert.equal(reviewTurn.maxTurns, '7')
  assert.equal(reviewTurn.planSubtaskMaxTurns, '7')
  assert.equal(reviewTurn.turnTimeoutSeconds, '60')
  assert.equal(reviewTurn.automationToken, '')
  assert.equal(reviewTurn.collaborationSocket, '')
  assert.equal(reviewTurn.collaborationToken, '')
  for (const arg of ['--allowed-tools=read_file', '--allowed-tools=grep', '--disallowed-tools=web_fetch', '--disallowed-tools=web_search']) {
    assert(reviewTurn.args.includes(arg), `Missing delegated tool policy argument: ${arg}`)
  }
  assert(reviewTurn.developerInstructions.includes(reviewer.prompt))
  await openAppNavigation(evaluate, waitFor, '协作中心')
  await evaluate(`[...document.querySelectorAll('.collaboration-view button')].find((button) => button.textContent.trim() === '自定义 Agent').click()`)
  await waitFor(`document.querySelector('.ant-modal')?.textContent.includes('2 项工具') && document.querySelector('.ant-modal')?.textContent.includes('禁用网页工具')`)
  await screenshot('delegated-agent-policy-1440')
  await screenshot('delegated-agent-policy-390', 390, 844)
  assert.equal(await evaluate(`(() => {
    const modal = document.querySelector('.ant-modal').getBoundingClientRect();
    return document.documentElement.scrollWidth > innerWidth || modal.left < 0 || modal.right > innerWidth;
  })()`), false)
  await evaluate(`document.querySelector('.ant-modal .ant-modal-close').click()`)
  await waitFor(`!document.querySelector('.ant-modal')`)

  const runningBeforeRestart = await dispatch('origin-a', 'target-c', '[hold] 重启前运行')
  const queuedBeforeRestart = await dispatch('origin-b', 'target-c', '重启后排队')
  await waitTask(runningBeforeRestart.id, 'running')
  await waitTask(queuedBeforeRestart.id, 'queued')
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => value.collaborationTasks.some((task) =>
    task.id === ${JSON.stringify(runningBeforeRestart.id)} && task.executionReceipt?.runId === 'restart-recovery-run'))`, 15_000, 'persisted run receipt')
  await writeFile(path.join(evidence, 'recovery-run.json'), JSON.stringify({
    run_tree: { runs: [{ run_id: 'restart-recovery-run', depth: 0, status: 'completed' }] },
    transcript: { items: [{ run_id: 'restart-recovery-run', role: 'assistant', content: '已确认的协作成果。' }] },
  }))
  const holdTurnsBefore = (await turns()).filter((turn) => turn.text.includes('[hold] 重启前运行')).length
  assert.equal(holdTurnsBefore, 1)
  await stop('SIGKILL')

  await launch()
  await watchHandshakeMoments()
  await waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.auth.signedIn)', 30_000, 'fixture authentication after restart')
  const persistedDuplicate = await dispatch('origin-a', null, '子任务输入 A', requestId, 'worktree')
  assert.equal(persistedDuplicate.targetConversationId, isolatedA.targetConversationId)
  assert.ok(persistedDuplicate.executionWorkspace.releasedAt)
  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(isolatedA.targetConversationId)})`)
  await waitFor('document.querySelector(".connection-alert")?.textContent.includes("此会话仅可查看") && document.querySelector(".composer-input")?.disabled')
  const interrupted = await waitTask(runningBeforeRestart.id, 'interrupted')
  const resumed = await waitTask(queuedBeforeRestart.id, 'completed')
  assert.match(interrupted.error, /避免重复执行/)
  assert.equal(resumed.status, 'completed')
  assert.equal(await evaluate('window.handshakeMoments'), 0, 'Restart must retain discovery and suppress later celebrations')
  const holdTurnsAfter = (await turns()).filter((turn) => turn.text.includes('[hold] 重启前运行')).length
  assert.equal(holdTurnsAfter, 1, 'Running collaboration was replayed after restart.')
  const recoveredTarget = (await snapshot()).conversations.find((conversation) => conversation.id === 'target-c')
  assert.equal(recoveredTarget.messages.some((message) => message.status === 'streaming'), false)
  await openAppNavigation(evaluate, waitFor, '协作中心')
  await waitFor('document.querySelector(".collaboration-view")?.textContent.includes("重启后排队")')
  await evaluate(`[...document.querySelectorAll('.collaboration-task-actions button')].find((button) =>
    button.getAttribute('aria-label')?.includes(${JSON.stringify(runningBeforeRestart.id)})).click()`)
  await waitFor('document.querySelector(".collaboration-result-drawer")?.textContent.includes("重启中断恢复")')
  await evaluate(`[...document.querySelectorAll('.collaboration-result-drawer button')].find((button) =>
    button.textContent.trim() === '检查原任务').click()`)
  await waitFor('document.querySelector(".collaboration-result-drawer")?.textContent.includes("取回已完成结果")')
  await screenshot('collaboration-restart-recovery-1440')
  await screenshot('collaboration-restart-recovery-390', 390, 844)
  const inspect = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  const recovery = await inspect('inspectCollaborationRecovery', runningBeforeRestart.id)
  assert.deepEqual(recovery.actions, ['recover-result', 'dismiss'])
  await inspect('resolveCollaborationRecovery', runningBeforeRestart.id, 'recover-result')
  assert.equal((await waitTask(runningBeforeRestart.id, 'completed')).result, '已确认的协作成果。')
  assert.equal((await turns()).filter((turn) => turn.text.includes('[hold] 重启前运行')).length, 1)
  assert.deepEqual((await inspect('inspectCollaborationRecovery', runningBeforeRestart.id)).actions, [])
  await evaluate('document.querySelector(".collaboration-result-drawer .ant-drawer-close").click()')

  await evaluate('window.astraDesktop.createWorkspace("collaboration-removable")')
  await evaluate('window.astraDesktop.removeWorkspace("workspace")')
  assert.deepEqual((await snapshot()).collaborationTasks, [])

  assert.deepEqual(rendererErrors, [])
  const result = {
    serviceFailureVisible: true,
    serviceRetryRecovered: true,
    forgedTokenRejected: true,
    authenticatedCliSucceeded: true,
    parallelTaskIds: [parallelA.id, parallelB.id],
    sameTargetQueueTaskIds: [queuedA.id, queuedB.id],
    alternateModel: alternateTurn.model,
    redirectedTaskStatus: 'completed',
    independentConversationIds: [isolatedA.targetConversationId, isolatedB.targetConversationId],
    idempotentAfterRestart: persistedDuplicate.targetConversationId === isolatedA.targetConversationId,
    ownedWorktreeReleased: true,
    reviewedPermissionMode: reviewTurn.permissionMode,
    restartedRunningStatus: interrupted.status,
    restartedQueuedStatus: resumed.status,
    runningTaskReplayed: holdTurnsAfter !== holdTurnsBefore,
    staleStreamingMessages: 0,
    narrowOverflow,
    runtimeErrors: rendererErrors,
  }
  await writeFile(path.join(evidence, 'collaboration-reliability-result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
}

try {
  await launch()
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.signedIn)')
  if (workspaceConfigOnly) await verifyWorkspaceConfig()
  else if (scheduleOnly) await verifyScheduling()
  else await verifyCollaboration()
} catch (error) {
  await writeFile(path.join(evidence, 'collaboration-reliability-failure.txt'), `${error.stack || error}\n\n${mainLog}`)
  throw error
} finally {
  await stop()
}
