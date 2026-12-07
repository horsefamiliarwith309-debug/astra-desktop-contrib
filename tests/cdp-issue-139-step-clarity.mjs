import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const evidence = process.env.QA_EVIDENCE || path.join(appRoot, 'test-evidence', 'issue-139-step-clarity')
const root = await realpath(await mkdtemp('/tmp/astra-issue139-step-clarity-'))
const workspace = path.join(root, 'repo')
const userData = path.join(root, 'user')
const moiState = path.join(root, 'auth.json')
await mkdir(workspace, { recursive: true })
await mkdir(evidence, { recursive: true })
await writeFile(moiState, JSON.stringify({
  version: 1,
  state: 'signed_in',
  astra_url: 'https://synthetic.example.test',
  environment: 'test-deployment',
  subject: 'account-a',
  generation: 'issue-139-generation',
}))

const listener = await import('node:net').then(({ createServer }) => createServer())
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))

const child = spawn(electron, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: undefined,
    TMPDIR: root,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: path.join(root, 'state'),
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: 'https://synthetic.example.test',
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-8_000) })
let socket

async function waitFor(read, label, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  assert.fail(`Timed out waiting for ${label}\n${output}`)
}

try {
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
  const errors = []
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(event.data)
    const resolve = pending.get(frame.id)
    if (resolve) {
      pending.delete(frame.id)
      resolve(frame)
    }
    if (frame.method === 'Runtime.exceptionThrown') errors.push(frame.params)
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
  const screenshot = async (name, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await delay(250)
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.result.data, 'base64'))
  }

  await send('Runtime.enable')
  await send('Page.enable')
  await waitUi('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)', 'desktop shell')
  await evaluate(`(() => {
    const later = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === '稍后设置')
    later?.click()
    const close = [...document.querySelectorAll('.ant-modal-close')].find((item) => item.getBoundingClientRect().width > 0)
    close?.click()
  })()`)
  await waitUi('window.astraDesktop.getSnapshot().then((value) => value.auth.signedIn)', 'synthetic sign-in')
  const added = await call('addWorkspace', workspace)
  await call('activateWorkspace', added.id)
  await call('updateSettings', { permissionMode: 'bypass' })
  const conversation = await call('newConversation')
  await evaluate(`(() => {
    const input = document.querySelector('.composer-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(input, '[phase-checkpoints]')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.composer-send').click()
  })()`)
  await waitUi(`window.astraDesktop.getSnapshot().then((value) => value.runningConversationIds.includes(${JSON.stringify(conversation.id)}))`, 'turn started')
  await waitUi(`window.astraDesktop.getSnapshot().then((value) => !value.runningConversationIds.includes(${JSON.stringify(conversation.id)}))`, 'turn completed', 60_000)

  const current = (await snapshot()).conversations.find((item) => item.id === conversation.id)
  const message = current.messages.find((item) => item.role === 'assistant' && item.steps?.some((step) => step.kind === 'command'))
  const command = message?.steps.find((step) => step.kind === 'command' && step.detail === '$ pnpm test')
  const phaseCheckpoints = current.checkpoints?.filter((item) => item.kind === 'step_completed') || []
  assert(command, 'Synthetic terminal step is missing.')
  assert.equal(command.title, '运行测试：pnpm test')
  assert.equal(phaseCheckpoints.length, 2, 'Expected distinct edit and verification phases.')
  const edit = message.steps.find((step) => step.kind === 'edit')
  const editCheckpoint = phaseCheckpoints.find((item) => item.stepId === edit?.id)
  const checkpoint = phaseCheckpoints.find((item) => item.stepId === command.id)
  assert.equal(editCheckpoint?.label, '阶段完成 · 修改文件')
  assert.equal(checkpoint?.label, '阶段完成 · 运行测试：pnpm test')
  assert(!current.checkpoints.some((item) => item.label === '阶段完成 · 终端命令'), 'Generic checkpoint label remains.')

  await evaluate(`(() => {
    document.querySelector('.run-steps-header')?.click()
    document.querySelector('.task-checkpoint-card')?.scrollIntoView({ block: 'center' })
  })()`)
  await delay(150)
  await evaluate(`document.querySelectorAll('.run-tool-group-header').forEach((item) => item.click())`)
  await waitUi(`[...document.querySelectorAll('.run-step-title')].some((item) => item.textContent.includes('运行测试：pnpm test'))`, 'specific terminal title is visible')
  await waitUi(`document.querySelector('.task-checkpoint-card')?.textContent.includes('阶段完成 · 运行测试：pnpm test')`, 'specific checkpoint title is visible')

  const layouts = []
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await evaluate(`document.querySelector('.task-checkpoint-card')?.scrollIntoView({ block: 'center' })`)
    await screenshot(`checkpoint-${width}`, width, height)
    const layout = await evaluate(`({
      width: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      checkpointVisible: Boolean(document.querySelector('.task-checkpoint-card')?.getBoundingClientRect().width),
      checkpointText: document.querySelector('.task-checkpoint-card')?.textContent || ''
    })`)
    assert.equal(layout.width, width)
    assert(layout.scrollWidth <= width, `Unexpected horizontal overflow at ${width}px: ${layout.scrollWidth}px`)
    assert(layout.checkpointVisible)
    assert(layout.checkpointText.includes('阶段完成 · 运行测试：pnpm test'))
    layouts.push(layout)
  }
  assert.deepEqual(errors, [], `Renderer errors: ${JSON.stringify(errors)}`)
  const result = {
    version: (await snapshot()).astraVersion,
    commandTitle: command.title,
    editCheckpointLabel: editCheckpoint.label,
    checkpointLabel: checkpoint.label,
    layouts: layouts.map(({ width, scrollWidth }) => ({ width, scrollWidth })),
    errors,
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  await writeFile(path.join(evidence, 'failure.txt'), `${error.stack || error}\n${output}\n`)
  throw error
} finally {
  socket?.close()
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await Promise.race([exited, delay(5_000)])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
  }
  await rm(root, { recursive: true, force: true })
}
