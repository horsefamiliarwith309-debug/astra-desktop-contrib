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
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-preview-references-')))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const attachmentRoot = path.join(userData, 'attachments')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'preview-references')
const turnLog = path.join(root, 'turns.jsonl')
const executable = path.join(root, 'fake-astra.mjs')
const executableWrapper = path.join(root, 'fake-astra')
const runner = path.join(root, 'runner')
const now = new Date().toISOString()
await Promise.all([
  mkdir(workspace, { recursive: true }),
  mkdir(conversationRoot, { recursive: true }),
  mkdir(attachmentRoot, { recursive: true }),
  mkdir(evidence, { recursive: true }),
  mkdir(runner, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-review-astra.mjs'), executable),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-preview-references-test-runner', private: true, type: 'module', main: 'loader.mjs' })),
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
      raw[offset] = x < width / 2 ? 76 : 238
      raw[offset + 1] = y < height / 2 ? 128 : 174
      raw[offset + 2] = 97
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const fixtures = [
  { name: 'notes.md', kind: 'text', mimeType: 'text/markdown', bytes: Buffer.from('# Preview Quote\n\nFirst selected passage.\n') },
  { name: 'comparison.md', kind: 'text', mimeType: 'text/markdown', bytes: Buffer.from('# Comparison\n\nSecond selected passage.\n') },
  { name: 'pixel.png', kind: 'image', mimeType: 'image/png', bytes: png(240, 120) },
]
const attachments = []
for (const fixture of fixtures) {
  const filePath = path.join(attachmentRoot, fixture.name)
  await writeFile(filePath, fixture.bytes)
  attachments.push({ ...fixture, filePath, attachment: { id: fixture.name, name: fixture.name, mimeType: fixture.mimeType, size: fixture.bytes.length, path: filePath, kind: fixture.kind } })
}
const byName = Object.fromEntries(attachments.map((item) => [item.name, item]))
const conversation = {
  id: 'preview-reference-chat', workspaceId: 'workspace', title: 'Preview reference acceptance', model: 'test-model', createdAt: now, updatedAt: now, source: 'astra',
  messages: [{ id: 'generated', role: 'assistant', text: 'Preview reference fixtures', createdAt: now, status: 'completed', tools: [], attachments: attachments.map((item) => item.attachment) }],
  sourcePath: path.join(conversationRoot, 'preview-reference-chat.json'),
}
await writeFile(conversation.sourcePath, JSON.stringify({ version: 1, source: 'astra', id: conversation.id, title: conversation.title, model: conversation.model, createdAt: now, updatedAt: now, messages: conversation.messages }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'preview-reference-workspace', available: true }],
  conversations: [conversation], collaborationTasks: [], subagents: [], works: [], scheduledTasks: [], scheduledRuns: [],
  codexImport: null, fileAccessGuideCompleted: true, restrictWorkspaces: false, deletedConversationIds: [],
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: conversation.id, notificationsEnabled: false },
}))

