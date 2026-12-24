import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const electron = path.join(appRoot, 'node_modules', 'electron', 'dist',
  (await readFile(path.join(appRoot, 'node_modules', 'electron', 'path.txt'), 'utf8')).trim())
const root = await mkdtemp('/tmp/astra-subagent-restart-')
const userData = path.join(root, 'user-data')
const localState = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const statePath = path.join(root, 'session.json')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'subagent-restart')
await Promise.all([
  mkdir(userData, { recursive: true }),
  mkdir(localState, { recursive: true }),
  mkdir(workspace, { recursive: true }),
  mkdir(evidence, { recursive: true }),
])

const createdAt = '2026-12-24T00:00:00.000Z'
const message = (id, runId, role, text, itemSeq) => ({
  session_id: 'fake-subagent-session', run_id: runId, item_seq: itemSeq, source_event_id: id,
  role, content: text, created_at: createdAt,
})
const state = {
  session_id: 'fake-subagent-session',
  run_tree: {
    runs: [
      { run_id: 'root-run', depth: 0, status: 'completed', created_at: createdAt },
      { run_id: 'child-run-a', parent_run_id: 'root-run', depth: 1, status: 'paused', agent_name: '恢复布局检查', created_at: createdAt },
      { run_id: 'child-run-b', parent_run_id: 'root-run', depth: 1, status: 'paused', agent_name: '保留交互检查', created_at: createdAt },
    ],
  },
  transcript: {
    items: [
      message('task-a', 'child-run-a', 'user', '检查布局并保留已完成的第一步', 1),
      message('progress-a', 'child-run-a', 'assistant', '第一步已完成，等待从原运行继续。', 2),
      message('task-b', 'child-run-b', 'user', '保持另一个子智能体暂停', 3),
    ],
  },
  run_projections: [],
}
const saveState = () => writeFileSync(statePath, JSON.stringify(state))
saveState()

const calls = []
const json = (response, body) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const api = createHttpServer((request, response) => {
  calls.push(`${request.method} ${request.url}`)
  const match = /^\/astra\/chat\/runs\/(child-run-[ab])(\/resume)?$/.exec(request.url || '')
  if (!match) {
    response.writeHead(404).end()
    return
  }
  const run = state.run_tree.runs.find((item) => item.run_id === match[1])
  if (request.method === 'GET' && !match[2]) {
    json(response, {
      run_id: run.run_id,
      session_id: state.session_id,
      parent_run_id: run.parent_run_id,
      status: run.status,
    })
    return
  }
  if (request.method === 'POST' && match[1] === 'child-run-a' && match[2] === '/resume' && run.status === 'paused') {
    run.status = 'running'
    saveState()
    json(response, { run_id: run.run_id, status: 'running', previous_status: 'paused', disposition: 'applied' })
    return
  }
  response.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid transition' }))
})
api.listen(0, '127.0.0.1')
await once(api, 'listening')
const apiAddress = api.address()
if (!apiAddress || typeof apiAddress === 'string') throw new Error('Unable to allocate API port')
const astraUrl = `http://127.0.0.1:${apiAddress.port}/astra`

const portServer = createNetServer().listen(0, '127.0.0.1')
await once(portServer, 'listening')
const portAddress = portServer.address()
if (!portAddress || typeof portAddress === 'string') throw new Error('Unable to allocate CDP port')
const port = portAddress.port
await new Promise((resolve) => portServer.close(resolve))

const subagent = (id, runId, name, description, messages) => ({
  id,
  workspaceId: 'workspace',
  title: name,
  model: 'test-model',
  messages,
  createdAt,
  updatedAt: createdAt,
  source: 'astra',
  sideTask: true,
  parentId: 'parent',
  moiOwner: JSON.stringify(['synthetic', 'fixture']),
  subagent: { name, description, status: 'paused', stepId: `step-${id}`, runId, parentRunId: 'root-run' },
})
await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ name: 'subagent-restart-fixture', private: true }))
const seededStore = {
  workspaces: [{ id: 'workspace', path: workspace, name: 'Subagent restart QA' }],
  conversations: [{
    id: 'parent', workspaceId: 'workspace', title: '子智能体恢复验收', model: 'test-model', messages: [],
    createdAt, updatedAt: createdAt, runtimeId: 'fake-subagent-session', moiOwner: JSON.stringify(['synthetic', 'fixture']),
  }],
  subagents: [
    subagent('child-a', 'child-run-a', '恢复布局检查', '验证原运行恢复', [
      { id: 'task-a', role: 'user', text: '检查布局并保留已完成的第一步', createdAt, status: 'completed', tools: [] },
      { id: 'progress-a', role: 'assistant', text: '第一步已完成，等待从原运行继续。', createdAt, status: 'completed', tools: [] },
    ]),
    subagent('child-b', 'child-run-b', '保留交互检查', '验证同批隔离', [
      { id: 'task-b', role: 'user', text: '保持另一个子智能体暂停', createdAt, status: 'completed', tools: [] },
    ]),
  ],
  works: [],
  settings: { activeWorkspaceId: 'workspace', activeConversationId: 'parent', model: 'test-model', permissionMode: 'prompt' },
  fileAccessGuideCompleted: true,
}
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify(seededStore))
const snapshotRoot = path.join(userData, 'conversations', 'astra')
await mkdir(snapshotRoot, { recursive: true })
for (const conversation of [...seededStore.conversations, ...seededStore.subagents]) {
  await writeFile(path.join(snapshotRoot, `${conversation.id}.json`), JSON.stringify({
    version: 1,
    source: 'astra',
    id: conversation.id,
    title: conversation.title,
    model: conversation.model,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messages: conversation.messages,
  }))
}

