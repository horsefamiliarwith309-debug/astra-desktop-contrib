import { execFile, spawn } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Transform } from 'node:stream'
import { dump, load } from 'js-yaml'
import { installedProcessPattern } from './release-utils.mjs'

const execute = promisify(execFile)
const appPathInput = process.env.ASTRA_UPDATE_APP_PATH
const feedDir = process.env.ASTRA_UPDATE_FEED_DIR
const expectedVersion = process.env.ASTRA_UPDATE_EXPECTED_VERSION
const acceptanceRoot = process.env.ASTRA_UPDATE_ACCEPTANCE_ROOT
if (!appPathInput || !feedDir || !expectedVersion || !acceptanceRoot) {
  throw new Error('ASTRA_UPDATE_APP_PATH, ASTRA_UPDATE_FEED_DIR, ASTRA_UPDATE_EXPECTED_VERSION and ASTRA_UPDATE_ACCEPTANCE_ROOT are required.')
}
const appPath = await realpath(appPathInput)
const scenario = process.argv[2] ?? 'blocked'
if (!['blocked', 'clean', 'rollback', 'publisher', 'recovery'].includes(scenario)) throw new Error(`Unknown update acceptance scenario: ${scenario}`)
const preview = process.env.ASTRA_UPDATE_ACCEPTANCE_PREVIEW === '1'
const previewRepository = '/test-owner/astra-desktop'
const previewFeedPath = `${previewRepository}/releases/latest/download`
const manifest = load(await readFile(path.join(feedDir, 'latest-mac.yml'), 'utf8'))
const versionedAssetPath = `${previewRepository}/releases/download/v${manifest.version}/`
let servedManifest
let wrongRepositoryManifest

const evidenceDir = path.join(acceptanceRoot, 'evidence')
const stateDir = path.join(acceptanceRoot, 'state')
const electronDir = path.join(acceptanceRoot, 'electron')
const homeDir = path.join(acceptanceRoot, 'home')
await mkdir(evidenceDir, { recursive: true })
await mkdir(stateDir, { recursive: true })
await mkdir(electronDir, { recursive: true })
await mkdir(homeDir, { recursive: true })

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', resolve)
    server.once('error', reject)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  await new Promise((resolve) => server.close(resolve))
  if (!port) throw new Error('无法分配验收端口。')
  return port
}

async function appPids() {
  try {
    const { stdout } = await execute('pgrep', ['-f', installedProcessPattern(appPath)])
    const pids = stdout.trim().split(/\r?\n/).filter(Boolean).map(Number)
    const commands = await Promise.all(pids.map(async (pid) => {
      try {
        const { stdout: command } = await execute('ps', ['-ww', '-p', String(pid), '-o', 'command='])
        return command
      } catch {
        return ''
      }
    }))
    return pids.filter((_pid, index) => !commands[index].includes('update-restart.mjs'))
  } catch {
    return []
  }
}

