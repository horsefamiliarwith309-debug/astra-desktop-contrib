import { sendSelectedMessage } from './cdp-navigation.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-queued-history-')))
const userData = path.join(root, 'user')
const workspace = path.join(root, 'workspace')
const stateRoot = path.join(root, 'astra')
const gate = path.join(root, 'bind-gate')
const turnLog = path.join(root, 'turns.jsonl')
const rpcLog = path.join(root, 'rpc.jsonl')
const terminalGate = path.join(root, 'terminal-gate')
const returnedAdmissionGate = path.join(root, 'returned-admission-gate')
const authGate = path.join(root, 'auth-gate')
const longToolGate = path.join(root, 'long-tool-release')
const astraSnapshots = path.join(userData, 'conversations', 'astra')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(astraSnapshots, { recursive: true })])
const git = (...args) => execFileSync('git', ['-C', workspace, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
git('init', '--quiet')
await writeFile(path.join(workspace, 'base.txt'), 'tracked baseline\n')
git('add', 'base.txt')
git('-c', 'user.name=Acceptance', '-c', 'user.email=acceptance@example.invalid', 'commit', '--quiet', '-m', 'Fixture')
const now = '2026-12-02T00:00:00.000Z'
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'queue-generation', astra_url: deployment }))
const fixtureChat = { moiOwner: owner, id: 'queue-chat', title: 'Queue regression', workspaceId: 'workspace', model: 'test-model', createdAt: now, updatedAt: now, messages: [], source: 'astra' }
const referenceNeedle = 'explicit-reference-marker'
const reference = { ...fixtureChat, id: 'reference-chat', title: 'Selected reference', archivedAt: now, sourcePath: path.join(astraSnapshots, 'reference-chat.json') }
await writeFile(reference.sourcePath, JSON.stringify({
  ...reference, version: 1,
  messages: [{ id: 'reference-response', role: 'assistant', text: referenceNeedle, status: 'completed', createdAt: now, tools: [] }],
}))
const otherChat = {
  ...fixtureChat, id: 'other-chat', title: 'Other conversation',
  sourcePath: path.join(astraSnapshots, 'other-chat.json'),
}
await writeFile(otherChat.sourcePath, JSON.stringify({
  ...otherChat, version: 1,
  messages: [{ id: 'other-seed', role: 'assistant', text: 'Independent history', status: 'completed', createdAt: now, tools: [],
    steps: [
      { id: 'legacy-thought', kind: 'thinking', title: '思考', detail: 'Review the saved result.\nCheck the sample output.\nThen verify the result.', status: 'completed', durationMs: 6000, startedAt: now },
      { id: 'legacy-tool', kind: 'command', title: '终端命令', detail: 'git status', status: 'completed', durationMs: 1200, startedAt: now },
    ],
  }],
}))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Test workspace', path: workspace }],
  conversations: [fixtureChat, reference, otherChat],
  fileAccessGuideCompleted: true,
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: fixtureChat.id, notificationsEnabled: false },
}))

