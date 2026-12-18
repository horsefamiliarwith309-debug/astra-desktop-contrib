import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const electron = require('electron')
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'issue-299-scheduled-group')
const root = await realpath(await mkdtemp('/tmp/astra-issue-299-'))
const userData = path.join(root, 'user')
const workspace = path.join(root, 'workspace')
const stateRoot = path.join(root, 'astra')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
const snapshots = path.join(userData, 'conversations', 'astra')
const now = Date.now()
await Promise.all([
  mkdir(workspace, { recursive: true }),
  mkdir(snapshots, { recursive: true }),
  mkdir(evidence, { recursive: true }),
])
await writeFile(moiState, JSON.stringify({
  version: 1,
  state: 'signed_in',
  environment: 'test-deployment',
  subject: 'account-a',
  generation: 'issue-299-generation',
  astra_url: deployment,
}))

const makeConversation = (prefix, index, scheduled = false) => {
  const id = `${prefix}-${String(index).padStart(2, '0')}`
  const createdAt = new Date(now - index * 60_000).toISOString()
  const chat = {
    moiOwner: owner,
    id,
    title: scheduled ? `定时任务 ${index}` : `普通对话 ${index}`,
    workspaceId: 'workspace',
    model: 'test-model',
    createdAt,
    updatedAt: createdAt,
    lastUserMessageAt: createdAt,
    messages: [],
    source: 'astra',
    sourcePath: path.join(snapshots, `${id}.json`),
    ...(scheduled ? { scheduledTaskId: `task-${index}`, scheduledRunId: `run-${index}` } : {}),
  }
  const messages = [
    { id: `${id}-user`, role: 'user', text: `问题 ${index}`, status: 'completed', createdAt, tools: [] },
    { id: `${id}-assistant`, role: 'assistant', text: `回答 ${index}`, status: 'completed', createdAt, tools: [] },
  ]
  return { chat, messages }
}
const ordinary = Array.from({ length: 12 }, (_, index) => makeConversation('ordinary', index))
const scheduled = Array.from({ length: 12 }, (_, index) => makeConversation('scheduled', index, true))
const archived = makeConversation('scheduled-archived', 0, true)
archived.chat.archivedAt = new Date(now).toISOString()
const conversations = [...ordinary, ...scheduled, archived]
await Promise.all(conversations.map(({ chat, messages }) => (
  writeFile(chat.sourcePath, JSON.stringify({ ...chat, version: 1, messages }))
)))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Issue 299 UI', path: workspace }],
  conversations: conversations.map(({ chat }) => chat),
  fileAccessGuideCompleted: true,
  settings: {
    model: 'test-model',
    permissionMode: 'prompt',
    activeWorkspaceId: 'workspace',
    activeConversationId: ordinary[0].chat.id,
    notificationsEnabled: false,
    notificationDoNotDisturb: true,
    themeMode: 'light',
  },
}))

