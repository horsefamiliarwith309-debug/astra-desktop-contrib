import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const electron = require('electron')
const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-generated-file-links-'))
const userData = path.join(root, 'user-data')
const workspace = path.join(root, '工作 区')
const fakeCli = path.join(root, 'fake-artifact-astra.mjs')
const runner = path.join(root, 'runner')
const evidence = path.join(appRoot, 'test-evidence', 'generated-file-links')
const artifactLog = path.join(root, 'artifacts.jsonl')
const files = [
  { name: '生成 报告.html', content: '<!doctype html><title>HTML 预览</title><h1>HTML 链接预览通过</h1>', kind: 'html', selector: '.document-html-frame' },
  { name: '生成 说明.md', content: '# Markdown 链接预览通过\n', kind: 'markdown', selector: '.document-panel .markdown-body' },
  { name: '生成 数据.csv', content: 'name,value\n预览,通过\n', kind: 'viewer', selector: '.document-file-viewer' },
]

await Promise.all([
  mkdir(path.join(userData, 'automation', 'screenshots'), { recursive: true }),
  mkdir(workspace, { recursive: true }),
  mkdir(runner, { recursive: true }),
  mkdir(evidence, { recursive: true }),
])
await Promise.all([
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-artifact-astra.mjs'), fakeCli),
  copyFile(path.join(appRoot, 'tests', 'fixtures', 'electron-artifact-loader.mjs'), path.join(runner, 'loader.mjs')),
  writeFile(path.join(runner, 'package.json'), JSON.stringify({ name: 'astra-generated-file-links-runner', private: true, type: 'module', main: 'loader.mjs' })),
  writeFile(artifactLog, ''),
  ...files.map((file) => writeFile(path.join(workspace, file.name), file.content)),
])
await chmod(fakeCli, 0o755)
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'generated-file-links', available: true }],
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
    ASTRA_LOCAL_STATE_ROOT: path.join(root, 'local-state'),
    ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'),
    ASTRA_QA_ARTIFACT_LOG: artifactLog,
    ASTRA_QA_AUTOMATION_WRAPPER: path.join(userData, 'bin', 'astra-desktop-automate'),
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
  const rendererErrors = []
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.method === 'Runtime.exceptionThrown') rendererErrors.push(frame.params)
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
    const failure = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, 'failure.png'), Buffer.from(failure.data, 'base64'))
    assert.fail(`Timed out waiting for ${description}\n${output}`)
  }
  const capture = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(screenshot.data, 'base64'))
  }

  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => snapshot.auth.state === 'signed_in')`, 'fake CLI authentication')
  const conversation = await evaluate('window.astraDesktop.newConversation()')
  const sendPrompt = async (prompt) => {
    const result = await evaluate(`window.astraDesktop.sendMessage(${JSON.stringify(prompt)}, [], {
      workspaceId: 'workspace', conversationId: ${JSON.stringify(conversation.id)},
    }, 'queue').then((value) => ({ value }), (error) => ({ error: String(error) }))`)
    assert.equal(result.error, undefined, result.error)
    assert.equal(result.value?.ok, true, JSON.stringify(result))
  }
  const messages = () => evaluate(`window.astraDesktop.getSnapshot().then((snapshot) => (
    snapshot.conversations.find((item) => item.id === ${JSON.stringify(conversation.id)})?.messages || []
  ))`)
  const verifyPreview = async (file, clickTarget, evidenceName) => {
    const document = await evaluate(`window.astraDesktop.readDocument(${JSON.stringify(path.join(workspace, file.name))})`)
    assert.equal(document.kind, file.kind)
    if (file.kind === 'viewer') assert(document.dataUrl?.length > 0)
    await evaluate(`${clickTarget}.click()`)
    await waitFor(`document.querySelector('.document-panel .document-heading strong')?.textContent === ${JSON.stringify(file.name)}
      && Boolean(document.querySelector(${JSON.stringify(file.selector)}))
      && !document.querySelector('.document-panel [role="alert"]')`, `${file.name} opens in the application preview`)
    if (file.kind === 'html') {
      assert(await evaluate(`document.querySelector('.document-html-frame').srcdoc.includes('HTML 链接预览通过')`))
      assert.equal(await evaluate(`document.querySelector('.document-html-frame').getAttribute('sandbox')`), '')
    } else if (file.kind === 'markdown') {
      assert(await evaluate(`document.querySelector('.document-panel .markdown-body').textContent.includes('Markdown 链接预览通过')`))
    }
    await capture(evidenceName)
    await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').click()`)
    await waitFor(`!document.querySelector('.document-panel')`, `${file.name} preview closes`)
  }

  await sendPrompt(`[file-link-preview] ${JSON.stringify(files.map((file) => path.join(workspace, file.name)))}`)
  for (const file of files) {
    const link = `[...document.querySelectorAll('.assistant-message a')].find((candidate) => candidate.textContent.trim() === ${JSON.stringify(file.name)})`
    await waitFor(`(() => {
      const candidate = ${link};
      return candidate && candidate.getAttribute('href')?.startsWith('file://');
    })()`, `${file.name} keeps its local file link`)
    await verifyPreview(file, link, `link-${path.extname(file.name).slice(1)}`)
  }

  for (const file of files) {
    await sendPrompt(`[publish-artifact] ${file.name}`)
    const source = await waitFor(async () => (await messages()).find((message) => message.attachments?.some((attachment) => attachment.name === file.name)), `${file.name} published attachment`)
    const attachment = source.attachments.find((item) => item.name === file.name)
    assert.equal((await readFile(attachment.path, 'utf8')), file.content)
    const button = `document.getElementById(${JSON.stringify(`message-${source.id}`)}).querySelector('.message-file-preview')`
    await waitFor(`Boolean(${button})`, `${file.name} attachment preview button`)
    await verifyPreview(file, button, `attachment-${path.extname(file.name).slice(1)}`)
  }

  const missing = path.join(workspace, 'missing.md')
  await sendPrompt(`[file-link-preview] ${JSON.stringify([missing])}`)
  const missingLink = `[...document.querySelectorAll('.assistant-message a')].find((candidate) => candidate.textContent.trim() === 'missing.md')`
  await waitFor(`Boolean(${missingLink})`, 'missing file link')
  await evaluate(`${missingLink}.click()`)
  await waitFor(`document.querySelector('.document-panel [role="alert"]')?.textContent.length > 0`, 'missing file shows an actionable error')
  await evaluate(`document.querySelector('button[aria-label="关闭文档预览"]').click()`)
  assert.deepEqual(rendererErrors, [])

  const published = (await readFile(artifactLog, 'utf8')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  assert.equal(published.length, files.length)
  assert(published.every((entry) => entry.ok && entry.result.conversationId === conversation.id))
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({
    ok: true,
    conversationId: conversation.id,
    checks: [
      'HTML, Markdown and CSV file links open in the existing in-app preview',
      'HTML, Markdown and CSV publish as current-conversation attachments with byte-identical content',
      'published attachments open in the same in-app preview',
      'missing local files show an error instead of silently ignoring the click',
      'renderer exceptions: 0',
    ],
  }, null, 2))
  console.log('PASS: generated file links and published attachments preview in Astra Desktop')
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
