import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const electron = require('electron')
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-side-task-context-')))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'side-task-context')
const turnLog = path.join(root, 'turns.jsonl')
const executable = path.join(root, 'fake-astra.mjs')
const executableWrapper = path.join(root, 'fake-astra')
const runner = path.join(root, 'runner')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([
  mkdir(workspace, { recursive: true }),
  mkdir(conversationRoot, { recursive: true }),
  mkdir(evidence, { recursive: true }),
  mkdir(runner, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-notifications-astra.mjs'), executable),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-side-task-context-test-runner', private: true, type: 'module', main: 'loader.mjs' })),
  writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'side-task-context-generation', astra_url: deployment })),
])
await writeFile(executableWrapper, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec "${electron}" "${executable}" "$@"\n`, { mode: 0o755 })

const message = (id, role, text, createdAt) => ({ id, role, text, createdAt, status: 'completed', tools: [] })
const parents = [
  {
    id: 'parent-full', workspaceId: 'workspace', title: '完整上下文来源', model: 'test-model', source: 'astra',
    createdAt: '2026-12-22T01:00:00.000Z', updatedAt: '2026-12-22T01:02:00.000Z',
    messages: [
      message('full-1', 'user', 'FIRST_PARENT_CONSTRAINT', '2026-12-22T01:01:00.000Z'),
      message('full-2', 'assistant', 'FIRST_PARENT_ACK', '2026-12-22T01:02:00.000Z'),
    ],
  },
  {
    id: 'parent-truncated', workspaceId: 'workspace', title: '截断上下文来源', model: 'test-model', source: 'astra',
    createdAt: '2026-12-22T02:00:00.000Z', updatedAt: '2026-12-22T02:03:00.000Z',
    messages: [
      message('truncated-1', 'user', 'OLDEST_CONTEXT', '2026-12-22T02:01:00.000Z'),
      message('truncated-2', 'assistant', `PARTIAL_START_${'x'.repeat(50_000)}_PARTIAL_END`, '2026-12-22T02:02:00.000Z'),
      message('truncated-3', 'user', 'LATEST_CONTEXT', '2026-12-22T02:03:00.000Z'),
    ],
  },
]
for (const conversation of parents) {
  conversation.runtimeId = conversation.id
  conversation.moiOwner = owner
  conversation.sourcePath = path.join(conversationRoot, `${conversation.id}.json`)
  await writeFile(conversation.sourcePath, JSON.stringify({
    version: 1, source: 'astra', id: conversation.id, title: conversation.title, model: conversation.model,
    createdAt: conversation.createdAt, updatedAt: conversation.updatedAt, messages: conversation.messages,
  }))
}
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'side-task-context-workspace', available: true }],
  conversations: parents, collaborationTasks: [], subagents: [], works: [], scheduledTasks: [], scheduledRuns: [],
  codexImport: null, fileAccessGuideCompleted: true, restrictWorkspaces: false, deletedConversationIds: [],
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: 'parent-full', notificationsEnabled: false },
}))

const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const childEnvironment = { ...process.env }
delete childEnvironment.ELECTRON_RUN_AS_NODE
const child = spawn(electron, [runner, '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...childEnvironment,
    ASTRA_DESKTOP_BIN: executableWrapper,
    ASTRA_DESKTOP_TEST_APP_ROOT: appRoot,
    ASTRA_LOCAL_STATE_ROOT: stateRoot,
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    ASTRA_QA_TURN_LOG: turnLog,
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-16_000) })
let socket
let send
let evaluate
const checks = []
const screenshots = []
let viewport = { width: 1440, height: 900, dpr: 1 }
const waitFor = async (read, description, timeout = 30_000) => {
  const deadline = Date.now() + timeout
  let lastError = ''
  while (Date.now() < deadline) {
    try {
      const result = typeof read === 'string' ? await evaluate(read) : await read()
      if (result) return result
    } catch (error) {
      lastError = String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${description}\n${lastError}\n${output}`)
}
const pass = (name) => {
  checks.push({ name, passed: true, ...viewport })
  console.log(`PASS ${name}`)
}
const screenshot = async (name) => {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(result.data, 'base64'))
  screenshots.push(name)
}
const setViewport = async (width, height, dpr = 1) => {
  viewport = { width, height, dpr }
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 300))
}
const openDetails = async () => {
  await evaluate(`document.querySelector('[data-testid="side-task-context-details"]').click()`)
  await waitFor(`Boolean(document.querySelector('[data-testid="side-task-context-details-content"]'))`, 'inheritance details')
}
const closeDetails = async () => {
  await evaluate(`Array.from(document.querySelectorAll('.ant-modal-footer button')).find((button) => button.textContent.replace(/\\s/g, '') === '关闭')?.click()`)
  await waitFor(`!document.querySelector('[data-testid="side-task-context-details-content"]')`, 'details closed')
}
const assertLayout = async (selector) => {
  const layout = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    const rect = element?.getBoundingClientRect();
    return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, left: rect?.left, right: rect?.right };
  })()`)
  assert.ok(layout.pageWidth <= layout.viewport + 1, JSON.stringify(layout))
  assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1, JSON.stringify(layout))
}
const sendPrompt = async (conversationId, text, messageCount) => {
  await evaluate(`window.astraDesktop.sendMessage(${JSON.stringify(text)})`)
  await waitFor(async () => {
    const snapshot = await evaluate('window.astraDesktop.getSnapshot()')
    const current = snapshot.conversations.find((item) => item.id === conversationId)
    return current?.messages.length >= messageCount && !snapshot.runningConversationIds.includes(conversationId)
  }, `completed prompt ${text}`, 60_000)
}
const writeResult = async (passed, error) => {
  const manifest = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'))
  const result = {
    build: './scripts/check-worktree.sh', passed, version: manifest.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: appRoot, encoding: 'utf8' }).trim(),
    platform: `${os.platform()} ${os.release()} ${os.arch()}`, checks, screenshots,
    ...(error ? { error: String(error) } : {}),
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
}

try {
  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch { return undefined }
  }, 'desktop renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.method === 'Runtime.exceptionThrown') output = `${output}\n[exception] ${JSON.stringify(frame.params.exceptionDetails)}`.slice(-16_000)
    const handlers = pending.get(frame.id)
    if (!handlers) return
    pending.delete(frame.id)
    frame.error ? handlers.reject(new Error(JSON.stringify(frame.error))) : handlers.resolve(frame.result)
  })
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await setViewport(1440, 900)
  await waitFor(`Boolean(document.querySelector('.desktop-shell')) && document.body.textContent.includes('FIRST_PARENT_CONSTRAINT')`, 'parent conversation')
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => Boolean(value.astraVersion && value.auth.signedIn))`, 'signed-in fixture CLI')
  assert.equal(await evaluate(`document.querySelectorAll('[data-testid="side-task-context-card"]').length`), 0)
  pass('ordinary parent conversations do not show the inheritance card')

  const complete = await evaluate(`window.astraDesktop.startSideTask('parent-full')`)
  assert.equal(complete.sideTaskContext.includedMessageCount, 2)
  assert.equal(complete.sideTaskContext.omittedMessageCount, 0)
  await waitFor(`document.querySelector('[data-testid="side-task-context-card"]')?.textContent.includes('已继承父会话上下文')`, 'complete inheritance card')
  assert((await evaluate(`document.querySelector('[data-testid="side-task-context-card"]').textContent`)).includes('未发生截断'))
  await assertLayout('[data-testid="side-task-context-card"]')
  await screenshot('desktop-complete-card.png')
  pass('new empty side task shows a complete inheritance card and range summary')

  await openDetails()
  const completeDetails = await evaluate(`document.querySelector('[data-testid="side-task-context-details-content"]').textContent`)
  for (const text of ['完整上下文来源', '第 1–2 条会话消息', '2 / 2 条有效消息', '完整继承，未发生截断。', '48,000']) {
    assert(completeDetails.includes(text), `Missing complete detail: ${text}\n${completeDetails}`)
  }
  await screenshot('desktop-complete-details.png')
  await closeDetails()
  pass('complete details expose source, exact message range, count, character limit and no truncation')

  await sendPrompt(complete.id, '[side-task-first] Continue with the inherited constraint.', 2)
  assert.equal(await evaluate(`document.querySelectorAll('[data-testid="side-task-context-card"]').length`), 1)
  await sendPrompt(complete.id, '[side-task-second] Continue without reseeding.', 4)
  const turns = (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.stringify(JSON.parse(line)))
  const firstTurn = turns.find((turn) => turn.includes('[side-task-first]'))
  const secondTurn = turns.find((turn) => turn.includes('[side-task-second]'))
  assert(firstTurn?.includes('FIRST_PARENT_CONSTRAINT'), 'First turn did not receive parent history')
  assert(firstTurn?.includes('你正在执行一个从父会话分出的侧边任务'), 'First turn did not receive side-task instructions')
  assert(secondTurn && !secondTurn.includes('FIRST_PARENT_CONSTRAINT'), 'Second turn unexpectedly reseeded parent history')
  const afterTurns = await evaluate('window.astraDesktop.getSnapshot()')
  assert.equal(afterTurns.conversations.find((item) => item.id === 'parent-full').messageCount, 2)
  assert.equal(afterTurns.conversations.find((item) => item.id === complete.id).contextSeeded, true)
  pass('first turn injects the displayed parent history once, later turns do not reseed, and the parent stays unchanged')

  const truncated = await evaluate(`window.astraDesktop.startSideTask('parent-truncated')`)
  assert.equal(truncated.sideTaskContext.includedMessageCount, 2)
  assert.equal(truncated.sideTaskContext.eligibleMessageCount, 3)
  assert.equal(truncated.sideTaskContext.omittedMessageCount, 1)
  assert.equal(truncated.sideTaskContext.firstMessagePartial, true)
  assert.equal(truncated.sideTaskContext.characterCount, 48_000)
  await waitFor(`document.querySelector('[data-testid="side-task-context-card"]')?.textContent.includes('较早历史存在截断')`, 'truncated inheritance card')
  await screenshot('desktop-truncated-card.png')
  await openDetails()
  const truncatedDetails = await evaluate(`document.querySelector('[data-testid="side-task-context-details-content"]').textContent`)
  for (const text of ['截断上下文来源', '第 2–3 条会话消息', '2 / 3 条有效消息', '已省略较早的 1 条有效消息', '最早继承的第 2 条会话消息仅保留末尾内容', '48,000 / 48,000 字符']) {
    assert(truncatedDetails.includes(text), `Missing truncated detail: ${text}\n${truncatedDetails}`)
  }
  await screenshot('desktop-truncated-details.png')
  await closeDetails()
  pass('truncated details expose omitted count, partial first message and exact character usage')

  await setViewport(390, 844, 2)
  await assertLayout('[data-testid="side-task-context-card"]')
  await screenshot('narrow-truncated-card.png')
  await openDetails()
  await assertLayout('[data-testid="side-task-context-details-content"]')
  await screenshot('narrow-truncated-details.png')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await waitFor(`!document.querySelector('[data-testid="side-task-context-details-content"]')`, 'Escape closes details')
  pass('390x844 at DPR 2 keeps the card and details in bounds, and Escape closes the modal')

  await rm(path.join(evidence, 'failure.json'), { force: true })
  await writeResult(true)
} catch (error) {
  checks.push({ name: 'side task context acceptance', passed: false, ...viewport, actual: String(error).slice(0, 1200) })
  if (send) await screenshot('failure.png').catch(() => {})
  const debug = evaluate ? await evaluate(`({
    body: document.body.textContent,
    card: document.querySelector('[data-testid="side-task-context-card"]')?.textContent || null,
    details: document.querySelector('[data-testid="side-task-context-details-content"]')?.textContent || null,
  })`).catch((debugError) => String(debugError)) : null
  await writeFile(path.join(evidence, 'failure.json'), JSON.stringify({ error: String(error), output, debug }, null, 2))
  await writeResult(false, error)
  throw error
} finally {
  socket?.close()
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  if (!process.env.QA_KEEP) await rm(root, { recursive: true, force: true })
  else console.log(`Preserved acceptance data: ${root}`)
}
