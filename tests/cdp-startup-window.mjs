import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const electron = path.join(
  appRoot,
  'node_modules',
  'electron',
  'dist',
  (await readFile(path.join(appRoot, 'node_modules', 'electron', 'path.txt'), 'utf8')).trim(),
)
const root = await mkdtemp('/tmp/astra-startup-window-ipc-')
const userData = path.join(root, 'user-data')
const localState = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'startup-window-ipc')
await Promise.all([
  mkdir(userData, { recursive: true }),
  mkdir(localState, { recursive: true }),
  mkdir(workspace, { recursive: true }),
  mkdir(evidence, { recursive: true }),
])
await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ name: 'startup-window-ipc-fixture', private: true }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'Startup QA' }],
  conversations: [],
  works: [],
  settings: { activeWorkspaceId: 'workspace', activeConversationId: null, model: 'test-model', permissionMode: 'prompt' },
  fileAccessGuideCompleted: true,
}))

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
if (!address || typeof address !== 'object') throw new Error('Unable to allocate CDP port')
const port = address.port
await new Promise((resolve) => server.close(resolve))

let child
let socket
let output = ''
let build = 'unconfirmed'
const checks = []
const screenshots = []
const rendererErrors = []
const record = (name, passed, width = 1440, height = 900, actual) => {
  checks.push({ name, passed, width, height, ...(actual === undefined ? {} : { actual: String(actual) }) })
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(test, label, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await test()
    if (value) return value
    await sleep(150)
  }
  throw new Error(`Timeout: ${label}\n${output}`)
}
async function pageTargets() {
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
  return targets.filter((item) => item.type === 'page' && item.title === 'Astra Desktop')
}
async function stop() {
  socket?.close()
  if (child && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, sleep(3000)])
    if (child.exitCode === null && !child.signalCode) {
      child.kill('SIGKILL')
      await exited
    }
  }
}

try {
  const env = {
    ...process.env,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: localState,
    TMPDIR: root,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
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
      return (await pageTargets())[0]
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
    if (frame.method === 'Runtime.exceptionThrown') rendererErrors.push(frame.params)
    if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') rendererErrors.push(frame.params)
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
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(() => evaluate('Boolean(document.querySelector(".desktop-shell"))'), 'desktop shell')

  const snapshot = await evaluate('window.astraDesktop.getSnapshot()')
  build = snapshot.build ? `${snapshot.build.appVersion} @ ${snapshot.build.commit}` : 'development'
  const automationState = await evaluate('window.astraDesktop.getAutomationState()')
  record(
    'astra:getAutomationState 在真实 renderer 中成功返回',
    automationState?.mode === 'idle' && automationState?.error === '',
    1440,
    900,
    JSON.stringify(automationState),
  )

  await sleep(1500)
  const targets = await pageTargets()
  record('冷启动稳定后仅有一个 Astra Desktop 页面', targets.length === 1, 1440, 900, `page count=${targets.length}`)

  const body = await evaluate('document.body.innerText')
  const serializedErrors = JSON.stringify(rendererErrors)
  const missingHandler = "No handler registered for 'astra:getAutomationState'"
  record(
    '页面及 renderer 日志不含目标 IPC 未注册错误',
    !body.includes(missingHandler) && !serializedErrors.includes(missingHandler) && !output.includes(missingHandler),
    1440,
    900,
    `renderer errors=${rendererErrors.length}`,
  )
  record('启动页未显示操作失败错误条', await evaluate('!document.querySelector(".error-alert")'))

  await sleep(250)
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'startup-window-ipc.png'), Buffer.from(capture.data, 'base64'))
  screenshots.push('startup-window-ipc.png')
} catch (error) {
  record('启动窗口与 IPC 本地 Electron 验收', false, 1440, 900, error instanceof Error ? error.message : String(error))
} finally {
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify({ build, checks, screenshots }, null, 2)}\n`)
  await stop()
  await rm(root, { recursive: true, force: true })
}

console.log(JSON.stringify({ build, checks, screenshots }, null, 2))
process.exitCode = checks.length > 0 && checks.every((item) => item.passed) ? 0 : 1
