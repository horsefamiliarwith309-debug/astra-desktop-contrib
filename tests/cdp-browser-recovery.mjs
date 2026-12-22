import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const electron = path.join(appRoot, 'node_modules', 'electron', 'dist', (await readFile(path.join(appRoot, 'node_modules', 'electron', 'path.txt'), 'utf8')).trim())
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-browser-recovery-'))
const userData = path.join(root, 'user-data')
const localState = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'issue-324-browser-recovery')
await Promise.all([mkdir(userData, { recursive: true }), mkdir(localState, { recursive: true }), mkdir(workspace, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ name: 'browser-recovery-fixture', private: true }))
const conversationId = 'browser-recovery-chat'
const deployment = 'https://synthetic.example.test'
const moiState = path.join(root, 'auth.json')
const now = '2026-12-22T00:00:00.000Z'
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'browser-recovery-generation', astra_url: deployment }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'Browser recovery QA' }],
  conversations: [{ moiOwner: JSON.stringify(['test-deployment', 'account-a']), id: conversationId, title: 'Browser recovery QA', workspaceId: 'workspace', model: 'test-model', createdAt: now, updatedAt: now, messages: [], source: 'astra' }],
  works: [],
  settings: { activeWorkspaceId: 'workspace', activeConversationId: conversationId, model: 'test-model', permissionMode: 'prompt' },
  fileAccessGuideCompleted: true,
}))

let mode = 'ok'
let requestCount = 0
const web = createHttpServer((request, response) => {
  requestCount += 1
  if (mode === 'drop') {
    request.socket.destroy()
    return
  }
  if (mode === 'hold-drop') {
    const timer = setTimeout(() => request.socket.destroy(), 700)
    timer.unref()
    return
  }
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end('<!doctype html><title>Browser recovery</title><h1>Connection restored</h1>')
})
web.listen(0, '127.0.0.1')
await once(web, 'listening')
const webAddress = web.address()
if (!webAddress || typeof webAddress !== 'object') throw new Error('Unable to allocate browser fixture port')
const browserUrl = `http://127.0.0.1:${webAddress.port}/`

const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const address = listener.address()
if (!address || typeof address !== 'object') throw new Error('Unable to allocate CDP port')
const port = address.port
await new Promise((resolve) => listener.close(resolve))

