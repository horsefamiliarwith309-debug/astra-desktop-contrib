import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation, sendSelectedMessage } from './cdp-navigation.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-work-cdp-'))
const evidence = process.env.QA_EVIDENCE
const userData = path.join(root, 'user')
const workspace = path.join(root, 'project')
const stateRoot = path.join(root, 'astra-state')
const journalRoot = path.join(stateRoot, 'sessions', 'v1', 'users', 'synthetic-user', 'sessions')
const moiState = path.join(root, 'moi-status.json')
const deployment = 'https://astra.example.test'
await Promise.all([mkdir(userData), mkdir(workspace), mkdir(journalRoot, { recursive: true }), evidence && mkdir(evidence, { recursive: true })])
const now = new Date().toISOString()
const legacyChats = ['legacy-owned-later', 'legacy-left-unclaimed'].map((id) => ({
  id, workspaceId: 'local-project', title: id, model: 'test-model', source: 'astra', createdAt: now, updatedAt: now,
  sourcePath: path.join(userData, 'conversations', 'astra', `${id}.json`),
  messages: [
    { id: `${id}-user`, role: 'user', text: 'Synthetic legacy history', status: 'completed', tools: [], createdAt: now },
    { id: `${id}-assistant`, role: 'assistant', text: 'Synthetic prior result', status: 'completed', tools: [], createdAt: now, usage: { input: 10, output: 5 } },
  ],
}))
await mkdir(path.join(userData, 'conversations', 'astra'), { recursive: true })
for (const chat of legacyChats) await writeFile(chat.sourcePath, JSON.stringify({ version: 1, ...chat }))
const journalPath = path.join(journalRoot, 'imported-journal.jsonl')
const journalContent = JSON.stringify({ type: 'turn', turn: 1, ts: now, user_input: 'Synthetic imported history', assistant_output: 'Synthetic response', model: 'test-model' }) + '\n'
await writeFile(journalPath, journalContent)
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'local-project', path: workspace, name: 'Local project', available: true }],
  conversations: legacyChats,
  subagents: [{ id: 'legacy-subagent', parentId: legacyChats[0].id, workspaceId: 'local-project', title: 'Synthetic subagent', messages: [], model: 'test-model', createdAt: now, updatedAt: now }],
  works: [], restrictWorkspaces: false, fileAccessGuideCompleted: true,
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'local-project', activeConversationId: null },
}))
await writeFile(moiState, JSON.stringify({ version: 1, state: 'not_configured', delay: 1200 }))
let child
let socket
let processOutput = ''
let nextId = 1
const pending = new Map()
const errors = []

function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}

async function waitFor(expression, timeout = 20_000, label = expression) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await delay(150)
  }
  const details = await evaluate('({ modal: document.querySelector(".astra-import-modal")?.textContent, alerts: [...document.querySelectorAll("[role=alert]")].map((item) => item.textContent) })')
  throw new Error(`Timed out waiting for ${label}\n${JSON.stringify(details)}`)
}

