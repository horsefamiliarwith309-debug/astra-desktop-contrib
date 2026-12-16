import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electron = require('electron')

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-artifact-publishing-'))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, '工作 区')
// Test conversations are created through the real Desktop sendMessage path.
const screenshots = path.join(userData, 'automation', 'screenshots')
const artifactLog = path.join(root, 'artifacts.jsonl')
const evidence = path.join(appRoot, 'test-evidence', 'artifact-search')
const exportDirectory = path.join(root, 'exports')
const unique = `${Date.now()}-${process.pid}`
const sourceA = path.join(screenshots, `回归 ${unique} A.png`)
const sourceB = path.join(screenshots, `回归 ${unique} B.png`)
const outside = path.join(root, 'outside.png')
const downloaded = path.join(root, path.basename(sourceA))
const fakeCli = path.join(root, 'fake-artifact-astra.mjs')
const runner = path.join(root, 'runner')

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function png(red, green, blue) {
  const chunk = (type, data) => {
    const name = Buffer.from(type, 'ascii')
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([name, data])))
    return Buffer.concat([length, name, data, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(64, 0)
  header.writeUInt32BE(64, 4)
  header[8] = 8
  header[9] = 2
  const raw = Buffer.alloc(64 * 193)
  for (let row = 0; row < 64; row += 1) {
    for (let column = 0; column < 64; column += 1) {
      const offset = row * 193 + 1 + column * 3
      raw[offset] = red
      raw[offset + 1] = green
      raw[offset + 2] = blue
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const pixelsA = png(20, 160, 90)
const pixelsB = png(180, 80, 40)
await Promise.all([
  mkdir(runner, { recursive: true }),
  mkdir(exportDirectory),
  mkdir(screenshots, { recursive: true }),
  mkdir(workspace, { recursive: true }),
  mkdir(evidence, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-artifact-astra.mjs'), fakeCli),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-artifact-test-runner', private: true, type: 'module', main: 'loader.mjs' })),
  writeFile(sourceA, pixelsA),
  writeFile(sourceB, pixelsB),
  writeFile(outside, pixelsA),
  writeFile(artifactLog, ''),
])
await chmod(fakeCli, 0o755)

await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'artifact-workspace', available: true }],
  conversations: [],
  collaborationTasks: [],
  subagents: [],
  works: [],
  scheduledTasks: [],
  scheduledRuns: [],
  codexImport: null,
  fileAccessGuideCompleted: true,
  restrictWorkspaces: false,
  deletedConversationIds: [],
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: null, notificationsEnabled: false },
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
    ASTRA_DESKTOP_BIN: fakeCli,
    ASTRA_DESKTOP_TEST_APP_ROOT: appRoot,
    ASTRA_LOCAL_STATE_ROOT: stateRoot,
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    ASTRA_QA_ARTIFACT_LOG: artifactLog,
    ASTRA_QA_AUTOMATION_WRAPPER: path.join(userData, 'bin', 'astra-desktop-automate'),
    ASTRA_QA_SAVE_PATH: downloaded,
    ASTRA_QA_EXPORT_DIR: exportDirectory,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
  },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-12_000) })
let socket

