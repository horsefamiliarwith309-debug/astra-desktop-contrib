import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const port = process.env.CDP_PORT || '9360'
const repo = process.env.QA_REPO
const evidence = process.env.QA_EVIDENCE
if (!repo || !evidence) throw new Error('QA_REPO and QA_EVIDENCE are required.')
await mkdir(evidence, { recursive: true })

const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
const target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
if (!target) throw new Error('Astra Electron renderer not found.')
const socket = new WebSocket(target.webSocketDebuggerUrl)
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
function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function waitFor(expression, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out: ${expression}`)
}
async function screenshot(name, width = 1440, height = 900) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 100))
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
}
async function snapshot() {
  return evaluate('window.astraDesktop.getSnapshot()')
}
async function sendPrompt(text) {
  await evaluate(`(() => {
    const input = document.querySelector('.composer-input')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.composer-send').click()
  })()`)
}
async function waitForIdle(id) {
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => !value.runningConversationIds.includes(${JSON.stringify(id)}))`)
}

try {
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor('Boolean(document.querySelector(".desktop-shell") && window.astraDesktop)')
  await evaluate(`(() => {
    const later = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === '稍后设置')
    later?.click()
  })()`)
  const workspace = await evaluate(`window.astraDesktop.addWorkspace(${JSON.stringify(repo)})`)
  await evaluate(`window.astraDesktop.activateWorkspace(${JSON.stringify(workspace.id)})`)
  await evaluate('window.astraDesktop.updateSettings({ permissionMode: "prompt" })')
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.signedIn)')
  const initial = await snapshot()
  assert.equal(initial.build.appVersion, '0.1.8')
  assert.equal(initial.astraVersion, '0.2.15-test')
  assert.equal(initial.auth.signedIn, true)
  assert.equal(await evaluate('typeof window.astraDesktop.checkForUpdates'), 'undefined')
  assert.equal(await evaluate('typeof window.astraDesktop.undoConversationChanges'), 'undefined')
  assert.equal(await evaluate('typeof window.astraDesktop.restoreConversationCheckpoint'), 'undefined')

  const approvalConversation = await evaluate('window.astraDesktop.newConversation()')
  await sendPrompt('请执行需要审批的检查，并分段输出结果。')
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => value.quietConversationIds?.includes(${JSON.stringify(approvalConversation.id)}))`)
  const quietApproval = await snapshot()
  assert(quietApproval.approvals.some((item) => item.conversationId === approvalConversation.id))
  assert(quietApproval.runningConversationIds.includes(approvalConversation.id))
  assert(quietApproval.conversations.find((item) => item.id === approvalConversation.id).messages.at(-1).text.includes('已完成'))
  await screenshot('approval-quiet-1440')
  await evaluate('window.astraDesktop.refreshSnapshot()')
  const streaming = await snapshot()
  assert(streaming.approvals.some((item) => item.conversationId === approvalConversation.id))
  await screenshot('approval-streaming-1440')
  await evaluate(`(() => {
    const button = [...document.querySelectorAll('.approval-actions button')].find((item) => item.textContent.includes('仅允许本次'))
    if (!button) throw new Error('Approval action not found.')
    button.click()
  })()`)
  await waitForIdle(approvalConversation.id)
  const completedApproval = await snapshot()
  assert.equal(completedApproval.approvals.some((item) => item.conversationId === approvalConversation.id), false)
  assert.equal(completedApproval.conversations.find((item) => item.id === approvalConversation.id).messages.at(-1).text, '已完成测试任务。')

  const delayedConversation = await evaluate('window.astraDesktop.newConversation()')
  await sendPrompt('[no-approval] 请延迟后成功完成，不要中断。')
  await waitFor(`window.astraDesktop.getSnapshot().then((value) => value.quietConversationIds?.includes(${JSON.stringify(delayedConversation.id)}))`)
  await screenshot('delayed-quiet-1440')
  await waitForIdle(delayedConversation.id)
  const delayedResult = await snapshot()
  assert.equal(delayedResult.quietConversationIds.includes(delayedConversation.id), false)
  assert.equal(delayedResult.conversations.find((item) => item.id === delayedConversation.id).messages.at(-1).text, '已完成测试任务。')

  await evaluate(`(() => {
    const button = document.querySelector('button[aria-label="设置"]')
    button.focus()
    button.click()
  })()`)
  await waitFor('Boolean(document.querySelector(".ant-drawer-open .settings-version-button"))')
  await evaluate('document.querySelector(".settings-version-button").scrollIntoView({ block: "center" })')
  const settingsText = await evaluate('document.querySelector(".settings-version-button").textContent')
  assert(settingsText.includes('桌面版 0.1.8'))
  assert(settingsText.includes('Astra CLI 0.2.15-test'))
  assert.equal(await evaluate('document.querySelector(".ant-drawer-open")?.textContent.includes("请退出应用，再手动安装发布渠道提供的新版 DMG")'), true)
  await screenshot('settings-1440')
  await screenshot('settings-390', 390, 844)
  const narrow = await evaluate('({ viewport: innerWidth, body: document.body.scrollWidth, root: document.documentElement.scrollWidth })')
  assert.equal(narrow.viewport, 390)
  assert(narrow.body <= 390 && narrow.root <= 390, JSON.stringify(narrow))
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor('!document.querySelector(".ant-drawer-open")')
  await waitFor('document.activeElement?.getAttribute("aria-label") === "设置"', 3_000)
  assert.equal(await evaluate('document.activeElement?.getAttribute("aria-label")'), '设置')
  assert.deepEqual(errors, [])

  const result = {
    verified: true,
    version: initial.build.appVersion,
    cliVersion: initial.astraVersion,
    approvalSurvivedStreamingRefresh: true,
    quietApprovalContinued: true,
    quietDelayCompletedWithoutInterrupt: true,
    previewMutationApisRemoved: true,
    keyboardFocusReturned: true,
    narrow,
    errors,
  }
  await writeFile(path.join(evidence, 'result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify(result, null, 2))
} finally {
  socket.close()
}