const listener = createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const seenCookies = new Map()
const web = createHttpServer((request, response) => {
  const route = new URL(request.url, 'http://127.0.0.1').pathname
  seenCookies.set(route, request.headers.cookie || '')
  if (route === '/a' || route === '/b') response.setHeader('Set-Cookie', `chat=${route.slice(1)}; Path=/`)
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><title>Browser ${route}</title><h1>Browser ${route}</h1>`)
})
web.listen(0, '127.0.0.1')
await once(web, 'listening')
const browserUrl = `http://127.0.0.1:${web.address().port}`
const child = spawn(electron, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...process.env, ELECTRON_RUN_AS_NODE: undefined, TMPDIR: root,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-notifications-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: stateRoot, ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'), CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'), ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    ASTRA_QA_TURN_LOG: turnLog, ASTRA_QA_BIND_GATE: gate, ASTRA_QA_RPC_LOG: rpcLog, ASTRA_QA_TERMINAL_GATE: terminalGate,
    ASTRA_QA_RETURNED_ADMISSION_GATE: returnedAdmissionGate,
    ASTRA_QA_AUTH_GATE: authGate, ASTRA_QA_LONG_TOOL_GATE: longToolGate,
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-3_000) })
let socket
const waitFor = async (read, description) => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await delay(100)
  }
  assert.fail(`Timed out waiting for ${description}\n${output}`)
}
try {
  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch {
      return undefined
    }
  }, 'desktop renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(event.data)
    const resolve = pending.get(frame.id)
    if (!resolve) return
    pending.delete(frame.id)
    resolve(frame)
  })
  const cdp = (method, params = {}) => new Promise((resolve) => {
    const id = ++sequence
    pending.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const frame = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    const result = frame.result
    if (result?.exceptionDetails || frame.error) throw new Error(JSON.stringify(result?.exceptionDetails || frame.error))
    return result.result.value
  }
  const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  const snapshot = () => call('getSnapshot')
  const conversation = async (id = fixtureChat.id) => (await snapshot()).conversations.find((item) => item.id === id)
  const waitingBind = (position) => waitFor(async () => {
    const tokens = (await readFile(`${gate}.log`, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean)
    return tokens[position]
  }, `queued draft ${position + 1} reaching the blocked CLI bind`)
  const finished = (id, assistantCount) => waitFor(async () => {
    const state = await snapshot()
    const chat = state.conversations.find((item) => item.id === id)
    return chat && !state.runningConversationIds.includes(id)
      && chat.messages.filter((message) => message.role === 'assistant' && message.status === 'completed').length >= assistantCount
      ? chat : undefined
  }, 'conversation finishing')
  const loggedTurns = async () => (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line)[0].text)

  await waitFor(async () => (await evaluate('window.astraDesktop?.getSnapshot().then((value) => value.astraVersion && value.auth.state === "signed_in")')), 'ready CLI fixture')
  await sendSelectedMessage(evaluate, '需要审批以保持第一轮运行')
  const approval = await waitFor(async () => (await snapshot()).approvals[0], 'first turn approval')
  await call('sendMessage', '草稿甲，准备取消', [], { workspaceId: 'workspace', conversationId: fixtureChat.id }, 'queue')
  await call('sendMessage', '草稿乙的旧内容', [], { workspaceId: 'workspace', conversationId: fixtureChat.id }, 'queue')
  const [cancelled, edited] = (await conversation()).messages.filter((message) => message.status === 'queued')
  assert.ok(cancelled && edited)
  const untracked = path.join(workspace, 'untracked.txt')
  await writeFile(untracked, 'unique content for the isolated Diff object test\n')
  const oid = git('hash-object', untracked)
  assert.throws(() => git('cat-file', '-e', oid))

  await writeFile(gate, 'enabled')
  await call('respondApproval', approval.id, 'allow_once')
  const firstGate = await waitingBind(0)
  await call('cancelQueuedMessage', fixtureChat.id, cancelled.id)
  await writeFile(`${gate}.${firstGate}`, '')
  const secondGate = await waitingBind(1)
  await call('updateQueuedMessage', fixtureChat.id, edited.id, '草稿乙的最新内容')
  const snapshotPath = (await conversation()).sourcePath
  await rename(snapshotPath, `${snapshotPath}.backup`)
  await mkdir(snapshotPath)
  try {
    await writeFile(`${gate}.${secondGate}`, '')
    await waitFor(async () => (await conversation()).messages.some((message) => (
      message.role === 'system' && message.text.includes('Astra 已接收这条消息，但本地会话保存失败')
    )), 'the CLI admission and the local-only save error')
  } finally {
    await rm(snapshotPath, { recursive: true })
    await rename(`${snapshotPath}.backup`, snapshotPath)
  }
  await writeFile(terminalGate, '')
  const settled = await finished(fixtureChat.id, 2)
  await rm(gate)
  const sent = await loggedTurns()
  assert.equal(sent.length, 2)
  assert.equal(sent[1], '草稿乙的最新内容')
  assert.ok(!sent.some((text) => /草稿甲|草稿乙的旧内容/.test(text)))
  assert.ok(!settled.messages.some((message) => message.id === cancelled.id))
  const changes = settled.messages.find((message) => message.changes)?.changes
  assert.ok(changes?.files.some((file) => file.path === 'untracked.txt'))
  assert.match((await call('reviewConversationChanges', fixtureChat.id, changes.messageId)).patch, /isolated Diff object test/)
  assert.throws(() => git('cat-file', '-e', oid))
  assert.equal(git('diff', '--cached', '--name-only'), '')

  const checkpoint = await call('createTaskCheckpoint', fixtureChat.id, 'Before re-import')
  const transcript = settled.messages.filter((message) => message.role === 'user' || message.role === 'assistant')
  const journalDir = path.join(stateRoot, 'sessions', 'v1', 'users', 'fixture', 'sessions')
  await mkdir(journalDir, { recursive: true })
  const journal = path.join(journalDir, `${settled.runtimeId || settled.id}.jsonl`)
  const record = (user, assistant) => JSON.stringify({ type: 'turn', ts: now, user_input: user, assistant_output: assistant, model: 'test-model' })
  const originalHistory = `${record(transcript[0].text, transcript[1].text)}\n${record(transcript[2].text, transcript[3].text)}\n`
  await writeFile(journal, originalHistory)
  assert.deepEqual(await call('importHistory', [journal]), { imported: 0, updated: 0 })
  assert.deepEqual((await conversation()).messages.filter((message) => message.role !== 'system').map((message) => message.id), transcript.map((message) => message.id))
  await writeFile(journal, `${originalHistory}${record('New CLI question', 'New CLI answer')}\n`)
  assert.deepEqual(await call('importHistory', [journal]), { imported: 0, updated: 1 })
  assert.deepEqual((await conversation()).messages.filter((message) => message.role !== 'system').slice(0, transcript.length).map((message) => message.id), transcript.map((message) => message.id))

  const branch = await call('branchFromMessage', fixtureChat.id, checkpoint.messageId)
  assert.equal(branch.messages.at(-1).id, checkpoint.messageId)
  await call('attachConversationReferences', branch.id, [reference.id])
  await sendSelectedMessage(evaluate, '这是分支首轮的用户输入')
  const branchProgress = await waitFor(async () => {
    const state = await snapshot()
    const approval = state.approvals.find((item) => item.conversationId === branch.id)
    if (approval) return { approval }
    if (!state.runningConversationIds.includes(branch.id)) return {}
  }, 'branch turn reaching the fixture approval or finishing')
  if (branchProgress.approval) await call('respondApproval', branchProgress.approval.id, 'allow_once')
  await finished(branch.id, 3)
  const firstBranchInput = (await loggedTurns()).at(-1)
  assert.ok(firstBranchInput.includes(referenceNeedle))
  assert.ok(firstBranchInput.includes('草稿乙的最新内容'))
  assert.ok(firstBranchInput.includes('这是分支首轮的用户输入'))
  const targetFor = (chat) => ({ workspaceId: chat.workspaceId, conversationId: chat.id })
  const scopeA = targetFor(fixtureChat)
  const scopeB = targetFor(otherChat)
  const query = (selector) => `document.querySelector(${JSON.stringify(selector)})`
  const waitForUi = (expression, label) => waitFor(() => evaluate(expression), label)
  const setInput = (selector, value) => evaluate(`(() => {
    const element = ${query(selector)};
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, ${JSON.stringify(value)});
    element.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  const switchTo = async (chat) => {
    await evaluate(`${query(`button.conversation-select[title=${JSON.stringify(chat.title)}]`)}.click()`)
    await waitForUi(`document.querySelector('.header-title h1').textContent === ${JSON.stringify(chat.title)}`, chat.title)
  }
  const click = (selector) => evaluate(`${query(selector)}.click()`)
  const browserAddress = (suffix) => waitForUi(
    `document.querySelector('[aria-label="浏览器地址"]')?.value === ${JSON.stringify(browserUrl + suffix)}`,
    `browser address ${suffix}`,
  )
  const chatA = await conversation()
  await switchTo(chatA)
  await setInput('.composer-input', '只属于 A 的草稿')
  await evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(['draft content'], 'draft-a.txt', { type: 'text/plain' }));
    document.querySelector('.composer-input').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
  })()`)
  await waitForUi("document.querySelector('.attachment-preview')?.textContent.includes('draft-a.txt')", 'attachment in A')
  await switchTo(otherChat)
  assert.equal(await evaluate("document.querySelector('.composer-input').value"), '')
  assert.equal(await evaluate("Boolean(document.querySelector('.attachment-preview'))"), false)
  await setInput('.composer-input', '只属于 B 的草稿')

  // Change the bottom composer model and make sure it actually selects B's runtime model.
  await evaluate("document.querySelector('.model-select').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))")
  await waitForUi("Boolean(document.querySelector('.ant-select-item-option[title=alternate-model]'))", 'model dropdown open')
  await click('.ant-select-item-option[title=alternate-model]')
  await waitFor(async () => (await conversation(otherChat.id)).modelSelection?.model === 'alternate-model', 'B model selected')
  assert.equal((await snapshot()).settings.model, 'test-model')
  await call('updateConversationModel', scopeB, { reasoningEffort: 'high' })

  // A hidden browser can load in its own partition while B has the only visible panel.
  await call('browser.navigate', scopeA, browserUrl + '/a')
  await call('browser.open', scopeB, browserUrl + '/b')
  await click('button[aria-label="打开内置浏览器"]')
  await browserAddress('/b')
  assert.equal(seenCookies.get('/b'), '', 'B received cookies from A')
  await call('browser.navigate', scopeA, browserUrl + '/a-next')
  await waitFor(() => seenCookies.has('/a-next'), 'A navigation in background')
  assert.equal(seenCookies.get('/a-next'), 'chat=a')
  await browserAddress('/b')
  await switchTo(chatA)
  await browserAddress('/a-next')
  assert.equal(await evaluate("document.querySelector('.composer-input').value"), '只属于 A 的草稿')
  assert.ok(await evaluate("document.querySelector('.attachment-preview')?.textContent.includes('draft-a.txt')"))
  assert.ok(await evaluate("document.querySelector('.model-select').textContent.includes('test-model')"))
  await click('button[aria-label="浏览器后退"]')
  await browserAddress('/a')
  await switchTo(otherChat)
  await browserAddress('/b')
  await call('browser.navigate', scopeB, browserUrl + '/b-next')
  await browserAddress('/b-next')
  assert.equal(seenCookies.get('/b-next'), 'chat=b')
  assert.equal(await evaluate("document.querySelector('.composer-input').value"), '只属于 B 的草稿')
  assert.ok(await evaluate("document.querySelector('.model-select').textContent.includes('alternate-model')"))
  await click('button[aria-label="关闭浏览器"]')

  // Submit A explicitly while B is selected. Renaming A during its approval must preserve the live turn.
  assert.deepEqual(await call('sendMessage', '等待审批以验证插话', [], scopeA), { ok: true })
  const held = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'A is waiting for approval')
  await switchTo(chatA)
  await click(`button[aria-label=${JSON.stringify('会话菜单 ' + chatA.title)}]`)
  await evaluate(`[...document.querySelectorAll('.ant-dropdown-menu-item')].find((item) => item.textContent.trim() === '重命名').click()`)
  await waitForUi("Boolean(document.querySelector('[aria-label=会话名称]'))", 'rename dialog for running turn')
  await setInput('input[aria-label=会话名称]', '运行时改名成功')
  await evaluate(`[...document.querySelectorAll('.ant-modal button')].find((button) => button.textContent.replace(/\\s/g, '') === '保存').click()`)
  await waitFor(async () => (await conversation()).title === '运行时改名成功', 'A renamed while running')
  assert.ok((await snapshot()).approvals.some((item) => item.id === held.id))
  await evaluate(`document.querySelector('.attachment-preview button').click()`)
  await setInput('.composer-input', '请立即改为处理新方向')
  await click('.composer-send')
  const redirected = await finished(chatA.id, 3)
  assert.ok(redirected.messages.some((item) => item.role === 'assistant' && item.status === 'interrupted'))
  assert.ok(redirected.messages.some((item) => item.role === 'user' && item.text === '请立即改为处理新方向' && item.status === 'completed'))
  assert.equal(redirected.title, '运行时改名成功')
  const frames = async () => (await readFile(rpcLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  const requests = await frames()
  const interruptIndex = requests.findIndex((item) => item.method === 'turn/interrupt' && item.params.turnId === held.turnId)
  assert.ok(interruptIndex > 0)
  assert.equal(requests[interruptIndex].params.threadId, held.threadId)
  assert.equal(requests[interruptIndex + 1].params.threadId, held.threadId)
  assert.equal(requests[interruptIndex + 1].params.input[0].text, '请立即改为处理新方向')

  // The old checkpoint's Continue button must keep later messages and the original thread.
  const beforeContinue = await snapshot()
  const checkpointSelector = `[data-checkpoint-id=${JSON.stringify(checkpoint.id)}]`
  if (!await evaluate(`Boolean(${query(checkpointSelector)})`)) {
    await evaluate(`document.querySelectorAll('button[aria-label="展开任务检查点"]').forEach((button) => button.click())`)
  }
  await waitForUi(`Boolean(${query(checkpointSelector)})`, 'older checkpoint in the chat')
  await evaluate(`[...${query(checkpointSelector)}.querySelectorAll('button')].find((button) => button.textContent.replace(/\\s/g, '') === '继续').click()`)
  const resumed = await finished(chatA.id, 4)
  const afterContinue = await snapshot()
  assert.equal(afterContinue.settings.activeConversationId, chatA.id)
  assert.equal(afterContinue.conversations.length, beforeContinue.conversations.length)
  assert.ok(resumed.messages.some((item) => item.text === '请立即改为处理新方向'))
  assert.ok(resumed.checkpoints.find((entry) => entry.id === checkpoint.id)?.resumedAt)
  assert.equal((await frames()).at(-1).params.threadId, held.threadId)

  await switchTo(otherChat)
  const historicalMessage = (await conversation(otherChat.id)).messages[0]
  assert.equal(historicalMessage.steps.find((item) => item.kind === 'thinking').detail,
    'Review the saved result.\nCheck the sample output.\nThen verify the result.')
  const historicalArticle = `[data-message-id=${JSON.stringify(historicalMessage.id)}]`
  const historicalDetail = `${historicalArticle} .run-step-detail`
  await waitForUi(`${query(historicalDetail)}?.textContent.includes('Review the saved result.')`, 'historical thinking detail')
  await click(`${historicalArticle} .run-steps-header`)
  assert(await evaluate(`${query(historicalDetail)}.classList.contains('is-expanded')`))
  assert(await evaluate('document.body.textContent.includes("Independent history")'))
  const thinkingEvidence = process.env.ASTRA_QA_THINKING_EVIDENCE
  if (thinkingEvidence) {
    await mkdir(thinkingEvidence, { recursive: true })
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await delay(200)
      const clip = await evaluate(`(() => {
        const step = ${query(historicalDetail)}.closest('.run-step');
        step.scrollIntoView({ block: 'center' });
        const { x, y, width, height } = step.getBoundingClientRect();
        if (x < 0 || x + width > innerWidth || step.scrollWidth > step.clientWidth) throw new Error('Thinking step overflows viewport');
        return { x, y, width, height, scale: 1 };
      })()`)
      const capture = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })
      await writeFile(path.join(thinkingEvidence, `thinking-detail-${width}.png`), Buffer.from(capture.result.data, 'base64'))
    }
    await cdp('Emulation.clearDeviceMetricsOverride')
  }
  await click('.composer-send')
  await finished(otherChat.id, 2)
  const lastTurn = (await frames()).at(-1).params
  assert.equal(lastTurn.model, 'alternate-model(thinking:high)')
  await switchTo(await conversation(chatA.id))
  const liveGuidance = process.env.ASTRA_QA_LIVE_GUIDANCE === '1'
  const beforeGuidance = (await frames()).length
  await evaluate(`window.testThinkingChunks = []; window.astraDesktop.onEvent((event) => {
    if (event.messageDelta?.stepId) window.testThinkingChunks.push(event.messageDelta.text)
  }); true`)
  await call('sendMessage', '保持审批等待，用来验证实时补充', [], scopeA)
  const guideApproval = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'guidance turn approval')
  const receiptSelector = '.composer-interjection-feedback'
  const seeReceipt = (copy) => waitForUi(`document.querySelector(${JSON.stringify(receiptSelector)})?.textContent.includes(${JSON.stringify(copy)})`, copy)
  const inspectReturnedStatus = async (item, text, evidenceName) => {
    const selector = `[data-message-id=${JSON.stringify(item.id)}] [data-guidance-status="returned"]`
    await waitForUi(`${query(selector)}?.textContent.includes(${JSON.stringify(text)})`, text)
    const evidence = process.env.ASTRA_QA_GUIDANCE_EVIDENCE
    if (!evidence) return
    await mkdir(evidence, { recursive: true })
    const bubble = `[data-message-id=${JSON.stringify(item.id)}] .user-message-content`
    await evaluate(`${query(bubble)}.scrollIntoView({ block: 'center' })`)
    const clip = await evaluate(`(() => {
      const {x, y, width, height} = ${query(bubble)}.getBoundingClientRect()
      return {x, y, width, height, scale: 1}
    })()`)
    const capture = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${evidenceName}.png`), Buffer.from(capture.result.data, 'base64'))
  }
  const thinkingMessage = (await conversation(chatA.id)).messages.find((item) => item.steps?.some((step) => step.kind === 'thinking'))
  const thinking = thinkingMessage?.steps.find((step) => step.kind === 'thinking')
  const firstChunk = 'Check the sample output. '
  const secondChunk = 'Then verify the result.'
  const reasoningArticle = `[data-message-id=${JSON.stringify(thinkingMessage?.id)}]`
  const reasoningDetail = query(`${reasoningArticle} .run-step-detail`)
  assert.equal(thinking?.status, 'completed')
  assert.equal(thinking?.detail, firstChunk + secondChunk)
  assert.equal(thinkingMessage.text, '')
  assert.deepEqual(await evaluate('window.testThinkingChunks'), [firstChunk, secondChunk])
  await waitForUi(`${reasoningDetail}?.textContent === ${JSON.stringify(firstChunk + secondChunk)}`, 'reasoning detail before task completion')
  assert(await evaluate(`${query(reasoningArticle)}.querySelector('.run-steps.is-running') !== null`))
  await writeFile(authGate, 'hold first submission')
  await setInput('.composer-input', '补充：请保留现有测试')
  await click('.composer-send')
  try {
    await seeReceipt('已收到，正在处理插话')
    await seeReceipt('当前任务等待审批')
    assert.deepEqual((await frames()).slice(beforeGuidance).map(({ method }) => method), ['turn/start'])
  } finally {
    await rm(authGate)
  }
  if (liveGuidance) {
    const statusOf = async (text) => (await conversation(chatA.id)).messages.find((item) => item.text === text)?.guidance?.status
    await waitFor(async () => await statusOf('补充：请保留现有测试') === 'applied', 'first follow-up applied to the active turn')
    await seeReceipt('当前任务已采纳')
    await setInput('.composer-input', '顺便问一下，检查会删测试吗？')
    await click('.composer-send')
    await waitFor(async () => await statusOf('顺便问一下，检查会删测试吗？') === 'applied', 'side question applied')
    await waitFor(async () => (await conversation(chatA.id)).messages.some((item) => item.text.includes('简答：检查会保留现有测试')), 'answer while the original approval is waiting')
    assert.equal((await snapshot()).approvals.find((item) => item.conversationId === chatA.id)?.id, guideApproval.id)
    const evidence = process.env.ASTRA_QA_GUIDANCE_EVIDENCE
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
        await evaluate(`document.querySelector('[data-guidance-status="applied"]')?.closest('.user-message-content')?.scrollIntoView({ block: 'center' })`)
        await delay(200)
        assert((await evaluate('document.documentElement.scrollWidth - window.innerWidth')) <= 1)
        const clip = await evaluate(`(() => {
          const box = document.querySelector('[data-guidance-status="applied"]').closest('.user-message-content').getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 };
        })()`)
        const capture = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })
        await writeFile(path.join(evidence, `guidance-applied-${width}.png`), Buffer.from(capture.result.data, 'base64'))
      }
      await cdp('Emulation.clearDeviceMetricsOverride')
    }
    await call('sendMessage', '回执异常的测试输入', [], scopeA)
    await waitFor(async () => await statusOf('回执异常的测试输入') === 'unconfirmed', 'uncertain guidance is preserved')
    await call('sendMessage', '未能采纳的测试输入', [], scopeA)
    await waitFor(async () => await statusOf('未能采纳的测试输入') === 'returned', 'accepted guidance returned by the server')
    await call('sendMessage', '在退回输入之后提交的新消息', [], scopeA)
    await waitFor(async () => await statusOf('在退回输入之后提交的新消息') === 'returned', 'later guidance does not overtake a returned input')
    const methods = (await frames()).slice(beforeGuidance)
    assert.deepEqual(methods.map(({ method }) => method), ['turn/start', ...Array(4).fill('turn/guide')])
    assert(methods.slice(1).every(({ params }) => params.threadId === guideApproval.threadId && params.turnId === guideApproval.turnId))
    assert.equal(new Set(methods.slice(1).map(({ params }) => params.intentId)).size, 4)
  } else {
    await seeReceipt('已收到，消息已排队')
    assert.equal((await conversation(chatA.id)).messages.find((item) => item.text === '补充：请保留现有测试')?.status, 'queued')
    assert.deepEqual((await frames()).slice(beforeGuidance).map(({ method }) => method), ['turn/start'])
  }
  await setInput('.composer-input', '新任务：输出一行发布清单')
  await click('.composer-send')
  await seeReceipt('当前任务正在停止')
  await waitFor(async () => !(await snapshot()).runningConversationIds.includes(chatA.id)
    && (await conversation(chatA.id)).messages.some((item) => item.text === '新任务：输出一行发布清单' && item.status === 'completed'), 'replacement finished without replaying guidance')
  const afterReplace = (await frames()).slice(beforeGuidance)
  assert.deepEqual(afterReplace.slice(-2).map(({ method }) => method), ['turn/interrupt', 'turn/start'])
  assert.equal(afterReplace.at(-2).params.turnId, guideApproval.turnId)
  assert.match(afterReplace.at(-1).params.input[0].text, /只处理下面的请求/)
  const beforeStop = (await frames()).length
  await call('sendMessage', '保持审批，验证明确停止', [], scopeA)
  const stopApproval = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'stop turn approval')
  await setInput('.composer-input', '请先停一下')
  await click('.composer-send')
  await seeReceipt('已收到停止请求')
  await seeReceipt('当前任务正在停止')
  await waitFor(async () => !(await snapshot()).runningConversationIds.includes(chatA.id), 'explicit stop was applied')
  assert.deepEqual((await frames()).slice(beforeStop).map(({ method }) => method), ['turn/start', 'turn/interrupt'])
  assert.equal((await frames()).at(-1).params.turnId, stopApproval.turnId)
  await seeReceipt('当前任务已停止')

  if (liveGuidance) {
    await call('sendMessage', '[qa:approval-lifecycle]', [], scopeA)
    const heldApproval = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'approval to close')
    const guided = async (text) => {
      await call('sendMessage', text, [], scopeA, 'steer')
      await waitFor(async () => (await conversation(chatA.id)).messages.find((item) => item.text === text)?.guidance?.status === 'applied', text)
    }
    await guided('[qa:wrong-approval-owner]')
    assert((await snapshot()).approvals.some((item) => item.id === heldApproval.id))
    await guided('[qa:close-approval]')
    assert(!(await snapshot()).approvals.some((item) => item.id === heldApproval.id))
    assert((await snapshot()).runningConversationIds.includes(chatA.id))
    await call('interrupt', chatA.id)
    await waitFor(async () => !(await snapshot()).runningConversationIds.includes(chatA.id), 'turn after approval closes')

    await call('sendMessage', '[qa:approval-response-closed]', [], scopeA)
    const closedOnClick = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'approval closed while responding')
    const response = await evaluate(`window.astraDesktop.respondApproval(${JSON.stringify(closedOnClick.id)}, 'allow_once').then(() => 'accepted', (error) => error.message)`)
    assert.match(response, /your response was not applied/i)
    await waitFor(async () => !(await snapshot()).approvals.some((item) => item.id === closedOnClick.id), 'stale approval removed after rejection')
    assert((await snapshot()).runningConversationIds.includes(chatA.id))
    await call('interrupt', chatA.id)
    await waitFor(async () => !(await snapshot()).runningConversationIds.includes(chatA.id), 'turn after closed response')

    const beforeReturnedFollowUp = (await frames()).length
    await call('sendMessage', '保持审批，验证 returned 后续执行', [], scopeA)
    const returnedApproval = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'returned source approval')
    await call('sendMessage', '先排队的请求', [], scopeA, 'queue')
    await waitFor(async () => (await conversation(chatA.id)).messages.some((item) => item.text === '先排队的请求' && item.status === 'queued'), 'earlier draft stays queued')
    await call('sendMessage', '拒绝投递的测试输入', [], scopeA)
    await waitFor(async () => (await conversation(chatA.id)).messages.find((item) => item.text === '拒绝投递的测试输入')?.guidance?.status === 'returned', 'returned guidance waits for source settlement')
    await call('respondApproval', returnedApproval.id, 'allow_once')
    await waitFor(async () => {
      const followUp = (await conversation(chatA.id)).messages.findLast((item) => item.text === '拒绝投递的测试输入')
      return followUp?.status === 'completed' && !(await snapshot()).runningConversationIds.includes(chatA.id)
    }, 'returned guidance completed as exactly one follow-up')
    const returnedFrames = (await frames()).slice(beforeReturnedFollowUp)
    assert.deepEqual(returnedFrames.map(({ method }) => method), ['turn/start', 'turn/guide', 'turn/start', 'turn/start'])
    assert.deepEqual(returnedFrames.slice(2).map(({ params }) => params.input[0].text), ['先排队的请求', '拒绝投递的测试输入'])
    const followUp = (await conversation(chatA.id)).messages.findLast((item) => item.text === '拒绝投递的测试输入')
    assert.equal(followUp.queuedFollowUpToTurnId, returnedApproval.turnId)
    assert.equal(followUp.guidance.status, 'returned')
    await inspectReturnedStatus(followUp, '已提交排队消息', 'returned-submitted')

    const beforeRejectedFollowUp = (await frames()).length
    const rejectedText = '拒绝投递且回退启动失败的测试输入'
    await call('sendMessage', '保持审批，验证回退启动被拒', [], scopeA)
    const rejectedApproval = await waitFor(async () => (await snapshot()).approvals.find((item) => item.conversationId === chatA.id), 'rejected follow-up source approval')
    await call('sendMessage', rejectedText, [], scopeA)
    await waitFor(async () => (await conversation(chatA.id)).messages.find((item) => item.text === rejectedText)?.guidance?.status === 'returned', 'guidance returned before admission failure')
    await call('respondApproval', rejectedApproval.id, 'allow_once')
    await waitFor(async () => (await frames()).slice(beforeRejectedFollowUp)
      .some(({ method, params }) => method === 'turn/start' && params.input[0].text === rejectedText), 'follow-up dispatched before the rejection')
    assert.equal((await conversation(chatA.id)).messages.find((item) => item.text === rejectedText)?.status, 'interrupted')
    await writeFile(returnedAdmissionGate, 'reject')
    await waitFor(async () => {
      const chat = await conversation(chatA.id)
      return chat.messages.some((item) => item.role === 'system' && item.text.includes('Synthetic follow-up admission denied.'))
        && chat.messages.find((item) => item.text === rejectedText)?.status === 'failed'
        && !(await snapshot()).runningConversationIds.includes(chatA.id)
    }, 'rejected follow-up stays failed')
    await inspectReturnedStatus((await conversation(chatA.id)).messages.find((item) => item.text === rejectedText),
      '插话处理遇到问题', 'returned-failed')
    const rejectedFrames = (await frames()).slice(beforeRejectedFollowUp)
    assert.deepEqual(rejectedFrames.map(({ method }) => method), ['turn/start', 'turn/guide', 'turn/start'])
    console.log(JSON.stringify({ returnedGuidanceFifo: true, rejectedFollowUpNotAdmitted: true }))
  }

  const beforeTool = (await frames()).length
  await call('sendMessage', '等待长工具完成', [], scopeA)
  await waitFor(async () => (await conversation(chatA.id)).messages.some((item) => item.tools.some((tool) => tool.status === 'running' && tool.description === 'run the long test fixture')), 'long tool still running')
  await setInput('.composer-input', '顺便问，保留日志吗？')
  await click('.composer-send')
  await seeReceipt(liveGuidance ? '已接收，等待当前任务采纳' : '已收到，消息已排队')
  await seeReceipt('当前任务继续运行')
  assert.deepEqual((await frames()).slice(beforeTool).map(({ method }) => method),
    liveGuidance ? ['turn/start', 'turn/guide'] : ['turn/start'])
  const evidence = process.env.ASTRA_QA_GUIDANCE_EVIDENCE
  if (evidence) {
    await mkdir(evidence, { recursive: true })
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
    await delay(200)
    const clip = await evaluate(`(() => {
      const rect = document.querySelector('.composer-interjection-feedback').getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 };
    })()`)
    const capture = await cdp('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })
    const file = liveGuidance ? 'follow-up-acknowledged-390.png' : 'follow-up-queued-390.png'
    await writeFile(path.join(evidence, file), Buffer.from(capture.result.data, 'base64'))
    await cdp('Emulation.clearDeviceMetricsOverride')
  }
  await writeFile(longToolGate, 'release')
  await seeReceipt(liveGuidance ? '当前任务已采纳' : '已提交排队消息')
  await waitFor(async () => !(await snapshot()).runningConversationIds.includes(chatA.id), 'finish the long tool and queued follow-up')
  const toolFrames = (await frames()).slice(beforeTool)
  assert.deepEqual(toolFrames.map(({ method }) => method), liveGuidance ? ['turn/start', 'turn/guide'] : ['turn/start', 'turn/start'])
  assert((await conversation(chatA.id)).messages.some((item) => item.text === (liveGuidance
    ? 'The running task applied the follow-up.' : 'The long task finished.')))
  console.log(JSON.stringify({ immediateReceiptBeforeAuth: true, toolActiveDuringReceipt: true, historicalThinkingShown: true, liveThinkingSeparatedFromAnswer: true }))
  console.log(JSON.stringify({ explicitStop: true, replacement: true, liveGuidance, oldCliQueue: !liveGuidance }))

  const stored = JSON.parse(await readFile(path.join(userData, 'workspace.json'), 'utf8'))
  assert.equal(stored.conversations.find((item) => item.id === chatA.id).titleOverride, '运行时改名成功')
  console.log(JSON.stringify({
    isolatedBrowserCookiesAndHistory: true, isolatedComposerTextAndFiles: true,
    conversationModelAppliedToCli: true, historicalCheckpointContinuedInPlace: true,
    runningConversationRenamed: true, interjectionInterruptedExactTurn: true,
  }))
  console.log(JSON.stringify({
    cancelledDraftNotSent: true, editedDraftSentOnce: true, admittedTurnSurvivedSaveFailure: true, reimportKeptCheckpoint: true,
    branchSentExplicitReference: true, untrackedBlobAbsentFromWorkspaceObjects: true,
  }))
} finally {
  socket?.close()
  web.close()
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, delay(3_000)])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
  }
  await rm(root, { recursive: true, force: true })
}
