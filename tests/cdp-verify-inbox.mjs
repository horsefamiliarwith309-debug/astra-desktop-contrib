import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const runningInElectron = Boolean(process.versions.electron)
const electron = runningInElectron ? process.execPath : (await import('electron')).default

const root = fileURLToPath(new URL('..', import.meta.url))
const output = await realpath(await mkdir(process.env.ASTRA_UI_CHECK_OUTPUT || path.join(root, 'test-evidence', 'ui-inbox'), { recursive: true })
  .then(() => process.env.ASTRA_UI_CHECK_OUTPUT || path.join(root, 'test-evidence', 'ui-inbox')))
const temporary = await mkdtemp(path.join(os.tmpdir(), 'astra-inbox-'))
const userData = path.join(temporary, 'desktop')
const workspace = path.join(temporary, 'project')
const conversations = path.join(userData, 'conversations', 'astra')
await mkdir(conversations, { recursive: true })
await mkdir(workspace)
const now = new Date().toISOString()
const rows = [
  { id: 'qa-current', title: '日常会话', unread: false },
  { id: 'qa-inbox', title: '完成界面验收', unread: true },
  { id: 'qa-inbox-failed', title: '失败结果也应已读', unread: true },
  { id: 'qa-other-inbox', title: '跨工作区完成结果', workspaceId: 'qa-other', unread: true },
].map((item) => ({
  workspaceId: 'qa', source: 'astra', model: 'test-model', createdAt: now, updatedAt: now,
  ...item, sourcePath: path.join(conversations, item.id + '.json'),
  messages: [{
    id: item.id + '-message',
    role: item.id === 'qa-inbox-failed' ? 'system' : 'assistant',
    status: item.id === 'qa-inbox-failed' ? 'failed' : 'completed',
    text: '任务结果已保存。', tools: [], createdAt: now,
  }],
}))
for (const row of rows) await writeFile(row.sourcePath, JSON.stringify({ ...row, version: 1 }))
const otherWorkspace = path.join(temporary, 'other-project')
await mkdir(otherWorkspace)
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [
    { id: 'qa', name: '界面验收项目', path: process.argv.includes('--bridge') ? root : workspace },
    { id: 'qa-other', name: '跨工作区验收项目', path: otherWorkspace },
  ],
  conversations: rows, fileAccessGuideCompleted: true,
  settings: { activeWorkspaceId: 'qa', activeConversationId: rows[0].id, model: 'test-model',
    permissionMode: 'prompt', completionSound: 'off', notificationsEnabled: false, themeMode: 'light' },
}))

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
await new Promise((resolve) => server.close(resolve))
const bridge = process.argv.includes('--bridge')
const bridgeLog = path.join(temporary, 'bridge.json')
const env = { ...process.env, ASTRA_LOCAL_STATE_ROOT: path.join(temporary, 'state'), MOI_AUTH_DIR: path.join(temporary, 'auth'),
  CODEX_HOME: path.join(temporary, 'codex'), ASTRA_DESKTOP_BIN: path.join(root, 'tests/fixtures/fake-notifications-astra.mjs') }
