import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const repo = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-session-reliability-')
const userData = path.join(root, 'user'), workspace = path.join(root, 'project')
const snapshots = path.join(userData, 'conversations/astra'), recoveryState = path.join(root, 'recovery.json')
const evidence = path.join(repo, 'test-evidence/session-reliability')
const moiState = path.join(root, 'auth.json'), deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(snapshots, { recursive: true }), mkdir(workspace), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment',
  subject: 'account-a', generation: 'synthetic-generation', astra_url: deployment }))
const now = Date.now(), iso = new Date(now).toISOString()
const chats = Array.from({ length: 36 }, (_, index) => ({ id: `chat-${index}`, workspaceId: 'w', title: `验收会话 ${index}`,
  model: 'test-model', source: 'astra', moiOwner: owner, createdAt: iso, updatedAt: new Date(now - index * 1000).toISOString(),
  sourcePath: path.join(snapshots, `chat-${index}.json`), snapshotMessageCount: 1, messages: [{ id: `msg-${index}`, role: 'user', text: `历史输入 ${index}`,
    status: 'completed', tools: [], createdAt: iso }] }))
const legacy = { ...chats[0], id: 'legacy', title: '升级前保留的历史', moiOwner: undefined, sourcePath: path.join(snapshots, 'legacy.json') }
const foreign = { ...chats[0], id: 'foreign', title: '其他账号历史', moiOwner: JSON.stringify(['test-deployment', 'account-b']), sourcePath: path.join(snapshots, 'foreign.json') }
for (const chat of [...chats, legacy, foreign]) await writeFile(chat.sourcePath, JSON.stringify({ version: 1, ...chat }))
await writeFile(chats[35].sourcePath, '{damaged-but-preserved')
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'w', path: workspace, name: 'Reliability QA' }], conversations: [...chats, legacy, foreign].map((chat) => ({ ...chat, messages: [] })),
  subagents: [], works: [], scheduledTasks: [], scheduledRuns: [], fileAccessGuideCompleted: true,
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'w', activeConversationId: 'chat-0', themeMode: 'light' },
}))
let child, socket, send, evaluate, output = ''
const results = {}
async function waitFor(test, label, timeout = 25_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await test()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timeout: ${label}\n${output}`)
}
async function launch() {
  const server = createServer().listen(0, '127.0.0.1'); await once(server, 'listening')
  const port = server.address().port; await new Promise((resolve) => server.close(resolve))
  child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`,
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], {
    cwd: repo, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env,
      ASTRA_DESKTOP_BIN: path.join(repo, 'tests/fixtures/fake-reliability-astra.mjs'), ASTRA_QA_RECOVERY_STATE: recoveryState,
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'local'), CODEX_HOME: path.join(root, 'codex'), MOI_AUTH_DIR: path.join(root, 'moi'),
      ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
      ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment },
  })
  child.stderr.on('data', (data) => { output = (output + data).slice(-5000) })
  const target = await waitFor(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json())).find((item) => item.title === 'Astra Desktop') }
    catch { return undefined }
  }, 'renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket, 'open')
  let id = 0; const pending = new Map()
  socket.addEventListener('message', (event) => {
    const value = JSON.parse(event.data), handler = pending.get(value.id)
    if (!handler) return
    pending.delete(value.id); value.error ? handler.reject(new Error(JSON.stringify(value.error))) : handler.resolve(value.result)
  })
  send = (method, params = {}) => new Promise((resolve, reject) => { pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })) })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  await waitFor(() => evaluate('window.astraDesktop?.getSnapshot().then(s => s.auth.signedIn && s.models.length > 0)'), 'authenticated fixture')
  await waitFor(() => evaluate('Boolean(document.querySelector(".desktop-shell"))'), 'shell')
  await send('Page.bringToFront')
}
async function stop() {
  socket?.close()
  if (child && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit'); child.kill('SIGTERM')
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))])
    if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await exited }
  }
}
const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((item) => JSON.stringify(item)).join(',')})`)
const snapshot = () => call('getSnapshot')
const click = async (selector) => {
  await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); if(!el)throw new Error('Missing ${selector}'); el.scrollIntoView({block:'nearest'}); el.focus()})()`)
  // Scrolling closes existing popups. Finish that event before opening the next one.
  await new Promise((resolve) => setTimeout(resolve, 180))
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
}
const clickText = (selector, text) => evaluate(String.raw`(() => {const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.replace(/\s/g,'')===${JSON.stringify(text.replaceAll(' ', ''))}); if(!el)throw new Error('Missing text ${text}');el.click()})()`)
const idle = (id) => waitFor(async () => !(await snapshot()).runningConversationIds.includes(id), `idle ${id}`, 40_000)
const rows = () => evaluate('document.querySelectorAll(".desktop-sidebar .workspace-group [data-conversation-id]").length')
const workspaceToggle = '.desktop-sidebar .workspace-group-toggle'
const logs = async () => (await readFile(`${recoveryState}.log`, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
const shoot = async (name, width = 1440, height = 900) => {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
  await new Promise((resolve) => setTimeout(resolve, 350))
  if (width === 390) {
    assert(await evaluate('(() => {const tools=document.querySelector(".composer-tools")?.getBoundingClientRect(), controls=document.querySelector(".composer-controls")?.getBoundingClientRect(); return !tools || !controls || tools.bottom <= controls.top})()'), 'mobile composer controls overlap')
    await evaluate('document.querySelector(".chat-scroll")?.scrollTo({ top: 100000 })')
  }
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), `${name} overflow`)
  const image = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, `${name}.png`), Buffer.from(image.data, 'base64'))
}
const menu = async (id, recent = false) => {
  await click(`.desktop-sidebar ${recent ? '.recent-conversation-group' : '.workspace-group'} [data-conversation-id="${id}"] .conversation-menu-button`)
  try { await waitFor(() => evaluate('document.querySelectorAll(".conversation-menu-overlay:not(.ant-dropdown-hidden)").length === 1'), 'one menu') }
  catch(error) {
    console.log('MENU_DIAGNOSTIC', id, recent, await evaluate(`({menus:[...document.querySelectorAll('.conversation-menu-overlay')].map(el=>({cls:el.className,display:getComputedStyle(el).display})),rows:[...document.querySelectorAll('.menu-open')].map(el=>({id:el.dataset.menuId,rect:el.getBoundingClientRect().toJSON()}))})`))
    await shoot('menu-diagnostic'); throw error
  }
}
const target = (id) => ({ workspaceId: 'w', conversationId: id })
async function prompt(id, text) { const result = await call('sendMessage', text, [], target(id), 'queue'); assert(result.ok, JSON.stringify(result)) }