const executableWrapper = path.join(root, 'fake-astra')
await writeFile(executableWrapper, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec "${electron}" "${path.join(appRoot, 'tests', 'fixtures', 'fake-astra.mjs')}" "$@"\n`, { mode: 0o755 })

const portServer = createServer()
portServer.listen(0, '127.0.0.1')
await once(portServer, 'listening')
const address = portServer.address()
assert(address && typeof address === 'object')
const port = address.port
await new Promise((resolve) => portServer.close(resolve))

const childEnvironment = { ...process.env }
delete childEnvironment.ELECTRON_RUN_AS_NODE
const child = spawn(electron, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  detached: true,
  env: {
    ...childEnvironment,
    TMPDIR: root,
    ASTRA_DESKTOP_BIN: executableWrapper,
    ASTRA_LOCAL_STATE_ROOT: stateRoot,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let processOutput = ''
child.stdout.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })
child.stderr.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })

const checks = []
const screenshots = []
let viewport = { width: 1440, height: 900, dpr: 1 }
const pass = (name) => {
  checks.push({ name, passed: true, ...viewport })
  console.log(`PASS ${name}`)
}
const writeResult = async (passed, error) => {
  const manifest = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'))
  const result = {
    build: './scripts/check-worktree.sh',
    passed,
    version: manifest.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: appRoot, encoding: 'utf8' }).trim(),
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    checks,
    screenshots,
    ...(error ? { error: String(error) } : {}),
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
}

let socket
let debugEvaluate
let captureFailure
try {
  const waitFor = async (read, label, timeout = 30_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const value = await read()
      if (value) return value
      await delay(100)
    }
    assert.fail(`Timed out waiting for ${label}\n${processOutput}`)
  }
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
  const errors = []
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.id && pending.has(frame.id)) {
      const { resolve, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      frame.error ? reject(new Error(JSON.stringify(frame.error))) : resolve(frame.result)
    }
    if (frame.method === 'Runtime.exceptionThrown') errors.push(frame.params)
    if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') errors.push(frame.params)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  debugEvaluate = evaluate
  const waitUi = (expression, label) => waitFor(() => evaluate(expression), label)
  const ids = (selector) => evaluate(`[...document.querySelectorAll(${JSON.stringify(`${selector} [data-conversation-id]`)})].map((item) => item.dataset.conversationId)`)
  const activitySelector = '.desktop-sidebar .recent-conversation-group'
  const clickRecentMenu = async (label, scope = '.desktop-sidebar') => {
    const clicked = await evaluate(`(() => {
      const item = [...document.querySelectorAll(${JSON.stringify(`${scope} .recent-conversation-group .ant-segmented-item`)})]
        .find((candidate) => candidate.textContent.trim() === ${JSON.stringify(label)});
      if (!item) return false;
      item.click();
      return true;
    })()`)
    assert.equal(clicked, true, `recent menu ${label}`)
  }
  const menuLayout = (scope = '.desktop-sidebar') => evaluate(`[...document.querySelectorAll(${JSON.stringify(`${scope} .recent-conversation-group .ant-segmented-item`)})].map((item) => {
    const rect = item.getBoundingClientRect();
    return { label: item.textContent.trim(), left: rect.left, right: rect.right, top: rect.top, selected: item.classList.contains('ant-segmented-item-selected-text') };
  })`)
  const key = async (value, code, virtualKey) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: value, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: value, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey })
  }
  const screenshot = async (name) => {
    await delay(250)
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const file = `${name}.png`
    await writeFile(path.join(evidence, file), Buffer.from(result.data, 'base64'))
    screenshots.push(file)
  }
  captureFailure = screenshot

  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitUi(`Boolean(document.querySelector('.desktop-sidebar .recent-conversation-group .ant-segmented') && window.astraDesktop)`, 'recent task menus')
  await evaluate(`(() => {
    const group = document.querySelector('.desktop-sidebar .workspace-group');
    if (group && !group.classList.contains('is-collapsed')) group.querySelector('.workspace-group-toggle')?.click();
  })()`)
  await waitUi(`document.querySelector('.desktop-sidebar .workspace-group')?.classList.contains('is-collapsed')`, 'workspace collapsed')

  const recentIds = await ids(activitySelector)
  assert.equal(recentIds.length, 10)
  assert(recentIds.every((id) => id.startsWith('ordinary-')))
  assert.equal(recentIds.includes('scheduled-archived-00'), false)
  const initialMenu = await menuLayout()
  assert.deepEqual(initialMenu.map((item) => item.label), ['最近', '最近定时任务'])
  assert.deepEqual(initialMenu.filter((item) => item.selected).map((item) => item.label), ['最近'])
  assert.equal(initialMenu[0].right <= initialMenu[1].left && Math.abs(initialMenu[0].top - initialMenu[1].top) < 2, true, JSON.stringify(initialMenu))
  await evaluate(`document.querySelector('.desktop-sidebar .conversation-list').scrollTop = 0`)
  await screenshot('01-recent-tasks-1440')

  await clickRecentMenu('最近定时任务')
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 10 && document.querySelector('${activitySelector} [data-conversation-id]')?.dataset.conversationId.startsWith('scheduled-')`, 'scheduled menu selected')
  const scheduledIds = await ids(activitySelector)
  assert(scheduledIds.every((id) => id.startsWith('scheduled-')))
  assert.deepEqual(scheduledIds.filter((id) => id.startsWith('ordinary-')), [])
  assert.deepEqual((await menuLayout()).filter((item) => item.selected).map((item) => item.label), ['最近定时任务'])
  await screenshot('02-recent-scheduled-1440')

  await evaluate(`document.querySelector('${activitySelector} .ant-segmented-item-selected-text input')?.focus()`)
  await key('Shift', 'ShiftLeft', 16)
  assert.equal(await evaluate(`document.querySelector('${activitySelector} .ant-segmented-item-selected-text input').matches(':focus-visible')`), true)
  await key('ArrowLeft', 'ArrowLeft', 37)
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 10 && document.querySelector('${activitySelector} [data-conversation-id]')?.dataset.conversationId.startsWith('ordinary-')`, 'keyboard recent menu')
  await key('ArrowRight', 'ArrowRight', 39)
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 10 && document.querySelector('${activitySelector} [data-conversation-id]')?.dataset.conversationId.startsWith('scheduled-')`, 'keyboard scheduled menu')

  await evaluate(`document.querySelector('${activitySelector} .workspace-show-more').click()`)
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 12`, 'scheduled incrementally loaded')
  assert.equal(new Set(await ids(activitySelector)).size, 12)
  await clickRecentMenu('最近')
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 10 && document.querySelector('${activitySelector} [data-conversation-id]')?.dataset.conversationId.startsWith('ordinary-')`, 'recent menu restored')
  await evaluate(`document.querySelector('${activitySelector} .workspace-show-more').click()`)
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 12`, 'recent incrementally loaded')

  const openedScheduled = scheduled[0].chat.id
  await clickRecentMenu('最近定时任务')
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 12`, 'scheduled list restored')
  await evaluate(`document.querySelector('${activitySelector} [data-conversation-id=${JSON.stringify(openedScheduled)}] .conversation-select').click()`)
  await waitUi(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.settings.activeConversationId === ${JSON.stringify(openedScheduled)})`, 'scheduled conversation opened')
  const openedRecent = ordinary[0].chat.id
  await clickRecentMenu('最近')
  await waitUi(`document.querySelectorAll('${activitySelector} [data-conversation-id]').length === 12`, 'recent list restored')
  await evaluate(`document.querySelector('${activitySelector} [data-conversation-id=${JSON.stringify(openedRecent)}] .conversation-select').click()`)
  await waitUi(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.settings.activeConversationId === ${JSON.stringify(openedRecent)})`, 'ordinary conversation opened')

  viewport = { width: 390, height: 844, dpr: 1 }
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await evaluate(`document.querySelector('button[aria-label="打开导航"]').click()`)
  await waitUi(`Boolean(document.querySelector('.ant-drawer-open .recent-conversation-group .ant-segmented'))`, 'narrow recent task menus')
  assert((await ids('.ant-drawer-open .recent-conversation-group')).every((id) => id.startsWith('ordinary-')))
  await delay(300)
  const narrowMenu = await menuLayout('.ant-drawer-open')
  assert.deepEqual(narrowMenu.map((item) => item.label), ['最近', '最近定时任务'])
  const narrowMetrics = {
    bodyWidth: await evaluate('document.body.scrollWidth'),
    viewportWidth: await evaluate('window.innerWidth'),
    menu: narrowMenu,
  }
  assert.equal(
    narrowMetrics.bodyWidth <= narrowMetrics.viewportWidth
      && narrowMenu[0].right <= narrowMenu[1].left + 0.01
      && narrowMenu.every((rect) => rect.left >= 0 && rect.right <= narrowMetrics.viewportWidth && rect.right > rect.left),
    true,
    JSON.stringify(narrowMetrics),
  )
  await clickRecentMenu('最近定时任务', '.ant-drawer-open')
  await waitUi(`document.querySelectorAll('.ant-drawer-open .recent-conversation-group [data-conversation-id]').length === 10 && document.querySelector('.ant-drawer-open .recent-conversation-group [data-conversation-id]')?.dataset.conversationId.startsWith('scheduled-')`, 'narrow scheduled menu selected')
  assert((await ids('.ant-drawer-open .recent-conversation-group')).every((id) => id.startsWith('scheduled-')))
  assert.deepEqual((await menuLayout('.ant-drawer-open')).filter((item) => item.selected).map((item) => item.label), ['最近定时任务'])
  await evaluate(`document.querySelector('.ant-drawer-open .recent-conversation-group .workspace-show-more').click()`)
  await waitUi(`document.querySelectorAll('.ant-drawer-open .recent-conversation-group [data-conversation-id]').length === 12`, 'narrow scheduled incrementally loaded')
  await evaluate(`document.querySelector('.ant-drawer-open .conversation-list').scrollTop = 0`)
  await screenshot('03-recent-scheduled-390')
  assert.deepEqual(errors, [])
  pass('side-by-side recent task menus switch ordinary and scheduled lists with keyboard, pagination and narrow layout')
  await writeResult(true)
} catch (error) {
  const debug = debugEvaluate ? await debugEvaluate(`(async () => {
    const snapshot = await window.astraDesktop?.getSnapshot?.();
    return {
      body: document.body.textContent.slice(0, 600),
      sections: [...document.querySelectorAll('.desktop-sidebar section')].map((item) => item.getAttribute('aria-label')),
      conversationCount: snapshot?.conversations?.length,
      scheduledCount: snapshot?.conversations?.filter((item) => item.scheduledTaskId).length,
      conversationIds: snapshot?.conversations?.slice(0, 5).map((item) => item.id),
      activeElement: document.activeElement?.outerHTML.slice(0, 500),
      menus: [...document.querySelectorAll('.recent-conversation-group .ant-segmented')].map((menu) => ({
        text: menu.textContent,
        items: [...menu.querySelectorAll('.ant-segmented-item')].map((item) => ({
          text: item.textContent,
          className: item.className,
          checked: item.querySelector('input')?.checked,
          focused: item.querySelector('input') === document.activeElement,
        })),
      })),
    };
  })()`).catch((debugError) => String(debugError)) : 'renderer unavailable'
  if (captureFailure) await captureFailure('failure').catch(() => {})
  checks.push({
    name: 'issue 299 sidebar acceptance',
    passed: false,
    ...viewport,
    actual: JSON.stringify({ error: String(error), debug, processOutput }).slice(0, 1200),
  })
  await writeResult(false, error)
  throw error
} finally {
  socket?.close()
  if (child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    try { process.kill(-child.pid, 'SIGTERM') } catch { /* Already exited. */ }
    await Promise.race([exited, delay(5_000)])
    if (child.exitCode === null && !child.signalCode) {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* Already exited. */ }
      await exited
    }
  }
  await rm(root, { recursive: true, force: true })
}
