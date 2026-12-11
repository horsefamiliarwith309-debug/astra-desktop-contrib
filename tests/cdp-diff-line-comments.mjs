import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp('/tmp/astra-diff-line-comments-'))
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'diff-line-comments')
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
    subagent: { name: '代码审阅 Reviewer with a deliberately long name', description: '已完成结果可在右侧详情中回查', status: 'completed', stepId: 'step-b' },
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

const changesRoot = path.join(userData, 'change-sets')
await mkdir(changesRoot, { recursive: true })
const patchPath = path.join(changesRoot, 'fixture.patch')
await writeFile(patchPath, 'diff --git a/alpha.txt b/alpha.txt\n--- a/alpha.txt\n+++ b/alpha.txt\n@@ -4 +4,2 @@\n-old value\n+new value\n+more context\n')
parent.messages.at(-1).changes = { id: 'sample-change', messageId: 'main-answer', workspaceId: 'workspace', createdAt: now,
  files: [{ status: 'modified', path: 'alpha.txt', additions: 2, deletions: 1 }], fileCount: 1, additions: 2, deletions: 1, patchPath }
await writeFile(parent.sourcePath, JSON.stringify({ ...parent, version: 1 }))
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
const capture = async (filename, width, height) => {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 650))
  assert(await evaluate("document.documentElement.scrollWidth <= innerWidth"))
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, filename), Buffer.from(image.data, 'base64'))
}
try {
  await launch()
  await evaluate('document.querySelector(".change-summary-actions button").click()')
  await waitFor(() => evaluate('Boolean(document.querySelector(".diff-comment-toggle"))'), 'diff preview')
  await evaluate('document.querySelector(".diff-comment-toggle").click()')
  await evaluate(`(() => {
    const lines = document.querySelectorAll('.diff-comment-lines button')
    lines[0].click()
    lines[2].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
  })()`)
  await waitFor(() => evaluate('Boolean(document.querySelector(".diff-comment-label textarea"))'), 'selected Diff range')
  await evaluate('document.querySelector(".diff-comment-label textarea").focus()')
  await send('Input.insertText', { text: '请保留兼容性' })
  await capture('diff-comments-1440.png', 1440, 900)
  await capture('diff-comments-390.png', 390, 844)
  await evaluate('document.querySelector(".diff-comment-actions button:last-child").click()')
  await waitFor(() => evaluate('document.querySelector(".composer textarea").value.includes("请保留兼容性")'), 'comment draft')
  const draft = await evaluate('document.querySelector(".composer textarea").value')
  assert.match(draft, /alpha\.txt/)
  assert.match(draft, /旧行 4 · 新行 4–5/)
  assert.match(draft, /-old value\n\+new value\n\+more context/)
  assert.match(draft, /\[Diff ref: main-answer\]/)
  await evaluate('document.querySelector(".composer-send").click()')
  await waitFor(() => evaluate('Boolean([...document.querySelectorAll(".user-message button")].find(button => button.textContent.includes("回到原始 Diff")))'), 'comment sent from draft')
  await evaluate('[...document.querySelectorAll(".user-message button")].find(button => button.textContent.includes("回到原始 Diff")).click()')
  await waitFor(() => evaluate('Boolean(document.querySelector(".diff-comment-toggle"))'), 'original saved Diff reopened')

  console.log('PASS:', evidence)
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
