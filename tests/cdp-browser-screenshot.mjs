import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { inflateSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import electron from 'electron'

const exec = promisify(execFile)
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp(path.join('/tmp', 'astra-shot-')))
const userData = path.join(root, 'user')
const workspace = path.join(root, 'workspace')
const stateRoot = path.join(root, 'astra')
const moiState = path.join(root, 'auth.json')
const tokenLog = path.join(root, 'automation-tokens.jsonl')
const evidence = path.join(root, 'evidence.json')
const deployment = 'https://synthetic.example.test'
const now = '2026-12-04T00:00:00.000Z'
await Promise.all([mkdir(workspace), mkdir(path.join(userData, 'conversations', 'astra'), { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'screenshot-generation', astra_url: deployment }))
const chat = { moiOwner: JSON.stringify(['test-deployment', 'account-a']), id: 'screenshot-chat', title: 'Screenshot acceptance', workspaceId: 'workspace', model: 'test-model', createdAt: now, updatedAt: now, messages: [], source: 'astra' }
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', name: 'Screenshot workspace', path: workspace }],
  conversations: [chat], fileAccessGuideCompleted: true,
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: chat.id, notificationsEnabled: false },
}))

const colors = { a: [220, 38, 38], b: [37, 99, 235], c: [22, 163, 74] }
const web = createServer((request, response) => {
  const route = new URL(request.url, 'http://127.0.0.1').pathname.slice(1)
  const color = colors[route] || colors.a
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.end(`<!doctype html><meta charset="utf-8"><title>Shot ${route}</title><style>html,body{margin:0;width:100%;height:100%;background:rgb(${color})}main{position:absolute;left:20px;top:20px;width:120px;height:80px;background:#fff}</style><main></main><script>document.body.dataset.ready='${route}';setTimeout(()=>{document.querySelector('main').style.background='rgb(${color})'},120)</script>`)
})
web.listen(0, '127.0.0.1')
await once(web, 'listening')
const browserUrl = `http://127.0.0.1:${web.address().port}`
const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address()
await new Promise((resolve) => probe.close(resolve))
const child = spawn(electron, ['.', '--inspect=127.0.0.1:0', '--no-sandbox', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...process.env, ELECTRON_RUN_AS_NODE: undefined, TMPDIR: root,
    ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: stateRoot, CODEX_HOME: path.join(root, 'codex'), MOI_AUTH_DIR: path.join(root, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    ASTRA_FAKE_TURN_LOG: path.join(root, 'turns.jsonl'), ASTRA_FAKE_AUTOMATION_TOKEN_LOG: tokenLog,
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-4_000) })
let socket
let mainSocket
const report = { appRoot, root, build: 'local', electron: process.versions.electron, checks: [] }
const waitFor = async (read, label) => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const value = await read()
    if (value) return value
    await delay(100)
  }
  assert.fail(`Timed out waiting for ${label}\n${output}`)
}
const automate = async (action, args = {}) => {
  const { stdout } = await exec(path.join(userData, 'bin', 'astra-desktop-automate'), [action, JSON.stringify(args)], {
    env: { ...process.env, ASTRA_DESKTOP_AUTOMATION_CONVERSATION: chat.id, ASTRA_DESKTOP_AUTOMATION_TOKEN: token }, timeout: 45_000,
  })
  return JSON.parse(stdout)
}
const png = (buffer) => {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  let offset = 8, width = 0, height = 0, colorType = 0
  const idat = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString()
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]
      assert.equal(data[8], 8)
    } else if (type === 'IDAT') idat.push(data)
    offset += length + 12
  }
  assert.ok([2, 6].includes(colorType), `Unsupported PNG color type ${colorType}`)
  const channels = colorType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const pixels = Buffer.alloc(stride * height)
  const paeth = (a, b, c) => {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
  }
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x += 1) {
      const index = y * stride + x
      const left = x >= channels ? pixels[index - channels] : 0
      const up = y > 0 ? pixels[index - stride] : 0
      const upperLeft = y > 0 && x >= channels ? pixels[index - stride - channels] : 0
      const predictor = filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : filter === 4 ? paeth(left, up, upperLeft) : 0
      pixels[index] = (raw[y * (stride + 1) + 1 + x] + predictor) & 255
    }
  }
  return { width, height, channels, pixels }
}
const pixelAt = (image, x, y) => {
  const offset = (y * image.width + x) * image.channels
  return [...image.pixels.subarray(offset, offset + 3)]
}
const connectDebugger = async (url) => {
  const connection = new WebSocket(url)
  await once(connection, 'open')
  let sequence = 0
  const pending = new Map()
  connection.addEventListener('message', (event) => {
    const frame = JSON.parse(event.data)
    const resolve = pending.get(frame.id)
    if (!resolve) return
    pending.delete(frame.id)
    resolve(frame)
  })
  const evaluate = async (expression) => {
    const frame = await new Promise((resolve) => {
      const id = ++sequence
      pending.set(id, resolve)
      connection.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
    })
    if (frame.result?.exceptionDetails || frame.error) throw new Error(JSON.stringify(frame.result?.exceptionDetails || frame.error))
    return frame.result.result.value
  }
  return { socket: connection, evaluate }
}
let token
try {
  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch { return undefined }
  }, 'desktop renderer')
  const renderer = await connectDebugger(target.webSocketDebuggerUrl)
  socket = renderer.socket
  const { evaluate } = renderer
  const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  await waitFor(() => evaluate('window.astraDesktop?.getSnapshot().then((value) => value.astraVersion && value.auth.state === "signed_in")'), 'ready fixture')
  await call('sendMessage', '[hold] 浏览器截图验收', [], { workspaceId: 'workspace', conversationId: chat.id }, 'steer')
  const auth = await waitFor(async () => {
    try { return JSON.parse((await readFile(tokenLog, 'utf8')).trim().split('\n')[0]) } catch { return undefined }
  }, 'production automation credential')
  assert.equal(auth.conversationId, chat.id)
  token = auth.token

  // Observe the native view tree. Renderer DOM alone cannot detect a WebContentsView covering the chat.
  const inspector = await waitFor(() => output.match(/Debugger listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/)?.[1], 'local main process inspector')
  const main = await connectDebugger(inspector)
  mainSocket = main.socket
  await main.evaluate(`(() => {
    const { BrowserWindow } = process.getBuiltinModule('module').createRequire(${JSON.stringify(path.join(appRoot, 'package.json'))})('electron')
    const window = BrowserWindow.getAllWindows().find((item) => item.isVisible())
    const content = window.contentView
    const addChildView = content.addChildView.bind(content)
    globalThis.screenshotTestAttachments = 0
    content.addChildView = (view, ...args) => {
      if (view.webContents) globalThis.screenshotTestAttachments += 1
      return addChildView(view, ...args)
    }
  })()`)

  for (const route of ['a', 'b', 'c', 'a']) {
    await automate('browser_navigate', { url: `${browserUrl}/${route}` })
    const shot = await automate('browser_screenshot')
    const bytes = await readFile(shot.path)
    const image = png(bytes)
    assert.equal(shot.width, image.width)
    assert.equal(shot.height, image.height)
    const assertPageColor = (actual, expected, label) => {
      assert.equal(actual.indexOf(Math.max(...actual)), expected.indexOf(Math.max(...expected)), `${label}: wrong dominant color for /${route}`)
      assert.ok(Math.max(...actual.map((value, index) => Math.abs(value - expected[index]))) < 90, `${label}: unexpected pixel ${actual} for /${route}`)
    }
    assertPageColor(pixelAt(image, 10, 10), colors[route], 'Wrong page pixels')
    assertPageColor(pixelAt(image, 30, 30), colors[route], 'Delayed paint missing')
    report.checks.push({ route, width: image.width, height: image.height, sha256: createHash('sha256').update(bytes).digest('hex'), path: shot.path })
  }

  await call('browser.resize', { workspaceId: 'workspace', conversationId: chat.id }, { x: 0, y: 0, width: 320, height: 240 })
  const resized = await automate('browser_screenshot')
  const resizedImage = png(await readFile(resized.path))
  const deviceScale = await evaluate('window.devicePixelRatio')
  assert.equal(deviceScale, 2, 'This acceptance expects the macOS Retina fixture scale factor')
  assert.equal(resizedImage.width, 320 * deviceScale)
  assert.equal(resizedImage.height, 240 * deviceScale)
  assert.equal(resized.width, resizedImage.width)
  assert.equal(resized.height, resizedImage.height)
  const resizedPixel = pixelAt(resizedImage, 10, 10)
  assert.equal(resizedPixel.indexOf(Math.max(...resizedPixel)), colors.a.indexOf(Math.max(...colors.a)), 'Resized viewport: wrong dominant color')
  assert.ok(Math.max(...resizedPixel.map((value, index) => Math.abs(value - colors.a[index]))) < 90, `Resized viewport: unexpected pixel ${resizedPixel}`)
  report.checks.push({ viewport: [320, 240], deviceScale, width: resizedImage.width, height: resizedImage.height })
  assert.equal(await main.evaluate('globalThis.screenshotTestAttachments'), 0, 'Background capture attached a browser view to the visible window')
  report.backgroundStayedDetached = true
  const targetScope = { workspaceId: 'workspace', conversationId: chat.id }
  await call('browser.open', targetScope)
  assert.equal(await main.evaluate('globalThis.screenshotTestAttachments'), 1, 'The observer sees a foreground browser mount')
  const foreground = await automate('browser_screenshot')
  assert.deepEqual([foreground.width, foreground.height], [resized.width, resized.height])
  assert.deepEqual(pixelAt(png(await readFile(foreground.path)), 10, 10), resizedPixel)
  assert.equal(await main.evaluate('globalThis.screenshotTestAttachments'), 1, 'Capturing a visible browser should preserve its existing view')
  await call('browser.close', targetScope)
  report.foregroundCapturePreservedView = true
  await writeFile(evidence, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} catch (error) {
  report.error = error instanceof Error ? error.stack : String(error)
  report.appOutput = output
  await writeFile(evidence, JSON.stringify(report, null, 2))
  console.error(`Browser screenshot acceptance failed. Evidence: ${evidence}`)
  throw error
} finally {
  socket?.close()
  mainSocket?.close()
  child.kill('SIGTERM')
  await Promise.race([once(child, 'exit'), delay(3_000)])
  if (child.exitCode === null) child.kill('SIGKILL')
  await new Promise((resolve) => web.close(resolve))
}