delete env.ELECTRON_RUN_AS_NODE
if (bridge) env.ASTRA_QA_UI_FLOW = bridgeLog
const child = spawn(electron, ['.', '--user-data-dir=' + userData, '--remote-debugging-port=' + port,
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] })
let outputLog = ''
child.stderr.on('data', (data) => { outputLog = (outputLog + data).slice(-4000) })
let socket
let build = 'unconfirmed'
const checks = []
const screenshots = []
const wait = async (predicate, label) => {
  const end = Date.now() + 10_000
  while (Date.now() < end) {
    const value = await predicate()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(label)
}
try {
  const page = await wait(async () => {
    try {
      return (await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(600) }).then((r) => r.json()))
        .find((item) => item.title === 'Astra Desktop')
    } catch { return undefined }
  }, 'Electron renderer unavailable')
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await once(socket, 'open')
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(String(data))
    const request = pending.get(reply.id)
    if (!request) return
    clearTimeout(request.timer)
    pending.delete(reply.id)
    if (reply.error) request.reject(new Error(reply.error.message))
    else request.resolve(reply.result)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const request = ++id
    const timer = setTimeout(() => { pending.delete(request); reject(new Error('CDP timed out: ' + method)) }, 10_000)
    pending.set(request, { resolve, reject, timer })
    socket.send(JSON.stringify({ id: request, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Evaluation failed')
    return result.result.value
  }

  await wait(() => evaluate('Boolean(document.querySelector(".main-header") && window.astraDesktop)'), 'Desktop did not load')
  const snapshot = await wait(() => evaluate('window.astraDesktop.getSnapshot().then((state) => state.astraVersion && state.auth.state === "not_configured" ? state : null)'), 'isolated CLI not ready')
  build = snapshot.build.appVersion + ' @ ' + snapshot.build.commit
  const capture = async (name) => {
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(output, name), Buffer.from(shot.data, 'base64'))
    screenshots.push(name)
  }

  const record = (name, passed, width, height, actual) => checks.push({ name, passed, width, height, actual })
  if (bridge) {
    const result = await evaluate('window.astraDesktop.sendMessage("使用桌面验收用例检查收件箱", [], {workspaceId:"qa",conversationId:"qa-current"}, "queue")')
    if (!result.ok) throw new Error(JSON.stringify(result))
    const deadline = Date.now() + 95_000
    let projected
    while (Date.now() < deadline) {
      projected = await evaluate('window.astraDesktop.getSnapshot().then((s)=>s.conversations.find((c)=>c.id==="qa-current")?.messages.flatMap((m)=>m.attachments?.map((f)=>f.name) || []))')
      if (projected.includes('ui-verification.md')) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    const outcome = await wait(() => readFile(bridgeLog, 'utf8').catch(() => ''), 'bridge did not return a result')
    const decoded = JSON.parse(outcome)
    const expectedFailure = process.argv.includes('--expect-failure')
    const responsiveFailure = decoded.checks.some((check) => check.width === 390 && check.name === '顶部工具栏无横向溢出' && !check.passed)
    const passed = (expectedFailure ? !decoded.passed && responsiveFailure : decoded.passed)
      && projected.includes('ui-verification.md') && projected.includes('header-390.png')
    record('普通会话经工具桥接发布验收结果和截图', passed, 390, 844, JSON.stringify(decoded))
    await evaluate('Array.from(document.querySelectorAll("button")).find((b)=>b.getAttribute("aria-label")==="会话成果").click()')
    await wait(() => evaluate('document.querySelector(".conversation-artifacts-drawer")?.textContent.includes("ui-verification.md")'), 'evidence not visible in artifacts')
    await capture(process.argv.includes('--expect-failure') ? 'published-before.png' : 'published-after.png')
  }

  for (const [width, height] of bridge ? [] : [[390, 844], [1440, 900]]) {
    await evaluate('window.astraDesktop.updateConversationMetadata(["qa-inbox", "qa-inbox-failed", "qa-other-inbox"], {unread:true})')
    await evaluate('window.astraDesktop.selectConversation("qa-current")')
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await wait(() => evaluate('innerWidth === ' + width + ' && Boolean(document.querySelector(".header-task-inbox-badge button"))'), 'viewport did not settle')
    await new Promise((resolve) => setTimeout(resolve, 450))
    const dimensions = await evaluate('({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, toolbarRight: document.querySelector(".header-actions").getBoundingClientRect().right })')
    record('顶部工具栏无横向溢出', dimensions.scrollWidth <= width && dimensions.toolbarRight <= width, width, height, JSON.stringify(dimensions))
    await capture('header-' + width + '.png')
    try {
      await evaluate('document.querySelector(".header-task-inbox-badge button").click()')
      await wait(() => evaluate('document.querySelectorAll(".task-inbox-item").length === 3'), '收件箱未显示全部未读任务')
      await new Promise((resolve) => setTimeout(resolve, 300))
      await capture('inbox-' + width + '.png')

      const closeRect = await evaluate(`(() => {
        const button = document.querySelector('.task-inbox-drawer .ant-drawer-close')
        if (!button) return null
        const rect = button.getBoundingClientRect()
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      })()`)
      if (!closeRect) throw new Error('未找到收件箱左上角关闭按钮')
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...closeRect, button: 'left', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...closeRect, button: 'left', clickCount: 1 })
      await wait(() => evaluate('!document.querySelector(".ant-drawer-open")'), '左上角关闭按钮未关闭收件箱')
      record('真实点击左上角关闭按钮', true, width, height)

      await evaluate('document.querySelector(".header-task-inbox-badge button").click()')
      await wait(() => evaluate('document.querySelectorAll(".task-inbox-item").length === 3'), '重开收件箱后未显示全部未读任务')
      const markAllRead = await evaluate(`(() => {
        const button = [...document.querySelectorAll('.task-inbox-drawer button')]
          .find((item) => item.textContent.includes('通知全部已读'))
        if (!button) return false
        button.click()
        return true
      })()`)
      record('多条未读任务存在时显示批量已读', markAllRead, width, height)
      if (!markAllRead) throw new Error('有多条未读任务时未显示“通知全部已读”')
      await wait(() => evaluate(`window.astraDesktop.getSnapshot().then((snapshot) =>
        snapshot.taskInbox.length === 0 &&
        snapshot.conversations.filter((item) => item.id !== 'qa-current').every((item) => !item.unread)
      )`), '批量已读后仍有未读任务')
      record('多条及跨工作区结果全部已读', true, width, height)
      await capture('inbox-' + width + '-all-read.png')

      await evaluate('document.querySelector(".task-inbox-drawer .ant-drawer-close").click()')
      await wait(() => evaluate('!document.querySelector(".ant-drawer-open")'), '批量已读后无法关闭收件箱')
      await evaluate('document.querySelector(".header-task-inbox-badge button").click()')
      await wait(() => evaluate('document.querySelector(".task-inbox-drawer")?.textContent.includes("没有待处理的任务")'), '重开面板后未读任务复现')
      record('重开面板保持全部已读', true, width, height)

      await evaluate('window.astraDesktop.updateConversationMetadata(["qa-inbox"], {unread:true})')
      await wait(() => evaluate('document.querySelectorAll(".task-inbox-item").length === 1'), '单项导航测试数据未恢复')
      await evaluate('document.querySelector(".task-inbox-item").click()')
      await wait(() => evaluate('window.astraDesktop.getSnapshot().then((s) => s.settings.activeConversationId === "qa-inbox")'), '未进入对应任务')
      record('打开收件箱并进入对应任务', true, width, height)

      await evaluate('window.astraDesktop.updateConversationMetadata(["qa-inbox"], {unread:true})')
      await wait(() => evaluate('window.astraDesktop.getSnapshot().then((s) => s.taskInbox.some((item) => item.conversationId === "qa-inbox"))'), '旧记录自动已读测试数据未恢复')
      await evaluate(`window.astraDesktop.reportDisplayedConversation("qa-inbox", ${JSON.stringify(snapshot.authRevision)})`)
      await wait(() => evaluate(`window.astraDesktop.getSnapshot().then((s) =>
        !s.conversations.find((item) => item.id === 'qa-inbox')?.unread &&
        !s.taskInbox.some((item) => item.conversationId === 'qa-inbox')
      )`), '旧记录在当前窗口显示后未自动已读')
      record('旧记录当前窗口自动已读', true, width, height)
    } catch (error) {
      record('收件箱交互回归', false, width, height, error.message)
    }
  }
} catch (error) {
  console.error(error.message, outputLog)
  checks.push({ name: '启动并运行本地 Electron', passed: false, width: 390, height: 844, actual: error.message })
} finally {
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ build, checks, screenshots }, null, 2) + '\n')
  socket?.close()
  if (child.exitCode === null && !child.signalCode) {
    const stopped = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 2000)
    await stopped
    clearTimeout(timer)
  }
  if (!process.env.ASTRA_QA_KEEP) await rm(temporary, { recursive: true, force: true })
  else console.log('Fixture directory: ' + temporary)
}
console.log(JSON.stringify({ build, checks, screenshots }, null, 2))
process.exitCode = checks.length && checks.every((item) => item.passed) ? 0 : 1
