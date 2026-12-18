import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import JSZip from 'jszip'
import * as tar from 'tar-stream'

const require = createRequire(import.meta.url)
const electron = require('electron')
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-archive-attachments-')))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const evidence = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(appRoot, 'test-evidence', 'archive-attachments')
const executable = path.join(root, 'fake-archive-astra.mjs')
const executableWrapper = path.join(root, 'fake-archive-astra')
const runner = path.join(root, 'runner')
const turnLog = path.join(root, 'turns.jsonl')
const authState = path.join(root, 'auth.json')
const now = new Date().toISOString()
await Promise.all([
  mkdir(workspace, { recursive: true }),
  mkdir(conversationRoot, { recursive: true }),
  mkdir(evidence, { recursive: true }),
  mkdir(runner, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-notifications-astra.mjs'), executable),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-archive-attachments-test-runner', private: true, type: 'module', main: 'loader.mjs' })),
  writeFile(authState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'archive-qa', generation: 'archive-qa-generation', astra_url: 'https://synthetic.example.test' })),
])
await writeFile(executableWrapper, `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexec "${electron}" "${executable}" "$@"\n`, { mode: 0o755 })

async function tarBuffer(compressed) {
  const pack = tar.pack()
  pack.entry({ name: 'src/index.ts', type: 'file' }, Buffer.from('export const TAR_UI_OK = true\n'))
  pack.finalize()
  const chunks = []
  for await (const chunk of pack) chunks.push(chunk)
  const buffer = Buffer.concat(chunks)
  return compressed ? gzipSync(buffer) : buffer
}

const textFiles = []
for (let index = 1; index <= 5; index += 1) {
  const file = path.join(workspace, `note-${index}.txt`)
  await writeFile(file, `ARCHIVE_MULTI_FILE_${index}`)
  textFiles.push(file)
}
const zip = new JSZip()
zip.file('docs/readme.txt', 'ZIP_UI_OK')
zip.file('data/table.csv', 'name,value\nalpha,42\n')
const zipPath = path.join(workspace, 'sample.zip')
await writeFile(zipPath, await zip.generateAsync({ type: 'nodebuffer' }))
const tarPath = path.join(workspace, 'sample.tar')
const tgzPath = path.join(workspace, 'sample.tgz')
const tarGzPath = path.join(workspace, 'sample.tar.gz')
await Promise.all([
  writeFile(tarPath, await tarBuffer(false)),
  writeFile(tgzPath, await tarBuffer(true)),
  writeFile(tarGzPath, await tarBuffer(true)),
])
const traversal = new JSZip()
traversal.file('safe/../../escape.txt', 'SHOULD_NOT_BE_WRITTEN')
const traversalPath = path.join(workspace, 'traversal.zip')
await writeFile(traversalPath, await traversal.generateAsync({ type: 'nodebuffer' }))

