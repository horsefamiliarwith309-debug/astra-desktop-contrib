import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openDataImport } from './cdp-navigation.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const temporary = await mkdtemp(path.join(os.tmpdir(), 'astra-selective-import-'))
const sourceRoot = path.join(temporary, 'source')
const userData = path.join(temporary, 'user-data')
const sessions = path.join(sourceRoot, 'sessions', 'v1', 'users', 'account', 'sessions')
const evidence = path.join(root, 'test-evidence')
await mkdir(sessions, { recursive: true })
await mkdir(evidence, { recursive: true })

const journal = (id, text, timestamp) => ({
  filePath: path.join(sessions, `${id}.jsonl`),
  raw: [
    JSON.stringify({ type: 'session_start', ts: timestamp, session_id: id }),
    JSON.stringify({ type: 'turn', ts: timestamp, turn: 1, model: 'deepseek-v4.1-flash', user_input: text, assistant_output: `Response to ${text}`, tool_calls: [] }),
  ].join('\n'),
})
const fixtures = [
  journal('keep-session', '保留这条正常会话', '2026-11-28T08:00:00Z'),
  journal('exclude-session', '奇怪的运行缓存，不应导入', '2026-11-28T08:01:00Z'),
  journal('long-session', `超长会话标题 ${'Astra history selection '.repeat(6)}需要正确截断`, '2026-11-28T08:02:00Z'),
]
for (const fixture of fixtures) await writeFile(fixture.filePath, fixture.raw)
const invalidPath = path.join(sessions, 'invalid.jsonl')
await writeFile(invalidPath, '{not-json}\n')

const moiState = path.join(temporary, 'auth.json')
const moiDirectory = path.join(temporary, 'moi')
const deployment = 'https://astra-import.example.test'
await mkdir(moiDirectory)
await writeFile(path.join(moiDirectory, 'auth.json'), '{}', { mode: 0o600 })
await writeFile(moiState, JSON.stringify({
  version: 1, state: 'signed_in', environment: 'astra-import-test', subject: 'account',
  generation: 'astra-import-generation', astra_url: deployment,
}))
const imported = path.join(userData, 'imports', 'codex')
await mkdir(path.join(imported, 'automations'), { recursive: true })
await writeFile(path.join(imported, 'plugin-config.json'), JSON.stringify({ plugins: { 'browser@openai-bundled': { enabled: true } } }))
await writeFile(path.join(imported, 'automations', 'weekly.json'), JSON.stringify({ id: 'weekly', name: 'Weekly QA', rrule: 'FREQ=WEEKLY' }))

const portServer = createServer()
portServer.listen(0, '127.0.0.1')
await once(portServer, 'listening')
const address = portServer.address()
assert(address && typeof address === 'object')
const port = address.port
await new Promise((resolve) => portServer.close(resolve))

const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: root,
  env: {
    ...process.env,
    ASTRA_DESKTOP_BIN: path.join(root, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: sourceRoot,
    MOI_AUTH_DIR: moiDirectory,
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    ASTRA_WORKBUDDY_HOME: path.join(temporary, 'workbuddy'),
    ASTRA_PI_HOME: path.join(temporary, 'pi'),
    ASTRA_QODER_HOME: path.join(temporary, 'qoder'),
    CODEX_HOME: path.join(temporary, 'codex'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let processOutput = ''
child.stdout.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })
child.stderr.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })

