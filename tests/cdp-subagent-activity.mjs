import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-subagent-activity-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'subagent-activity')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))

const now = new Date().toISOString()
const message = (id, role, text, extra = {}) => ({ id, role, text, status: 'completed', createdAt: now, tools: [], ...extra })
const conversation = (id, title, messages, extra = {}) => ({
  id, workspaceId: 'workspace', runtimeId: `runtime-${id}`, title, model: 'test-model', createdAt: now, updatedAt: now,
  source: 'astra', moiOwner: owner, sourcePath: path.join(snapshots, `${id}.json`), messages, ...extra,
})
const parent = conversation('main', '主会话 · 子智能体验收', [
  message('main-user', 'user', '请并行处理三个子任务'),
  message('main-answer', 'assistant', '主会话消息保持可见'),
])
const other = conversation('other', '另一个主会话', [message('other-answer', 'assistant', '这里只显示自己的子智能体')])
const empty = conversation('empty', '无子智能体会话', [message('empty-answer', 'assistant', '这里不应出现子智能体头像栏')])
const agents = [
  conversation('agent-a', '资料研究 Research', [
    message('agent-a-user', 'user', 'RESEARCH_TASK'),
    message('agent-a-answer', 'assistant', '', {
      status: 'streaming',
      steps: [{ id: 'agent-a-step', kind: 'search', status: 'running', title: 'SEARCH_PROGRESS', detail: '正在读取合成资料', startedAt: now }],
    }),
  ], {
    parentId: parent.id,
    createdAt: '2026-12-10T01:00:00.000Z',
    subagent: { name: '资料研究 Research', description: '持续展示运行中的工作进展', status: 'running', stepId: 'step-a' },
  }),
  conversation('agent-i', '代码审阅 Reviewer', [
    message('agent-i-user', 'user', 'REVIEW_TASK'),
    message('agent-i-answer', 'assistant', 'REVIEW_RESULT'),
  ], {
    parentId: parent.id,
    createdAt: '2026-12-10T02:00:00.000Z',
    subagent: { name: '代码审阅 Reviewer with a deliberately long name', description: '已完成结果可在右侧详情中回查', status: 'completed', stepId: 'step-b', handoffs: [
      { id: 'one', from: '接口', to: '界面', received: true, summary: '字段 id 已确认' },
      { id: 'two', from: '接口', to: '测试', received: false, summary: '用例等候接收' },
    ] },
  }),
  conversation('agent-c', '测试执行 Failed runner', [
    message('agent-c-user', 'user', 'FAILURE_TASK'),
    message('agent-c-answer', 'assistant', 'FAILURE_RESULT'),
  ], {
    parentId: parent.id,
    createdAt: '2026-12-10T03:00:00.000Z',
    subagent: { name: '测试执行 Failed runner', description: '失败状态与错误原因必须可见', status: 'failed', stepId: 'step-c', error: 'SYNTHETIC_FAILURE' },
  }),
  conversation('agent-other', '其他主会话的子智能体', [message('agent-other-user', 'user', 'OTHER_PARENT_ONLY')], {
    parentId: other.id,
    createdAt: '2026-12-10T04:00:00.000Z',
    subagent: { name: '其他主会话的子智能体', description: '不得混入当前主会话', status: 'completed', stepId: 'step-other' },
  }),
]
for (const chat of [parent, other, empty, ...agents]) await writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1 }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Subagent QA', path: workspace }], conversations: [parent, other, empty], subagents: agents,
  collaborationTasks: [], works: [], scheduledTasks: [], scheduledRuns: [], fileAccessGuideCompleted: true,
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
const agentButton = (id) => `document.getElementById(${JSON.stringify(`subagent-rail-button-${id}`)})`
const detailText = () => evaluate('document.querySelector(".subagent-detail-panel")?.textContent || ""')
const clickAgent = async (id) => {
  await evaluate(`${agentButton(id)}.click()`)
  await waitFor(() => evaluate('Boolean(document.querySelector(".subagent-detail-panel"))'), `details ${id}`)
}
const screenshot = async (name, width, height) => {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `${name} horizontal overflow`)
  const bounds = await evaluate(`(() => {
    const panel = document.querySelector('.subagent-detail-panel').getBoundingClientRect();
    const rail = document.querySelector('.subagent-activity-rail').getBoundingClientRect();
    return { panelLeft: panel.left, panelRight: panel.right, railLeft: rail.left, railRight: rail.right, width: innerWidth };
  })()`)
  assert(bounds.panelLeft >= 0 && bounds.panelRight <= bounds.width && bounds.railLeft >= 0 && bounds.railRight <= bounds.width, `${name} clipped panel ${JSON.stringify(bounds)}`)
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, `${name}.png`), Buffer.from(image.data, 'base64'))
}
const results = {}
try {
  await launch()
  await waitFor(() => evaluate('document.querySelectorAll(".subagent-activity-rail .subagent-rail-button").length === 3'), 'three direct subagent avatars')
  const tones = await evaluate('[...document.querySelectorAll(".subagent-activity-rail .subagent-rail-button")].map(button => [...button.classList].find(name => name.startsWith("subagent-tone-")))')
  assert.equal(new Set(tones).size, 3, `avatar colors must be distinct: ${tones.join(',')}`)
  assert(await evaluate('!document.body.textContent.includes("OTHER_PARENT_ONLY")'))
  assert(await evaluate('!document.querySelector(".subagent-detail-panel")'))
  results.directChildrenOnlyAndDistinctColors = true

  const draft = 'Draft remains while inspecting subagents'
  await evaluate('document.querySelector(".composer textarea").focus()')
  await send('Input.insertText', { text: draft })
  await clickAgent('agent-a')
  assert((await detailText()).includes('RESEARCH_TASK'))
  assert((await detailText()).includes('SEARCH_PROGRESS'))
  assert(!(await detailText()).includes('REVIEW_RESULT'))
  assert.equal(await evaluate('document.querySelector(".composer textarea").value'), draft)
  assert.equal(await evaluate('document.querySelector(".header-title h1").textContent'), parent.title)
  results.runningProgressAndDraftPreserved = true

  await clickAgent('agent-i')
  assert((await detailText()).includes('REVIEW_RESULT'))
  assert(!(await detailText()).includes('SEARCH_PROGRESS'))
  assert.equal(await evaluate('document.querySelectorAll(".subagent-rail-button.is-active").length'), 1)
  await clickAgent('agent-c')
  assert((await detailText()).includes('FAILURE_RESULT'))
  assert((await detailText()).includes('SYNTHETIC_FAILURE'))
  assert.equal(await evaluate('document.querySelector(".composer textarea").value'), draft)
  results.completedFailedAndIdentitySwitching = true

  await evaluate(`${agentButton('agent-c')}.click()`)
  await waitFor(() => evaluate('!document.querySelector(".subagent-detail-panel")'), 'same avatar collapses details')
  await evaluate(`${agentButton('agent-i')}.focus()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await waitFor(() => evaluate('Boolean(document.querySelector(".subagent-detail-panel"))'), 'Enter opens details')
  await waitFor(() => evaluate('document.activeElement === document.querySelector(".subagent-detail-header button")'), 'keyboard focus enters details')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await waitFor(() => evaluate('!document.querySelector(".subagent-detail-panel")'), 'Escape closes details')
  await waitFor(() => evaluate('document.activeElement.id === "subagent-rail-button-agent-i"'), 'focus returns to avatar')
  assert.equal(await evaluate('document.querySelector(".composer textarea").value'), draft)
  results.collapseKeyboardAndFocusReturn = true

  await evaluate(`${agentButton('agent-a')}.focus()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', unmodifiedText: ' ', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 49 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 49 })
  await waitFor(() => evaluate('Boolean(document.querySelector(".subagent-detail-panel"))'), 'Space opens details')
  await evaluate(`${agentButton('agent-a')}.click()`)
  await waitFor(() => evaluate('!document.querySelector(".subagent-detail-panel")'), 'Space selection collapses')
  await clickAgent('agent-i')
  await evaluate('document.querySelector(".subagent-handoff-details summary").click()')
  const handoffs = await evaluate('document.querySelector(".subagent-handoff-details").textContent')
  assert(handoffs.includes('接口 → 界面') && handoffs.includes('接收端已收到') && handoffs.includes('字段 id 已确认'))
  assert(handoffs.includes('接口 → 测试') && handoffs.includes('已入队，未确认接收'))
  await screenshot('subagent-activity-1440', 1440, 900)
  await screenshot('subagent-activity-390', 390, 844)
  results.keyboardSpaceAndResponsiveScreenshots = true

  const compare = 'document.querySelector(".subagent-compare-actions button")'
  await evaluate(`${compare}.focus(); ${compare}.click()`)
  await waitFor(() => evaluate('document.querySelectorAll(".subagent-compare-column").length === 2'), 'two comparison columns')
  const compareColumns = () => evaluate('[...document.querySelectorAll(".subagent-compare-column")].map(column => column.textContent)')
  let columns = await compareColumns()
  assert(columns[0].includes('REVIEW_RESULT') && columns[0].includes('已完成'))
  assert(columns[1].includes('SEARCH_PROGRESS') && columns[1].includes('失败'))
  assert(!columns.some((column) => column.includes('OTHER_PARENT_ONLY')))

  const captureComparison = async (width, height, filename, sideBySide) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 300))
    const boxes = await evaluate(`[...document.querySelectorAll('.subagent-compare-column')].map(column => {
      const rect = column.getBoundingClientRect()
      return { x: rect.x, y: rect.y, right: rect.right }
    })`)
    assert(boxes.every((box) => box.x >= 0 && box.right <= width))
    assert.equal(boxes[0].y === boxes[1].y, sideBySide)
    const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, filename), Buffer.from(image.data, 'base64'))
  }
  await captureComparison(1440, 900, 'subagent-compare-1440.png', true)
  await captureComparison(390, 844, 'subagent-compare-390.png', false)
  await evaluate('document.querySelector(".subagent-compare-picker [role=combobox]").focus()')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
  await waitFor(() => evaluate('document.querySelector(".subagent-compare-picker [role=combobox]").getAttribute("aria-expanded") === "true"'), 'keyboard opens comparison picker')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 })
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await waitFor(async () => (await compareColumns())[1]?.includes('SYNTHETIC_FAILURE'), 'failed comparison selected via keyboard')
  columns = await compareColumns()
  assert(columns[0].includes('REVIEW_RESULT') && columns[1].includes('FAILURE_RESULT'))
  await evaluate('document.querySelector(".subagent-compare-close").click()')
  await waitFor(() => evaluate('!document.querySelector(".subagent-compare-column")?.getClientRects().length'), 'comparison closes')
  assert.equal(await evaluate('document.querySelector(".composer textarea").value'), draft)
  assert((await detailText()).includes('REVIEW_RESULT'))
  results.comparisonResponsiveKeyboardAndDraft = true

  await evaluate('document.querySelector(".subagent-result-actions button").click()')
  await waitFor(() => evaluate('document.querySelector(".composer textarea").value.includes("REVIEW_RESULT")'), 'result added to main draft')
  const quotedDraft = await evaluate('document.querySelector(".composer textarea").value')
  assert(quotedDraft.startsWith(draft) && quotedDraft.includes('代码审阅 Reviewer'))
  assert(!quotedDraft.includes('FAILURE_RESULT'))
  results.quotePreservesExistingDraft = true

  await call('selectConversation', other.id)
  await waitFor(() => evaluate('document.querySelector(".header-title h1")?.textContent === "另一个主会话"'), 'other conversation')
  assert(await evaluate('document.querySelectorAll(".subagent-activity-rail .subagent-rail-button").length === 1'))
  assert(await evaluate('Boolean(document.querySelector("#subagent-rail-button-agent-other"))'))
  assert(await evaluate('!document.querySelector(".subagent-detail-panel")'))
  results.crossConversationSwitching = true

  await call('selectConversation', empty.id)
  await waitFor(() => evaluate('document.querySelector(".header-title h1")?.textContent === "无子智能体会话"'), 'empty conversation')
  assert(await evaluate('!document.querySelector(".subagent-activity-rail")'))
  assert(await evaluate('!document.querySelector(".subagent-detail-panel")'))
  const finalSnapshot = await call('getSnapshot')
  assert.equal(finalSnapshot.conversations.length, 3)
  assert.equal(finalSnapshot.subagents.length, 4)
  results.emptyStateAndNoConversationCreation = true

  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({
    results,
    environment: 'Isolated synthetic Electron; no real account, credentials, or private conversations',
    screenshots: ['subagent-activity-1440.png', 'subagent-activity-390.png', 'subagent-compare-1440.png', 'subagent-compare-390.png'],
  }, null, 2))
  console.log(JSON.stringify({ ok: true, results, evidence }, null, 2))
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