const conversation = {
  id: 'archive-chat', workspaceId: 'workspace', title: 'Archive attachment acceptance', model: 'test-model', createdAt: now, updatedAt: now, source: 'astra', messages: [],
  sourcePath: path.join(conversationRoot, 'archive-chat.json'),
}
await writeFile(conversation.sourcePath, JSON.stringify({ version: 1, source: 'astra', id: conversation.id, title: conversation.title, model: conversation.model, createdAt: now, updatedAt: now, messages: [] }))
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'archive-workspace', available: true }],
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
    ASTRA_FAKE_MOI_STATE: authState,
    CODEX_HOME: path.join(root, 'codex'),
    MOI_AUTH_DIR: path.join(root, 'moi'),
    TMPDIR: '/tmp',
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
let viewportWidth = 1440
let viewportHeight = 900
const pass = (name) => { checks.push({ name, passed: true, width: viewportWidth, height: viewportHeight }); console.log(`PASS ${name}`) }
const screenshot = async (name) => {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(result.data, 'base64'))
  screenshots.push(name)
}
const waitFor = async (read, description, timeout = 30_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try {
      const result = typeof read === 'string' ? await evaluate(read) : await read()
      if (result) return result
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`Timed out: ${description}`)
}
const writeResult = async () => {
  const manifest = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8'))
  const result = {
    build: 'pnpm build',
    passed: checks.length > 0 && checks.every((check) => check.passed),
    version: manifest.version,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: appRoot, encoding: 'utf8' }).trim(),
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    checks,
    screenshots,
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
}
const setFiles = async (files) => {
  const documentNode = await send('DOM.getDocument', { depth: 1 })
  const input = await send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: 'input.attachment-file-input' })
  assert.ok(input.nodeId, 'attachment file input exists')
  await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files })
}
const setDraft = async (text) => {
  await evaluate(`(() => {
    const input = document.querySelector('.composer-input')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => Boolean(value.astraVersion && value.auth.signedIn))`, 'fixture CLI ready and signed in')
  await waitFor(`Boolean(document.querySelector('.attachment-file-input')) && Boolean(document.querySelector('.composer-send'))`, 'composer')

  await setFiles(textFiles)
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 5`, 'five pending files')
  pass('the real file input accepts a fifth attachment without the legacy four-file warning')
  await setFiles([zipPath, tarPath, tgzPath, tarGzPath])
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 9`, 'nine pending files')
  assert.equal(await evaluate(`document.querySelector('.attachment-file-input').accept.includes('.tar.gz')`), true)
  await setDraft('分析这些附件并保留目录上下文。')
  await screenshot('desktop-pending.png')
  pass('ZIP, TAR, TGZ and TAR.GZ can be appended to the same draft')

  await evaluate(`document.querySelector('.composer-send').click()`)
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => {
    const current = value.conversations.find((item) => item.id === value.settings.activeConversationId)
    return current?.messages.some((message) => message.role === 'user' && message.attachments?.length === 9)
  })`, 'nine persisted attachments', 60_000)
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => {
    const current = value.conversations.find((item) => item.id === value.settings.activeConversationId)
    return !value.runningConversationIds.includes(value.settings.activeConversationId) && current?.messages.some((message) => message.role === 'assistant' && message.status === 'completed')
  })`, 'fake agent completion', 60_000)
  const persisted = await evaluate(`window.astraDesktop.getSnapshot().then((value) => {
    const current = value.conversations.find((item) => item.id === value.settings.activeConversationId)
    const message = current?.messages.find((item) => item.role === 'user' && item.attachments?.length === 9)
    return message?.attachments?.map((file) => ({ name: file.name, kind: file.kind, fileCount: file.archive?.fileCount, extractionRoot: file.archive?.extractionRoot, extractedText: file.extractedText }))
  })`)
  assert.equal(persisted.length, 9)
  assert.deepEqual(persisted.filter((file) => file.kind === 'archive').map((file) => file.name).sort(), ['sample.tar', 'sample.tar.gz', 'sample.tgz', 'sample.zip'])
  assert.ok(persisted.filter((file) => file.kind === 'archive').every((file) => file.fileCount > 0 && file.extractionRoot && file.extractedText))
  assert.equal(await evaluate(`document.querySelectorAll('.user-message .message-file').length`), 9)
  await screenshot('desktop-message.png')
  pass('all nine attachments persist once and every archive stores parsed metadata')

  const turns = (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  const prompt = turns.map((turn) => (Array.isArray(turn) ? turn : turn.input || []).map((item) => item.text || '').join('\n')).join('\n')
  assert.match(prompt, /ZIP_UI_OK/)
  assert.match(prompt, /TAR_UI_OK/)
  assert.match(prompt, /ARCHIVE_MULTI_FILE_5/)
  assert.match(prompt, /不要读取压缩包二进制/)
  assert.match(prompt, /解压目录：/)
  pass('the model prompt contains extracted archive content, the fifth file and safe read guidance')

  const attachmentEntriesBeforeFailure = await readdir(path.join(userData, 'attachments'))
  await evaluate(`document.querySelector('button[aria-label="预览附件 sample.zip"]').click()`)
  await waitFor(`document.querySelector('.document-panel .document-text')?.textContent.includes('docs/readme.txt')`, 'ZIP manifest')
  const manifest = await evaluate(`document.querySelector('.document-panel .document-text').textContent`)
  assert.match(manifest, /data\/table.csv/)
  assert.match(manifest, /2 个文件/)
  await screenshot('desktop-zip-manifest.png')
  pass('clicking the ZIP attachment opens its directory manifest in the existing side panel')

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  viewportWidth = 390
  viewportHeight = 844
  await new Promise((resolve) => setTimeout(resolve, 300))
  const layout = await evaluate(`(() => { const panel = document.querySelector('.document-panel').getBoundingClientRect(); return { viewport: innerWidth, pageWidth: document.documentElement.scrollWidth, left: panel.left, right: panel.right } })()`)
  assert.ok(layout.pageWidth <= layout.viewport + 1, JSON.stringify(layout))
  assert.ok(layout.left >= 0 && layout.right <= layout.viewport + 1, JSON.stringify(layout))
  await screenshot('narrow-zip-manifest.png')
  pass('390x844 archive preview has no horizontal overflow')

  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  viewportWidth = 1440
  viewportHeight = 900
  await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').click()`)
  await setFiles([traversalPath])
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 1`, 'malicious ZIP pending')
  await setDraft('不应执行恶意档案。')
  await evaluate(`document.querySelector('.composer-send').click()`)
  await waitFor(`document.querySelector('.error-alert')?.textContent.includes('路径穿越')`, 'visible traversal error')
  await waitFor(`document.querySelectorAll('.attachment-preview figure').length === 1`, 'draft restored after rejection')
  assert.equal(existsSync(path.join(workspace, 'escape.txt')), false)
  assert.deepEqual(await readdir(path.join(userData, 'attachments')), attachmentEntriesBeforeFailure)
  await screenshot('desktop-invalid-archive.png')
  pass('malicious ZIP shows an error, restores the draft and leaves no extracted files')

  await rm(path.join(evidence, 'failure.json'), { force: true })
  await writeResult()
  console.log(`Archive attachment acceptance passed: ${checks.length} checks`)
} catch (error) {
  let failureScreenshot
  if (send) {
    try {
      await screenshot('failure.png')
      failureScreenshot = 'failure.png'
    } catch {}
  }
  const debug = evaluate ? await evaluate(`(() => ({
    body: document.body.innerText.slice(0, 8000),
    pendingCount: document.querySelectorAll('.attachment-preview figure').length,
    inputFileCount: document.querySelector('.attachment-file-input')?.files?.length,
    inputFiles: Array.from(document.querySelector('.attachment-file-input')?.files || []).map((file) => ({ name: file.name, size: file.size, type: file.type })),
    accept: document.querySelector('.attachment-file-input')?.accept,
  }))()`).catch((cause) => String(cause)) : 'renderer unavailable'
  checks.push({ name: 'archive attachment acceptance', passed: false, width: viewportWidth, height: viewportHeight, actual: String(error).slice(0, 1200) })
  await writeFile(path.join(evidence, 'failure.json'), JSON.stringify({ error: String(error), output, debug, failureScreenshot }, null, 2))
  await writeResult()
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
