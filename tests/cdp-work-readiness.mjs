import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openAppNavigation } from './cdp-navigation.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const electronExecutable = path.join(root, 'node_modules', 'electron', 'dist', (await readFile(path.join(root, 'node_modules', 'electron', 'path.txt'), 'utf8')).trim())
const output = process.env.ASTRA_UI_CHECK_OUTPUT || path.join(root, 'test-evidence', 'work-readiness')
await mkdir(output, { recursive: true })
const checks = []
const screenshots = []
let build = 'development'

function record(name, passed, width = 1440, height = 900, actual) {
  checks.push({ name, passed, width, height, ...(actual ? { actual } : {}) })
}

function shellQuote(value) {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

async function availablePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address === 'object')
  const port = address.port
  await new Promise((resolve) => server.close(resolve))
  return port
}

async function runScenario(behavior, verify) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), `astra-work-${behavior}-ui-`))
  const userData = path.join(temporary, 'user-data')
  const localState = path.join(temporary, 'local-state')
  const workspace = path.join(temporary, 'project')
  const port = await availablePort()
  await mkdir(userData, { recursive: true })
  await mkdir(localState, { recursive: true })
  await mkdir(workspace, { recursive: true })
  await writeFile(path.join(workspace, 'package.json'), JSON.stringify({ name: `work-${behavior}-fixture`, private: true }))
  await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
    workspaces: [{ id: 'work-qa', path: workspace, name: 'Work QA' }],
    conversations: [],
    works: [],
    settings: { activeWorkspaceId: 'work-qa', activeConversationId: null, model: 'test-model', permissionMode: 'prompt' },
    fileAccessGuideCompleted: true,
  }))
  const cliWrapper = path.join(temporary, 'fake-astra')
  await writeFile(cliWrapper, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(process.execPath)} ${shellQuote(path.join(root, 'tests', 'fixtures', 'fake-astra.mjs'))} "$@"\n`, { mode: 0o700 })
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  Object.assign(env, {
    ASTRA_DESKTOP_BIN: cliWrapper,
    ASTRA_LOCAL_STATE_ROOT: localState,
    ASTRA_FAKE_WORK_STATE: path.join(temporary, 'work-state.json'),
    ASTRA_FAKE_WORK_BEHAVIOR: behavior,
  })
  const child = spawn(electronExecutable, ['.', '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let processOutput = ''
  child.stdout.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-16_000) })
  child.stderr.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-16_000) })
  let socket
  const rendererErrors = []
  let failureContext = async () => ({ note: 'renderer unavailable' })
  try {
    let target
    for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
      try {
        const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
        target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
      } catch {
        // Electron is still starting.
      }
      if (!target) await new Promise((resolve) => setTimeout(resolve, 200))
    }
    assert(target, `Astra Desktop did not start for ${behavior}.\n${processOutput}`)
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
      if (frame.method === 'Runtime.exceptionThrown') rendererErrors.push(frame.params)
      if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') rendererErrors.push(frame.params)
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
    failureContext = async () => ({
      body: await evaluate('document.body.innerText').catch((error) => String(error)),
      activeElement: await evaluate('({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.slice(0, 120) })').catch((error) => String(error)),
      works: await evaluate('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.works)').catch((error) => String(error)),
    })
    const waitFor = async (expression, timeout = 30_000) => {
      const deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        if (await evaluate(`Promise.resolve(${expression}).then(Boolean)`)) return
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      throw new Error(`Timed out waiting for ${expression}`)
    }
    const screenshot = async (name, width = 1440, height = 900) => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
      await new Promise((resolve) => setTimeout(resolve, 250))
      const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
      await writeFile(path.join(output, `${name}.png`), Buffer.from(result.data, 'base64'))
      screenshots.push(`${name}.png`)
    }
    const clickButton = async (label, rootExpression = 'document') => {
      await evaluate(`(() => {
        const button = [...${rootExpression}.querySelectorAll('button')].find((item) => item.textContent.replace(/\s+/g, '').includes(${JSON.stringify(label).replace(/\s+/g, '')}) && item.getBoundingClientRect().width > 0)
        if (!button) throw new Error('Button not found: ' + ${JSON.stringify(label)})
        button.click()
      })()`)
    }
    const pressKey = async (key, code, keyCode, nativeKeyCode = keyCode) => {
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: nativeKeyCode,
        ...(key === 'Enter' ? { text: '\r' } : {}),
      })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: nativeKeyCode })
    }
    const setValue = async (selector, value) => {
      await evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)})
        if (!input) throw new Error('Input not found: ' + ${JSON.stringify(selector)})
        const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, ${JSON.stringify(value)})
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    }

    await send('Runtime.enable')
    await send('Page.enable')
    await send('Page.bringToFront')
    await waitFor('document.querySelector(".desktop-shell") && window.astraDesktop')
    const initial = await evaluate('window.astraDesktop.getSnapshot()')
    build = initial.build?.commit || initial.build?.appVersion || build
    await waitFor('window.astraDesktop.getSnapshot().then((snapshot) => Boolean(snapshot.astraPath) && (snapshot.auth.signedIn || snapshot.auth.state === "not_configured"))')
    await openAppNavigation(evaluate, waitFor, '目标与任务')
    await waitFor('document.querySelector(".work-empty")')
    await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes("新建目标") && item.getBoundingClientRect().width > 0)
      if (!button) throw new Error('New Work trigger not found')
      button.focus()
      button.click()
    })()`)
    await waitFor('document.querySelector(".work-creator-modal")')
    if (!behavior) {
      assert(await evaluate('document.querySelector(".work-creator-modal .ant-btn-primary").disabled'), 'Empty goal did not disable creation.')
      await pressKey('Escape', 'Escape', 27, 53)
      await waitFor('!document.querySelector(".work-creator-modal")')
      assert(await evaluate('document.activeElement?.tagName === "BUTTON" && document.activeElement.textContent.includes("新建目标")'), 'Modal trigger button did not regain focus.')
      await pressKey('Enter', 'Enter', 13, 36)
      await waitFor('document.querySelector(".work-creator-modal")')
      record('空目标禁用创建，Escape 返回焦点且 Enter 可重开弹层', true)
    }
    await setValue('[aria-label="Work 目标"]', behavior === 'fast-fail' ? '验证失败结果需要同步' : '验证正常创建与状态同步')
    await setValue('[aria-label="验收条件 1"]', '状态可验证')
    await clickButton('创建目标', 'document.querySelector(".work-creator-modal")')
    await waitFor('document.querySelector(".work-detail")')
    await verify({ evaluate, waitFor, screenshot, clickButton })
    assert.deepEqual(rendererErrors, [], `${behavior} renderer errors: ${JSON.stringify(rendererErrors)}`)
  } catch (error) {
    const context = await failureContext().catch((cause) => ({ diagnosticError: String(cause) }))
    console.error(`Work ${behavior || 'normal'} scenario context: ${JSON.stringify(context)}`)
    console.error(processOutput)
    throw error
  } finally {
    if (socket) socket.close()
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) })
      child.kill('SIGTERM')
      await exited.catch(() => child.kill('SIGKILL'))
    }
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