const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const childEnvironment = { ...process.env }
delete childEnvironment.ELECTRON_RUN_AS_NODE
const child = spawn(electron, [runner, `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: { ...childEnvironment, ASTRA_DESKTOP_BIN: executableWrapper, ASTRA_DESKTOP_TEST_APP_ROOT: appRoot, ASTRA_LOCAL_STATE_ROOT: stateRoot, ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'), ASTRA_QA_TURN_LOG: turnLog, CODEX_HOME: path.join(root, 'codex'), MOI_AUTH_DIR: path.join(root, 'moi') },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-16_000) })
let socket
let send
let evaluate
const checks = []
const screenshots = []
const selectionAttempts = []
let viewport = { width: 1440, height: 900, dpr: 1 }
const waitFor = async (read, description, timeout = 30_000) => {
  const deadline = Date.now() + timeout
  let lastError = ''
  while (Date.now() < deadline) {
    try {
      const result = typeof read === 'string' ? await evaluate(read) : await read()
      if (result) return result
    } catch (error) {
      lastError = String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${description}\n${lastError}\n${output}`)
}
const pass = (name) => {
  checks.push({ name, passed: true, ...viewport })
  console.log(`PASS ${name}`)
}
const screenshot = async (name) => {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(result.data, 'base64'))
  screenshots.push(name)
}
const setViewport = async (width, height, dpr = 1) => {
  viewport = { width, height, dpr }
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 300))
}
const openPreview = async (name) => {
  const selector = `button[aria-label=${JSON.stringify(`预览附件 ${name}`)}]`
  await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, `${name} attachment`)
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`)
  await waitFor(`document.querySelector('.document-heading strong')?.textContent === ${JSON.stringify(name)}`, `${name} preview`, 45_000)
  await new Promise((resolve) => setTimeout(resolve, 350))
}
const selectPreviewText = async (text) => {
  await waitFor(`document.querySelector('.document-text-quote .document-scroll')?.textContent.includes(${JSON.stringify(text)})`, 'selectable preview text')
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    const bounds = await evaluate(`(async () => {
      const root = document.querySelector('.document-text-quote .document-scroll');
      if (!root) throw new Error('Missing selectable document');
      root.scrollIntoView({ block: 'center' });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) if (node.textContent.includes(${JSON.stringify(text)})) break;
      if (!node) throw new Error('Missing text: ' + ${JSON.stringify(text)});
      const start = node.textContent.indexOf(${JSON.stringify(text)});
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + ${JSON.stringify(text)}.length);
      const rect = range.getBoundingClientRect();
      if (!rect.width || !rect.height) throw new Error('Text has no visible selection bounds');
      return { start: { x: rect.left + 1, y: rect.top + rect.height / 2 }, end: { x: rect.right - 1, y: rect.top + rect.height / 2 } };
    })()`)
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...bounds.start, button: 'left', buttons: 1, clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (bounds.start.x + bounds.end.x) / 2, y: bounds.start.y, button: 'left', buttons: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...bounds.end, button: 'left', buttons: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...bounds.end, button: 'left', buttons: 0, clickCount: 1 })
    await new Promise((resolve) => setTimeout(resolve, 350))
    const state = await evaluate(`({ selection: window.getSelection()?.toString() || '', action: Boolean(document.querySelector('.document-panel .reply-quote-action button')) })`)
    selectionAttempts.push({ text, attempt, bounds, ...state })
    if (state.action) break
  }
  await waitFor(`Boolean(document.querySelector('.document-panel .reply-quote-action button'))`, 'quote action', 1_000)
  const point = await evaluate(`(() => {
    const button = document.querySelector('.document-panel .reply-quote-action button');
    const rect = button.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', buttons: 0, clickCount: 1 })
}
const clickModalButton = async (text) => {
  const normalizedText = text.replace(/\s/g, '')
  await waitFor(`Array.from(document.querySelectorAll('.image-region-quote-modal button')).some((button) => button.textContent.replace(/\\s/g, '').includes(${JSON.stringify(normalizedText)}) && !button.disabled)`, `modal button ${text}`)
  await evaluate(`Array.from(document.querySelectorAll('.image-region-quote-modal button')).find((button) => button.textContent.replace(/\\s/g, '').includes(${JSON.stringify(normalizedText)})).click()`)
}
const referenceState = () => evaluate(`(() => ({
  draft: document.querySelector('.composer-input')?.value || '',
  references: Array.from(document.querySelectorAll('[data-preview-reference]')).map((item) => ({ id: item.dataset.previewReference, kind: item.dataset.kind, text: item.textContent })),
}))()`)
const writeResult = async (passed, error) => {
  const manifest = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'))
  const result = {
    build: './scripts/check-worktree.sh', passed, version: manifest.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: appRoot, encoding: 'utf8' }).trim(),
    platform: `${os.platform()} ${os.release()} ${os.arch()}`, checks, screenshots,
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
  await setViewport(1440, 900)
  await waitFor(`Boolean(document.querySelector('.composer-input'))`, 'composer')
  await waitFor(async () => {
    await evaluate(`(() => {
      const input = document.querySelector('.composer-input');
      if (!input) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(input, 'Keep this draft');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    return evaluate(`document.querySelector('.composer-send')?.disabled === false`)
  }, 'draft persistence ready')

  await openPreview('notes.md')
  await selectPreviewText('First selected passage.')
  await waitFor(`document.querySelectorAll('[data-preview-reference]').length === 1`, 'first text reference')
  assert.equal((await referenceState()).draft, 'Keep this draft')
  await openPreview('comparison.md')
  await selectPreviewText('Second selected passage.')
  await waitFor(`document.querySelectorAll('[data-preview-reference]').length === 2`, 'second text reference')
  assert.equal((await referenceState()).draft, 'Keep this draft')
  pass('text selections from two previews append references without replacing the existing draft')

  await evaluate(`document.querySelector('button[aria-label="定位附件引用 notes.md"]').click()`)
  await waitFor(`document.querySelector('.document-heading strong')?.textContent === 'notes.md' && window.getSelection()?.toString() === 'First selected passage.'`, 'source navigation restores the text selection')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('查看源码')).click()`)
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert(await evaluate(`Boolean(document.querySelector('.document-panel pre.document-text'))`), 'source mode remains selected after reveal')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('渲染预览')).click()`)
  await waitFor(`!document.querySelector('.document-panel pre.document-text') && Boolean(document.querySelector('.document-text-quote .document-scroll'))`, 'rendered preview restored')
  pass('source navigation still allows switching between source and rendered preview modes')
  await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').click()`)
  await waitFor(`!document.querySelector('.document-panel')`, 'preview closed')
  assert.equal((await referenceState()).references.length, 2)
  await evaluate(`document.querySelector('button[aria-label="移除附件引用 comparison.md"]').click()`)
  await waitFor(`document.querySelectorAll('[data-preview-reference]').length === 1`, 'independent reference removal')
  assert.equal((await referenceState()).draft, 'Keep this draft')
  pass('references locate their source, survive preview close and can be removed independently')

  const originalImage = await readFile(byName['pixel.png'].filePath)
  await openPreview('pixel.png')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('框选追问')).click()`)
  await waitFor(`document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.ready === 'true'`, 'image region modal ready')
  const bounds = await evaluate(`(() => { const rect = document.querySelector('.image-region-quote-modal .image-annotation-canvas').getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } })()`)
  const start = { x: bounds.left + bounds.width * 0.2, y: bounds.top + bounds.height * 0.25 }
  const end = { x: bounds.left + bounds.width * 0.65, y: bounds.top + bounds.height * 0.75 }
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...end, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 })
  await waitFor(`document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.regionSelected === 'true'`, 'image region selected')
  await screenshot('desktop-image-region.png')
  await clickModalButton('引用选区')
  await waitFor(`Boolean(document.querySelector('[data-preview-reference][data-kind="image"]'))`, 'image reference added')
  const crop = await evaluate(`(async () => {
    const source = document.querySelector('[data-kind="image"] img').src;
    const image = new Image(); image.src = source; await image.decode();
    return { source, width: image.naturalWidth, height: image.naturalHeight };
  })()`)
  assert.equal(crop.width, 108)
  assert.equal(crop.height, 60)
  await writeFile(path.join(evidence, 'pixel-region.png'), Buffer.from(crop.source.split(',')[1], 'base64'))
  assert((await readFile(byName['pixel.png'].filePath)).equals(originalImage))
  assert.equal((await referenceState()).references.length, 2)
  assert.equal((await referenceState()).draft, 'Keep this draft')
  await screenshot('desktop-references.png')
  pass('image region becomes a correctly cropped PNG reference while the original image and other draft content stay unchanged')

  const documentNode = await send('DOM.getDocument', { depth: 1 })
  const inputNode = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: '.attachment-file-input' })
  await send('DOM.setFileInputFiles', { nodeId: inputNode.nodeId, files: [byName['notes.md'].filePath, byName['comparison.md'].filePath, byName['pixel.png'].filePath] })
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 3`, 'attachment limit fixtures')
  await evaluate(`Array.from(document.querySelectorAll('.document-html-toolbar button')).find((button) => button.textContent.includes('框选追问')).click()`)
  await waitFor(`document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.ready === 'true'`, 'attachment limit modal ready')
  const limitBounds = await evaluate(`(() => { const rect = document.querySelector('.image-region-quote-modal .image-annotation-canvas').getBoundingClientRect(); return { left: rect.left, top: rect.top, width: rect.width, height: rect.height } })()`)
  const limitStart = { x: limitBounds.left + limitBounds.width * 0.2, y: limitBounds.top + limitBounds.height * 0.25 }
  const limitEnd = { x: limitBounds.left + limitBounds.width * 0.65, y: limitBounds.top + limitBounds.height * 0.75 }
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...limitStart, button: 'left', buttons: 1, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (limitStart.x + limitEnd.x) / 2, y: (limitStart.y + limitEnd.y) / 2, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...limitEnd, button: 'left', buttons: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...limitEnd, button: 'left', buttons: 0, clickCount: 1 })
  await waitFor(`document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.regionSelected === 'true'`, 'attachment limit region selected')
  await clickModalButton('引用选区')
  await waitFor(`document.body.textContent.includes('图片选区也会占用附件数量') && Array.from(document.querySelectorAll('.image-region-quote-modal button')).some((button) => button.textContent.includes('引用选区') && !button.disabled)`, 'rejected image reference remains retryable')
  assert.equal(await evaluate(`document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.regionSelected`), 'true')
  assert.equal((await referenceState()).references.length, 2)
  await screenshot('desktop-image-region-limit.png')
  pass('attachment limit keeps the image region modal open with its selection and confirm action intact')
  await clickModalButton('取消')
  await waitFor(`!document.querySelector('.image-region-quote-modal')`, 'attachment limit modal cancelled')
  for (const name of ['notes.md', 'comparison.md', 'pixel.png']) {
    await evaluate(`document.querySelector('button[aria-label="移除文件 ${name}"]').click()`)
  }
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 0`, 'attachment limit fixtures cleared')

  await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').click()`)
  await send('Page.reload', { ignoreCache: true })
  await waitFor(`Boolean(document.querySelector('.composer-input')) && document.querySelectorAll('[data-preview-reference]').length === 2`, 'references restored after reload')
  assert.equal((await referenceState()).draft, 'Keep this draft')
  pass('text and cropped-image references plus the existing draft recover after a renderer reload')

  await evaluate(`document.querySelector('button[aria-label="定位附件引用 notes.md"]').click()`)
  await waitFor(`window.getSelection()?.toString() === 'First selected passage.'`, 'persisted text selection restored')
  await evaluate(`document.querySelector('button[aria-label="定位附件引用 pixel.png"]').click()`)
  await waitFor(`document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.ready === 'true' && document.querySelector('.image-region-quote-modal .image-annotation-canvas')?.dataset.regionSelected === 'true'`, 'persisted image region restored')
  const restoredRegion = await evaluate(`(() => {
    const rect = document.querySelector('.image-region-quote-modal .image-annotation-canvas rect');
    return ['x', 'y', 'width', 'height'].map((key) => Number(rect.getAttribute(key)));
  })()`)
  assert.deepEqual(restoredRegion, [48, 30, 108, 60])
  await screenshot('desktop-references-restored.png')
  pass('persisted references restore the original text selection and exact image region when locating their sources')

  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await waitFor(`!document.querySelector('.image-region-quote-modal')`, 'restored image region closed')
  await setViewport(390, 844, 2)
  const layout = await evaluate(`(() => ({
    viewport: innerWidth, pageWidth: document.documentElement.scrollWidth,
    refs: Array.from(document.querySelectorAll('[data-preview-reference]')).map((item) => {
      const rect = item.getBoundingClientRect(); return { left: rect.left, right: rect.right };
    }),
  }))()`)
  assert.ok(layout.pageWidth <= layout.viewport + 1, JSON.stringify(layout))
  assert.ok(layout.refs.every((item) => item.left >= 0 && item.right <= layout.viewport + 1), JSON.stringify(layout))
  await screenshot('narrow-references.png')
  await openPreview('pixel.png')
  await evaluate(`(() => { const button = Array.from(document.querySelectorAll('.document-html-toolbar button')).find((item) => item.textContent.includes('框选追问')); button.focus(); button.click(); })()`)
  await waitFor(`Boolean(document.querySelector('.image-region-quote-modal'))`, 'narrow image region modal')
  const modal = await evaluate(`(() => { const rect = document.querySelector('.image-region-quote-modal').getBoundingClientRect(); return { left: rect.left, right: rect.right, viewport: innerWidth } })()`)
  assert.ok(modal.left >= 0 && modal.right <= modal.viewport + 1, JSON.stringify(modal))
  await screenshot('narrow-image-region.png')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await waitFor(`!document.querySelector('.image-region-quote-modal')`, 'Escape closes image region modal')
  assert.equal((await referenceState()).references.length, 2)
  pass('390x844 at DPR 2 keeps reference cards and the modal in bounds, and Escape preserves the draft')

  await evaluate(`document.querySelector('.composer-send').click()`)
  await waitFor(async () => {
    const snapshot = await evaluate(`window.astraDesktop.getSnapshot()`)
    return snapshot.conversations.find((item) => item.id === conversation.id)?.messages.some((item) => item.role === 'user' && item.attachments?.some((file) => file.name === 'pixel-region.png'))
  }, 'sent cropped image')
  await waitFor(() => existsSync(turnLog), 'CLI turn log')
  const turns = (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  const sentTurn = turns.find((item) => JSON.stringify(item).includes('Keep this draft'))
  assert(sentTurn, 'CLI receives the composed draft')
  assert(JSON.stringify(sentTurn).includes('[附件预览引用]'))
  assert(JSON.stringify(sentTurn).includes('First selected passage.'))
  assert(JSON.stringify(sentTurn).includes('pixel-region.png'))
  const snapshot = await evaluate(`window.astraDesktop.getSnapshot()`)
  const sent = snapshot.conversations.find((item) => item.id === conversation.id).messages.find((item) => item.role === 'user' && item.attachments?.some((file) => file.name === 'pixel-region.png'))
  assert.equal(sent.attachments.length, 1)
  assert((await readFile(sent.attachments[0].path)).equals(Buffer.from(crop.source.split(',')[1], 'base64')))
  assert.equal((await referenceState()).references.length, 0)
  assert.equal((await referenceState()).draft, '')
  pass('sending expands the selected text and source context, attaches the exact cropped bytes and clears the submitted draft')

  await rm(path.join(evidence, 'failure.json'), { force: true })
  await writeResult(true)
} catch (error) {
  checks.push({ name: 'preview reference acceptance', passed: false, ...viewport, actual: String(error).slice(0, 1200) })
  if (send) await screenshot('failure.png').catch(() => {})
  const debug = evaluate ? await evaluate(`({
    panel: document.querySelector('.document-panel')?.textContent || null,
    modal: document.querySelector('.image-region-quote-modal')?.textContent || null,
    draft: document.querySelector('.composer-input')?.value || null,
    selection: window.getSelection()?.toString() || null,
    references: Array.from(document.querySelectorAll('[data-preview-reference]')).map((item) => item.outerHTML),
  })`).catch((debugError) => String(debugError)) : null
  await writeFile(path.join(evidence, 'failure.json'), JSON.stringify({ error: String(error), output, debug, selectionAttempts }, null, 2))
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