try {
  const target = await (async () => {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      try {
        const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
        const page = pages.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
        if (page) return page
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`Timed out waiting for desktop renderer\n${output}`)
  })()
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    const handlers = pending.get(frame.id)
    if (!handlers) return
    pending.delete(frame.id)
    frame.error ? handlers.reject(new Error(JSON.stringify(frame.error))) : handlers.resolve(frame.result)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const waitFor = async (read, description) => {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      const result = typeof read === 'string' ? await evaluate(read) : await read()
      if (result) return result
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const logs = existsSync(artifactLog) ? await readFile(artifactLog, 'utf8') : ''
    const images = await evaluate(`[...document.querySelectorAll('.message-image-preview')].map((image) => ({ src: image.src, complete: image.complete, naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight }))`)
    const failure = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, 'failure.png'), Buffer.from(failure.data, 'base64'))
    assert.fail(`Timed out waiting for ${description}\n${output}\n${logs}\n${JSON.stringify(images)}`)
  }
  await send('Page.bringToFront')
  const attachments = (id) => evaluate(`window.astraDesktop.getSnapshot().then((snapshot) => {
    const conversation = snapshot.conversations.find((item) => item.id === ${JSON.stringify(id)});
    return conversation?.messages.flatMap((message) => message.attachments || []) || [];
  })`)
  const messages = (id) => evaluate(`window.astraDesktop.getSnapshot().then((snapshot) => (
    snapshot.conversations.find((item) => item.id === ${JSON.stringify(id)})?.messages || []
  ))`)
  const publish = async (id, sourcePath, expectedReply = '图片已发布。') => {
    if (id) await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(id)})`)
    const result = await evaluate(`window.astraDesktop.sendMessage(${JSON.stringify(`[publish-artifact] ${sourcePath}`)}, [], {
      workspaceId: 'workspace', conversationId: ${JSON.stringify(id)},
    }, 'queue').then((value) => ({ value }), (error) => ({ error: String(error) }))`)
    assert.equal(result.error, undefined, result.error)
    assert.equal(result.value?.ok, true, JSON.stringify(result))
    const published = await waitFor(async () => {
      const lines = (await readFile(artifactLog, 'utf8')).trim().split('\n').filter(Boolean)
      return lines.map((line) => JSON.parse(line)).find((entry) => entry.sourcePath === sourcePath)
    }, `${sourcePath} publish result`)
    assert.equal(published.ok, true, `${JSON.stringify(published)}\n${output}`)
    const conversationId = published.result.conversationId
    await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationId)})`)
    await waitFor(async () => {
      const reply = (await messages(conversationId)).findLast((message) => message.role === 'assistant' && !message.attachments?.length)
      return reply?.status === 'completed' && reply.text === expectedReply
    }, `${sourcePath} assistant reply separate from the attachment`)
    return conversationId
  }

  await waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.auth.state === 'signed_in')`, 'fake CLI authentication')
  const conversationA = await publish(null, sourceA)
  const conversationB = await publish(null, sourceB)
  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationA)})`)
  const attachmentsA = await attachments(conversationA)
  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationB)})`)
  const attachmentsB = await attachments(conversationB)
  assert.equal(attachmentsA.length, 1)
  assert.equal(attachmentsB.length, 1)
  assert.equal(attachmentsA[0].name, path.basename(sourceA))
  assert.equal(attachmentsB[0].name, path.basename(sourceB))
  const postedArtifact = (await messages(conversationB)).find((message) => message.attachments?.length)
  assert.equal(postedArtifact.text, `已发布图片附件：${path.basename(sourceB)}`)
  assert.notEqual(attachmentsA[0].id, attachmentsB[0].id)
  assert.equal(await readFile(attachmentsA[0].path, 'base64'), pixelsA.toString('base64'))
  assert.equal(await readFile(attachmentsB[0].path, 'base64'), pixelsB.toString('base64'))

  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationA)})`)
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(`(() => {
    const image = document.querySelector('.assistant-message .message-image-preview img');
    return image && image.complete && image.naturalWidth === 64 && image.src.startsWith('astra-attachment:');
  })()`, 'desktop attachment image decode')
  const attachmentLayout = await evaluate(`(() => {
    const image = document.querySelector('.assistant-message .message-image-preview');
    const body = image.closest('.assistant-body');
    const attachments = image.closest('.message-attachments');
    const bodyRect = body.getBoundingClientRect();
    const imageRect = image.getBoundingClientRect();
    const fileTemplate = body.querySelector('.message-file');
    const createProbe = (childClass, count) => {
      const container = document.createElement('div');
      container.className = childClass === 'message-file' ? 'message-attachments attachment-file-layout-probe' : 'message-attachments';
      for (let index = 0; index < count; index += 1) {
        const child = childClass === 'message-file' ? fileTemplate.cloneNode(true) : document.createElement('div');
        child.className = childClass;
        if (childClass === 'message-file') child.querySelector('strong').textContent = 'ui-verification.md';
        container.appendChild(child);
      }
      body.appendChild(container);
      return container;
    };
    const multiple = createProbe('message-image-preview', 2);
    const fileOnly = createProbe('message-file', 1);
    const multipleFiles = createProbe('message-file', 2);
    const longFile = createProbe('message-file', 1);
    longFile.classList.add('attachment-long-file-layout-probe');
    longFile.querySelector('strong').textContent = 'ui-verification-' + 'x'.repeat(120) + '.md';
    const firstRect = multiple.children[0].getBoundingClientRect();
    const secondRect = multiple.children[1].getBoundingClientRect();
    const firstFileRect = multipleFiles.children[0].getBoundingClientRect();
    const secondFileRect = multipleFiles.children[1].getBoundingClientRect();
    const longFileName = longFile.querySelector('strong');
    const layout = {
      imageJustify: getComputedStyle(attachments).justifyContent,
      imageOffset: imageRect.left - bodyRect.left,
      multipleJustify: getComputedStyle(multiple).justifyContent,
      multipleOffset: firstRect.left - bodyRect.left,
      multipleGap: secondRect.left - firstRect.right,
      fileJustify: getComputedStyle(fileOnly).justifyContent,
      fileOffset: fileOnly.children[0].getBoundingClientRect().left - bodyRect.left,
      multipleFilesJustify: getComputedStyle(multipleFiles).justifyContent,
      multipleFilesOffset: firstFileRect.left - bodyRect.left,
      multipleFilesWrapOffset: secondFileRect.left - bodyRect.left,
      multipleFilesGap: secondFileRect.top - firstFileRect.bottom,
      longFileOverflow: longFile.scrollWidth > longFile.clientWidth,
      longFileNameTruncated: longFileName.scrollWidth > longFileName.clientWidth,
    };
    multiple.remove();
    return layout;
  })()`)
  assert.equal(attachmentLayout.imageJustify, 'flex-start')
  assert.ok(Math.abs(attachmentLayout.imageOffset) < 1, 'single image aligns with assistant content')
  assert.equal(attachmentLayout.multipleJustify, 'flex-start')
  assert.ok(Math.abs(attachmentLayout.multipleOffset) < 1, 'multiple images align with assistant content')
  assert.ok(Math.abs(attachmentLayout.multipleGap - 6) < 1, 'multiple images preserve the existing gap')
  assert.equal(attachmentLayout.fileJustify, 'flex-start')
  assert.ok(Math.abs(attachmentLayout.fileOffset) < 1, 'single file aligns with assistant content')
  assert.equal(attachmentLayout.multipleFilesJustify, 'flex-start')
  assert.ok(Math.abs(attachmentLayout.multipleFilesOffset) < 1, 'multiple files align with assistant content')
  assert.ok(Math.abs(attachmentLayout.multipleFilesWrapOffset) < 1, 'wrapped files align with assistant content')
  assert.ok(Math.abs(attachmentLayout.multipleFilesGap - 6) < 1, 'wrapped files preserve the existing gap')
  assert.equal(attachmentLayout.longFileOverflow, false, 'long file names do not overflow the attachment container')
  assert.equal(attachmentLayout.longFileNameTruncated, true, 'long file names use the existing ellipsis')

  await evaluate(`document.querySelector('.attachment-long-file-layout-probe').scrollIntoView({ block: 'center' })`)
  const fileAttachmentsImage = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'file-attachments-1440.png'), Buffer.from(fileAttachmentsImage.data, 'base64'))

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  const narrowFileLayout = await evaluate(`(() => {
    const bodyLeft = document.querySelector('.assistant-body').getBoundingClientRect().left;
    return [...document.querySelectorAll('.attachment-file-layout-probe')].map((container) => ({
      offset: container.children[0].getBoundingClientRect().left - bodyLeft,
      overflow: container.scrollWidth > container.clientWidth,
    }));
  })()`)
  for (const probe of narrowFileLayout) {
    assert.ok(Math.abs(probe.offset) < 1, 'files align with assistant content at 390px')
    assert.equal(probe.overflow, false, 'files do not overflow at 390px')
  }
  assert(await evaluate(`document.documentElement.scrollWidth <= 390`))
  const narrowFileAttachmentsImage = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'file-attachments-390.png'), Buffer.from(narrowFileAttachmentsImage.data, 'base64'))

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await evaluate(`(() => {
    document.querySelectorAll('.attachment-file-layout-probe').forEach((probe) => probe.remove());
    document.querySelector('.assistant-message .message-image-preview').scrollIntoView({ block: 'center' });
  })()`)
  const desktopImage = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'desktop-1440.png'), Buffer.from(desktopImage.data, 'base64'))

  await evaluate(`document.querySelector('.assistant-message .message-image-preview img').click()`)
  await waitFor(`Boolean(document.querySelector('.document-panel .document-file-viewer')) && !document.querySelector('.ant-image-preview')`, 'image side-panel preview')
  await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').click()`)
  await waitFor(`!document.querySelector('.document-panel')`, 'side-panel preview close')

  const composerImages = [
    { name: 'composer-a.png', dataUrl: `data:image/png;base64,${pixelsA.toString('base64')}` },
    { name: 'composer-b.png', dataUrl: `data:image/png;base64,${pixelsB.toString('base64')}` },
  ]
  const composerDraft = 'image preview draft'
  const messageCount = await evaluate(`document.querySelectorAll('[data-message-id]').length`)
  await evaluate(`(() => {
    const input = document.querySelector('.composer-input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(composerDraft)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const data = new DataTransfer();
    for (const item of ${JSON.stringify(composerImages)}) {
      const bytes = Uint8Array.from(atob(item.dataUrl.split(',')[1]), (character) => character.charCodeAt(0));
      data.items.add(new File([bytes], item.name, { type: 'image/png' }));
    }
    const fileInput = document.querySelector('.composer input[type=file]');
    fileInput.files = data.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await waitFor(`(() => {
    const images = [...document.querySelectorAll('.attachment-preview .attachment-image-preview img')];
    return images.length === 2 && images.every((image) => image.complete && image.naturalWidth === 64);
  })()`, 'composer image attachments')
  await evaluate(`document.querySelectorAll('.attachment-preview .attachment-image-preview img')[1].click()`)
  await waitFor(`(() => {
    const image = document.querySelector('.ant-image-preview-img');
    return image && image.src === ${JSON.stringify(composerImages[1].dataUrl)} && image.complete && image.naturalWidth === 64;
  })()`, 'clicked composer image preview')
  assert(await evaluate(`document.documentElement.scrollWidth <= 1440`))
  const composerDesktop = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'composer-preview-1440.png'), Buffer.from(composerDesktop.data, 'base64'))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await waitFor(`!document.querySelector('.ant-image-preview')`, 'composer preview close')
  assert.equal(await evaluate(`document.querySelector('.composer-input').value`), composerDraft)
  assert.equal(await evaluate(`document.querySelectorAll('.attachment-preview .attachment-image-preview').length`), 2)
  assert.equal(await evaluate(`document.querySelectorAll('[data-message-id]').length`), messageCount)

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await evaluate(`document.querySelectorAll('.attachment-preview .attachment-image-preview img')[1].click()`)
  await waitFor(`document.querySelector('.ant-image-preview-img')?.complete && document.querySelector('.ant-image-preview-img')?.naturalWidth === 64`, 'mobile composer image preview')
  assert(await evaluate(`document.documentElement.scrollWidth <= 390`))
  const composerMobile = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'composer-preview-390.png'), Buffer.from(composerMobile.data, 'base64'))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 53 })
  await waitFor(`!document.querySelector('.ant-image-preview')`, 'mobile composer preview close')
  await evaluate(`document.querySelector('.attachment-preview figure:last-child button').click()`)
  await waitFor(`document.querySelectorAll('.attachment-preview .attachment-image-preview').length === 1`, 'remove second composer image')
  await evaluate(`document.querySelector('.attachment-preview figure button').click()`)
  await waitFor(`!document.querySelector('.attachment-preview')`, 'remove remaining composer image')
  await evaluate(`(() => {
    const input = document.querySelector('.composer-input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

  await evaluate(`document.querySelector('.assistant-message button[aria-label^="下载附件"]').click()`)
  await waitFor(async () => {
    if (!existsSync(downloaded)) return false
    return (await readFile(downloaded)).equals(pixelsA)
  }, 'downloaded attachment bytes')
  assert.equal(await readFile(downloaded, 'base64'), pixelsA.toString('base64'))

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await waitFor(`(() => {
    const image = document.querySelector('.assistant-message .message-image-preview img');
    return image && image.complete && image.naturalWidth === 64 && document.documentElement.scrollWidth <= 390;
  })()`, 'mobile attachment layout')
  const mobileImage = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'mobile-390.png'), Buffer.from(mobileImage.data, 'base64'))

  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationB)})`)
  await evaluate(`window.astraDesktop.sendMessage(${JSON.stringify(`[publish-artifact] ${outside}`)}, [], {
    workspaceId: 'workspace', conversationId: ${JSON.stringify(conversationB)},
  }, 'queue')`)
  await waitFor(async () => (await readFile(artifactLog, 'utf8')).trim().split('\n').length >= 3, 'outside path rejection')
  const logs = (await readFile(artifactLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(logs.slice(0, 2).map((entry) => entry.result.conversationId), [conversationA, conversationB])
  assert.equal(logs[2].ok, false)
  assert.match(logs[2].error, /只能发布当前工作区或 Astra Desktop 自动化目录中的文件/)
  assert.equal((await attachments(conversationB)).length, 1)
  const rawPathError = await evaluate(`window.astraDesktop.readDocument(${JSON.stringify(outside)}).then(() => '', (error) => String(error))`)
  assert.match(rawPathError, /只能预览当前工作区内的文档/)

  const report = path.join(workspace, '回归报告.md')
  const testLog = path.join(workspace, '测试结果.log')
  await writeFile(report, '# 回归报告\n全部路径通过。\n')
  await writeFile(testLog, 'PASS 3 checks\n')
  await publish(conversationA, path.basename(report), '文件已发布。')
  await publish(conversationA, path.basename(testLog), '文件已发布。')

  const recap = '[...document.querySelectorAll(".task-recap")].find((entry) => entry.textContent.includes("项成果") && entry.textContent.includes("项验证失败"))'
  await waitFor('Boolean(' + recap + ')', 'turn result contains published artifacts')
  await waitFor(recap + '.textContent.includes("项验证失败")', 'failed verification is not masked')
  await evaluate('[...(' + recap + ').querySelectorAll("button")].find((button) => button.textContent.includes("项验证失败")).click()')
  await waitFor('[...document.querySelectorAll("[role=menuitem]")].some((item) => item.textContent.includes("运行测试"))', 'verification menu')
  await evaluate('[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("运行测试")).click()')
  await waitFor('Boolean(document.querySelector("[data-run-step].notification-focus"))', 'result opens the exact verification step')

  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await evaluate(recap + '.scrollIntoView({ block: "center" })')
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
    const clip = await evaluate('(() => { const {x,y,width,height} = (' + recap + ').getBoundingClientRect(); return {x,y,width,height,scale:1}; })()')
    const shot = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })
    await writeFile(path.join(evidence, 'task-recap-' + width + '.png'), Buffer.from(shot.data, 'base64'))
  }
  await evaluate('[...(' + recap + ').querySelectorAll("button")].find((button) => button.textContent.includes("项成果")).click()')
  await waitFor('[...document.querySelectorAll("[role=menuitem]")].some((item) => item.textContent.includes("回归报告.md"))', 'artifact menu')
  await evaluate('[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("回归报告.md")).click()')
  await waitFor('document.querySelector(".artifact-search-text")?.textContent.includes("全部路径通过")', 'task recap opens report preview')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor('!document.querySelector(".artifact-search-preview")', 'task recap report closed')

  const artifactButton = `document.querySelector('button[aria-label="会话成果"]')`
  await evaluate(`${artifactButton}.click()`)
  await waitFor('document.querySelectorAll(".conversation-artifact").length === 3', 'three current conversation artifacts')
  for (const size of [[1440, 900], [390, 844]]) {
    const [width, height] = size
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await waitFor(`(() => {
      const rect = document.querySelector('.conversation-artifacts-drawer')?.getBoundingClientRect();
      return rect && rect.width > 0 && rect.x >= -2 && rect.right <= innerWidth + 2;
    })()`, `artifact drawer inside ${width} px viewport after animation`)
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `artifacts-${width}.png`), Buffer.from(screenshot.data, 'base64'))
  }
  assert(await evaluate('document.querySelector(".conversation-artifacts-list").textContent.includes("回归报告.md")'))
  assert(await evaluate('document.querySelector(".conversation-artifacts-list").textContent.includes("测试结果.log")'))
  const source = (await messages(conversationA)).find((item) => item.attachments?.some((file) => file.name === '回归报告.md'))
  await evaluate('[...document.querySelectorAll(".conversation-artifact")].find((row) => row.textContent.includes("回归报告.md")).querySelector("button:last-child").click()')
  await waitFor(`document.getElementById("message-${source.id}")?.classList.contains("notification-focus")`, 'source message highlighted')
  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationB)})`)
  await waitFor(`window.astraDesktop.getSnapshot().then((s) => s.settings.activeConversationId === ${JSON.stringify(conversationB)})`, 'other conversation selected')
  await evaluate(`${artifactButton}.click()`)
  await waitFor('document.querySelectorAll(".conversation-artifact").length === 1', 'other conversation has one artifact')
  assert(await evaluate('!document.querySelector(".conversation-artifacts-list").textContent.includes("回归报告.md")'))
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })


  await waitFor('!document.querySelector(".conversation-artifacts-drawer")', 'artifact list closed')
  await evaluate('window.astraDesktop.selectConversation(' + JSON.stringify(conversationA) + ')')
  await evaluate('document.querySelector(\'button[aria-label="会话操作"]\').click()')
  await waitFor('[...document.querySelectorAll("[role=menuitem]")].some((item) => item.textContent.includes("选择消息后导出"))', 'selection export menu')
  await evaluate('[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("选择消息后导出")).click()')
  await waitFor('Boolean(document.querySelector(".selection-export"))', 'selection dialog')
  await evaluate('[...document.querySelectorAll(".selection-export-message")].find((row) => row.textContent.includes("已发布文件附件：回归报告.md")).querySelector("input").click()')
  await evaluate('[...document.querySelectorAll(".selection-export-message")].find((row) => row.textContent.includes("已发布图片附件")).querySelector("input").click()')
  await evaluate('[...document.querySelectorAll(".selection-export button")].find((button) => button.textContent.includes("预览")).click()')
  await waitFor('document.querySelectorAll(".selection-export-message").length === 2 && document.querySelector(".selection-export").textContent.includes("保存到本地")', 'only selected messages previewed')
  assert(!(await evaluate('document.querySelector(".selection-export").textContent')).includes('测试结果.log'))
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 400))
    const clip = await evaluate('(() => { const {x,y,width,height} = document.querySelector(".selection-export").getBoundingClientRect(); return {x,y,width,height,scale:1}; })()')
    const shot = await send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: false })
    await writeFile(path.join(evidence, 'selection-export-' + width + '.png'), Buffer.from(shot.data, 'base64'))
  }
  await evaluate('[...document.querySelectorAll(".selection-export button")].find((button) => button.textContent === "保存到本地").click()')
  await waitFor('document.querySelector(".selection-export")?.textContent.includes("已导出到")', 'selected messages saved with attachment directory')
  const [exportedFolder] = await readdir(exportDirectory)
  const exported = await readFile(path.join(exportDirectory, exportedFolder, 'conversation.md'), 'utf8')
  assert.match(exported, /attachments\//)
  assert(!exported.includes('测试结果.log'))
  assert.equal((await readdir(path.join(exportDirectory, exportedFolder, 'attachments'))).length, 2)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor('!document.querySelector(".selection-export")', 'selection export closed')
  await evaluate('window.astraDesktop.selectConversation(' + JSON.stringify(conversationB) + ')')

  const palette = 'document.querySelector(".command-palette input")'
  const artifactRows = '[...document.querySelectorAll(".command-palette-list [role=option]")]'
  async function searchArtifact(fileName) {
    await evaluate('document.querySelector(\'button[aria-label="打开命令面板"]\').click()')
    await waitFor('Boolean(' + palette + ')', 'command palette open')
    await evaluate(palette + '.focus()')
    await send('Input.insertText', { text: fileName })
    const result = artifactRows + '.find((row) => row.textContent.includes("会话成果") && row.textContent.includes('
      + JSON.stringify(fileName) + '))'
    await waitFor('Boolean(' + result + ')', 'search hit for ' + fileName)
    return result
  }
  const reportResult = await searchArtifact('回归报告.md')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  async function captureSearchPanel(selector, filename) {
    // Capture only the panel, to keep test paths and the session behind it out of the published screenshot.
    await new Promise((resolve) => setTimeout(resolve, 400))
    const clip = await evaluate('(() => { const { x, y, width, height } = document.querySelector('
      + JSON.stringify(selector) + ').getBoundingClientRect(); return { x, y, width, height, scale: 1 }; })()')
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, clip })
    await writeFile(path.join(evidence, filename), Buffer.from(screenshot.data, 'base64'))
  }
  await captureSearchPanel('.command-palette', 'artifact-search.png')
  await evaluate(reportResult + '.click()')
  await waitFor('document.querySelector(".artifact-search-text")?.textContent.includes("全部路径通过")', 'text preview opened across conversations')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await waitFor('document.querySelector(".artifact-search-preview")?.getBoundingClientRect().right <= innerWidth + 2', 'preview fits narrow viewport')
  await captureSearchPanel('.artifact-search-preview', 'artifact-search-preview.png')
  await evaluate('[...document.querySelectorAll(".artifact-search-preview button")].find(button => button.textContent === "跳到来源消息").click()')
  await waitFor('document.getElementById(' + JSON.stringify('message-' + source.id) + ')?.classList.contains("notification-focus")', 'search jumps to exact source')
  const revision = await evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.authRevision)')
  const lookup = (query) => evaluate('window.astraDesktop.searchConversationArtifacts(' + revision + ', ' + JSON.stringify(query) + ')')
  const reportMatches = await lookup('回归报告.MD')
  assert.equal(reportMatches.length, 1)
  assert.equal(reportMatches[0].messageId, source.id)
  assert.equal(reportMatches[0].path, undefined)
  const stale = await evaluate('window.astraDesktop.searchConversationArtifacts(' + (revision + 1) + ', "回归报告").then(() => false, () => true)')
  assert.equal(stale, true)
  const imgResult = await searchArtifact(path.basename(sourceB))
  await evaluate(imgResult + '.click()')
  await waitFor('document.querySelector(".artifact-search-preview img")?.naturalWidth > 0', 'image preview decoded')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor('!document.querySelector(".artifact-search-preview")', 'image preview closed')
  const imageSource = (await lookup(path.basename(sourceB)))[0]
  const existingPublishedImage = logs[1].result.attachment
  const originalImage = await readFile(existingPublishedImage.path)
  await unlink(existingPublishedImage.path)
  assert.equal(imageSource.attachmentId, existingPublishedImage.id)
  const missingResult = await searchArtifact(path.basename(sourceB))
  await evaluate(missingResult + '.click()')
  await waitFor('document.querySelector(".artifact-search-preview [role=alert]")?.textContent.includes("成果文件已不可用")', 'missing file notice')
  await evaluate('[...document.querySelectorAll(".artifact-search-preview button")].find(button => button.textContent === "跳到来源消息").click()')
  await waitFor('document.getElementById(' + JSON.stringify('message-' + imageSource.messageId) + ')?.classList.contains("notification-focus")', 'missing file retains source jump')
  await writeFile(existingPublishedImage.path, originalImage)


  const browserImages = await evaluate(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const context = canvas.getContext('2d');
    context.fillRect(0, 0, 2, 2);
    return Object.fromEntries(['jpeg', 'webp'].map((format) => [format, canvas.toDataURL('image/' + format)]));
  })()`)
  const images = {
    ...browserImages,
    gif: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  }
  for (const [format, dataUrl] of Object.entries(images)) {
    assert(dataUrl.startsWith(`data:image/${format};base64,`))
    const file = path.join(screenshots, `格式样本.${format}`)
    const bytes = Buffer.from(dataUrl.split(',')[1], 'base64')
    await writeFile(file, bytes)
    const id = await publish(null, file)
    const [attachment] = await attachments(id)
    assert.equal(attachment.mimeType, `image/${format}`)
    assert((await readFile(attachment.path)).equals(bytes))
    await waitFor(`(() => [...document.querySelectorAll('.assistant-message .message-image-preview img')]
      .some((image) => image.src === ${JSON.stringify(attachment.url)} && image.complete && image.naturalWidth > 0))()`,
    `real ${format} preview`)
  }

  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({
    ok: true,
    checks: [
      'real automation-cli publish through active Astra processes',
      'two conversations receive only their own attachments',
      'real Electron image protocol decode and preview',
      'composer preview selects the clicked image and preserves draft, attachments and messages',
      'composer preview works at 1440x900 and 390x844 without root horizontal overflow',
      'PNG, JPEG, WebP and GIF publish and preview with original bytes',
      'assistant reply streams to its own message after publishing',
      'real saveDocumentAs IPC downloads byte-identical PNG',
      '1440x900 and 390x844 layouts have no root horizontal overflow',
      'outside paths are rejected without adding attachments',
      'raw readDocument outside paths return an actionable error',
    ],
    conversations: logs.slice(0, 2).map((entry) => entry.result.conversationId),
  }, null, 2))
  console.log('PASS: real Electron IPC and automation-cli artifact publishing')
  console.log(`Evidence: ${evidence}`)
} finally {
  socket?.close()
  if (child.exitCode === null) {
    child.kill('SIGTERM')
    await Promise.race([once(child, 'exit'), new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null) child.kill('SIGKILL')
  }
  await rm(root, { recursive: true, force: true })
}
