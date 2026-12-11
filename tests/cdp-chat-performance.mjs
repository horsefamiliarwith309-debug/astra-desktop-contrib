import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const repo = fileURLToPath(new URL('..', import.meta.url))
const temporary = await mkdtemp('/tmp/astra-chat-performance-')
const userData = path.join(temporary, 'user-data')
const localState = path.join(temporary, 'local-state')
const workspace = path.join(temporary, 'workspace')
const otherWorkspace = path.join(temporary, 'other-workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(repo, 'test-evidence', 'chat-performance')
await Promise.all([
  mkdir(snapshots, { recursive: true }),
  mkdir(localState, { recursive: true }),
  mkdir(workspace, { recursive: true }),
  mkdir(otherWorkspace, { recursive: true }),
  mkdir(evidence, { recursive: true }),
])

const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await writeFile(path.join(localState, 'auth.json'), JSON.stringify({
  version: 1,
  state: 'signed_in',
  environment: 'test-deployment',
  subject: 'account-a',
  generation: 'synthetic-generation',
  astra_url: deployment,
}))

const now = Date.now()
const iso = new Date(now).toISOString()
const historyLength = 600
const messages = Array.from({ length: historyLength }, (_, index) => ({
  id: `m-${index}`,
  role: index % 2 === 0 ? 'user' : 'assistant',
  text: index % 2 === 0
    ? `历史问题 ${index}`
    : `历史回答 ${index}，包含 **Markdown** 内容。${index % 20 === 1 ? '\n\n```ts\nconst answer = ' + index + '\n```' : ''}`,
  status: 'completed',
  tools: [],
  createdAt: new Date(now - (historyLength - index) * 1000).toISOString(),
}))
const conversation = (id, title, contents) => ({
  id,
  workspaceId: 'w',
  title,
  model: 'test-model',
  source: 'astra',
  moiOwner: owner,
  createdAt: iso,
  updatedAt: iso,
  sourcePath: path.join(snapshots, `${id}.json`),
  snapshotMessageCount: contents.length,
  messages: contents,
})
const longConversation = conversation('chat-long', '长会话性能验收', messages)
const targetA = conversation('chat-a', '切换目标 A', [messages.at(-2)])
const targetB = conversation('chat-b', '切换目标 B', [messages.at(-1)])
for (const item of [longConversation, targetA, targetB]) {
  await writeFile(item.sourcePath, JSON.stringify({ version: 1, ...item }))
}
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [
    { id: 'w', path: workspace, name: 'Performance QA' },
    { id: 'w2', path: otherWorkspace, name: 'Empty Workspace' },
  ],
  conversations: [longConversation, targetA, targetB].map((item) => ({ ...item, messages: [] })),
  subagents: [],
  collaborationTasks: [],
  works: [],
  scheduledTasks: [],
  scheduledRuns: [],
  codexImport: null,
  deletedConversationIds: [],
  fileAccessGuideCompleted: true,
  settings: {
    model: 'test-model',
    permissionMode: 'prompt',
    activeWorkspaceId: 'w',
    activeConversationId: 'chat-long',
    themeMode: 'light',
    uiLanguage: 'zh-CN',
  },
}))

const portServer = createServer()
portServer.listen(0, '127.0.0.1')
await once(portServer, 'listening')
const address = portServer.address()
assert(address && typeof address === 'object')
const port = address.port
await new Promise((resolve) => portServer.close(resolve))

const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: repo,
  env: {
    ...process.env,
    ASTRA_DESKTOP_BIN: path.join(repo, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: localState,
    ASTRA_FAKE_MOI_STATE: path.join(localState, 'auth.json'),
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    MOI_AUTH_DIR: path.join(temporary, 'moi'),
    ASTRA_CLI_CREDENTIALS_DIR: path.join(temporary, 'credentials'),
    CODEX_HOME: path.join(temporary, 'codex'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let processOutput = ''
child.stdout.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })
child.stderr.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })

