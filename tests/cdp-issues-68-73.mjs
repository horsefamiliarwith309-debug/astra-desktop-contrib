import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp('/tmp/astra-68-73-'))
const userData = path.join(root, 'user')
const workspace = path.join(root, 'workspace')
const stateRoot = path.join(root, 'astra')
const moiState = path.join(root, 'auth.json')
const turnLog = path.join(root, 'turns.jsonl')
const releaseFirstTurn = path.join(root, 'finish-first-turn')
const releaseOlderReply = path.join(root, 'finish-older-reply')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
const now = Date.now()
const snapshots = path.join(userData, 'conversations', 'astra')
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'issues-generation', astra_url: deployment }))
const conversations = Array.from({ length: 25 }, (_, index) => {
  const id = `recent-${String(index).padStart(2, '0')}`
  const createdAt = new Date(now - (25 - index) * 60_000).toISOString()
  const chat = { moiOwner: owner, id, title: `最近会话 ${index}`, workspaceId: 'workspace', model: 'test-model', createdAt, updatedAt: createdAt, messages: [], source: 'astra', sourcePath: path.join(snapshots, `${id}.json`) }
  const messages = [
    { id: `${id}-user`, role: 'user', text: `问题 ${index}`, status: 'completed', createdAt, tools: [] },
    { id: `${id}-assistant`, role: 'assistant', text: `回答 ${index}`, status: 'completed', createdAt, tools: [] },
  ]
  return { chat, messages }
})
await Promise.all(conversations.map(({ chat, messages }) => writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1, messages }))))
const hidden = { ...conversations[0].chat, id: 'hidden-chat', moiOwner: JSON.stringify(['test-deployment', 'other-account']),
  title: 'Other account fixture', sourcePath: path.join(snapshots, 'hidden-chat.json') }
await writeFile(hidden.sourcePath, JSON.stringify({ ...hidden, version: 1, messages: conversations[0].messages }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Regression workspace', path: workspace }],
  conversations: [...conversations.map(({ chat }) => chat), hidden], fileAccessGuideCompleted: true,
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: conversations[0].chat.id, notificationsEnabled: false },
}))