let socket
try {
  let target
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
    } catch {
      // Electron may still be starting.
    }
    if (!target) await new Promise((resolve) => setTimeout(resolve, 200))
  }
  assert(target, `Astra Desktop did not start.\n${processOutput}`)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let nextId = 1
  const pending = new Map()
  const errors = []
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.id && pending.has(frame.id)) {
      const { resolve, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      frame.error ? reject(new Error(JSON.stringify(frame.error))) : resolve(frame.result)
    }
    if (frame.method === 'Runtime.exceptionThrown') errors.push(frame.params)
    if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') errors.push(frame.params)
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
  const waitFor = async (expression, timeout = 30_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await evaluate(`Boolean(${expression})`)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    console.error(processOutput)
    throw new Error(`Timed out waiting for ${expression}`)
  }
  const screenshot = async (name, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 300))
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const clickText = (selector, text) => waitFor(`(() => {
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.getClientRects().length && !item.disabled && item.textContent.includes(${JSON.stringify(text)}));
    element?.click();
    return Boolean(element);
  })()`)
  await send('Runtime.enable')
  await send('Page.enable')
  await waitFor('Boolean(document.querySelector(".desktop-shell"))')
  await waitFor('window.astraDesktop.getSnapshot && document.querySelector(".header-subtitle")')
  await waitFor('window.astraDesktop.getSnapshot().then((state) => state.auth.signedIn && state.astraVersion)')
  await evaluate('window.astraDesktop.dismissFileAccessGuide()')
  assert.equal((await evaluate('window.astraDesktop.getSnapshot()')).conversations.length, 0)

  if (!await evaluate('Boolean(document.querySelector(".import-view"))')) await openDataImport(evaluate, waitFor)
  await clickText('.import-source-card button', '选择并导入')
  await waitFor('document.querySelectorAll(".astra-import-results .reference-result-row").length === 3')
  const listed = await evaluate('window.astraDesktop.listAstraHistory()')
  assert.equal(listed.length, 3)
  assert(listed.every((item) => item.sourcePath.startsWith(sourceRoot)))
  assert.equal(await evaluate('document.querySelector(".astra-import-modal .ant-modal-footer .ant-btn-primary").disabled'), true)
  await screenshot('astra-import-1440', 1440, 900)
  await screenshot('astra-import-390', 390, 844)
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  const selected = listed.find((item) => item.id === 'keep-session')
  const revision = await evaluate('window.astraDesktop.getSnapshot().then((state) => state.authRevision)')
  assert.deepEqual(await evaluate(`window.astraDesktop.importHistory([${JSON.stringify(selected.sourcePath)}], ${revision})`),
    { imported: 1, updated: 0 })
  const snapshot = await evaluate('window.astraDesktop.getSnapshot()')
  assert.deepEqual(snapshot.conversations.map((item) => item.id), ['keep-session'])
  for (const fixture of fixtures) assert.equal(await readFile(fixture.filePath, 'utf8'), fixture.raw)
  assert.equal(await readFile(invalidPath, 'utf8'), '{not-json}\n')
  if (await evaluate('Boolean(document.querySelector(".astra-import-modal .ant-modal-close"))')) {
    await evaluate('document.querySelector(".astra-import-modal .ant-modal-close").click()')
    await waitFor('!document.querySelector(".astra-import-modal")?.getClientRects().length')
  }
  await clickText('.import-source-card button', '查看 Codex 导入记录')
  await waitFor('document.querySelector(".ant-drawer-open")?.textContent.includes("内置能力覆盖")')
  await screenshot('import-records-1440', 1440, 900)
  await clickText('.ant-drawer-open [role=tab]', '自动化')
  await waitFor('document.querySelector(".ant-drawer-open")?.textContent.includes("Weekly QA")')
  await screenshot('import-records-390', 390, 844)
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  assert.equal(errors.length, 0, JSON.stringify(errors))

  console.log(JSON.stringify({
    imported: snapshot.conversations.map((item) => item.title),
    sourceFilesUnchanged: true,
    desktopScreenshot: path.join(evidence, 'astra-import-1440.png'),
    narrowScreenshot: path.join(evidence, 'astra-import-390.png'),
    errors,
  }, null, 2))
} finally {
  socket?.close()
  if (child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (child.exitCode === null) child.kill('SIGKILL')
  }
  await rm(temporary, { recursive: true, force: true })
}