async function pointerClick(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'nearest' })`)
  const position = await waitFor(() => evaluate(`(() => {
    const button = document.querySelector(${JSON.stringify(selector)});
    const rect = button?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return null;
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    return button.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  })()`), `pointer can reach ${selector}`, 5_000)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position })
}

const composerIsFocused = () => evaluate('document.activeElement === document.querySelector(".composer-input")')
const composerText = () => evaluate('document.querySelector(".composer-input").value')
const expectFocused = (label) => waitFor(composerIsFocused, label, 5_000)
const typeIntoComposer = (text) => send('Input.insertText', { text })
const collapsedAtStartup = () => evaluate(`(() => {
  const groups = [...document.querySelectorAll('.desktop-sidebar .workspace-group-toggle')];
  return groups.length > 0 && groups.every((button) => button.getAttribute('aria-expanded') === 'false');
})()`)

async function checkSidebarNavigation() {
  const existingId = 'chat-1'
  const existingDraft = '会话一的未发送草稿'
  const newDraft = '新会话的未发送草稿'
  const startupCollapsed = await collapsedAtStartup()
  console.log(JSON.stringify({ startupCollapsed }))
  await pointerClick(`.desktop-sidebar .recent-conversation-group [data-conversation-id="${existingId}"] .conversation-select`)
  await waitFor(async () => (await snapshot()).settings.activeConversationId === existingId, 'clicked conversation becomes active')
  await expectFocused('clicking a conversation focuses the composer')
  await typeIntoComposer(existingDraft)
  assert.equal(await composerText(), existingDraft)

  await pointerClick('.desktop-sidebar .new-chat-button')
  const newId = await waitFor(async () => {
    const { activeConversationId } = (await snapshot()).settings
    return activeConversationId !== existingId && activeConversationId
  }, 'new conversation becomes active')
  await expectFocused('new conversation focuses the composer')
  assert.equal(await composerText(), '')
  await typeIntoComposer(newDraft)
  assert.equal(await composerText(), newDraft)
  await shoot('125-new-conversation-focus-1440')

  assert.equal(startupCollapsed, true, 'workspaces start collapsed')
  assert.equal(await rows(), 0)
  await pointerClick(workspaceToggle)
  await waitFor(async () => await rows() > 0, 'manual workspace expansion shows its conversations')
  await pointerClick(`.desktop-sidebar .workspace-group [data-conversation-id="${existingId}"] .conversation-select`)
  await waitFor(async () => (await snapshot()).settings.activeConversationId === existingId, 'select the workspace conversation')
  await expectFocused('workspace conversation focuses its own draft')
  assert.equal(await composerText(), existingDraft)
  await typeIntoComposer('，继续输入')
  assert.equal(await composerText(), existingDraft + '，继续输入')
  await pointerClick('.desktop-sidebar .new-chat-button')
  await waitFor(async () => (await snapshot()).settings.activeConversationId === newId, 'reuse the empty conversation')
  await expectFocused('reused empty conversation focuses its own draft')
  assert.equal(await composerText(), newDraft)

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await pointerClick('.mobile-menu')
  await pointerClick(`.navigation-drawer .workspace-group [data-conversation-id="${existingId}"] .conversation-select`)
  await waitFor(async () => (await snapshot()).settings.activeConversationId === existingId, 'mobile drawer selects the conversation')
  await expectFocused('composer takes focus after the mobile drawer closes')
  assert.equal(await composerText(), existingDraft + '，继续输入')
  await typeIntoComposer('，窄窗口')
  assert.equal(await composerText(), existingDraft + '，继续输入，窄窗口')
  await shoot('125-switched-conversation-focus-390', 390, 844)
  assert.equal((await logs()).filter((item) => item.kind === 'turn/start').length, 0)

  await stop()
  await launch()
  assert.equal(await collapsedAtStartup(), true, 'reopened app collapses previously expanded workspaces')
  assert.equal(await rows(), 0)
  await shoot('129-workspace-collapsed-after-restart-1440')
  console.log(JSON.stringify({ desktopFocus: true, mobileFocus: true, isolatedUnsentDrafts: true, collapsedAfterRestart: true }))
}

try {
  await launch()
  const sidebarNavigationOnly = process.argv.includes('--sidebar-navigation-only')
  if (!sidebarNavigationOnly && await collapsedAtStartup()) await click(workspaceToggle)
  if (sidebarNavigationOnly) {
    await checkSidebarNavigation()
  } else if (process.argv.includes('--theme-only')) {
    await call('updateSettings', { themeMode: 'dark' })
    await menu('chat-0')
    await shoot('57-dark-menu')
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await waitFor(() => evaluate('document.activeElement?.getAttribute("aria-label") === "会话菜单 验收会话 0"'), 'Escape restores menu trigger focus')
    await shoot('59-63-dark-390', 390, 844)
    console.log('Verified dark theme, menu focus and narrow composer without overlap.')
  } else {
  assert.equal(await rows(), 15)
  await click('.desktop-sidebar .workspace-show-more'); await waitFor(async () => await rows() === 30, '30 rows')
  await click('.desktop-sidebar .workspace-show-more'); await waitFor(async () => await rows() === 36, 'last page')
  await shoot('60-paginated-workspace')
  await click('.desktop-sidebar .workspace-show-more'); await waitFor(async () => await rows() === 15, 'collapse pages')
  await click('[aria-label="收起工作区 Reliability QA"]'); assert.equal(await rows(), 0)
  await click('[aria-label="展开工作区 Reliability QA"]'); assert.equal(await rows(), 15)
  results.workspaceBatches15 = true

  await prompt('chat-0', '[hold]')
  await menu('chat-0'); await menu('chat-0', true)
  assert(await evaluate('document.querySelector(".conversation-menu-overlay:not(.ant-dropdown-hidden)").textContent.includes("请先停止任务")'))
  await click('[aria-label="工作区菜单 Reliability QA"]')
  await waitFor(() => evaluate('document.querySelectorAll(".conversation-menu-overlay:not(.ant-dropdown-hidden)").length === 0'), 'conversation menu closes for workspace menu')
  await menu('chat-0', true)
  await shoot('57-one-running-conversation-menu')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await call('interrupt', 'chat-0'); await idle('chat-0')
  results.menuTargetsOneOccurrence = true

  await menu('chat-0', true); await clickText('.conversation-menu-overlay:not(.ant-dropdown-hidden) [role=menuitem]', '归档')
  await waitFor(async () => (await snapshot()).conversations.find((item) => item.id === 'chat-0').archivedAt, 'archive target')
  await call('updateConversationMetadata', ['chat-0'], { archivedAt: null })
  await menu('chat-0', true); await clickText('.conversation-menu-overlay:not(.ant-dropdown-hidden) [role=menuitem]', '永久删除')
  await waitFor(() => evaluate('Boolean(document.querySelector(".ant-modal-confirm"))'), 'delete confirmation')
  assert(await evaluate('document.querySelector(".ant-modal-confirm").textContent.includes("验收会话 0")'))
  await shoot('58-confirm-exact-conversation')
  await clickText('.ant-modal-confirm button', '取消')
  await waitFor(() => evaluate('!document.querySelector(".ant-modal-confirm")'), 'cancelled confirmation fully closed')
  assert((await snapshot()).conversations.some((item) => item.id === 'chat-0'))
  await menu('chat-0', true); await clickText('.conversation-menu-overlay:not(.ant-dropdown-hidden) [role=menuitem]', '永久删除')
  await clickText('.ant-modal-confirm button', '永久删除')
  await waitFor(async () => !(await snapshot()).conversations.some((item) => item.id === 'chat-0'), 'deleted target')
  await waitFor(() => evaluate('!document.querySelector(".ant-modal-confirm")'), 'successful deletion closes confirmation')
  await call('updateConversationMetadata', ['chat-35'], { archivedAt: iso })
  assert.equal(await readFile(chats[35].sourcePath, 'utf8'), '{damaged-but-preserved')
  await rm(chats[35].sourcePath); await mkdir(chats[35].sourcePath)
  await call('deleteConversations', ['chat-35'])
  const durableIndex = JSON.parse(await readFile(path.join(userData, 'workspace.json'), 'utf8'))
  assert(durableIndex.deletedConversationIds.includes('chat-35'))
  assert(!durableIndex.conversations.some((item) => item.id === 'chat-35'))
  results.archiveDeleteAndUnreadableArchive = true

  const unsent = await call('newConversation')
  await waitFor(() => evaluate(`!document.querySelector('[data-conversation-id="${unsent.id}"]')`), 'unsent hidden')
  assert.equal((await call('newConversation')).id, unsent.id)
  await call('updateConversationModel', target(unsent.id), { model: 'scheduled-model' })
  await shoot('61-unsent-draft-hidden')
  await prompt(unsent.id, 'First actual input')
  await idle(unsent.id)
  await waitFor(() => evaluate(`Boolean(document.querySelector('[data-conversation-id="${unsent.id}"]'))`), 'first send visible')
  results.unsentHiddenUntilSend = true

  await call('selectConversation', 'chat-1')
  await call('updateConversationModel', target('chat-1'), { model: 'scheduled-model' })
  await prompt('chat-1', 'Independent model A'); await idle('chat-1')
  await call('selectConversation', 'chat-2')
  await prompt('chat-2', 'Independent model B'); await idle('chat-2')
  const turns = (await logs()).filter((item) => item.kind === 'turn/start')
  assert.equal(turns.find((item) => item.input[0].text.includes('Independent model A')).model, 'scheduled-model')
  assert.equal(turns.find((item) => item.input[0].text.includes('Independent model B')).model, 'test-model')
  await shoot('63-independent-model-b')
  results.modelsAreIndependent = true

  await clickText('button', '恢复历史会话')
  await waitFor(() => evaluate(`Boolean(document.querySelector(${JSON.stringify('.astra-import-modal [aria-label="选择导入 升级前保留的历史"]')}))`), 'legacy recovery entry')
  await click('[aria-label="选择导入 升级前保留的历史"]')
  await shoot('59-explicit-upgrade-history-recovery')
  await clickText('.astra-import-modal button', '导入选中（1）')
  await waitFor(async () => (await snapshot()).conversations.some((item) => item.id === 'legacy'), 'legacy restored')
  assert(!(await snapshot()).conversations.some((item) => item.id === 'foreign'))
  await stop(); await launch()
  await call('selectConversation', 'chat-1')
  const restarted = await snapshot()
  assert(restarted.conversations.some((item) => item.id === 'legacy'))
  assert(!restarted.conversations.some((item) => item.id === 'chat-35'))
  assert.equal(restarted.conversations.find((item) => item.id === 'chat-1').modelSelection.model, 'scheduled-model')
  assert.equal(restarted.conversations.find((item) => item.id === 'chat-2').model, 'test-model')
  assert(restarted.conversations.find((item) => item.id === 'chat-1').messages.some((item) => item.text === 'Independent model A'))
  results.historyAndModelsSurviveRestart = true

  const flap = await call('newConversation'); await prompt(flap.id, '[flap]')
  await waitFor(async () => (await snapshot()).reconnectingConversations?.some((item) => item.conversationId === flap.id), 'reconnecting')
  await waitFor(() => evaluate('Boolean(document.querySelector(".turn-reconnect-alert"))'), 'reconnect icon')
  assert(await evaluate('document.querySelector(".run-steps-header").textContent.includes("正在执行")'))
  await shoot('62-reconnecting-original-run')
  await shoot('62-reconnecting-original-run-390', 390, 844)
  await idle(flap.id)
  const recovered = (await snapshot()).conversations.find((item) => item.id === flap.id)
  assert.equal(recovered.messages.filter((item) => item.role === 'user').length, 1)
  assert(recovered.messages.some((item) => item.role === 'assistant' && item.status === 'completed' && item.text.includes('网络恢复')))
  assert.equal(recovered.messages.find((item) => item.role === 'assistant').tools.length, 1)
  assert.equal((await logs()).filter((item) => item.kind === 'turn/start' && item.threadId === flap.id).length, 1)
  results.networkFlapRecoversWithoutReplay = true

  const dropped = await call('newConversation'); await prompt(dropped.id, '[drop]')
  await idle(dropped.id)
  assert((await snapshot()).conversations.find((item) => item.id === dropped.id).messages.some((item) => item.role === 'assistant' && item.status === 'completed' && item.text.includes('网络恢复')))
  assert.equal((await logs()).filter((item) => item.kind === 'turn/start' && item.threadId === dropped.id).length, 1)
  results.cliDisconnectRecoversSameRun = true

  const offline = await call('newConversation'); await prompt(offline.id, '[offline]')
  await idle(offline.id)
  const failed = (await snapshot()).conversations.find((item) => item.id === offline.id)
  assert(failed.messages.some((item) => item.status === 'failed' && item.text.includes('Astra task failed.')))
  assert.equal(JSON.parse(await readFile(recoveryState, 'utf8'))[offline.id].probes, 5)
  assert.equal((await logs()).filter((item) => item.kind === 'turn/start' && item.threadId === offline.id).length, 1)
  results.exactlyFiveFailedReconnects = true
  await waitFor(() => evaluate('document.querySelector(".run-steps-header")?.textContent.includes("任务失败")'), 'failed task is not labeled completed')
  await shoot('62-five-failures')
  const cancel = await call('newConversation'); await prompt(cancel.id, '[cancel-reconnect]')
  await waitFor(async () => (await snapshot()).reconnectingConversations.some((item) => item.conversationId === cancel.id), 'cancel during reconnect')
  const cancelError = await evaluate(`window.astraDesktop.interrupt(${JSON.stringify(cancel.id)}).catch(error=>error.message)`)
  assert(cancelError)
  assert((await snapshot()).runningConversationIds.includes(cancel.id))
  await call('interrupt', cancel.id); await idle(cancel.id)
  assert((await logs()).some((item) => item.kind === 'cancel' && item.thread === cancel.id))
  results.reconnectCanBeCancelled = true
  await shoot('57-63-390-summary', 390, 844)
  const accountChange = await call('newConversation'); await prompt(accountChange.id, '[offline]')
  await waitFor(async () => (await snapshot()).reconnectingConversations.some((item) => item.conversationId === accountChange.id), 'recover before account change')
  await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment',
    subject: 'account-b', generation: 'synthetic-generation-b', astra_url: deployment }))
  await call('refreshAuth')
  await waitFor(async () => {
    const saved = JSON.parse(await readFile(path.join(snapshots, `${accountChange.id}.json`), 'utf8'))
    return saved.messages.some((item) => item.status === 'failed' && item.text.includes('MOI 会话已变更'))
  }, 'old recovery settled after account change')
  assert(!(await snapshot()).conversations.some((item) => item.id === accountChange.id))
  results.accountChangeFencesRecovery = true
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify(results, null, 2))
  console.log(JSON.stringify({ results, evidence }, null, 2))
  }
} finally { await stop(); await rm(root, { recursive: true, force: true }) }