let child
let socket
let output = ''
let build = 'unconfirmed'
const checks = []
const screenshots = []
const rendererErrors = []
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const record = (name, passed, actual) => checks.push({ name, passed, ...(actual === undefined ? {} : { actual: String(actual) }) })
async function waitFor(test, label, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await test()
    if (value) return value
    await sleep(150)
  }
  throw new Error(`Timeout: ${label}\n${output}`)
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
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-subagent-restart-astra.mjs'),
    ASTRA_FAKE_SUBAGENT_STATE: statePath,
    ASTRA_FAKE_SUBAGENT_ASTRA_URL: astraUrl,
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
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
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
  const snapshot = () => evaluate('window.astraDesktop.getSnapshot()')
  const capture = async (name, width = 1440, height = 900) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await sleep(250)
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, name), Buffer.from(result.data, 'base64'))
    screenshots.push(name)
  }
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(() => evaluate('Boolean(document.querySelector(".desktop-shell"))'), 'desktop shell')
  let initial
  try {
    initial = await waitFor(async () => {
      const value = await snapshot()
      return value.subagents?.length === 2 && value.controllableSubagentIds?.length === 2 ? value : false
    }, 'persisted paused subagents are controllable after cold start')
  } catch (error) {
    const value = await snapshot()
    record('冷启动准入诊断', false, JSON.stringify({
      activeConversationId: value.settings?.activeConversationId,
      conversations: value.conversations?.map((item) => ({ id: item.id, parentId: item.parentId, runtimeId: item.runtimeId })),
      subagents: value.subagents?.map((item) => ({ id: item.id, parentId: item.parentId, status: item.subagent?.status, runId: item.subagent?.runId })),
      controllableSubagentIds: value.controllableSubagentIds,
      body: await evaluate('document.body.innerText'),
    }))
    throw error
  }
  build = initial.build ? `${initial.build.appVersion} @ ${initial.build.commit}` : 'development'
  record('冷启动后两个持久化暂停子智能体均可控制', initial.subagents.every((item) => item.subagent.status === 'paused'))
  record('冷启动后保留原子智能体身份', initial.subagents.every((item) => item.subagent.runId && item.subagent.parentRunId === 'root-run'))

  await evaluate(`(() => {
    const button = document.querySelector('#subagent-rail-button-child-a');
    if (!button) throw new Error('Subagent rail button not found');
    button.click();
  })()`)
  await waitFor(() => evaluate('document.querySelector(".subagent-detail-panel")?.textContent.includes("继续工作")'), 'resume action', 5000)
    .catch(async (error) => {
      record('详情渲染诊断', false, JSON.stringify({
        button: await evaluate('document.querySelector("#subagent-rail-button-child-a")?.outerHTML'),
        panel: await evaluate('document.querySelector(".subagent-detail-panel")?.textContent'),
        body: await evaluate('document.body.innerText'),
      }))
      throw error
    })
  record('暂停详情显示可恢复状态和继续入口', await evaluate('document.querySelector(".subagent-detail-panel").textContent.includes("已暂停 · 可继续")'))
  record('暂停详情保留已有工作记录', await evaluate('document.querySelector(".subagent-detail-panel").textContent.includes("第一步已完成")'))
  await capture('subagent-restart-paused-1440.png')
  await capture('subagent-restart-paused-390.png', 390, 844)
  record('390px 视口无横向溢出', await evaluate('document.body.scrollWidth <= innerWidth'), await evaluate('document.body.scrollWidth'))
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  const before = await snapshot()
  await evaluate(`(() => {
    const panel = document.querySelector('.subagent-detail-panel');
    const button = [...panel.querySelectorAll('button')].find((item) => item.textContent.trim() === '继续工作');
    if (!button) throw new Error('Resume button not found');
    button.click();
  })()`)
  const resumed = await waitFor(async () => {
    const value = await snapshot()
    return value.subagents.find((item) => item.id === 'child-a')?.subagent.status === 'running' ? value : false
  }, 'selected child resumed')
  const childA = resumed.subagents.find((item) => item.id === 'child-a')
  const childB = resumed.subagents.find((item) => item.id === 'child-b')
  record('继续后仅选中的子智能体恢复运行', childA.subagent.status === 'running' && childB.subagent.status === 'paused')
  record('继续复用原 run 和父 run', childA.subagent.runId === 'child-run-a' && childA.subagent.parentRunId === 'root-run')
  record('继续后原工作记录仍可查看', childA.messages.some((item) => item.text === '第一步已完成，等待从原运行继续。'))
  record('继续没有创建新会话或新子智能体', resumed.conversations.length === before.conversations.length && resumed.subagents.length === before.subagents.length)
  const mutations = calls.filter((item) => !item.startsWith('GET '))
  record('网络层面只有目标 run 的 resume 变更', mutations.length === 1 && mutations[0] === 'POST /astra/chat/runs/child-run-a/resume', mutations.join(', '))
  await waitFor(() => evaluate('document.querySelector(".subagent-detail-panel")?.textContent.includes("运行中")'), 'resumed detail status')
  await capture('subagent-restart-resumed-1440.png')
  record('验收期间 renderer 无错误', rendererErrors.length === 0, JSON.stringify(rendererErrors))
} catch (error) {
  record('验收脚本执行完成', false, error instanceof Error ? error.stack || error.message : String(error))
} finally {
  await stop()
  await new Promise((resolve) => api.close(resolve))
  const report = { version: 1, build, checks, screenshots, calls, rendererErrors }
  await writeFile(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2))
  await rm(root, { recursive: true, force: true })
  console.log(JSON.stringify({ build, passed: checks.every((item) => item.passed), checks, screenshots, calls }, null, 2))
  if (checks.some((item) => !item.passed)) process.exitCode = 1
}
