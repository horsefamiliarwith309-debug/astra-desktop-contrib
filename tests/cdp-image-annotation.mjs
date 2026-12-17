import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'

const require = createRequire(import.meta.url)
const electron = require('electron')
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-image-annotation-')))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'image-annotation')
const turnLog = path.join(root, 'turns.jsonl')
const executable = path.join(root, 'fake-astra.mjs')
const executableWrapper = path.join(root, 'fake-astra')
const runner = path.join(root, 'runner')
const now = new Date().toISOString()
await Promise.all([
  mkdir(workspace, { recursive: true }),
  mkdir(conversationRoot, { recursive: true }),
  mkdir(evidence, { recursive: true }),
  mkdir(runner, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-review-astra.mjs'), executable),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-image-annotation-test-runner', private: true, type: 'module', main: 'loader.mjs' })),
])
await writeFile(executableWrapper, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec "${electron}" "${executable}" "$@"\n`, { mode: 0o755 })

function png(width, height) {
  const crc32 = (buffer) => {
    let crc = 0xffffffff
    for (const byte of buffer) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
    return (crc ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const name = Buffer.from(type)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([name, data])))
    return Buffer.concat([length, name, data, checksum])
  }
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1)
    for (let x = 0; x < width; x += 1) {
      const offset = row + 1 + x * 3
      raw[offset] = x < width / 2 ? 20 : 40
      raw[offset + 1] = y < height / 2 ? 100 : 140
      raw[offset + 2] = 160
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const landscape = path.join(workspace, 'landscape.png')
const portrait = path.join(workspace, 'portrait.png')
const corrupt = path.join(workspace, 'corrupt.png')
const notes = path.join(workspace, 'notes.txt')
await Promise.all([
  writeFile(landscape, png(480, 240)),
  writeFile(portrait, png(240, 480)),
  writeFile(corrupt, 'not an image'),
  writeFile(notes, 'Non-image attachments stay unchanged.\n'),
])
const conversation = {
  id: 'annotation-chat', workspaceId: 'workspace', title: 'Image annotation acceptance', model: 'test-model', createdAt: now, updatedAt: now, source: 'astra', messages: [],
  sourcePath: path.join(conversationRoot, 'annotation-chat.json'),
}
await writeFile(conversation.sourcePath, JSON.stringify({ version: 1, source: 'astra', id: conversation.id, title: conversation.title, model: conversation.model, createdAt: now, updatedAt: now, messages: [] }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'annotation-workspace', available: true }],
  conversations: [conversation], collaborationTasks: [], subagents: [], works: [], scheduledTasks: [], scheduledRuns: [],
  codexImport: null, fileAccessGuideCompleted: true, restrictWorkspaces: false, deletedConversationIds: [],
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: conversation.id, notificationsEnabled: false },
}))

const listener = createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const childEnvironment = { ...process.env }
delete childEnvironment.ELECTRON_RUN_AS_NODE
const child = spawn(electron, [runner, `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: {
    ...childEnvironment,
    ASTRA_DESKTOP_BIN: executableWrapper,
    ASTRA_DESKTOP_TEST_APP_ROOT: appRoot,
    ASTRA_LOCAL_STATE_ROOT: stateRoot,
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    ASTRA_QA_TURN_LOG: turnLog,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-16_000) })
let socket
let send
let evaluate
const checks = []
const screenshots = []
let viewport = { width: 1440, height: 900, dpr: 1 }
const waitFor = async (read, description, timeout = 30_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = typeof read === 'string' ? await evaluate(read) : await read()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${description}\n${output}`)
}
const pass = (name) => {
  checks.push({ name, passed: true, ...viewport })
  console.log(`PASS ${name}`)
}
const screenshot = async (name) => {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  const filePath = path.join(evidence, name)
  await writeFile(filePath, Buffer.from(result.data, 'base64'))
  screenshots.push(name)
}
const setViewport = async (width, height, dpr) => {
  viewport = { width, height, dpr }
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 250))
}
const clickModalButton = async (text) => {
  await waitFor(`(() => {
    const buttons = Array.from(document.querySelectorAll('.image-annotation-modal button'));
    const button = buttons.find((item) => item.textContent.replaceAll(' ', '').includes(${JSON.stringify(text)}));
    return button && !button.disabled;
  })()`, `enabled modal button ${text}`)
  await evaluate(`(() => {
    const buttons = Array.from(document.querySelectorAll('.image-annotation-modal button'));
    const button = buttons.find((item) => item.textContent.replaceAll(' ', '').includes(${JSON.stringify(text)}));
    if (!button) throw new Error('Missing modal button: ' + ${JSON.stringify(text)} + '; actual: ' + JSON.stringify(buttons.map((item) => item.textContent)));
    button.click();
  })()`)
}
const openImage = async (name) => {
  const selector = `button[aria-label=${JSON.stringify(`预览附件 ${name}`)}]`
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, `${name} thumbnail`)
  await evaluate(`(() => { const trigger = document.querySelector(${JSON.stringify(selector)}); trigger.focus(); trigger.click(); })()`)
  await waitFor(`Boolean(document.querySelector('.image-annotation-modal .image-annotation-canvas'))`, `${name} preview`)
  await waitFor(`(() => { const surface = document.querySelector('.image-annotation-modal .image-annotation-canvas'); return surface && Number(surface.getAttribute('width')) > 0 && Number(surface.getAttribute('height')) > 0 && Boolean(surface.querySelector('image')) })()`, `${name} rendered SVG`)
}
const drawRectangle = async () => {
  const bounds = await evaluate(`(() => { const rect = document.querySelector('.image-annotation-canvas').getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } })()`)
  await evaluate(`(() => {
    const canvas = document.querySelector('.image-annotation-canvas');
    window.__annotationPointerEvents = [];
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) canvas.addEventListener(type, (event) => {
      const rect = canvas.getBoundingClientRect();
      window.__annotationPointerEvents.push({ type, x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    });
  })()`)
  const start = { x: bounds.left + bounds.width * 0.2, y: bounds.top + bounds.height * 0.25 }
  const end = { x: bounds.left + bounds.width * 0.65, y: bounds.top + bounds.height * 0.75 }
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 })
  await waitFor(`document.querySelector('.image-annotation-canvas')?.dataset.annotationCount === '1'`, 'rectangle commit')
  if (process.env.QA_DEBUG) console.log('POINTER_EVENTS', JSON.stringify({ start, end, events: await evaluate('window.__annotationPointerEvents') }))
}
const escape = async () => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
}
const pendingState = () => evaluate(`(() => ({
  draft: document.querySelector('.composer-input').value,
  names: Array.from(document.querySelectorAll('.attachment-preview figure')).map((item) => item.title),
  images: Array.from(document.querySelectorAll('.attachment-preview img')).map((item) => item.src),
}))()`)
const annotationPixels = (dataUrl) => evaluate(`(async () => {
  const image = new Image();
  image.src = ${JSON.stringify(dataUrl)};
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1, count = 0;
  for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) {
    const offset = (y * canvas.width + x) * 4;
    const red = pixels[offset], green = pixels[offset + 1], blue = pixels[offset + 2];
    if (red > 100 && red > green + 30 && red > blue + 30) {
      minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); count += 1;
    }
  }
  return { width: canvas.width, height: canvas.height, minX, minY, maxX, maxY, count };
})()`)
const verifyPixels = (pixels, width, height) => {
  assert.equal(pixels.width, width)
  assert.equal(pixels.height, height)
  assert.ok(pixels.count > 20, JSON.stringify(pixels))
  const expected = { minX: width * 0.2, minY: height * 0.25, maxX: width * 0.65, maxY: height * 0.75 }
  for (const [key, value] of Object.entries(expected)) assert.ok(Math.abs(pixels[key] - value) <= 4, `${key}: ${JSON.stringify(pixels)}`)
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
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.method === 'Runtime.consoleAPICalled') {
      const values = frame.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ')
      output = `${output}\n[console.${frame.params.type}] ${values}`.slice(-16_000)
    }
    if (frame.method === 'Runtime.exceptionThrown') output = `${output}\n[exception] ${JSON.stringify(frame.params.exceptionDetails)}`.slice(-16_000)
    const handlers = pending.get(frame.id)
    if (!handlers) return
    pending.delete(frame.id)
    frame.error ? handlers.reject(new Error(JSON.stringify(frame.error))) : handlers.resolve(frame.result)
  })
  send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('DOM.enable')
  await setViewport(1440, 900, 1)
  await waitFor(`Boolean(document.querySelector('.composer-input')) && Boolean(document.querySelector('.attachment-file-input'))`, 'composer')
  await waitFor(async () => {
    await evaluate(`(() => {
      const input = document.querySelector('.composer-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, '请查看标注后的截图和原始文本附件。');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    return evaluate(`document.querySelector('.composer-send')?.disabled === false`)
  }, 'composer draft readiness')
  const documentNode = await send('DOM.getDocument', { depth: 1 })
  const inputNode = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '.attachment-file-input' })
  await send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [landscape, portrait, corrupt, notes] })
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 4 && Array.from(document.querySelectorAll('.attachment-preview img')).every((image) => image.complete)`, 'pending attachments')
  pass('image and non-image attachments load above the composer without clearing the draft')

  await evaluate(`document.querySelector('button[aria-label="预览附件 corrupt.png"]').click()`)
  await waitFor(`document.querySelector('.image-annotation-modal [role="alert"]')?.textContent.includes('无法加载图片')`, 'invalid image error')
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.image-annotation-modal button')).find((item) => item.textContent.includes('标注图片')).disabled`), true)
  await clickModalButton('关闭')
  await evaluate(`document.querySelector('button[aria-label="移除文件 corrupt.png"]').click()`)
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 3`, 'invalid image removal')
  pass('invalid images expose an error and can be removed without affecting valid attachments')

  const original = await pendingState()
  await openImage('landscape.png')
  await screenshot('desktop-preview.png')
  await clickModalButton('标注图片')
  await drawRectangle()
  await clickModalButton('撤销')
  await waitFor(`document.querySelector('.image-annotation-canvas')?.dataset.annotationCount === '0'`, 'undo')
  await drawRectangle()
  await clickModalButton('清除')
  await waitFor(`document.querySelector('.image-annotation-canvas')?.dataset.annotationCount === '0'`, 'clear')
  await drawRectangle()
  await screenshot('desktop-annotation.png')
  await escape()
  await waitFor(`!document.querySelector('.image-annotation-modal')`, 'Escape cancels annotation')
  assert.deepEqual(await pendingState(), original)
  assert.equal(await evaluate(`document.activeElement?.getAttribute('aria-label')`), '预览附件 landscape.png')
  pass('undo, clear and Escape cancellation preserve the original image, draft, other files and trigger focus')

  await openImage('landscape.png')
  await clickModalButton('标注图片')
  await drawRectangle()
  await clickModalButton('确认标注')
  await waitFor(`Boolean(document.querySelector('button[aria-label="预览附件 landscape-annotated.png"]'))`, 'landscape annotation applied')
  const afterLandscape = await pendingState()
  assert.equal(afterLandscape.draft, original.draft)
  assert.equal(afterLandscape.images[1], original.images[1])
  assert.deepEqual(afterLandscape.names, ['landscape-annotated.png', 'portrait.png', 'notes.txt'])
  const landscapeDataUrl = afterLandscape.images[0]
  assert.notEqual(landscapeDataUrl, original.images[0])
  await writeFile(path.join(evidence, 'landscape-output.png'), Buffer.from(landscapeDataUrl.split(',')[1], 'base64'))
  verifyPixels(await annotationPixels(landscapeDataUrl), 480, 240)
  await screenshot('desktop-annotated.png')
  pass('confirmed landscape annotation replaces only its pending image with correctly positioned PNG pixels')

  await setViewport(390, 844, 2)
  await openImage('portrait.png')
  await clickModalButton('标注图片')
  assert.equal(await evaluate(`document.querySelector('.image-annotation-canvas').dataset.annotationCount`), '0')
  await drawRectangle()
  const layout = await evaluate(`(() => { const modal = document.querySelector('.image-annotation-modal').getBoundingClientRect(); return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, left: modal.left, right: modal.right } })()`)
  assert.ok(layout.pageWidth <= layout.viewport + 1, JSON.stringify(layout))
  assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1, JSON.stringify(layout))
  await screenshot('narrow-annotation.png')
  await clickModalButton('确认标注')
  await waitFor(`Boolean(document.querySelector('button[aria-label="预览附件 portrait-annotated.png"]'))`, 'portrait annotation applied')
  const afterPortrait = await pendingState()
  assert.equal(afterPortrait.draft, original.draft)
  assert.equal(afterPortrait.images[0], landscapeDataUrl)
  const portraitDataUrl = afterPortrait.images[1]
  verifyPixels(await annotationPixels(portraitDataUrl), 240, 480)
  await screenshot('narrow-annotated.png')
  pass('390x844 at DPR 2 keeps the modal in bounds and annotates a portrait independently at the right coordinates')

  await evaluate(`document.querySelector('.composer-send').click()`)
  await waitFor(async () => {
    const snapshot = await evaluate(`window.astraDesktop.getSnapshot()`)
    return snapshot.conversations.find((item) => item.id === conversation.id)?.messages.some((item) => item.role === 'user' && item.attachments?.length === 3)
  }, 'sent message attachments')
  await waitFor(() => existsSync(turnLog), 'CLI turn log')
  const snapshot = await evaluate(`window.astraDesktop.getSnapshot()`)
  const sent = snapshot.conversations.find((item) => item.id === conversation.id).messages.find((item) => item.role === 'user' && item.attachments?.length === 3)
  const sentLandscape = sent.attachments.find((item) => item.name === 'landscape-annotated.png')
  const sentPortrait = sent.attachments.find((item) => item.name === 'portrait-annotated.png')
  assert(sentLandscape && sentPortrait)
  assert((await readFile(sentLandscape.path)).equals(Buffer.from(landscapeDataUrl.split(',')[1], 'base64')))
  assert((await readFile(sentPortrait.path)).equals(Buffer.from(portraitDataUrl.split(',')[1], 'base64')))
  const turns = (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  const sentTurn = turns.find((item) => JSON.stringify(item).includes(original.draft))
  assert(sentTurn, 'CLI turn containing the composed message')
  assert(JSON.stringify(sentTurn).includes(sentLandscape.path), 'CLI receives the annotated landscape path')
  assert(JSON.stringify(sentTurn).includes(sentPortrait.path), 'CLI receives the annotated portrait path')
  assert(sent.attachments.some((item) => item.name === 'notes.txt' && item.kind === 'text'))
  await screenshot('narrow-sent-message.png')
  pass('sent message files are byte-identical to confirmed previews and the CLI receives both annotated paths plus the text attachment')

  await rm(path.join(evidence, 'failure.json'), { force: true })
  await writeResult(true)
} catch (error) {
  if (send) await screenshot('failure.png').catch(() => {})
  const debug = evaluate ? await evaluate(`(() => {
    const surface = document.querySelector('.image-annotation-canvas');
    return {
      modal: document.querySelector('.image-annotation-modal')?.textContent || null,
      surface: surface ? { tag: surface.tagName, width: surface.getAttribute('width'), height: surface.getAttribute('height'), clientWidth: surface.clientWidth, clientHeight: surface.clientHeight } : null,
      pending: Array.from(document.querySelectorAll('.attachment-preview figure')).map((item) => item.title),
    };
  })()`).catch((debugError) => String(debugError)) : null
  await writeFile(path.join(evidence, 'failure.json'), JSON.stringify({ error: String(error), output, debug }, null, 2))
  await writeResult(false, error)
  throw error
} finally {
  socket?.close()
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
  if (!process.env.QA_KEEP) await rm(root, { recursive: true, force: true })
  else console.log(`Preserved acceptance data: ${root}`)
}
