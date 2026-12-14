import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-next-message-qa-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const evidence = path.join(appRoot, 'test-evidence', 'next-message-suggestions')
const realCli = process.env.ASTRA_SUGGESTION_REAL_CLI
const model = realCli ? 'kimi-k3.1-pro' : 'test-model'
const moiState = path.join(root, 'auth.json')
const suggestionLog = path.join(root, 'suggestions.jsonl')
const suggestionGate = path.join(root, 'hold-suggestion')
const deployment = 'https://synthetic.example.test'
await Promise.all([mkdir(workspace), mkdir(userData), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({
  version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a',
  generation: 'next-message-test-generation', astra_url: deployment,
}))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: '报告草稿', path: workspace }],
  conversations: [], fileAccessGuideCompleted: true,
  settings: { activeWorkspaceId: 'workspace', activeConversationId: null, model, permissionMode: 'deny' },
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
    env: {
      ...process.env,
      ASTRA_DESKTOP_BIN: realCli || path.join(appRoot, 'tests/fixtures/fake-notifications-astra.mjs'),
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra'), CODEX_HOME: path.join(root, 'codex'),
      ...(realCli ? {} : {
        MOI_AUTH_DIR: path.join(root, 'moi'), ASTRA_FAKE_MOI_STATE: moiState,
        ASTRA_FAKE_MOI_DEPLOYMENT: deployment, ASTRA_QA_SUGGESTION_LOG: suggestionLog,
        ASTRA_QA_SUGGESTION_GATE: suggestionGate,
      }),
    },
  })
  child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-5000) })
  const target = await waitFor(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) }).then((response) => response.json())).find((item) => item.title === 'Astra Desktop') }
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
    clearTimeout(request.timeout)
    result.error ? request.reject(new Error(JSON.stringify(result.error))) : request.resolve(result.result)
  })
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id
    const timeout = setTimeout(() => {
      pending.delete(requestId)
      reject(new Error(`CDP request timed out: ${method}`))
    }, 30_000)
    pending.set(requestId, { resolve, reject, timeout })
    socket.send(JSON.stringify({ id: requestId, method, params }))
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
  const clip = realCli ? await evaluate(`(() => {
    const { x, y, width, height } = document.querySelector('.composer-area').getBoundingClientRect()
    return { x, y, width, height, scale: 1 }
  })()`) : undefined
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip })
  await writeFile(path.join(evidence, name), Buffer.from(capture.data, 'base64'))
}
const input = 'document.querySelector(".composer-input")'
const focus = () => evaluate(input + '.focus()')
const editor = () => evaluate(input + '?.value')
const preview = () => evaluate('document.querySelector(".composer-next-message-suggestion span")?.textContent')
const count = async () => {
  const log = await readFile(suggestionLog, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  return log.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
}
const key = async (name, windowsVirtualKeyCode, modifiers = 0) => {
  const params = { key: name, code: name, windowsVirtualKeyCode, modifiers }
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params })
}
async function runMessage(chat, text, status = 'completed') {
  assert.equal((await call('sendMessage', text, [], { workspaceId: 'workspace', conversationId: chat.id }, 'queue')).ok, true)
  await waitFor(async () => {
    const snapshot = await call('getSnapshot')
    const conversation = snapshot.conversations.find((entry) => entry.id === chat.id)
    return !snapshot.runningConversationIds.includes(chat.id)
      && conversation?.messages.at(-1)?.status === status
      && conversation.messages.filter((entry) => entry.role === 'user').at(-1)?.text === text
  }, text, realCli ? 90_000 : 10_000)
}
const readDraft = async (conversationId) => {
  const snapshot = await call('getSnapshot')
  const drafts = await call('loadComposerDrafts', snapshot.authRevision)
  return drafts.find((item) => item.key === JSON.stringify(['workspace', conversationId]))?.draft.text
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 700))
try {
  await launch()
  const first = await call('newConversation')
  const prompt = realCli
    ? '我在整理一份项目交付报告。请确认你已经把交付结论和待办分开整理，下一步我会让你写一条发工作群的消息。只用中文简短回复，不调用工具。'
    : '先把项目报告的交付结论和后续待办分开整理。'
  await runMessage(first, prompt)
  const suggestion = await waitFor(preview, 'first suggestion', 30_000)
  assert.match(suggestion, /\p{Script=Han}/u)
  assert.equal(await editor(), '')
  assert.equal(await readDraft(first.id), undefined)
  assert.equal(await evaluate('document.querySelector(".composer-send").disabled'), true)
  await focus()
  const screenshotPrefix = realCli ? 'real-' : 'fixture-'
  await capture(screenshotPrefix + 'desktop.png', 1440, 900)
  await capture(screenshotPrefix + 'narrow.png', 390, 844)
  await key('Tab', 9, 8) // Shift+Tab
  assert.equal(await evaluate('document.activeElement === ' + input), false)
  assert.equal(await preview(), suggestion)
  await focus()
  await key('Tab', 9)
  await waitFor(async () => (await editor()) === suggestion, 'Tab inserts editable draft')
  assert.equal(await evaluate('document.activeElement === ' + input), true)
  await waitFor(async () => (await readDraft(first.id)) === suggestion, 'accepted suggestion is persisted')
  assert.equal(await preview(), undefined)
  assert.equal((await call('getSnapshot')).conversations.find((entry) => entry.id === first.id).messages.length, 2)
  await capture(screenshotPrefix + 'inserted.png', 1440, 900)

  if (!realCli) {
    const records = await count()
    assert.equal(records.length, 1)
    assert(records[0].args.includes('--permission-mode') && records[0].args.includes('deny'))
    assert(records[0].args.includes('--allowed-tools=__astra_internal_no_tools__'))
    assert(records[0].args.includes('--disallowed-tools=__astra_internal_no_tools__'))
    assert(records[0].args.includes('--no-journal-content'))
    assert.equal(JSON.parse(records[0].prompt.split('\n').at(-1)).length, 2)
    await focus()
    await send('Input.insertText', { text: ' 请用三行。' })
    const edited = await editor()
    assert(edited.includes('请用三行。'))
    await key('Enter', 13)
    await waitFor(preview, 'suggestion after ordinary Enter')
    await key('Escape', 27)
    assert.equal(await preview(), undefined)
    assert.equal(await editor(), '')
    await focus()
    await key('ArrowUp', 38)
    assert.equal(await editor(), edited)
    await evaluate(input + '.select()')
    await key('Backspace', 8)
    await key('Tab', 9)
    assert.equal(await evaluate('document.activeElement === ' + input), false)

    await runMessage(first, '继续核对这份报告。')
    await waitFor(preview, 'suggestion before IME')
    await focus()
    await send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
    await waitFor(async () => !(await preview()), 'composition dismisses preview')
    await send('Input.insertText', { text: '中文' })
    await waitFor(async () => (await editor()) === '中文', '中文 IME commits normally')
    const beforeBlocked = (await count()).length
    await runMessage(first, '有草稿时继续核对。')
    await settle()
    assert.equal((await count()).length, beforeBlocked)
    assert.equal(await preview(), undefined)
    assert.equal(await editor(), '中文')

    const second = await call('newConversation')
    await writeFile(suggestionGate, '')
    await runMessage(second, '统一报告标题。')
    await waitFor(async () => (await count()).length === beforeBlocked + 1, 'pending suggestion')
    await call('selectConversation', first.id)
    await waitFor(async () => (await editor()) === '中文', 'switch restores old draft')
    await unlink(suggestionGate)
    await settle()
    assert.equal(await preview(), undefined)
    await call('selectConversation', second.id)
    await waitFor(async () => (await editor()) === '', 'switch back to second')
    assert.equal(await preview(), undefined)
    assert.equal(await readDraft(second.id), undefined)
    assert.equal((await count()).length, beforeBlocked + 1)

    await runMessage(second, '没有合适的建议')
    await waitFor(async () => (await count()).length === beforeBlocked + 2, 'empty prediction request')
    await settle()
    assert.equal(await preview(), undefined)
    await runMessage(second, '特意验证失败', 'failed')
    await settle()
    assert.equal((await count()).length, beforeBlocked + 2)
    await runMessage(second, '模拟模型暂不可用')
    await waitFor(async () => (await count()).length === beforeBlocked + 3, 'unavailable model request')
    await settle()
    assert.equal(await preview(), undefined)
    await focus()
    await key('Tab', 9)
    assert.equal(await evaluate('document.activeElement === ' + input), false)

    const snapshot = await call('getSnapshot')
    const draftKey = JSON.stringify(['workspace', second.id])
    const contents = 'test attachment'
    await call('saveComposerDraft', snapshot.authRevision, draftKey, {
      text: '',
      files: [{ name: 'report.txt', mimeType: 'text/plain', size: contents.length,
        dataUrl: 'data:text/plain;base64,' + Buffer.from(contents).toString('base64') }],
      references: [{ conversationId: first.id, title: 'Previous report', workspaceName: '报告草稿' }],
    })
    await stop()
    await launch()
    await waitFor(() => evaluate('document.querySelector(".attachment-preview")?.textContent.includes("report.txt")'), 'attachment draft restored')
    await waitFor(() => evaluate('document.querySelector(".composer-reference-tags")?.textContent.includes("Previous report")'), 'reference draft restored')
    await runMessage(second, '讨论报告附件。')
    await settle()
    assert.equal((await count()).length, beforeBlocked + 3)
    assert.equal(await preview(), undefined)

    await evaluate('document.querySelector(\'button[aria-label="设置"]\').click()')
    const toggle = 'document.querySelector(\'[role="switch"][aria-label="下一条消息建议"]\')'
    await waitFor(() => evaluate('Boolean(' + toggle + ')'), 'suggestion toggle')
    await evaluate(toggle + '.click()')
    await waitFor(async () => (await call('getSnapshot')).settings.nextMessageSuggestions === false, 'suggestions disabled')
    await call('saveComposerDraft', snapshot.authRevision, draftKey, { text: '', files: [], references: [] })
    await stop()
    await launch()
    await waitFor(() => evaluate(`Boolean(${input} && !${input}.disabled)`), 'composer ready after restart')
    assert.equal((await call('getSnapshot')).settings.nextMessageSuggestions, false)
    await key('Escape', 27)
    await runMessage(second, '确认报告可以提交。')
    await settle()
    assert.equal((await count()).length, beforeBlocked + 3)
    assert.equal(await preview(), undefined)

    assert.equal(await evaluate('document.querySelector(".composer-send").getAttribute("aria-keyshortcuts")'), 'Enter')
    await evaluate('document.querySelector(\'button[aria-label="设置"]\').click()')
    const shortcut = 'document.querySelector(\'[role="combobox"][aria-label="发送快捷键"]\')'
    await waitFor(() => evaluate('Boolean(' + shortcut + ')'), 'send shortcut settings')
    await evaluate(shortcut + '.focus()')
    await key('ArrowDown', 40)
    await waitFor(() => evaluate('[...document.querySelectorAll(".ant-select-item-option")].some((item) => item.textContent.includes("⌘Enter"))'), 'both send shortcuts')
    await evaluate('[...document.querySelectorAll(".ant-select-item-option")].find((item) => item.textContent.includes("⌘Enter")).click()')
    await waitFor(async () => (await call('getSnapshot')).settings.sendShortcut === 'command-enter', 'shortcut selected')
    await capture('shortcut-setting.png', 1440, 900)
    await stop()
    await launch()
    await waitFor(() => evaluate('document.querySelector(".composer-send")?.getAttribute("aria-keyshortcuts") === "Meta+Enter"'), 'restart restored shortcut')
    await focus()
    await send('Input.insertText', { text: '第一行' })
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r', unmodifiedText: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await send('Input.insertText', { text: '第二行' })
    assert.equal(await editor(), '第一行\n第二行')
    await send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
    await evaluate(input + '.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, isComposing: true, bubbles: true, cancelable: true }))')
    await send('Input.insertText', { text: '中文' })
    assert.equal(await editor(), '第一行\n第二行中文')
    await capture('shortcut-draft-390.png', 390, 844)
    await key('Enter', 13, 4)
    await waitFor(async () => {
      const snapshot = await call('getSnapshot')
      const chat = snapshot.conversations.find((item) => item.id === second.id)
      return chat?.messages.filter((item) => item.role === 'user' && item.text === '第一行\n第二行中文').length === 1
    }, 'Command+Enter sends the multiline draft once')
    await waitFor(async () => !(await call('getSnapshot')).runningConversationIds.includes(second.id), 'shortcut turn completed')
    await focus()
    await key('ArrowUp', 38)
    await waitFor(async () => (await editor()) === '第一行\n第二行中文', 'ArrowUp restores multiline input in shortcut mode')
    await key('ArrowUp', 38)
    assert.equal(await editor(), '第一行\n第二行中文')
    await capture('history-recalled-1440.png', 1440, 900)
    await capture('history-recalled-390.png', 390, 844)
    const final = await call('getSnapshot')
    assert.equal(final.conversations.find((item) => item.id === second.id).messages.filter((item) => item.text === '第一行\n第二行中文').length, 1)


  }
  console.log(realCli
    ? 'PASS: real Kimi K3.1 Pro suggestions and draft insertion at 1440px and 390px'
    : 'PASS: Tab, Shift+Tab, Escape, Enter, Chinese IME, draft recovery, stale results, empty output, failed turns, and settings')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