let child
let socket
let output = ''
let build = 'unconfirmed'
const checks = []
const screenshots = []
const record = (name, passed, width = 1440, height = 900, actual) => {
  checks.push({ name, passed, width, height, ...(actual === undefined ? {} : { actual: String(actual) }) })
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(test, label, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await test()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timeout: ${label}\n${output}`)
}
async function stop() {
  socket?.close()
  if (child && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, sleep(3000)])
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
  }
  web.closeAllConnections()
  await new Promise((resolve) => web.close(resolve))
}

try {
  const env = {
    ...process.env,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-notifications-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: localState,
    TMPDIR: root,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
  }
  delete env.ELECTRON_RUN_AS_NODE
  child = spawn(electron, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: appRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', (chunk) => { output = `${output}${chunk}`.slice(-12_000) })
  child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-12_000) })

  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch {
      return false
    }
  }, 'Astra Desktop renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (!pending.has(frame.id)) return
    const request = pending.get(frame.id)
    pending.delete(frame.id)
    frame.error ? request.reject(new Error(JSON.stringify(frame.error))) : request.resolve(frame.result)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const screenshot = async (name, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await sleep(250)
    const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, name), Buffer.from(capture.data, 'base64'))
    screenshots.push(name)
  }
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(() => evaluate('Boolean(document.querySelector(".desktop-shell"))'), 'desktop shell')
  const initial = await evaluate('window.astraDesktop.getSnapshot()')
  build = initial.build ? `${initial.build.appVersion} @ ${initial.build.commit}` : 'development'
  await waitFor(() => evaluate(`window.astraDesktop.getSnapshot().then((value) => value.auth.state === "signed_in" && value.settings.activeConversationId === ${JSON.stringify(conversationId)} && Boolean(document.querySelector("[aria-label=\\"打开内置浏览器\\"]")))`), 'signed-in conversation browser action')
  const conversationTarget = { workspaceId: 'workspace', conversationId }
  await evaluate('document.querySelector("[aria-label=\\"打开内置浏览器\\"]").click()')
  await waitFor(() => evaluate('Boolean(document.querySelector(".browser-panel"))'), 'browser panel')
  await evaluate(`window.astraDesktop.browser.navigate(${JSON.stringify(conversationTarget)}, ${JSON.stringify(browserUrl)})`)
  await waitFor(() => evaluate('document.querySelector(".browser-caption")?.textContent.includes("Browser recovery") && !document.querySelector(".browser-error")'), 'initial successful page')

  mode = 'drop'
  await evaluate(`window.astraDesktop.browser.navigate(${JSON.stringify(conversationTarget)}, ${JSON.stringify(browserUrl)})`)
  await waitFor(() => evaluate('Boolean(document.querySelector(".browser-error"))'), 'connection error')
  const errorLayout = await evaluate(`(() => {
    const panel = document.querySelector('.browser-panel')
    const button = document.querySelector('.browser-error button')
    if (!panel || !button) return null
    const rect = button.getBoundingClientRect()
    return { text: button.textContent.trim(), inside: rect.left >= 0 && rect.right <= innerWidth, overflow: panel.scrollWidth > panel.clientWidth }
  })()`)
  record('错误提示旁显示手动检查按钮且桌面布局无溢出', errorLayout?.text === '手动检查' && errorLayout.inside && !errorLayout.overflow, 1440, 900, JSON.stringify(errorLayout))
  await screenshot('browser-recovery-error.png', 1440, 900)
  await screenshot('browser-recovery-narrow.png', 390, 844)
  const narrowLayout = await evaluate(`(() => {
    const button = document.querySelector('.browser-error button')
    const panel = document.querySelector('.browser-panel')
    if (!button || !panel) return null
    const rect = button.getBoundingClientRect()
    return { inside: rect.left >= 0 && rect.right <= innerWidth, overflow: panel.scrollWidth > panel.clientWidth }
  })()`)
  record('窄屏错误提示和手动检查按钮保持可见且无横向溢出', Boolean(narrowLayout?.inside && !narrowLayout.overflow), 390, 844, JSON.stringify(narrowLayout))
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  mode = 'hold-drop'
  const beforeFailedCheck = requestCount
  await evaluate(`(() => { const button = document.querySelector('.browser-error button'); button.click(); button.click(); })()`)
  await waitFor(() => evaluate('document.querySelector(".browser-error button")?.classList.contains("ant-btn-loading")'), 'manual check loading state')
  record('检查中保留错误提示并显示加载状态', await evaluate('Boolean(document.querySelector(".browser-error")?.textContent.includes("检查中"))'))
  await waitFor(() => evaluate('Boolean(document.querySelector(".browser-error button")) && !document.querySelector(".browser-error button").classList.contains("ant-btn-loading")'), 'failed manual check')
  record('重复点击只发起一次手动检查', requestCount === beforeFailedCheck + 1, 1440, 900, `requests=${requestCount - beforeFailedCheck}`)
  record('检查失败后保留错误并恢复可重试按钮', await evaluate('Boolean(document.querySelector(".browser-error")) && document.querySelector(".browser-error button").textContent.trim() === "手动检查"'))

  mode = 'ok'
  await evaluate('document.querySelector(".browser-error button").click()')
  await waitFor(() => evaluate('!document.querySelector(".browser-error") && document.querySelector(".browser-caption")?.textContent.includes("Browser recovery")'), 'successful manual recovery')
  record('再次检查成功后自动关闭错误提示并恢复页面', true)
  await screenshot('browser-recovery-success.png', 1440, 900)
} catch (error) {
  record('断网错误页手动检查真实 Electron 验收', false, 1440, 900, error instanceof Error ? error.message : String(error))
} finally {
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify({ build, checks, screenshots }, null, 2)}\n`)
  await stop()
  await rm(root, { recursive: true, force: true })
}

console.log(JSON.stringify({ build, checks, screenshots }, null, 2))
process.exitCode = checks.length > 0 && checks.every((item) => item.passed) ? 0 : 1