async function launch() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: repo,
    detached: true,
    env: {
      ...process.env,
      ASTRA_DESKTOP_BIN: path.join(repo, 'tests', 'fixtures', 'fake-astra.mjs'),
      ASTRA_LOCAL_STATE_ROOT: stateRoot,
      CODEX_HOME: path.join(root, 'codex'),
      MOI_AUTH_DIR: path.join(root, 'moi-credentials'),
      ASTRA_FAKE_MOI_STATE: moiState,
      ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
      ASTRA_FAKE_TURN_DELAY_MS: '3000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-16_000) })
  }
  let target
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`)
      target = (await response.json()).find((item) => item.type === 'page' && item.title === 'Astra Desktop')
    } catch {
      if (child.exitCode !== null) throw new Error(`Desktop exited during launch.\n${processOutput}`)
    }
    if (!target) await delay(200)
  }
  assert(target, `Desktop renderer was unavailable.\n${processOutput}`)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    const request = pending.get(frame.id)
    if (request) {
      pending.delete(frame.id)
      if (frame.error) request.reject(new Error(JSON.stringify(frame.error)))
      else request.resolve(frame.result)
    }
    if (frame.method === 'Runtime.exceptionThrown' || (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error')) {
      errors.push(frame.params)
    }
  })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  await waitFor('Boolean(document.querySelector(".desktop-shell"))')
}

async function stop() {
  socket?.close()
  socket = undefined
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit')
    process.kill(-child.pid, 'SIGTERM')
    await Promise.race([done, delay(3_000)])
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(-child.pid, 'SIGKILL')
      await done
    }
  }
  child = undefined
}

async function screenshot(name, width = 1440, height = 900) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await delay(250)
  const overflow = await evaluate('document.body.scrollWidth - window.innerWidth')
  assert(overflow <= 1, `Unexpected horizontal overflow at ${width}: ${overflow}`)
  assert(await evaluate(`(() => {
    const modal = document.querySelector('.astra-import-modal');
    if (!modal) return true;
    const bounds = modal.getBoundingClientRect();
    return bounds.top >= 0 && bounds.bottom <= innerHeight;
  })()`), `History dialog footer is outside the ${width}x${height} viewport`)
  if (evidence) {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
}

async function clickButton(label, rootSelector) {
  await evaluate(`(() => {
    const root = ${rootSelector ? `document.querySelector(${JSON.stringify(rootSelector)})` : 'document'};
    const button = [...root.querySelectorAll('button')].find((item) => item.textContent.replace(/\\s+/g, '') === ${JSON.stringify(label.replace(/\s+/g, ''))} && item.getBoundingClientRect().width > 0);
    if (!button || button.disabled) throw new Error('Button not available: ' + ${JSON.stringify(label)});
    button.click();
  })()`)
}

const statusIs = (state) => `window.astraDesktop.getSnapshot().then((value) => value.auth.state === ${JSON.stringify(state)})`
const updateMoi = async (patch) => writeFile(moiState, JSON.stringify({ ...JSON.parse(await readFile(moiState)), ...patch }))
try {
  await launch()
  await waitFor(statusIs('not_configured'))
  await screenshot('astra-login-one-click-390', 390, 844)
  await screenshot('astra-login-one-click-1440')
  assert.equal(await evaluate('Boolean(document.querySelector("#moi-deployment"))'), false)
  await evaluate(`(() => {
    const button = [...document.querySelectorAll('.connection-alert button')].find((item) => item.textContent.includes('登录并连接'));
    if (!button) throw new Error('One-click login button not found');
    button.focus();
  })()`)
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
  await waitFor(statusIs('authorizing'))
  await waitFor('document.querySelector(".connection-alert")?.textContent.includes("请在浏览器中完成登录")')
  assert.equal(await evaluate(`[...document.querySelectorAll('.connection-alert button')].find((item) => item.textContent.includes('等待授权'))?.disabled`), true)
  const duplicate = await evaluate('window.astraDesktop.startLogin().then(() => "", (error) => error.message)')
  assert.match(duplicate, /已有 MOI 登录操作/)
  await waitFor(statusIs('signed_in'))
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.models.length > 0)')
  await screenshot('astra-login-connected-390', 390, 844)
  await screenshot('astra-login-connected-1440')

  const signedIn = await evaluate('window.astraDesktop.getSnapshot()')
  assert.equal(signedIn.auth.session.generationSupported, true)
  assert.equal(signedIn.conversations.length, 0, 'Unowned histories must not be silently assigned at login')
  assert.equal(signedIn.subagents.length, 0)
  assert.equal((await evaluate('window.astraDesktop.getUsageSummary("all")')).totals.total, 0)
  await waitFor('!document.querySelector(".workspace-briefing")?.textContent.includes("legacy-left-unclaimed")')
  await openAppNavigation(evaluate, waitFor, '导入 Astra 历史')
  await waitFor('document.querySelector(".astra-import-modal")?.textContent.includes("认领旧版历史")')
  await screenshot('moi-legacy-claim-390', 390, 844)
  await screenshot('moi-legacy-claim-1440')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor('!document.querySelector(".astra-import-modal")')
  await openAppNavigation(evaluate, waitFor, '导入 Astra 历史')
  await waitFor('document.querySelector(".astra-import-modal")?.textContent.includes("认领旧版历史")')
  await evaluate(`document.querySelector('input[aria-label="选择导入 legacy-owned-later"]').click()`)
  await waitFor('document.querySelector(".astra-import-modal")?.textContent.includes("已选 1 个")')
  await clickButton('导入选中（1）', '.astra-import-modal')
  await waitFor('!document.querySelector(".astra-import-modal")')
  const claimed = await evaluate('window.astraDesktop.getSnapshot()')
  assert.deepEqual(claimed.conversations.map(({ id }) => id), ['legacy-owned-later'])
  assert.equal(claimed.conversations[0].moiOwner, JSON.stringify(['test-deployment', 'account-a']))
  assert.equal(claimed.subagents.length, 1)
  assert.equal((await evaluate('window.astraDesktop.getUsageSummary("all")')).totals.total, 15)
  const imported = await evaluate(`window.astraDesktop.importHistory([${JSON.stringify(journalPath)}], ${signedIn.authRevision})`)
  assert.equal(imported.imported, 1)
  assert((await evaluate('window.astraDesktop.getSnapshot()')).conversations.some(({ id }) => id === 'imported-journal'))
  assert((await evaluate('window.astraDesktop.listAstraHistory()')).some(({ id, status }) => id === 'legacy-left-unclaimed' && status === 'unclaimed'))
  assert.equal(await readFile(journalPath, 'utf8'), journalContent, 'History import must not rewrite its CLI journal')
  await stop()
  await launch()
  await waitFor(statusIs('signed_in'))
  assert.deepEqual((await evaluate('window.astraDesktop.getSnapshot()')).conversations.map(({ id }) => id).sort(), ['imported-journal', 'legacy-owned-later'])

  await sendSelectedMessage(evaluate, '一个旧账号任务')
  const busyResult = await evaluate('window.astraDesktop.startLogin().then(() => "", (error) => error.message)')
  assert.match(busyResult, /等待本机任务/)
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.runningConversationIds.length === 0)')
  await updateMoi({ deny: true })
  const denied = await evaluate(`(async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        return await window.astraDesktop.startLogin()
      } catch (error) {
        if (!error.message.includes("等待本机任务")) throw error
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    throw new Error("Old account turn did not settle")
  })()`)
  assert.match(denied.operationError, /UC authorization denied/)
  assert.doesNotMatch(denied.operationError, /fake-private-challenge/)
  assert.equal(denied.session.generation, signedIn.auth.session.generation)

  await updateMoi({ deny: false, nextSubject: 'account-b', revokeError: true })
  await evaluate('window.astraDesktop.startLogin()')
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.session?.subject === "account-b")')
  const switched = await evaluate('window.astraDesktop.getSnapshot()')
  assert.equal(switched.conversations.length, 0)
  assert.equal(switched.subagents.length, 0)
  assert.equal((await evaluate('window.astraDesktop.getUsageSummary("all")')).totals.total, 0)
  await waitFor('!document.querySelector(".workspace-briefing")?.textContent.includes("legacy-owned-later")')
  const otherAccountHistory = await evaluate('window.astraDesktop.listAstraHistory()')
  assert(!otherAccountHistory.some(({ id }) => ['imported-journal', 'legacy-owned-later'].includes(id)))
  const hiddenImport = await evaluate(`window.astraDesktop.importHistory([${JSON.stringify(journalPath)}, "desktop-history:legacy-owned-later"])`)
  assert.deepEqual(hiddenImport, { imported: 0, updated: 0 })
  const staleImport = await evaluate(`window.astraDesktop.importHistory(["desktop-history:legacy-left-unclaimed"], ${signedIn.authRevision}).then(() => "", (error) => error.message)`)
  assert.match(staleImport, /会话已变更/)
  assert.equal(await readFile(journalPath, 'utf8'), journalContent)
  const stale = await evaluate(`window.astraDesktop.startWork({ goal: "stale intent", doneWhen: [] }, ${signedIn.authRevision}).then(() => "", (error) => error.message)`)
  assert.match(stale, /会话已变更/)

  await updateMoi({ unsupportedGeneration: true })
  const legacyCli = await evaluate('window.astraDesktop.refreshAuth()')
  assert.equal(legacyCli.state, 'signed_in')
  assert.equal(legacyCli.session.generationSupported, false)
  assert.doesNotMatch(legacyCli.summary || '', /升级.*配套 CLI/)
  await screenshot('astra-login-legacy-cli-connected-1440')
  await updateMoi({ unsupportedGeneration: false })
  await evaluate('window.astraDesktop.refreshAuth()')
  await waitFor(statusIs('signed_in'))

  await stop()
  await launch()
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.session?.subject === "account-b")')
  await evaluate('document.querySelector("button[aria-label=\'MOI 账号菜单\']").click()')
  await waitFor('[...document.querySelectorAll("[role=menuitem]")].some((item) => item.textContent.includes("退出本机 MOI 登录"))')
  await evaluate('[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("退出本机 MOI 登录")).click()')
  await waitFor('document.querySelector(".ant-modal")?.textContent.includes("本机 Astra CLI")')
  await clickButton('退出本机登录', '.ant-modal')
  await waitFor(statusIs('signed_out'))
  await waitFor('document.querySelector(".connection-alert")?.textContent.includes("UC revocation unavailable")')
  assert.doesNotMatch(processOutput, /fake-private-challenge/)
  assert.deepEqual(errors, [])
  console.log('Verified MOI login, explicit legacy-history claim, journal import, restart persistence, account isolation, and local logout against CLI fixtures.')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