let corruptUpdate = scenario === 'blocked'
let serveWrongRepository = preview && scenario === 'blocked'
const requests = []
const redirects = []
const server = createServer(async (request, response) => {
  try {
    if (!['GET', 'HEAD'].includes(request.method || '')) {
      response.writeHead(405).end()
      return
    }
    let pathname = decodeURIComponent(new URL(request.url || '/', 'http://127.0.0.1').pathname)
    if (preview) {
      if (pathname === `${previewFeedPath}/latest-mac.yml`) {
        const location = `${versionedAssetPath}latest-mac.yml`
        redirects.push({ from: pathname, location })
        response.writeHead(302, { Location: location }).end()
        return
      }
      if (pathname.startsWith(versionedAssetPath)) {
        const location = `/release-assets/${path.basename(pathname)}`
        redirects.push({ from: pathname, location })
        response.writeHead(302, { Location: location }).end()
        return
      }
      if (!pathname.startsWith('/release-assets/')) {
        response.writeHead(404).end()
        return
      }
      pathname = pathname.slice('/release-assets'.length)
    }
    if (pathname === '/latest-mac.yml') {
      requests.push({ method: request.method, file: 'latest-mac.yml' })
      const body = serveWrongRepository ? wrongRepositoryManifest : servedManifest
      response.writeHead(200, { 'Content-Type': 'text/yaml' }).end(request.method === 'HEAD' ? undefined : body)
      return
    }
    const filePath = path.resolve(feedDir, pathname.replace(/^\/+/, ''))
    if (filePath !== path.resolve(feedDir) && !filePath.startsWith(`${path.resolve(feedDir)}${path.sep}`)) {
      response.writeHead(403).end()
      return
    }
    const details = await stat(filePath)
    if (!details.isFile()) {
      response.writeHead(404).end()
      return
    }
    requests.push({ method: request.method, file: path.relative(feedDir, filePath) })
    response.writeHead(200, { 'Content-Length': details.size, 'Content-Type': filePath.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream' })
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    let stream = createReadStream(filePath)
    if (corruptUpdate && filePath.endsWith('.zip')) {
      let changed = false
      stream = stream.pipe(new Transform({
        transform(chunk, _encoding, callback) {
          if (!changed && chunk.length > 0) {
            chunk[0] ^= 0xff
            changed = true
          }
          callback(null, chunk)
        },
      }))
    }
    stream.pipe(response)
  } catch {
    requests.push({ method: request.method, file: request.url, status: 404 })
    response.writeHead(404).end()
  }
})
await new Promise((resolve, reject) => {
  server.listen(0, '127.0.0.1', resolve)
  server.once('error', reject)
})
const serverPort = server.address().port
const origin = `http://127.0.0.1:${serverPort}`
const feedUrl = preview ? origin + previewFeedPath : origin
function fixtureAssetUrl(url) {
  const name = decodeURIComponent(path.basename(new URL(url, origin).pathname))
  return preview ? `${origin}${versionedAssetPath}${name}` : name
}
for (const entry of manifest.files) entry.url = fixtureAssetUrl(entry.url)
manifest.path = fixtureAssetUrl(manifest.path)
servedManifest = dump(manifest)
wrongRepositoryManifest = servedManifest.replace(manifest.files[0].url, manifest.files[0].url.replace(previewRepository, '/other-owner/astra-desktop'))
const debuggingPort = await freePort()
let socket

async function targets() {
  return fetch(`http://127.0.0.1:${debuggingPort}/json/list`, { signal: AbortSignal.timeout(1_000) }).then((response) => response.json())
}

async function waitForTarget(previousId = '') {
  for (let attempt = 0; attempt < 480; attempt++) {
    try {
      const target = (await targets()).find((item) => item.type === 'page' && item.title === 'Astra Desktop' && item.id !== previousId)
      if (target) return target
    } catch {
      // The old renderer may be gone before the updater relaunches it.
    }
    await delay(250)
  }
  throw new Error('Astra Desktop 渲染进程未在预期时间内启动。')
}

async function connect(target) {
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let nextId = 1
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.id && pending.has(frame.id)) {
      const { resolve, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      frame.error ? reject(new Error(JSON.stringify(frame.error))) : resolve(frame.result)
    }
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
  const waitFor = async (expression, message, timeout = 120_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await evaluate(expression)) return
      await delay(200)
    }
    throw new Error(message)
  }
  const screenshot = async (name, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await delay(300)
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidenceDir, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const clickButton = async (text, selector = '.update-banner button') => {
    const buttonCenter = `(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((item) => item.textContent.replace(/\\s/g, '') === ${JSON.stringify(text.replace(/\s/g, ''))} && !item.disabled && item.getBoundingClientRect().width > 0)
      if (!button) return null
      const { x, y, width, height } = button.getBoundingClientRect()
      const center = { x: x + width / 2, y: y + height / 2 }
      return document.elementFromPoint(center.x, center.y)?.closest('button') === button ? center : null
    })()`
    await waitFor(buttonCenter, `按钮不可用：${text}`)
    const center = await evaluate(buttonCenter)
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...center, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...center, button: 'left', clickCount: 1 })
  }
  await send('Runtime.enable')
  await send('Page.enable')
  return { evaluate, waitFor, screenshot, send, clickButton }
}

