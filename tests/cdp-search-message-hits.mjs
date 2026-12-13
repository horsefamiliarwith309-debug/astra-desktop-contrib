import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-search-message-hits-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'search-message-hits')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))


const now = new Date().toISOString()
const otherDir = path.join(root, 'other')
await mkdir(otherDir)
const assistants = (id, contents) => contents.map((text, i) => ({ id: id + '-' + i, role: 'assistant', text, status: 'completed', createdAt: now, tools: [] }))
const conversations = [
  ['long', 'workspace', 'Long conversation', assistants('long', ['uniqueword earliest marker', '```js\nconst total = 1\nconsole.log(total)\n```', ...Array(164).fill('unrelated history'), 'uniqueword second marker'])],
  ['in-other', 'other', 'Other workspace', assistants('other', ['uniqueword other marker'])],
  ['third', 'workspace', 'uniqueword title only', assistants('third', ['plain content'])],
].map(([id, workspaceId, title, messages]) => ({
  id, workspaceId, runtimeId: id, title, messages, model: 'test-model', createdAt: now, updatedAt: now, source: 'astra',
  moiOwner: owner, sourcePath: path.join(snapshots, id + '.json'),
}))
await Promise.all(conversations.map((chat) => writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1 }))))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Search QA', path: workspace }, { id: 'other', name: 'Other QA', path: otherDir }],
  conversations, fileAccessGuideCompleted: true,
  settings: { activeWorkspaceId: 'workspace', activeConversationId: 'long', model: 'test-model', permissionMode: 'prompt' },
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
  const info = await waitFor(async () => {
    const results = await call('searchConversations', 'uniqueword', true)
    return results.length === 3 ? results : null
  }, 'three indexed conversations')
  assert.equal(info.find((item) => item.conversationId === 'long').hits.length, 2)
  assert.equal(info.find((item) => item.conversationId === 'third').hits, undefined)
  assert(!await evaluate('Boolean(document.getElementById("message-long-0"))'))
  await evaluate(`[...document.querySelectorAll("input")].find(input => input.placeholder.includes("搜索所有工作区")).focus()`)
  await send('Input.insertText', { text: 'uniqueword' })
  await waitFor(() => evaluate('document.querySelectorAll(".conversation-search-hits button").length === 3'), 'sidebar hits')
  await capture('desktop.png', 1440, 900)
  await evaluate(`[...document.querySelectorAll(".conversation-search-hits button")].find(button => button.textContent.includes("earliest marker")).click()`)
  await waitFor(() => evaluate('document.getElementById("message-long-0")?.classList.contains("notification-focus")'), 'history page and precise highlight')
  assert(await evaluate('Boolean(document.querySelector(".jump-to-latest"))'))

  const selectReply = async (startSelector, endSelector = startSelector) => {
    await evaluate("(() => { const start = document.querySelector(" + JSON.stringify(startSelector)
      + "); const end = document.querySelector(" + JSON.stringify(endSelector)
      + "); start.scrollIntoView({ block: 'center' }); const range = document.createRange(); "
      + "range.selectNodeContents(start); range.setEndAfter(end.lastChild); const selection = window.getSelection(); "
      + "selection.removeAllRanges(); selection.addRange(range); "
      + "start.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); })()")
  }
  const quoteButton = '.reply-quote-action button'
  const draft = 'document.querySelector(".composer-input")'
  await evaluate(draft + '.focus()')
  await send('Input.insertText', { text: '已有草稿' })
  await selectReply('#message-long-0 .markdown-body p', '#message-long-1 .markdown-body pre')
  assert(!await evaluate('Boolean(document.querySelector(' + JSON.stringify(quoteButton) + '))'))
  await selectReply('#message-long-1 .markdown-body pre code')
  await waitFor(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(quoteButton) + '))'), 'quote selected code')
  await capture('quote-action.png', 1440, 900)
  const clickPoint = await evaluate('(() => { const rect = document.querySelector(' + JSON.stringify(quoteButton)
    + ').getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; })()')
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...clickPoint, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...clickPoint, button: 'left', clickCount: 1 })
  await waitFor(() => evaluate(draft + '.value.includes("> const total = 1\\n> console.log(total)")'), 'multiline quote preserved')
  assert(await evaluate(draft + '.value.startsWith("已有草稿")'))
  await waitFor(() => evaluate('document.activeElement === ' + draft), 'composer focused')
  await capture('quote-draft-narrow.png', 390, 844)
  await evaluate('document.querySelector(".jump-to-latest").click()')
  await waitFor(() => evaluate('!document.getElementById("message-long-1")'), 'source no longer mounted')
  await evaluate('[...document.querySelectorAll(".composer button")].find((button) => button.textContent === "回到引用原文").click()')
  await waitFor(() => evaluate('document.getElementById("message-long-1")?.classList.contains("notification-focus")'), 'quote source paged back')
  const restoredQuote = await waitFor(async () => {
    const snapshot = await call('getSnapshot')
    const drafts = await call('loadComposerDrafts', snapshot.authRevision)
    return drafts.find((item) => item.draft.text.includes('Astra quote: long-1'))
  }, 'quote persisted with the draft')
  assert(restoredQuote.draft.text.includes('> console.log(total)'))

  await evaluate(`document.querySelector('button[aria-label="打开命令面板"]').click()`)
  await waitFor(() => evaluate('Boolean(document.querySelector(".command-palette input"))'), 'palette')
  await evaluate('document.querySelector(".command-palette input").focus()')
  await send('Input.insertText', { text: 'uniqueword' })
  await waitFor(() => evaluate('document.querySelector(".command-palette-list")?.textContent.includes("other marker")'), 'palette hits')
  await capture('narrow.png', 390, 844)
  await evaluate(`[...document.querySelectorAll(".command-palette-list [role=option]")].find(option => option.textContent.includes("other marker")).click()`)
  await waitFor(() => evaluate('document.getElementById("message-other-0")?.classList.contains("notification-focus")'), 'cross-workspace navigation')

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await call('selectConversation', 'long')
  const anchor = 'document.getElementById("message-long-5")'
  const readingOffset = anchor + '?.getBoundingClientRect().top - document.querySelector(".chat-scroll").getBoundingClientRect().top'
  await waitFor(() => evaluate('Boolean(' + anchor + ')'), 'saved historical page restored')
  await evaluate('(() => { const scroll = document.querySelector(".chat-scroll"); const target = ' + anchor + '; '
    + 'scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top + 15; })()')
  await waitFor(() => evaluate('Math.abs((' + readingOffset + ') + 15) < 3'), 'scroll to the middle of a saved reply')
  await new Promise((resolve) => setTimeout(resolve, 250))
  await call('selectConversation', 'in-other')
  await waitFor(() => evaluate('!document.getElementById("message-long-5")'), 'other conversation visible')
  const result = await call('sendMessage', '新的背景回复', [], { workspaceId: 'workspace', conversationId: 'long' }, 'queue')
  assert.equal(result.ok, true, JSON.stringify(result))
  await waitFor(async () => {
    const snapshot = await call('getSnapshot')
    return !snapshot.runningConversationIds.includes('long') && snapshot.conversations.find((item) => item.id === 'long').messageCount >= 169
  }, 'two new messages while away')
  await call('selectConversation', 'long')
  await waitFor(() => evaluate('Math.abs((' + readingOffset + ') + 15) < 3'), 'restored relative offset')
  await waitFor(() => evaluate('document.querySelector(".jump-to-latest")?.textContent.includes("2 条新消息")'), 'new messages count')
  await capture('reading-position-1440.png', 1440, 900)
  await capture('reading-position-390.png', 390, 844)
  await evaluate('document.querySelector(".jump-to-latest").click()')
  await waitFor(() => evaluate('!document.querySelector(".jump-to-latest") && document.querySelector(".chat-scroll")?.textContent.includes("新的背景回复")'), 'explicit jump to latest')


  await mkdir(path.join(workspace, '文档'))
  await mkdir(path.join(workspace, '其他'))
  await writeFile(path.join(workspace, '文档', '验收.md'), '# 项目验收')
  await writeFile(path.join(workspace, '其他', '验收.md'), '# 另一份记录')
  await writeFile(path.join(otherDir, '不可见.md'), '# 跨项目')
  await symlink(path.join(otherDir, '不可见.md'), path.join(workspace, '链接.md'))
  const quickInput = 'document.querySelector(".project-quick-open input")'
  const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode, modifiers })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers })
  }
  await key('p', 'KeyP', 80, 4)
  await waitFor(() => evaluate('Boolean(' + quickInput + ')'), 'Command-P opens project file finder')
  await evaluate(quickInput + '.focus()')
  await send('Input.insertText', { text: '验收' })
  await waitFor(() => evaluate('document.querySelectorAll(".project-quick-results button").length === 2'), 'same filenames distinguished by path')
  await capture('quick-open-1440.png', 1440, 900)
  await capture('quick-open-390.png', 390, 844)
  await key('ArrowDown', 'ArrowDown', 40)
  await key('Enter', 'Enter', 13)
  await waitFor(() => evaluate('document.querySelector(".document-panel")?.textContent.includes("验收.md")'), 'preview opened')
  assert(!(await call('searchProjectFiles', (await call('getSnapshot')).authRevision, { workspaceId: 'workspace', conversationId: 'long' }, '链接')).length)
  await key('p', 'KeyP', 80, 4)
  await waitFor(() => evaluate('Boolean(' + quickInput + ')'), 'quick open again')
  await evaluate(quickInput + '.focus()')
  await send('Input.insertText', { text: '不可见' })
  await waitFor(() => evaluate('document.querySelector(".project-quick-open")?.textContent.includes("没有匹配的项目文件")'), 'search stays in current project')
  await key('Escape', 'Escape', 27)

  console.log('PASS:', evidence)
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