let failure = ''
try {
  await runScenario('', async ({ evaluate, waitFor, screenshot }) => {
    await waitFor('document.querySelector(".work-detail")?.textContent.includes("verification_required")')
    const snapshot = await evaluate('window.astraDesktop.getSnapshot()')
    const work = snapshot.works.find((item) => item.id === 'work-test-1')
    assert(work, 'Normal Work is missing.')
    assert.equal(work.status, 'blocked')
    assert.equal(work.recoveryRequired, false)
    assert.equal(work.activity, 'idle')
    assert.equal(work.tasks.length, 2)
    assert(work.lastSyncedAt, 'Canonical observation did not update lastSyncedAt.')
    record('正常创建后以权威状态收敛并记录同步时间', true)
    await screenshot('work-readiness-success-1440')
    await screenshot('work-readiness-success-390', 390, 844)
    const overflow = await evaluate('document.body.scrollWidth - window.innerWidth')
    assert(overflow <= 1, `Normal narrow view overflowed: ${overflow}`)
    record('正常状态在 390px 视口无横向溢出', true, 390, 844, `overflow=${overflow}`)
    await evaluate('window.astraDesktop.updateSettings({ themeMode: "dark" })')
    await waitFor('document.documentElement.dataset.themeMode === "dark"')
    await screenshot('work-readiness-success-dark-1440')
    record('深色主题下状态、边界与操作保持可辨识', true)
    await evaluate('window.astraDesktop.updateSettings({ themeMode: "light" })')
    await waitFor('document.documentElement.dataset.themeMode === "light"')
  })

  await runScenario('fast-fail', async ({ evaluate, waitFor, screenshot, clickButton }) => {
    await waitFor('document.querySelector(".work-detail")?.textContent.includes("原 Work 结果待确认")')
    await waitFor('document.querySelector(".work-detail")?.textContent.includes("Server error: outcome unavailable")')
    const snapshot = await evaluate('window.astraDesktop.getSnapshot()')
    const work = snapshot.works.find((item) => item.id === 'work-test-1')
    assert(work, 'Failed Work is missing.')
    assert.equal(work.status, 'unknown')
    assert.equal(work.recoveryRequired, true)
    assert.equal(work.activity, 'idle')
    assert.equal(work.lastSyncedAt, undefined)
    assert(work.processNote.includes('退出（3）'), work.processNote)
    assert(!work.processNote.includes('\u001b'), 'ANSI control characters leaked into processNote.')
    assert(await evaluate('document.querySelector(\'[aria-label="继续 Work 的说明"]\').disabled'))
    record('快速失败保留退出诊断且不把错误载荷标记为已同步', true)
    record('结果未知时显示待确认并禁止继续', true)
    await screenshot('work-readiness-failure-1440')
    await clickButton('同步状态')
    await waitFor('document.querySelector(".work-alert")?.textContent.includes("Work 操作失败")')
    const afterRetry = await evaluate('window.astraDesktop.getSnapshot()')
    assert.equal(afterRetry.works.find((item) => item.id === 'work-test-1').recoveryRequired, true)
    await screenshot('work-readiness-failure-390', 390, 844)
    const overflow = await evaluate('document.body.scrollWidth - window.innerWidth')
    assert(overflow <= 1, `Failure narrow view overflowed: ${overflow}`)
    record('手动同步失败后保持待确认且窄屏无溢出', true, 390, 844, `overflow=${overflow}`)
  })
} catch (error) {
  failure = error instanceof Error ? error.stack || error.message : String(error)
  record('Work readiness scenario completed', false, 1440, 900, failure.slice(0, 1200))
}

await writeFile(path.join(output, 'result.json'), `${JSON.stringify({ build, checks, screenshots }, null, 2)}\n`)
console.log(JSON.stringify({ ok: !failure, build, checks, screenshots, failure }, null, 2))
if (failure) process.exitCode = 1