let socket
let step = 'launch'
try {
  let target
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
    } catch {}
    if (!target) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (!target) throw new Error('Astra Electron renderer not found.')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let nextId = 1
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
  const send = (method, params = {}) => {
    const id = nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`CDP call timed out: ${method}`))
      }, 15_000)
      pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value) },
        reject: (error) => { clearTimeout(timer); reject(error) },
      })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const waitFor = async (expression, timeout = 20_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  const setInput = async (value) => evaluate(`(() => {
    const input = document.querySelector('.composer-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  const clickConversation = async (title) => evaluate(`(() => {
    const button = [...document.querySelectorAll('.conversation-select')].find((item) => item.title === ${JSON.stringify(title)});
    if (!button) throw new Error('Conversation not found: ${title}');
    button.click();
  })()`)
  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const activeId = () => evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.settings.activeConversationId)')

  step = 'initial-window'
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Performance.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  try {
    await waitFor('document.querySelectorAll(".message-list [data-message-id]").length === 40')
  } catch (error) {
    console.error(JSON.stringify({
      body: await evaluate('document.body.innerText'),
      snapshot: await evaluate('window.astraDesktop.getSnapshot().then((snapshot) => ({ active: snapshot.settings.activeConversationId, conversations: snapshot.conversations.map((item) => ({ id: item.id, messages: item.messages.length, messageCount: item.messageCount })) }))'),
      errors,
    }, null, 2))
    await screenshot('initial-timeout')
    throw error
  }
  await new Promise((resolve) => setTimeout(resolve, 500))
  assert.equal(await evaluate('document.querySelectorAll(".message-list [data-message-id]").length'), 40)
  assert.equal(await evaluate('document.querySelectorAll(".message-navigation-item").length'), historyLength / 2)
  assert.equal(await evaluate('document.body.scrollWidth <= window.innerWidth'), true)
  await screenshot('long-conversation-window')

  step = 'input-stability'
  await evaluate(`(() => {
    window.__performanceMutations = 0;
    window.__performanceObserver = new MutationObserver((records) => { window.__performanceMutations += records.length; });
    for (const selector of ['.message-list', '.conversation-list']) {
      window.__performanceObserver.observe(document.querySelector(selector), { childList: true, subtree: true, attributes: true, characterData: true });
    }
  })()`)
  const metricValue = async (name) => {
    const result = await send('Performance.getMetrics')
    return result.metrics.find((metric) => metric.name === name)?.value || 0
  }
  const scriptStarted = await metricValue('ScriptDuration')
  for (let index = 0; index < 16; index += 1) await setInput(`输入性能验收 ${index}`)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const inputScriptMs = ((await metricValue('ScriptDuration')) - scriptStarted) * 1_000
  assert.equal(await evaluate('document.querySelector(".composer-input").value'), '输入性能验收 15')
  assert.equal(await evaluate('window.__performanceMutations'), 0)
  await evaluate('window.__performanceObserver.disconnect()')

  step = 'load-earlier'
  await evaluate('document.querySelector(".message-list-load-earlier").scrollIntoView({ block: "start" })')
  await new Promise((resolve) => setTimeout(resolve, 250))
  await screenshot('load-earlier-button')
  const firstBefore = await evaluate(`(() => {
    const element = document.querySelector('.message-list [data-message-id]');
    return { id: element.dataset.messageId, top: element.getBoundingClientRect().top };
  })()`)
  await evaluate('document.querySelector(".message-list-load-earlier button").focus()')
  assert.equal(await evaluate('document.hasFocus()'), true)
  assert.equal(await evaluate('document.activeElement === document.querySelector(".message-list-load-earlier button")'), true)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36, modifiers: 0 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36, modifiers: 0 })
  await new Promise((resolve) => setTimeout(resolve, 250))
  await waitFor('document.querySelectorAll(".message-list [data-message-id]").length === 80')
  const firstAfterTop = await evaluate(`document.getElementById(${JSON.stringify(`message-${firstBefore.id}`)}).getBoundingClientRect().top`)
  assert(Math.abs(firstAfterTop - firstBefore.top) <= 3, `Prepend moved the reading anchor by ${firstAfterTop - firstBefore.top}px`)

  step = 'hidden-navigation'
  const firstMountedId = () => evaluate('document.querySelector(".message-list [data-message-id]")?.dataset.messageId')
  await evaluate(`document.querySelector('a[href="#message-m-0"]').click()`)
  await waitFor('Boolean(document.getElementById("message-m-0")?.classList.contains("notification-focus"))')
  assert.equal(await evaluate('document.querySelectorAll(".message-list [data-message-id]").length'), 40)
  assert.equal(await evaluate('Boolean(document.getElementById("message-m-599"))'), false)
  await waitFor(`(() => {
    const target = document.getElementById('message-m-0').getBoundingClientRect();
    const viewport = document.querySelector('.chat-scroll').getBoundingClientRect();
    return target.top >= viewport.top && target.bottom <= viewport.bottom;
  })()`)
  await screenshot('history-target')
  await evaluate('document.querySelector(".message-list-load-later button").scrollIntoView({ block: "center" })')
  await screenshot('history-load-later')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await evaluate('document.querySelector(".message-list-load-later button").scrollIntoView({ block: "center" })')
  assert.equal(await evaluate('document.body.scrollWidth <= window.innerWidth'), true)
  await screenshot('history-narrow')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await evaluate('document.querySelector(".message-list-load-later button").focus()')
  assert.equal(await evaluate('document.activeElement === document.querySelector(".message-list-load-later button")'), true)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36, modifiers: 0 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36, modifiers: 0 })
  await waitFor('Boolean(document.getElementById("message-m-40"))')
  assert.equal(await firstMountedId(), 'm-40')
  await evaluate('document.querySelector(".message-list-load-earlier button").click()')
  await waitFor('Boolean(document.getElementById("message-m-0"))')
  assert.equal(await firstMountedId(), 'm-0')
  assert.equal(await evaluate('document.querySelectorAll(".message-list [data-message-id]").length'), 40)
  await evaluate('document.querySelector(".jump-to-latest").click()')
  await waitFor('Boolean(document.getElementById("message-m-599"))')
  assert.equal(await firstMountedId(), 'm-560')
  await waitFor(`(() => {
    const scroll = document.querySelector('.chat-scroll');
    return scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight <= 2;
  })()`)
  assert.equal(await evaluate('document.querySelector(".composer-input").value'), '输入性能验收 15')

  step = 'repeat-current-selection'
  await clickConversation('长会话性能验收')
  await waitFor('!document.querySelector(".conversation-selection-loading")')
  assert.equal(await evaluate('document.querySelector(".composer-input").disabled'), false)

  step = 'immediate-selection-feedback'
  await clickConversation('切换目标 A')
  await waitFor(`(() => {
    const button = [...document.querySelectorAll('.conversation-select')].find((item) => item.title === '切换目标 A');
    return Boolean(document.querySelector('.conversation-selection-loading'))
      && button.getAttribute('aria-current') === 'page'
      && document.querySelector('.composer-input').disabled;
  })()`)
  await waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.settings.activeConversationId === "chat-a")')
  await waitFor('!document.querySelector(".conversation-selection-loading")')
  assert.equal(await evaluate('document.querySelector(".composer-input").disabled'), false)

  step = 'rapid-selection'
  await evaluate(`(() => {
    const buttons = [...document.querySelectorAll('.conversation-select')];
    buttons.find((item) => item.title === '长会话性能验收').click();
    buttons.find((item) => item.title === '切换目标 B').click();
  })()`)
  await waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.settings.activeConversationId === "chat-b")')
  await waitFor('!document.querySelector(".conversation-selection-loading")')
  assert.equal(await activeId(), 'chat-b')
  const rapidFinal = await activeId()

  step = 'workspace-supersedes-selection'
  await evaluate(`(async () => {
    document.querySelector('[data-conversation-id="chat-a"] .conversation-select').click();
    // Queue the workspace activation after the selection IPC starts but before its snapshot.
    await Promise.resolve();
    await window.astraDesktop.activateWorkspace('w2');
  })()`)
  await waitFor('document.querySelector(".header-subtitle")?.textContent.includes("Empty Workspace")')
  await waitFor('!document.querySelector(".conversation-selection-loading") && !document.querySelector(".composer-input")?.disabled', 3_000)
  await screenshot('workspace-after-selection')
  await evaluate("window.astraDesktop.activateWorkspace('w')")
  await waitFor('document.querySelector(".header-subtitle")?.textContent.includes("Performance QA")')

  step = 'failed-selection'
  const temporaryWrite = path.join(userData, 'workspace.json.tmp')
  await mkdir(temporaryWrite)
  await clickConversation('切换目标 A')
  await waitFor('document.querySelector(".error-alert")?.textContent.includes("EISDIR")')
  await waitFor('!document.querySelector(".conversation-selection-loading")')
  assert.equal(await evaluate('document.querySelector(".composer-input").disabled'), false)
  await rm(temporaryWrite, { recursive: true })

  step = 'narrow-layout'
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 250))
  await screenshot('narrow-layout')
  assert.equal(await evaluate('document.body.scrollWidth <= window.innerWidth'), true)
  assert.deepEqual(errors, [])
  const result = {
    initialMountedMessages: 40,
    afterOneEarlierPage: 80,
    historyLength,
    afterHiddenNavigation: 40,
    historicalPagingAndReturnToLatest: true,
    readingAnchorDeltaPx: firstAfterTop - firstBefore.top,
    inputAndSidebarMutations: 0,
    inputScriptDurationMs: Math.round(inputScriptMs * 1000) / 1000,
    repeatedCurrentSelectionRecovered: true,
    immediateSelectionFeedback: true,
    rapidSelectionFinal: rapidFinal,
    workspaceSupersessionRecovered: true,
    failedSelectionRecovered: true,
    desktopOverflow: false,
    narrowOverflow: false,
    errors,
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  console.error(`Failed at ${step}`)
  console.error(processOutput)
  throw error
} finally {
  step = 'cleanup'
  socket?.close()
  if (child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null) {
      const killed = once(child, 'exit')
      child.kill('SIGKILL')
      await killed
    }
  }
  await rm(temporary, { recursive: true, force: true })
}
