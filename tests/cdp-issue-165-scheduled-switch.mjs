import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation } from './cdp-navigation.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const evidence = path.join(root, 'test-evidence', 'issue-165-scheduled-switch')
const temporary = await mkdtemp(path.join(os.tmpdir(), 'astra-issue-165-'))
const userData = path.join(temporary, 'user-data')
const stateRoot = path.join(temporary, 'local-state')
const workspace = path.join(temporary, 'workspace')
await mkdir(userData, { recursive: true })
await mkdir(stateRoot, { recursive: true })
await mkdir(workspace, { recursive: true })
await mkdir(evidence, { recursive: true })
const scheduledTask = {
  id: 'issue-165-task',
  name: '滑块样式验收',
  prompt: '仅用于本地 UI 验收，不执行。',
  workspaceId: 'workspace',
  model: 'test-model',
  permissionMode: 'plan',
  schedule: { kind: 'daily', time: '09:15' },
  enabled: true,
  nextRunAt: '2026-12-10T09:15:00.000+08:00',
  createdAt: '2026-12-09T22:00:00.000+08:00',
  updatedAt: '2026-12-09T22:00:00.000+08:00',
}
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'UI 验收工作区', available: true }],
  conversations: [],
  collaborationTasks: [],
  subagents: [],
  works: [],
  scheduledTasks: [scheduledTask],
  scheduledRuns: [],
  codexImport: null,
  fileAccessGuideCompleted: true,
  restrictWorkspaces: false,
  deletedConversationIds: [],
  settings: {
    model: 'test-model',
    permissionMode: 'prompt',
    activeWorkspaceId: 'workspace',
    activeConversationId: null,
    notificationsEnabled: false,
    notificationDoNotDisturb: true,
    themePreset: 'terracotta',
    themeMode: 'light',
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
  cwd: root,
  detached: true,
  env: {
    ...process.env,
    ASTRA_DESKTOP_BIN: path.join(root, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: stateRoot,
    MOI_AUTH_DIR: path.join(temporary, 'moi-credentials'),
    CODEX_HOME: path.join(temporary, 'codex'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let processOutput = ''
child.stdout.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })
child.stderr.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })

let socket
try {
  let target
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
    } catch {
      // Electron may still be starting.
    }
    if (!target) await new Promise((resolve) => setTimeout(resolve, 200))
  }
  assert(target, `Astra Desktop did not start.\n${processOutput}`)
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
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const waitFor = async (expression, timeout = 30_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  const key = async (key, code, virtualKey) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey })
  }
  const screenshot = async (name, width = 1440, height = 900) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 250))
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const detailMetrics = async () => evaluate(`(() => {
    const element = document.querySelector('.scheduled-detail .scheduled-switch');
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      width: rect.width, height: rect.height, left: rect.left, right: rect.right,
      minHeight: style.minHeight, flex: style.flex,
      checked: element.getAttribute('aria-checked'), disabled: element.disabled,
      loading: element.classList.contains('ant-switch-loading'),
      focused: document.activeElement === element, focusVisible: element.matches(':focus-visible'),
      label: element.parentElement.textContent.trim(),
      bodyWidth: document.body.scrollWidth, viewportWidth: window.innerWidth,
    };
  })()`)

  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)')
  await evaluate(`Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === '稍后设置')?.click()`)
  if (await evaluate('Boolean(document.querySelector(".ant-drawer-open"))')) {
    await key('Escape', 'Escape', 27)
    await waitFor('!document.querySelector(".ant-drawer-open")')
  }

  const task = scheduledTask
  await openAppNavigation(evaluate, waitFor, '定时任务')
  await waitFor('Boolean(document.querySelector(".scheduled-detail .scheduled-switch"))')

  const light = await detailMetrics()
  assert.equal(light.height, 22)
  assert.equal(light.minHeight, 'auto')
  assert.equal(light.flex, '0 0 auto')
  assert.equal(light.checked, 'true')
  assert.equal(light.label, '已启用')
  assert.equal(await evaluate(`document.querySelector('.scheduled-task-row .scheduled-switch').getBoundingClientRect().height`), 22)
  await screenshot('01-light-enabled-1440')

  await evaluate(`(() => {
    const api = window.astraDesktop;
    window.__issue165SetEnabled = api.setScheduledTaskEnabled;
    api.setScheduledTaskEnabled = (...args) => new Promise((resolve, reject) => {
      setTimeout(() => window.__issue165SetEnabled(...args).then(resolve, reject), 700);
    });
    document.querySelector('.scheduled-detail .scheduled-switch').click();
  })()`)
  await waitFor(`document.querySelector('.scheduled-detail .scheduled-switch').disabled`)
  await detailMetrics()
  await waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.scheduledTasks.find((item) => item.id === ${JSON.stringify(task.id)})?.enabled === false)`)
  await evaluate(`(() => {
    window.astraDesktop.setScheduledTaskEnabled = window.__issue165SetEnabled;
    delete window.__issue165SetEnabled;
  })()`)
  await waitFor(`!document.querySelector('.scheduled-detail .scheduled-switch').disabled`)
  assert.equal((await detailMetrics()).checked, 'false')
  assert.equal((await detailMetrics()).label, '已停用')

  await evaluate(`document.querySelector('.scheduled-detail .scheduled-switch').focus()`)
  await key('Shift', 'ShiftLeft', 16)
  const focused = await detailMetrics()
  assert.equal(focused.focused, true)
  assert.equal(focused.focusVisible, true)
  await screenshot('02-light-keyboard-focus-1440')
  await key(' ', 'Space', 32)
  await waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.scheduledTasks.find((item) => item.id === ${JSON.stringify(task.id)})?.enabled === true)`)

  await evaluate(`document.querySelector('.scheduled-detail').scrollIntoView({ block: 'start' })`)
  await screenshot('03-light-390', 390, 844)
  const narrow = await detailMetrics()
  assert.equal(narrow.height, 22)
  assert.equal(narrow.bodyWidth <= narrow.viewportWidth, true)
  assert.equal(narrow.left >= 0 && narrow.right <= narrow.viewportWidth, true)
  assert.equal(await evaluate(`(() => {
    const title = document.querySelector('.scheduled-detail-header h2').getBoundingClientRect();
    const toggle = document.querySelector('.scheduled-detail-toggle').getBoundingClientRect();
    return title.bottom <= toggle.top || toggle.bottom <= title.top || title.right <= toggle.left || toggle.right <= title.left;
  })()`), true)

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await evaluate(`window.astraDesktop.updateSettings({ themeMode: 'dark' })`)
  await waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.settings.themeMode === 'dark' && document.documentElement.dataset.themeMode === 'dark')`)
  await screenshot('04-dark-enabled-1440')
  assert.equal((await detailMetrics()).height, 22)
  assert.deepEqual(errors, [])

  console.log(JSON.stringify({
    taskId: task.id,
    light: { height: light.height, width: light.width, minHeight: light.minHeight, flex: light.flex },
    states: ['enabled', 'busy-disabled', 'stopped', 'keyboard-enabled', 'dark'],
    viewports: ['1440x900', '390x844'],
    rendererErrors: errors.length,
    evidence,
  }, null, 2))
} finally {
  socket?.close()
  if (child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    try { process.kill(-child.pid, 'SIGTERM') } catch { /* Already exited. */ }
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null && !child.signalCode) {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* Already exited. */ }
      await exited
    }
  }
  await rm(temporary, { recursive: true, force: true })
}