const listener = await import('node:net').then(({ createServer }) => createServer())
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const launch = () => spawn(electron, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...process.env, ELECTRON_RUN_AS_NODE: undefined, TMPDIR: root,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: stateRoot, CODEX_HOME: path.join(root, 'codex'), MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    ASTRA_FAKE_TURN_LOG: turnLog, ASTRA_FAKE_TITLE: '自动生成的任务标题', ASTRA_FAKE_TITLE_DELAY_MS: '1200',
    ASTRA_FAKE_FIRST_TURN_RELEASE: releaseFirstTurn,
    ASTRA_FAKE_RECENT_REPLY_RELEASE: releaseOlderReply,
    ASTRA_FAKE_SUBAGENT_STATE: path.join(root, 'subagent.json'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let child = launch()
let output = ''
child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-5_000) })
let socket
const waitFor = async (read, label, timeout = 30_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(80)
  }
  assert.fail(`Timed out waiting for ${label}\n${output}`)
}
const connect = async () => {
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
    const frame = JSON.parse(event.data)
    const resolve = pending.get(frame.id)
    if (!resolve) return
    pending.delete(frame.id)
    resolve(frame)
  })
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++sequence
    pending.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const frame = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (frame.result?.exceptionDetails || frame.error) throw new Error(JSON.stringify(frame.result?.exceptionDetails || frame.error))
    return frame.result.result.value
  }
  const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  const snapshot = () => call('getSnapshot')
  const waitUi = (expression, label) => waitFor(() => evaluate(expression), label)
  const sendPrompt = async (text) => {
    await evaluate(`(() => {
      const input = document.querySelector('.composer-input')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('.composer-send').click()
    })()`)
  }
  const newTurn = async (text) => {
    const conversation = await call('newConversation')
    await sendPrompt(text)
    await waitFor(async () => (await snapshot()).runningConversationIds.includes(conversation.id), `turn ${text} admitted`)
    return conversation
  }
  const waitIdle = (id) => waitFor(async () => !(await snapshot()).runningConversationIds.includes(id), `conversation ${id} idle`)
  const getConversation = async (id) => (await snapshot()).conversations.find((item) => item.id === id)
  const screenshot = async (name, clip) => {
    const frame = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, ...(clip ? { clip } : {}) })
    if (frame.error || !frame.result?.data) throw new Error(JSON.stringify(frame.error || frame.result))
    const filePath = path.join(root, `${name}.png`)
    await writeFile(filePath, Buffer.from(frame.result.data, 'base64'))
    return filePath
  }
  return { evaluate, call, send, snapshot, waitUi, sendPrompt, newTurn, waitIdle, getConversation, screenshot }
}
let cdp
try {
  cdp = await connect()
  const { evaluate, call, send, snapshot, waitUi, sendPrompt, newTurn, waitIdle, getConversation, screenshot } = cdp
  const screenshots = {}
  await waitFor(() => evaluate('window.astraDesktop?.getSnapshot().then((value) => value.astraVersion && value.auth.state === "signed_in")'), 'ready fixture')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await send('Page.bringToFront')
  await waitUi("document.querySelector('.conversation-list')?.scrollHeight > document.querySelector('.conversation-list')?.clientHeight", 'scrollable recent list')

  // #68: the first page is capped at ten; reaching the bottom repeatedly reveals older records in order.
  const recentTitles = () => evaluate("[...document.querySelectorAll('.recent-conversation-group .conversation-select')].map((item) => item.title)")
  assert.equal((await recentTitles()).length, 10)
  assert.match(await evaluate("[...document.querySelectorAll('.recent-conversation-group button')].map((item) => item.textContent).find((text) => text.includes('展示更早'))"), /还有 15 条/)
  const recentCounts = []
  for (const expected of [20, 25]) {
    await evaluate(`(() => { const nav = document.querySelector('.conversation-list'); nav.scrollTop = nav.scrollHeight })()`)
    await waitUi(`document.querySelectorAll('.recent-conversation-group .conversation-select').length >= ${expected}`, `${expected} recent conversations`)
    recentCounts.push(await evaluate("document.querySelectorAll('.recent-conversation-group .conversation-select').length"))
  }
  assert.deepEqual(await recentTitles(), conversations.map(({ chat }) => chat.title).reverse())
  const recent = { initial: 10, afterFirstScroll: recentCounts[0], afterSecondScroll: recentCounts[1], orderedWithoutDuplicates: true }
  screenshots.recent = await screenshot('recent-conversations')

  // #83: B is asked second and replies first. A must stay below it when its reply arrives.
  const olderQuestion = await call('newConversation')
  await call('updateConversationMetadata', [olderQuestion.id], { title: 'A：先提問，稍後收到回覆' })
  const olderTarget = { workspaceId: 'workspace', conversationId: olderQuestion.id }
  assert.equal((await call('sendMessage', '[hold-recent] 第一個問題', [], olderTarget, 'steer')).ok, true)
  await waitFor(async () => (await snapshot()).runningConversationIds.includes(olderQuestion.id), 'A running')
  const newerQuestion = await call('newConversation')
  await call('updateConversationMetadata', [newerQuestion.id], { title: 'B：後提問，先收到回覆' })
  assert.equal((await call('sendMessage', '第二個問題', [], { workspaceId: 'workspace', conversationId: newerQuestion.id }, 'steer')).ok, true)
  await waitFor(async () => (await getConversation(newerQuestion.id)).messages.some((message) => message.role === 'assistant' && message.status === 'completed'), 'B replies first')
  assert.ok((await snapshot()).runningConversationIds.includes(olderQuestion.id))
  await waitUi(`document.querySelector('.recent-conversation-group [data-conversation-id]')?.dataset.conversationId === ${JSON.stringify(newerQuestion.id)}`, 'most recent is the second question')
  await writeFile(releaseOlderReply, '')
  await waitIdle(olderQuestion.id)
  assert.equal((await recentTitles())[0], 'B：後提問，先收到回覆')
  await evaluate("document.querySelector('.recent-conversation-group').scrollIntoView({ block: 'start' })")
  await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  const recentTop = await evaluate("document.querySelector('.recent-conversation-group').getBoundingClientRect().top")
  screenshots.questionOrder = await screenshot('recent-question-order', { x: 0, y: Math.max(0, recentTop), width: 280, height: 172, scale: 1 })
  assert.equal((await call('sendMessage', '在第一個對話繼續追問', [], olderTarget, 'steer')).ok, true)
  await waitUi(`document.querySelector('.recent-conversation-group [data-conversation-id]')?.dataset.conversationId === ${JSON.stringify(olderQuestion.id)}`, 'new question moves its conversation to the top')
  await waitIdle(olderQuestion.id)
  const latestQuestionTime = (await getConversation(olderQuestion.id)).lastUserMessageAt
  assert.ok(Date.parse(latestQuestionTime) > Date.parse((await getConversation(newerQuestion.id)).lastUserMessageAt))

  // #71/#73: the first admitted user message is ordinary queued work, with a visible thinking state until progress.
  const first = await call('newConversation')
  await sendPrompt('[hold-title] 首条消息等待受理验收')
  const queuedPresentation = await evaluate(`new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000
    const check = () => window.astraDesktop.getSnapshot().then((snapshot) => {
      const chat = snapshot.conversations.find((item) => item.id === ${JSON.stringify(first.id)})
      const message = chat?.messages.find((item) => item.role === 'user' && item.status === 'queued')
      const element = document.querySelector('.queued-message')
      if (message && element) {
        const presentation = { label: element.querySelector('.queued-message-label')?.textContent.trim(), ariaLabel: element.getAttribute('aria-label'), text: element.textContent, thinking: Boolean(document.querySelector('.first-response-thinking')) }
        return window.astraDesktop.updateQueuedMessage(${JSON.stringify(first.id)}, message.id, '[hold-title] 首条消息编辑后的受理验收').then(() => resolve(presentation))
      }
      if (Date.now() >= deadline) return reject(new Error('Queued first message disappeared before edit'))
      setTimeout(check, 10)
    })
    check()
  })`)
  await waitFor(async () => (await snapshot()).runningConversationIds.includes(first.id), 'edited first turn admitted')
  assert.equal(queuedPresentation.ariaLabel, '排队消息')
  assert.equal(queuedPresentation.label, '正在发送')
  assert.equal(queuedPresentation.text.includes('插话'), false)
  assert.equal(queuedPresentation.thinking, true)
  await waitUi("document.querySelectorAll('.thinking-indicator').length === 1 && document.querySelector('.thinking-indicator')?.getAttribute('aria-live') === 'polite' && document.querySelector('.thinking-indicator')?.textContent.includes('正在思考')", 'first-response thinking state')
  const firstUser = await waitFor(async () => (await getConversation(first.id)).messages.find((message) => message.role === 'user'), 'first user message in snapshot')
  assert.notEqual(firstUser.interjection, true)
  await waitFor(async () => (await readFile(turnLog, 'utf8')).includes('首条消息编辑后的受理验收'), 'edited first message reached CLI')
  await waitUi("Boolean(document.querySelector('.assistant-message .thinking-indicator')) && !document.querySelector('.first-response-thinking')", 'single thinking indicator after assistant appears')
  assert.equal(await evaluate("document.querySelectorAll('.assistant-message .thinking-indicator').length"), 1)
  await waitFor(async () => (await readFile(turnLog, 'utf8')).includes('[conversation-title]'), 'title helper started')
  await call('updateConversationMetadata', [first.id], { title: '手动标题优先' })
  const queuedText = '普通排队消息不得重新触发思考提示'
  const queued = await call('sendMessage', queuedText, [], { workspaceId: 'workspace', conversationId: first.id }, 'queue')
  assert.equal(queued.ok, true)
  await waitUi(`[...document.querySelectorAll('.queued-message')].some((item) => item.textContent.includes(${JSON.stringify(queuedText)}))`, 'queued follow-up rendered')
  assert.equal(await evaluate("document.querySelectorAll('.thinking-indicator').length"), 1)
  screenshots.thinking = await screenshot('first-response-thinking-with-queue')
  const followUp = (await getConversation(first.id)).messages.find((message) => message.text === queuedText)
  await call('cancelQueuedMessage', first.id, followUp.id)
  await writeFile(releaseFirstTurn, '')
  await delay(1800)
  assert.equal((await getConversation(first.id)).title, '手动标题优先')
  assert.equal((await getConversation(first.id)).titleOverride, '手动标题优先')
  await waitIdle(first.id)

  // #72: generated titles are asynchronous, searchable, and do not overwrite the first user message on later turns.
  const titled = await newTurn('[brief-hold] [title-delta] 需要自动概括的首次任务')
  await waitFor(async () => (await getConversation(titled.id)).title === '自动生成的任务标题', 'async title generated', 15_000)
  const titleSearch = await call('searchConversations', '自动生成的任务标题', true)
  assert.ok(titleSearch.some((item) => item.conversationId === titled.id), JSON.stringify(titleSearch))
  await waitIdle(titled.id)
  await call('sendMessage', '[no-approval] 后续消息不改变标题', [], { workspaceId: 'workspace', conversationId: titled.id }, 'steer')
  await waitIdle(titled.id)
  assert.equal((await getConversation(titled.id)).title, '自动生成的任务标题')

  // #69: only the latest three steps are exposed by default, and streaming does not collapse user expansion.
  const stepsConversation = await newTurn('[steps] 连续执行过程验收')
  await waitFor(async () => (await getConversation(stepsConversation.id)).messages.find((message) => message.role === 'assistant')?.steps?.length >= 4, 'four streaming steps')
  await waitUi("document.querySelector('.run-steps-header')?.getAttribute('aria-expanded') === 'false'", 'steps collapsed by default')
  assert.match(await evaluate("document.querySelector('.run-steps-body .run-tool-group-header strong')?.textContent"), /3 次连续工具调用/)
  await send('Page.bringToFront')
  await evaluate("document.querySelector('.run-tool-group-header').focus()")
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 }
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r' })
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' })
  await waitUi("document.querySelector('.run-tool-group-header')?.getAttribute('aria-expanded') === 'true'", 'tool group opened with the keyboard')
  await waitUi("document.querySelector('.run-tool-group-latest')?.textContent === '桌面自动化'", 'visible tool group moved during streaming')
  assert.equal(await evaluate("document.querySelector('.run-tool-group-header').getAttribute('aria-expanded')"), 'true')
  await evaluate("document.querySelector('.run-steps-header').click()")
  await waitUi("document.querySelector('.run-steps-header')?.getAttribute('aria-expanded') === 'true'", 'steps expanded by user')
  await waitFor(async () => (await getConversation(stepsConversation.id)).messages.find((message) => message.role === 'assistant')?.steps?.length >= 6, 'later streaming steps')
  await waitIdle(stepsConversation.id)
  assert.equal(await evaluate("document.querySelector('.run-steps-header')?.getAttribute('aria-expanded')"), 'true')
  assert.match(await evaluate("document.querySelector('.run-steps-body .run-tool-group-header strong')?.textContent"), /6 次连续工具调用/)
  assert.equal(await evaluate("document.querySelector('.run-tool-group-header').getAttribute('aria-expanded')"), 'true')
  const runSteps = { collapsedLatestCount: 3, expandedCount: 6, expansionSurvivedStreaming: true }
  screenshots.runSteps = await screenshot('run-steps-expanded')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await waitUi('window.innerWidth === 390', 'narrow renderer')
  assert.equal(await evaluate("document.querySelector('.run-tool-group-header').getAttribute('aria-expanded')"), 'true')
  screenshots.narrowRunSteps = await screenshot('run-steps-expanded-narrow')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  // #70: a meaningful edit -> verification boundary creates a frozen checkpoint before the turn completes.
  const checkpointConversation = await newTurn('[checkpoint] 长任务中间检查点验收')
  const stepCheckpoint = await waitFor(async () => {
    const chat = await getConversation(checkpointConversation.id)
    const checkpoint = chat.checkpoints?.find((item) => item.kind === 'step_completed' && item.status === 'completed')
    return checkpoint && (await snapshot()).runningConversationIds.includes(chat.id) ? checkpoint : undefined
  }, 'intermediate step checkpoint while running')
  assert.ok(stepCheckpoint.messageSnapshotPath)
  assert.ok(stepCheckpoint.messageCount >= 2)
  await waitIdle(checkpointConversation.id)
  const completedCheckpointChat = await getConversation(checkpointConversation.id)
  assert.equal(completedCheckpointChat.checkpoints.filter((item) => item.kind === 'step_completed').length, 1, 'Step checkpoint was duplicated')
  const branch = await call('branchFromTaskCheckpoint', checkpointConversation.id, stepCheckpoint.id)
  assert.ok(branch)
  assert.equal(branch.parentId, checkpointConversation.id)
  await waitIdle(branch.id)
  assert.ok((await getConversation(branch.id)).messages.some((item) => item.role === 'assistant' && item.status === 'completed'))
  const frozen = JSON.parse(await readFile(stepCheckpoint.messageSnapshotPath, 'utf8'))
  assert.equal(frozen.text, '')
  assert.ok(completedCheckpointChat.messages.find((message) => message.id === frozen.id).text)
  const logOffset = (await readFile(turnLog, 'utf8')).length
  const resumed = await call('resumeTaskCheckpoint', checkpointConversation.id, stepCheckpoint.id)
  assert.equal(resumed.id, checkpointConversation.id)
  const turns = (await readFile(turnLog, 'utf8')).slice(logOffset).trim().split('\n').map((line) => JSON.parse(line))
  const resumedTurn = turns.find((item) => item.text.includes('请从任务检查点继续'))
  assert.ok(resumedTurn, 'Recorded an in-place continuation from the checkpoint')
  assert.doesNotMatch(resumedTurn.text, /检查点消息摘录：/)
  await waitIdle(checkpointConversation.id)
  const checkpoints = { whileRunning: true, frozenSnapshot: true, deduplicated: true, branchCreatedAndResumed: true }
  await call('selectConversation', checkpointConversation.id)
  await waitUi("Boolean(document.querySelector('.task-checkpoint-card'))", 'checkpoint card rendered')
  screenshots.checkpoint = await screenshot('intermediate-checkpoint')

  // The delegated step started before the edit checkpoint and completes after it, with no later tool call.
  const delegated = await newTurn('[subagent-checkpoint] 等待子智能体完成')
  const delegatedCheckpoint = await waitFor(async () => {
    const chat = await getConversation(delegated.id)
    const completed = chat?.messages.flatMap((message) => message.steps || []).find((step) => step.kind === 'subagent' && step.status === 'completed')
    if (!completed || !(await snapshot()).runningConversationIds.includes(delegated.id)) return undefined
    return chat.checkpoints.find((checkpoint) => checkpoint.kind === 'step_completed' && checkpoint.stepId === completed.id)
  }, 'completed subagent creates a checkpoint while the parent is still running', 10_000)
  const delegatedSnapshot = JSON.parse(await readFile(delegatedCheckpoint.messageSnapshotPath, 'utf8'))
  assert.equal(delegatedSnapshot.steps.find((step) => step.id === delegatedCheckpoint.stepId).status, 'completed')
  await waitIdle(delegated.id)
  assert.equal((await getConversation(delegated.id)).checkpoints.filter((item) => item.kind === 'step_completed').length, 2)

  // #77: keep references scoped to the draft and send only vetted summaries for the selected turn.
  const mentioning = await call('newConversation')
  await waitFor(async () => (await snapshot()).settings.activeConversationId === mentioning.id, 'new citation target')
  const setComposer = (text) => evaluate(`(() => {
    const input = document.querySelector('.composer-input')
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
    input.setSelectionRange(input.value.length, input.value.length)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const key = (name) => evaluate(`document.querySelector('.composer-input').dispatchEvent(new KeyboardEvent('keydown', {
    key: ${JSON.stringify(name)}, bubbles: true, cancelable: true,
  }))`)
  const list = '#composer-conversation-mentions'
  const optionList = `[...document.querySelectorAll('${list} [role=option]')]`
  const resolveChoice = (title) => waitUi(`${optionList}.some((option) => option.querySelector('strong')?.textContent === ${JSON.stringify(title)})`, title)
  const clickChoice = (title) => evaluate(`${optionList}.find((option) => option.querySelector('strong')?.textContent === ${JSON.stringify(title)}).click()`)
  await setComposer('qa@example.test')
  assert.equal(await evaluate(`Boolean(document.querySelector('${list}'))`), false)
  await setComposer('@')
  await waitUi(`Boolean(document.querySelector('${list} [role=option]'))`, 'recent citations')
  assert.equal(await evaluate(`document.querySelector('${list}').textContent.includes('Other account fixture')`), false)
  await key('ArrowDown')
  await waitUi("document.querySelector('.composer-input').getAttribute('aria-activedescendant') === 'composer-conversation-mentions-1'", 'arrow moved citation selection')
  await key('Escape')
  await waitUi(`!document.querySelector('${list}')`, 'escape dismissed citation selector')

  await call('createWorkspaceMemory', 'workspace', 'convention', 'synthetic project convention')
  await setComposer('')
  await setComposer('@')
  await resolveChoice('synthetic project convention')
  await clickChoice('synthetic project convention')
  assert.match(await evaluate("document.querySelector('.composer-input').value"), /synthetic project convention/)
  await setComposer('保留前缀 @制定计划')
  await resolveChoice('制定计划')
  await clickChoice('制定计划')
  assert.match(await evaluate("document.querySelector('.composer-input').value"), /^保留前缀 为这个项目制定/)
  await setComposer('@')
  await resolveChoice('当前项目目录')
  await resolveChoice('添加文件')
  await clickChoice('当前项目目录')
  assert.match(await evaluate("document.querySelector('.composer-input').value"), /Regression workspace/)
  await setComposer('请接续 @')
  await send('Input.imeSetComposition', { text: '最近', selectionStart: 2, selectionEnd: 2 })
  assert.equal(await evaluate(`Boolean(document.querySelector('${list}'))`), false, 'IME composition kept selector hidden')
  await send('Input.insertText', { text: '最近会话 5' })
  await resolveChoice('最近会话 5')
  await key('Enter')
  await waitUi("document.querySelector('.composer-reference-tags')?.textContent.includes('最近会话 5')", 'keyboard added citation')
  assert.equal(await evaluate("document.querySelector('.composer-input').value"), '请接续 ')

  const other = conversations[7].chat
  await call('selectConversation', other.id)
  await waitUi("document.querySelector('.header-title h1')?.textContent === '最近会话 7'", 'switched away from citation draft')
  assert.equal(await evaluate("Boolean(document.querySelector('.composer-reference-tags'))"), false)
  await call('selectConversation', mentioning.id)
  await waitUi("document.querySelector('.composer-reference-tags')?.textContent.includes('最近会话 5')", 'citation draft restored on return')
  await setComposer('请接续 @最近会话 5')
  await waitUi("document.querySelector('.composer-reference-status')?.textContent.includes('没有匹配的内容')", 'already selected citation excluded')
  await key('Escape')
  await setComposer('请接续 @最近会话 6')
  await resolveChoice('最近会话 6')
  await clickChoice('最近会话 6')
  await waitUi("document.querySelectorAll('.composer-reference-tag').length === 2", 'mouse added another citation')
  await evaluate(`document.querySelector('[aria-label="移除引用 最近会话 6"]').click()`)
  await waitUi("document.querySelectorAll('.composer-reference-tag').length === 1", 'removed citation')
  await setComposer('请接续本轮引用验收')
  const target = { workspaceId: 'workspace', conversationId: mentioning.id }
  for (const ids of [[mentioning.id], ['hidden-chat'], ['missing'], conversations.slice(0, 6).map(({ chat }) => chat.id)]) {
    const rejected = await call('sendMessage', 'Rejected reference request', [], target, 'steer', (await snapshot()).authRevision, ids)
    assert.equal(rejected.ok, false, JSON.stringify(rejected))
    assert.equal(rejected.recorded, false)
  }
  assert.equal((await getConversation(mentioning.id)).messages.length, 0)

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await setComposer('请接续本轮引用验收 @')
    await waitUi(`Boolean(document.querySelector('${list} [role=option]'))`, 'open citations for viewport check')
    assert.equal(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), true)
    assert.equal(await evaluate(`(() => {
      const rect = document.querySelector('.composer-reference-menu').getBoundingClientRect()
      return rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
    })()`), true)
    const clip = await evaluate(`(() => {
      const panel = document.querySelector('.composer-reference-menu').getBoundingClientRect()
      const composer = document.querySelector('.composer').getBoundingClientRect()
      const x = Math.max(0, Math.floor(composer.left) - 8)
      const y = Math.max(0, Math.floor(panel.top) - 8)
      return { x, y, width: Math.min(innerWidth, Math.ceil(composer.right) + 8) - x,
        height: Math.min(innerHeight, Math.ceil(composer.bottom) + 8) - y, scale: 1 }
    })()`)
    screenshots[`citations${width}`] = await screenshot(`citations-${width}`, clip)
  }
  await setComposer('请接续本轮引用验收')
  await evaluate("document.querySelector('.composer-send').click()")
  const refTurn = await waitFor(async () => (await readFile(turnLog, 'utf8')).trim().split('\n').map(JSON.parse)
    .find((item) => item.text.includes('<referenced_conversations>') && item.text.includes('请接续本轮引用验收')), 'verified summary sent')
  assert.match(refTurn.text, /会话：最近会话 5/)
  assert.match(refTurn.text, /回答 5/)
  assert.doesNotMatch(refTurn.text, /会话：最近会话 6/)
  await waitIdle(mentioning.id)
  await waitUi("Boolean(document.querySelector('.message-reference-tags')) && !document.querySelector('.composer-reference-tags')", 'sent reference displayed and draft cleared')
  const followup = await call('sendMessage', '不带引用的后续轮次', [], target, 'steer')
  assert.equal(followup.ok, true)
  await waitIdle(mentioning.id)
  const nextWire = (await readFile(turnLog, 'utf8')).trim().split('\n').map(JSON.parse)
    .find((item) => item.text === '不带引用的后续轮次')
  assert.ok(nextWire, 'references were not included a second time')

  await setComposer('失效后保留草稿 @最近会话 8')
  await resolveChoice('最近会话 8')
  await clickChoice('最近会话 8')
  await call('deleteConversation', conversations[8].chat.id)
  await evaluate("document.querySelector('.composer-send').click()")
  await waitUi("document.querySelector('.composer-reference-tag')?.textContent.includes('最近会话 8') && document.querySelector('.error-alert')?.textContent.includes('所选引用会话不存在')", 'deleted citation restored after send rejection')
  assert.equal(await evaluate("document.querySelector('.composer-input').value.trim()"), '失效后保留草稿')
  assert.equal((await getConversation(mentioning.id)).messages.some((item) => item.text.includes('失效后保留草稿')), false)

  const emptyWorkspace = await call('createWorkspace', 'New citation workspace')
  await call('activateWorkspace', emptyWorkspace.id)
  await waitFor(async () => {
    const settings = (await snapshot()).settings
    return settings.activeWorkspaceId === emptyWorkspace.id && settings.activeConversationId === null
  }, 'new workspace without a conversation')
  const revision = (await snapshot()).authRevision
  const invalidFile = { name: 'invalid.txt', mimeType: 'text/plain', size: 1, dataUrl: 'invalid' }
  const unrecorded = await call('sendMessage', 'Prepare a cited draft', [invalidFile],
    { workspaceId: emptyWorkspace.id, conversationId: null }, 'steer', revision, [conversations[5].chat.id])
  assert.equal(unrecorded.ok, false)
  assert.equal(unrecorded.recorded, false)
  assert.equal(unrecorded.draftTarget.workspaceId, emptyWorkspace.id)
  assert.equal((await snapshot()).settings.activeConversationId, unrecorded.draftTarget.conversationId)

  const chooseInterfaceLanguage = async (label, name, language, nextLabel) => {
    const control = JSON.stringify('[aria-label="' + label + '"]')
    const newControl = JSON.stringify('[aria-label="' + nextLabel + '"]')
    const option = JSON.stringify('.ant-select-item-option[title="' + name + '"]')
    await waitUi(`Boolean(document.querySelector(${control}))`, `${label} visible`)
    await evaluate(`document.querySelector(${control}).closest('.ant-select').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
    await waitUi(`Boolean(document.querySelector(${option}))`, `${name} available`)
    await evaluate(`document.querySelector(${option}).click()`)
    await waitUi(`document.documentElement.lang === ${JSON.stringify(language)} && Boolean(document.querySelector(${newControl}))`, `${name} applied`)
    assert.equal((await snapshot()).settings.uiLanguage, language)
  }
  const settingsInView = () => waitUi(`(() => {
    const drawer = document.querySelector('.ant-drawer-content-wrapper')
    return drawer && Math.abs(drawer.getBoundingClientRect().right - window.innerWidth) < 1
  })()`, 'settings drawer in view')

  // #80: use the setting itself, keep the active draft, and persist the language across a restart.
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await setComposer('用户输入保持原文')
  await evaluate(`document.querySelector('button[aria-label="设置"]').click()`)
  await chooseInterfaceLanguage('界面语言', 'English', 'en-US', 'Interface language')
  assert.equal(await evaluate("document.querySelector('.composer-input').value"), '用户输入保持原文')
  assert.equal(await evaluate(`/\\p{Script=Han}/u.test(document.querySelector('.ant-drawer-body').innerText)`), false, 'settings body is localized')
  await settingsInView()
  await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  const settingsClip = await evaluate(`(() => {
    const { x, y, width, height } = document.querySelector('.ant-drawer-content-wrapper').getBoundingClientRect()
    return { x, y, width, height, scale: 1 }
  })()`)
  screenshots.englishSettings = await screenshot('english-settings', settingsClip)
  await evaluate("document.querySelector('.ant-drawer-close').click()")
  await waitUi(`(() => {
    const drawer = document.querySelector('.ant-drawer-content-wrapper')
    return !drawer?.getClientRects().length || drawer.getBoundingClientRect().left >= window.innerWidth
  })()`, 'settings drawer out of view')
  await setComposer('@')
  await resolveChoice('Add file')
  await resolveChoice('Current project folder')
  await key('Escape')

  // #82: select both additional languages through the settings, on desktop and narrow widths.
  await setComposer('用户输入保持原文')
  await evaluate('document.querySelector(\'button[aria-label="Settings"]\').click()')
  await chooseInterfaceLanguage('Interface language', '繁體中文（台灣）', 'zh-TW', '介面語言')
  await waitUi("document.querySelector('.ant-drawer-body').innerText.includes('介面主題')", 'Traditional Chinese setting labels')
  await settingsInView()
  await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  screenshots.traditionalSettings = await screenshot('traditional-settings', settingsClip)
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await chooseInterfaceLanguage('介面語言', 'Español', 'es-ES', 'Idioma de la interfaz')
  await waitUi("document.querySelector('.ant-drawer-body').innerText.includes('Notificaciones')", 'Spanish settings labels')
  assert.equal(await evaluate("document.querySelector('.composer-input').value"), '用户输入保持原文')
  await settingsInView()
  await waitUi("document.documentElement.scrollWidth === 390", 'settings fit the narrow viewport')
  await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  screenshots.spanishSettingsNarrow = await screenshot('spanish-settings-narrow', { x: 0, y: 0, width: 390, height: 844, scale: 1 })

  // Restart the production app process and verify the generated title and intermediate checkpoint are persisted.
  const persistedTitle = (await getConversation(titled.id)).title
  socket.close()
  socket = undefined
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  await Promise.race([exited, delay(5000)])
  if (child.exitCode === null) child.kill('SIGKILL')
  await exited.catch(() => {})
  child = launch()
  child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-5_000) })
  cdp = await connect()
  await waitFor(() => cdp.evaluate('window.astraDesktop?.getSnapshot().then((value) => value.astraVersion && value.auth.state === "signed_in")'), 'restarted app fixture')
  await cdp.waitUi("document.documentElement.lang === 'es-ES' && Boolean(document.querySelector('[aria-label=Ajustes]'))", 'Spanish language survived restart')
  assert.equal((await cdp.snapshot()).settings.uiLanguage, 'es-ES')
  assert.equal((await cdp.getConversation(olderQuestion.id)).lastUserMessageAt, latestQuestionTime)
  await cdp.call('updateSettings', { uiLanguage: 'zh-CN' })
  await cdp.waitUi("document.documentElement.lang === 'zh-CN' && Boolean(document.querySelector('[aria-label=设置]'))", 'Chinese interface restored')
  const restartedTitle = await cdp.getConversation(titled.id)
  assert.equal(restartedTitle.title, persistedTitle)
  const restartedCheckpoint = await cdp.getConversation(checkpointConversation.id)
  assert.ok(restartedCheckpoint.checkpoints.some((item) => item.id === stepCheckpoint.id && item.messageSnapshotPath))

  const result = { verified: true, issues: [68, 69, 70, 71, 72, 73, 77, 80, 82, 83], recent, runSteps, checkpoints, firstMessageQueuedAsOrdinary: true, thinkingVisible: true, manualTitleWon: true, asyncTitleSearchable: true, scopedConversationMentions: true, localePersisted: true, recentQuestionOrder: true, restartPersistedTitle: true, restartPersistedCheckpoint: true, screenshots }
  await writeFile(path.join(root, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify({ ...result, evidence: path.join(root, 'result.json') }, null, 2))
} catch (error) {
  const diagnostics = cdp ? await cdp.snapshot().then((value) => JSON.stringify({ running: value.runningConversationIds, active: value.settings.activeConversationId, conversations: value.conversations.filter((item) => item.id === value.settings.activeConversationId).map((item) => ({ id: item.id, title: item.title, messages: item.messages })) }, null, 2)).catch(() => '') : ''
  const body = cdp ? await cdp.evaluate('document.body.innerText').catch(() => '') : ''
  await writeFile(path.join(root, 'failure.txt'), `${error?.stack || error}\n${output}\n${diagnostics}\nDOM:\n${body}\n`)
  console.error(`Issues #68–#73 acceptance failed. Evidence: ${path.join(root, 'failure.txt')}`)
  throw error
} finally {
  socket?.close()
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, delay(3000)])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
}