async function quitAcceptanceApp() {
  for (const pid of await appPids()) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  for (let attempt = 0; attempt < 80; attempt++) {
    if ((await appPids()).length === 0) return
    await delay(250)
  }
}

async function waitForInstallerCleanup() {
  for (let attempt = 0; attempt < 480; attempt++) {
    const entries = await readdir(path.dirname(appPath))
    if (!entries.some((entry) => entry.startsWith('.astra-desktop-update-') || entry.startsWith('Astra Desktop.app.backup-'))) return
    await delay(250)
  }
  throw new Error('更新安装器未清理临时目录或旧版本备份。')
}

try {
  if ((await appPids()).length > 0) throw new Error('验收应用已有实例在运行，已停止以避免覆盖。')
  const acceptanceApp = spawn(path.join(appPath, 'Contents', 'MacOS', 'Astra Desktop'), [
    `--remote-debugging-port=${debuggingPort}`, `--user-data-dir=${electronDir}`,
  ], {
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      HOME: homeDir,
      ASTRA_LOCAL_STATE_ROOT: stateDir,
      ASTRA_DESKTOP_UPDATE_FEED_URL: feedUrl,
      ASTRA_DESKTOP_BIN: fileURLToPath(new URL('../tests/fixtures/fake-astra.mjs', import.meta.url)),
      PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
      ASTRA_FAKE_TURN_DELAY_MS: '10000',
      ASTRA_FAKE_TURN_LOG: path.join(evidenceDir, 'turns.jsonl'),
    },
  })
  acceptanceApp.unref()
  const initialTarget = await waitForTarget()
  let client = await connect(initialTarget)
  await client.waitFor('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)', '工作台未加载。')
  await client.waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => Boolean(snapshot.astraVersion) && ['signed_in', 'not_configured'].includes(snapshot.auth.state))`, 'fake Astra 未就绪。')
  if (await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.fileAccess.showGuide)')) {
    await client.clickButton('稍后设置', '.file-access-dismiss')
    await client.waitFor('!document.querySelector(".file-access-dismiss")?.offsetWidth', '文稿权限引导尚未关闭。')
  }
  const initial = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => ({ build: snapshot.build, update: snapshot.update }))')
  if (initial.build.appVersion === expectedVersion) throw new Error('验收基线版本不能与目标版本相同。')
  let rejectedWrongRepository = false
  if (serveWrongRepository) {
    await client.waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update?.phase === "error")', '未拒绝引用其他仓库的更新清单。')
    const invalid = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update)')
    if (!invalid.error?.includes('缺少预期的版本附件') || invalid.canDownload
      || requests.some((request) => request.file.endsWith('.zip'))) {
      throw new Error(`拒绝其他仓库时出现意外的更新状态或 ZIP 请求：${JSON.stringify(invalid)}`)
    }
    rejectedWrongRepository = true
    serveWrongRepository = false
    await client.evaluate('window.astraDesktop.checkForUpdates()')
  }
  await client.waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update?.phase === 'available' && snapshot.update?.availableVersion === ${JSON.stringify(expectedVersion)})`, '启动时自动检查未发现目标版本。')
  const afterAutoCheck = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update)')
  if (requests.some((request) => request.file.endsWith('.zip'))) throw new Error('启动检查阶段发生了自动下载。')

  await client.waitFor('Boolean(document.querySelector(".sidebar-update-hint"))', '左下角没有显示升级提示。')
  if (await client.evaluate('Boolean(document.querySelector(".update-banner"))')) throw new Error('正常升级提示不应占用顶部横幅。')
  const initialPids = await appPids()
  if (initialPids.length !== 1) throw new Error(`验收基线实例数量异常：${initialPids.length}`)
  await client.screenshot('update-available-1440', 1440, 900)
  await client.evaluate('document.querySelector(".sidebar-update-hint").focus()')
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  const confirmVisible = `Boolean([...document.querySelectorAll('[role="dialog"]')].find((item) => item.getBoundingClientRect().width && item.textContent.includes("确认升级 Astra Desktop")))`
  await client.waitFor(confirmVisible, '键盘操作没有打开升级确认。')
  const confirmation = await client.evaluate(`Array.from(document.querySelectorAll('[role="dialog"]')).find((item) => item.getBoundingClientRect().width && item.textContent.includes("确认升级 Astra Desktop")).textContent`)
  if (!confirmation.includes(initial.build.appVersion) || !confirmation.includes(expectedVersion)) throw new Error('确认窗口缺少当前或目标版本。')
  await client.screenshot('update-confirm-1440', 1440, 900)
  await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await client.waitFor(`!(${confirmVisible})`, 'Escape 未取消确认。')
  await client.waitFor('document.activeElement?.classList.contains("sidebar-update-hint")', '取消后焦点没有回到升级提示。')
  await client.screenshot('update-mobile-before-navigation', 390, 844)
  await client.clickButton('', 'button[aria-label="打开导航"]')
  await client.waitFor('Boolean(document.querySelector(".drawer-navigation .sidebar-update-hint")?.offsetWidth)', '窄屏导航未显示升级提示。')
  await client.screenshot('update-available-390', 390, 844)
  const narrow = await client.evaluate(`(() => {
    const hint = document.querySelector('.drawer-navigation .sidebar-update-hint').getBoundingClientRect()
    return { viewport: innerWidth, rootWidth: document.documentElement.scrollWidth, left: hint.left, right: hint.right, width: hint.width, height: hint.height }
  })()`)
  if (narrow.viewport !== 390 || narrow.rootWidth !== 390 || narrow.left < 0 || narrow.right > 390 || narrow.width > 90 || narrow.height > 28) throw new Error(`窄屏升级提示尺寸或边界异常：${JSON.stringify(narrow)}`)
  await client.clickButton('升级', '.sidebar-update-hint')
  await client.waitFor(confirmVisible, '点击没有打开确认窗口。')
  await client.screenshot('update-confirm-390', 390, 844)
  await client.clickButton('暂不更新', '[role="dialog"] button')
  await client.waitFor(`!(${confirmVisible})`, '未取消升级。')
  if (requests.some((request) => request.file.endsWith('.zip')) || (await appPids())[0] !== initialPids[0]) throw new Error('确认前或取消时发生下载或重启。')
  await client.screenshot('update-available-1440', 1440, 900)
  await client.evaluate(`window.astraDesktop.updateSettings({ themeMode: 'dark' })`)
  await client.screenshot('update-available-dark-1440', 1440, 900)
  const confirmUpdate = async () => {
    await client.clickButton('升级', '.sidebar-update-hint')
    await client.waitFor(confirmVisible, '未显示更新确认。')
    await client.clickButton('确认更新并重启', '[role="dialog"] button')
  }
  let checksumFailure
  let recoveryConversationId = ''
  if (scenario === 'blocked') {
    await confirmUpdate()
    await client.waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update?.phase === "error")', '损坏更新包未被拒绝。')
    const state = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update)')
    if (!state.availableVersion || state.canInstall || !state.error?.toLowerCase().includes('checksum')) {
      throw new Error(`损坏包错误状态不正确：${JSON.stringify(state)}`)
    }
    checksumFailure = state.error
    await client.screenshot('update-checksum-error', 1440, 900)

    corruptUpdate = false
    const draft = '一键更新验收用未发送草稿'
    const composer = 'textarea.composer-input'
    await client.waitFor(`(() => {
      const input = document.querySelector(${JSON.stringify(composer)})
      return Boolean(input && !input.disabled && !input.closest('.desktop-shell[inert]'))
    })()`, '输入框未就绪。', 10_000).catch(async (error) => {
      const diagnostic = await client.evaluate(`window.astraDesktop.getSnapshot().then((snapshot) => ({
        auth: snapshot.auth,
        authRevision: snapshot.authRevision,
        astraVersion: snapshot.astraVersion,
        activeConversationId: snapshot.settings.activeConversationId,
        input: (() => {
          const element = document.querySelector(${JSON.stringify(composer)})
          return { disabled: element?.disabled, inert: Boolean(element?.closest('.desktop-shell[inert]')) }
        })(),
      }))`)
      throw new Error(`${error.message} ${JSON.stringify(diagnostic)}`)
    })
    await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).focus()`)
    await client.send('Input.insertText', { text: draft })
    await client.waitFor(`document.querySelector(${JSON.stringify(composer)}).value === ${JSON.stringify(draft)}`, '未写入验收草稿。')
    await confirmUpdate()
    await client.waitFor(`document.body.textContent.includes('请先处理未发送的消息或附件')`, '草稿没有阻止自动重启。')
    const blockedState = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update)')
    if (!blockedState.canInstall || (await appPids())[0] !== initialPids[0]) throw new Error('草稿阻止重启后没有保留原进程或已下载的包。')
    await client.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(composer)})
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '')
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }))
    })()`)
    await client.waitFor(`document.querySelector(${JSON.stringify(composer)}).value === ''`, '未清空验收草稿。')
  }
  if (scenario === 'recovery') {
    await client.evaluate(`window.astraDesktop.sendMessage('[hold] 一键更新验收任务')`)
    await client.waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.runningConversationIds.length === 1)', '测试任务未运行。')
    recoveryConversationId = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.runningConversationIds[0])')
    await confirmUpdate()
  }

  const zipRequestsBeforeClick = requests.filter((request) => request.file.endsWith('.zip')).length
  if (scenario !== 'recovery') await confirmUpdate()
  if (scenario === 'publisher') {
    await client.waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update?.canInstall && Boolean(snapshot.update.error))', '临时签名的更新未被正式验证策略拒绝。')
    const failed = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update.error)')
    if (!failed?.includes('code failed to satisfy specified code requirement')) {
      throw new Error(`签名验证未返回预期的证书拒绝：${failed}`)
    }
    if ((await appPids())[0] !== initialPids[0]) throw new Error('签名拒绝后原进程已经退出。')
    await waitForInstallerCleanup()
    const result = { verified: true, scenario, failed, requests }
    await writeFile(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
    console.log(JSON.stringify(result, null, 2))
  } else {
    socket?.close()
    const restartedTarget = await waitForTarget(initialTarget.id)
    client = await connect(restartedTarget)
    await client.waitFor('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)', '升级后的工作台未加载。')
    const restarted = await client.evaluate('window.astraDesktop.getSnapshot().then((snapshot) => ({ build: snapshot.build, update: snapshot.update, themeMode: snapshot.settings.themeMode }))')
    if (restarted.themeMode !== 'dark') throw new Error('应用重启没有保留本地设置。')
    const wantedVersion = scenario === 'rollback' ? initial.build.appVersion : expectedVersion
    if (restarted.build.appVersion !== wantedVersion) throw new Error(`重启版本不正确：${restarted.build.appVersion}`)
    if (scenario === 'rollback') {
      await client.waitFor(`document.querySelector('.update-banner')?.textContent.includes('上次更新失败')`, '恢复旧版后没有显示安装失败。')
      const failure = await readFile(path.join(electronDir, 'update-last-error.log'), 'utf8')
      if (!failure.includes('新版在窗口就绪前退出')) throw new Error(`未保存启动失败的诊断：${failure}`)
    } else {
      await client.waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.update?.phase === "up-to-date")', '重启后未继承更新源或未恢复为最新版本。')
    }
    let recoveryTurnCount = 0
    if (scenario === 'recovery') {
      await client.waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => {
        const conversation = snapshot.conversations.find((item) => item.id === ${JSON.stringify(recoveryConversationId)})
        return conversation?.messages.some((message) => message.role === 'assistant' && message.status === 'completed')
      })`, '更新后没有自动续跑并完成原会话任务。')
      const recovered = await client.evaluate(`window.astraDesktop.getSnapshot().then((snapshot) => ({
        activeConversationId: snapshot.settings.activeConversationId,
        conversation: snapshot.conversations.find((item) => item.id === ${JSON.stringify(recoveryConversationId)}),
      }))`)
      const messages = recovered.conversation?.messages || []
      if (recovered.activeConversationId !== recoveryConversationId) throw new Error('更新重启后没有回到原会话。')
      if (messages.filter((message) => message.role === 'user' && message.text === '[hold] 一键更新验收任务').length !== 1) {
        throw new Error('更新恢复重复写入了原用户消息。')
      }
      if (!messages.some((message) => message.role === 'assistant' && message.status === 'interrupted')) {
        throw new Error('更新前的中断状态和部分会话内容没有保留。')
      }
      const turns = (await readFile(path.join(evidenceDir, 'turns.jsonl'), 'utf8')).trim().split(/\r?\n/)
        .filter(Boolean).map((line) => JSON.parse(line))
        .filter((entry) => entry.threadId === (recovered.conversation?.runtimeId || recovered.conversation?.id))
      recoveryTurnCount = turns.length
      if (recoveryTurnCount !== 2 || !turns[1]?.text.includes('Astra Desktop 在应用更新前暂停了这次任务')) {
        throw new Error(`原线程的续跑次数或续跑提示不正确：${JSON.stringify(turns)}`)
      }
    }
    if (scenario === 'blocked' && requests.filter((request) => request.file.endsWith('.zip')).length !== zipRequestsBeforeClick) {
      throw new Error('安装已下载的包时重复请求了 ZIP。')
    }
    if (!requests.some((request) => request.file.endsWith('.zip'))) throw new Error('更新服务器未收到 ZIP 请求。')
    await waitForInstallerCleanup()
    const pids = await appPids()
    if (pids.length !== 1) throw new Error(`升级后验收实例数量异常：${pids.length}`)
    const { stdout: command } = await execute('ps', ['-ww', '-p', String(pids[0]), '-o', 'command='])
    const expectedElectronDir = await realpath(electronDir)
    if (!command.includes(`--user-data-dir=${expectedElectronDir}`) || !command.includes(`--remote-debugging-port=${debuggingPort}`)) {
      throw new Error(`升级重启未保留隔离目录和验收端口参数：${command}`)
    }
    if (pids[0] === initialPids[0]) throw new Error('旧实例没有退出。')
    await client.screenshot('update-restarted-1440', 1440, 900)

    const result = {
      verified: true,
      scenario,
      baselineVersion: initial.build.appVersion,
      expectedVersion,
      restartedVersion: restarted.build.appVersion,
      startupCheck: afterAutoCheck.phase,
      automaticDownload: false,
      confirmationCancelledWithoutDownload: true,
      keyboardConfirmationVerified: true,
      checksumFailure,
      verifiedDraftBlocking: scenario === 'blocked',
      verifiedRunningTaskRecovery: scenario === 'recovery',
      recoveryConversationId: scenario === 'recovery' ? recoveryConversationId : undefined,
      recoveryTurnCount: scenario === 'recovery' ? recoveryTurnCount : undefined,
      preservedLocalSettings: true,
      verifiedRollback: scenario === 'rollback',
      installerCleanupVerified: true,
      restartPreservedLaunchArgs: true,
      rejectedWrongRepository,
      requests,
      redirects,
      narrow,
    }
    await writeFile(path.join(evidenceDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
    console.log(JSON.stringify(result, null, 2))
  }
} finally {
  socket?.close()
  await quitAcceptanceApp().catch(() => undefined)
  await new Promise((resolve) => server.close(resolve))
}
