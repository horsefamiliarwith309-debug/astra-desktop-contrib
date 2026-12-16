import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation, sendSelectedMessage } from './cdp-navigation.mjs'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'astra-review-hardening-')))
const userData = path.join(root, 'user-data')
const stateRoot = path.join(root, 'local-state')
const workspace = path.join(root, 'workspace')
const otherWorkspace = path.join(root, 'other-workspace')
const conversationRoot = path.join(userData, 'conversations', 'astra')
const turnLog = path.join(root, 'turns.jsonl')
const threadGate = path.join(root, 'thread-gate')
const scheduledGate = path.join(root, 'scheduled-gate')
const sendRoutingOnly = process.argv.includes('--send-routing-only')
const scheduledRecoveryOnly = process.argv.includes('--scheduled-recovery-only')
const checkpointRepairOnly = process.argv.includes('--checkpoint-repair-only')
const executable = path.join(root, 'fake-review-astra.mjs')
await copyFile(path.join(appRoot, 'tests', 'fixtures', 'fake-review-astra.mjs'), executable)
const evidence = path.join(appRoot, 'test-evidence')
const now = new Date().toISOString()
await Promise.all([mkdir(workspace, { recursive: true }), mkdir(otherWorkspace, { recursive: true }), mkdir(conversationRoot, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(turnLog, '')

const message = (id, role, text, usage) => ({
  id, role, text, createdAt: now, status: 'completed', tools: [], ...(usage ? { usage } : {}),
})
const archived = {
  id: 'archived-chat', workspaceId: 'workspace', title: 'Archived chat', model: 'test-model',
  createdAt: now, updatedAt: now, source: 'astra', archivedAt: now,
  messages: [message('archived-answer', 'assistant', 'Archived answer', { input: 100, output: 20 })],
}
const regenerate = {
  id: 'regenerate-chat', workspaceId: 'workspace', title: 'Regenerate chat', model: 'test-model',
  createdAt: now, updatedAt: now, source: 'astra',
  messages: [message('original-user', 'user', 'Fix it safely'), message('original-answer', 'assistant', 'Old answer', { input: 100, output: 20 })],
}
const checkpointChat = {
  ...regenerate, id: 'repair-chat', title: 'Checkpoint repair fixture',
  messages: [message('recovered-one', 'assistant', 'Recoverable fixture'), message('recovered-two', 'assistant', 'Other fixture')],
}
if (checkpointRepairOnly) {
  const checkpointDir = path.join(userData, 'checkpoints')
  await mkdir(checkpointDir, { recursive: true })
  const snapshots = [{ id: 'anchor-one', text: 'Recoverable fixture' }, { id: 'anchor-two', text: 'Other fixture' }]
  checkpointChat.checkpoints = snapshots.map(({ id }, index) => ({
    id: `checkpoint-${index}`, conversationId: checkpointChat.id, messageId: id, label: id,
    kind: 'manual', status: 'completed', createdAt: now, updatedAt: now,
    messageCount: 2, messageSnapshotPath: path.join(checkpointDir, `${id}.json`),
  }))
  await writeFile(checkpointChat.checkpoints[0].messageSnapshotPath, JSON.stringify(message('anchor-one', 'assistant', 'Recoverable fixture')))
}
const conversations = checkpointRepairOnly ? [checkpointChat] : [archived, regenerate]
for (const conversation of conversations) {
  conversation.sourcePath = path.join(conversationRoot, `${conversation.id}.json`)
  await writeFile(conversation.sourcePath, JSON.stringify({
    version: 1, source: 'astra', id: conversation.id, title: conversation.title, model: conversation.model,
    createdAt: now, updatedAt: now, messages: conversation.messages,
  }))
}
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'workspace', path: workspace, name: 'review-workspace', available: true }],
  conversations, collaborationTasks: [], subagents: [], works: [], scheduledTasks: [], scheduledRuns: [],
  codexImport: null, fileAccessGuideCompleted: true, restrictWorkspaces: false, deletedConversationIds: [],
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: conversations[0].id, notificationsEnabled: true },
}))

const listener = createServer()
listener.listen(0, '127.0.0.1')
await once(listener, 'listening')
const { port } = listener.address()
await new Promise((resolve) => listener.close(resolve))
const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: appRoot,
  env: { ...process.env, ASTRA_DESKTOP_BIN: executable, ASTRA_LOCAL_STATE_ROOT: stateRoot, ASTRA_CLI_CREDENTIALS_DIR: path.join(root, 'credentials'), ASTRA_QA_TURN_LOG: turnLog, ASTRA_QA_THREAD_GATE: threadGate, ASTRA_QA_SCHEDULE_GATE: scheduledGate, CODEX_HOME: path.join(root, 'codex'), MOI_AUTH_DIR: path.join(root, 'moi') },
  stdio: ['ignore', 'ignore', 'pipe'],
})
let output = ''
child.stderr.on('data', (chunk) => { output = `${output}${chunk}`.slice(-8_000) })
let socket
let evaluate
const waitFor = async (read, description) => {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const result = typeof read === 'string' ? await evaluate(read) : await read()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.fail(`Timed out waiting for ${description}\n${output}`)
}
try {
  const target = await waitFor(async () => {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      return pages.find((page) => page.type === 'page' && page.title === 'Astra Desktop')
    } catch {
      return undefined
    }
  }, 'desktop renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let sequence = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(event.data)
    const handlers = pending.get(frame.id)
    if (!handlers) return
    pending.delete(frame.id)
    if (frame.error) handlers.reject(new Error(`${handlers.method} ${handlers.expression || ''}: ${JSON.stringify(frame.error)}`))
    else handlers.resolve(frame.result)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject, method, expression: params.expression })
    socket.send(JSON.stringify({ id, method, params }))
  })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result?.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  const snapshot = () => call('getSnapshot')
  const idle = (id) => waitFor(async () => !(await snapshot()).runningConversationIds.includes(id), `idle ${id}`)
  const screenshot = async (name, width = 1440, height = 900, scrollSelector) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    if (scrollSelector) await evaluate(`document.querySelector(${JSON.stringify(scrollSelector)})?.scrollIntoView({ block: "center" })`)
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert(await evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `Horizontal overflow in ${name}`)
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, name), Buffer.from(result.data, 'base64'))
  }

  const submitDraft = (text) => evaluate(`(() => {
    const input = document.querySelector('.composer-input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(text)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  const sendDraft = () => evaluate('document.querySelector(".composer-send").click()')

  const addFile = (name) => evaluate(`(() => {
    const input = document.querySelector('.composer input[type=file]');
    const data = new DataTransfer();
    data.items.add(new File(['review fixture'], ${JSON.stringify(name)}, { type: 'text/plain' }));
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  const draftMatches = (text, file) => `document.querySelector('.composer-input').value === ${JSON.stringify(text)} &&
    [...document.querySelectorAll('.attachment-preview figure')].map((item) => item.title).join() === ${JSON.stringify(file)}`
  const logs = async (file) => (await readFile(file, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const activate = async (project) => {
    await call('activateWorkspace', project.id)
    await waitFor(`document.querySelector('.composer-context')?.textContent.includes(${JSON.stringify(project.name)})`, 'target composer')
  }
  const testSendRouting = async () => {
    const destination = await call('createWorkspace', 'send-destination')
    const rejected = await call('createWorkspace', 'send-rejected')
    const next = await call('createWorkspace', 'send-other')
    for (const [index, [project, outcome]] of [[destination, 'allow'], [rejected, 'deny']].entries()) {
      const text = `original draft ${index}`
      const attachment = `original-${index}.txt`
      await activate(project)
      await submitDraft(text)
      await addFile(attachment)
      await waitFor(draftMatches(text, attachment), 'original draft text and attachment')
      await writeFile(threadGate, '')
      await sendDraft()
      const binding = await waitFor(async () => (await logs(`${threadGate}.log`))[index], 'the original workspace starts its CLI thread')
      assert.equal(await realpath(binding.cwd), await realpath(project.path))
      await activate(next)
      if (index === 0) {
        await submitDraft('other workspace draft')
        await addFile('other.txt')
      }
      await waitFor(draftMatches('other workspace draft', 'other.txt'), 'the second workspace draft')
      await writeFile(`${threadGate}.release`, outcome)
      if (outcome === 'allow') {
        await waitFor(async () => {
          const state = await snapshot()
          return state.conversations.some((entry) => (
            entry.workspaceId === project.id && entry.messageCount >= 2 && !state.runningConversationIds.includes(entry.id)
          ))
        }, 'the original workspace receives its answer')
        const sent = (await logs(turnLog)).find((entry) => entry.input.some((item) => item.text?.includes(text)))
        assert.equal(await realpath(sent.cwd), await realpath(project.path))
      } else {
        await waitFor('document.querySelector(".error-alert")?.textContent.includes("Fixture rejected thread creation")', 'the original send fails')
        assert(!(await snapshot()).conversations.some((entry) => entry.workspaceId === project.id))
      }
      assert.equal((await snapshot()).settings.activeWorkspaceId, next.id)
      assert(await evaluate(draftMatches('other workspace draft', 'other.txt')))
      await rm(threadGate)
      await rm(`${threadGate}.release`)
      await activate(project)
      if (outcome === 'deny') {
        assert(await evaluate(draftMatches(text, attachment)))
      } else {
        const chat = (await snapshot()).conversations.find((entry) => entry.workspaceId === project.id)
        assert.equal(chat.messages.find((message) => message.role === 'assistant')?.status, 'completed')
        assert.deepEqual(chat.messages.find((message) => message.role === 'user')?.attachments.map((file) => file.name), [attachment])
        const wrongWorkspace = await call('sendMessage', 'Must not be sent', [], { workspaceId: next.id, conversationId: chat.id })
        assert.equal(wrongWorkspace.ok, false)
        assert.equal(wrongWorkspace.recorded, false)
      }
    }
    console.log(JSON.stringify({ routedToOriginalWorkspace: true, failedDraftAndAttachmentRestoredOnlyInOrigin: true }))
  }

  await waitFor(async () => (await snapshot()).auth.state === 'not_configured', 'local CLI fixture')
  if (checkpointRepairOnly) {
    const warning = `Array.from(document.querySelectorAll('.readonly-alert')).find(alert => alert.textContent.includes('部分检查点暂不可用'))`
    const loaded = async () => (await snapshot()).conversations.find(({ id }) => id === checkpointChat.id)
    await waitFor(`Boolean((${warning})?.querySelector('button'))`, 'checkpoint repair is available')
    const beforeDismiss = await loaded()
    await evaluate(`(${warning}).querySelector('[aria-label="关闭"]').click()`)
    await waitFor(`!(${warning})`, 'checkpoint warning dismissed')
    assert.deepEqual((await loaded()).messages, beforeDismiss.messages)
    assert.deepEqual((await loaded()).checkpoints, beforeDismiss.checkpoints)
    await send('Page.reload', { ignoreCache: true })
    await new Promise((resolve) => setTimeout(resolve, 300))
    await waitFor(async () => (await snapshot()).auth.state === 'not_configured', 'renderer reload')
    await waitFor(`Boolean((${warning})?.querySelector('button'))`, 'checkpoint repair available after reload')
    await screenshot('checkpoint-repair-1440.png')
    await screenshot('checkpoint-repair-390.png', 390, 844)
    await send('Page.bringToFront')
    await send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await evaluate(`(${warning}).querySelector('button').focus()`)
    assert(await evaluate(`document.activeElement === (${warning}).querySelector('button')`))
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36 })
    await waitFor(async () => (await loaded()).messages.some(({ id }) => id === 'anchor-one'), 'first checkpoint repaired')
    assert((await loaded()).checkpoints[1].unavailableReason.includes('消息快照缺失或无法读取'))
    assert(await evaluate(`Boolean(${warning})`))
    await screenshot('checkpoint-repair-partial-1440.png')
    await screenshot('checkpoint-repair-partial-390.png', 390, 844)
    await waitFor(`Boolean((${warning})?.querySelector('button:not(.ant-btn-loading)'))`, 'repair button becomes available again')
    await writeFile(checkpointChat.checkpoints[1].messageSnapshotPath, JSON.stringify(message('anchor-two', 'assistant', 'Other fixture')))
    await evaluate(`(${warning}).querySelector('button').click()`)
    await waitFor(`!(${warning})`, 'all checkpoints recovered and warning removed')
    const persisted = JSON.parse(await readFile(checkpointChat.sourcePath, 'utf8'))
    assert.deepEqual(persisted.messages.map(({ id }) => id), ['anchor-one', 'anchor-two'])
    console.log('PASS: dismiss without data changes, specific failure reason, keyboard repair, partial recovery, snapshot reread, and warning removal')
  }
  if (!checkpointRepairOnly && !sendRoutingOnly && !scheduledRecoveryOnly) {
    const target = { workspaceId: 'workspace', conversationId: null }
    const existingIds = new Set((await snapshot()).conversations.map((entry) => entry.id))
    const prompt = '[interactive-active-run] Verify one accepted interactive turn'
    const sent = await call('sendMessage', prompt, [], target)
    assert.equal(sent.ok, true)
    const created = await waitFor(async () => (await snapshot()).conversations.find((entry) => !existingIds.has(entry.id)), 'interactive conversation metadata')
    await call('selectConversation', created.id)
    const chat = await waitFor(async () => {
      const candidate = (await snapshot()).conversations.find((entry) => entry.id === created.id)
      return candidate?.messages.some((message) => message.role === 'assistant' && message.status === 'completed') ? candidate : undefined
    }, 'interactive turn recovers after three active-run rejections')
    assert.equal(chat.messages.filter((message) => message.role === 'user' && message.text === prompt).length, 1)
    assert.equal(chat.messages.filter((message) => message.role === 'assistant' && message.status === 'completed').length, 1)
    assert.deepEqual(await logs(`${scheduledGate}.log`), [false, false, false, true].map((accepted) => ({ method: 'turn/start', accepted })))
    await rm(`${scheduledGate}.log`)
    await call('deleteConversations', [chat.id])

    const beforePersistent = new Set((await snapshot()).conversations.map((entry) => entry.id))
    const persistentPrompt = '[interactive-active-run-persistent] Verify bounded interactive failure'
    const failed = await call('sendMessage', persistentPrompt, [], target)
    assert.equal(failed.ok, false)
    assert.match(failed.error, /结束上一个任务/)
    assert.doesNotMatch(failed.error, /session already has an active run/)
    assert.deepEqual(await logs(`${scheduledGate}.log`), Array.from({ length: 8 }, () => ({ method: 'turn/start', accepted: false })))
    const failedMetadata = (await snapshot()).conversations.find((entry) => !beforePersistent.has(entry.id))
    assert(failedMetadata)
    await call('selectConversation', failedMetadata.id)
    const failedChat = (await snapshot()).conversations.find((entry) => entry.id === failedMetadata.id)
    assert(failedChat)
    assert.match(failedChat.messages.at(-1).text, /结束上一个任务/)
    assert(!(await snapshot()).runningConversationIds.includes(failedChat.id))
    await rm(`${scheduledGate}.log`)
    await call('deleteConversations', [failedChat.id])
    console.log(JSON.stringify({ interactiveAdmissionAttempts: 4, accepted: 1, persistentAttempts: 8, rawConflictHidden: true }))
  }
  if (!checkpointRepairOnly && !sendRoutingOnly) {
    const prompt = '[scheduled-active-run] Verify one accepted scheduled turn'
    const task = await call('createScheduledTask', {
      name: 'Scheduled greeting', workspaceId: 'workspace', prompt, model: 'test-model', permissionMode: 'prompt',
      schedule: { kind: 'daily', time: '12:00' }, enabled: false,
    })
    const run = await call('runScheduledTaskNow', task.id)
    const completed = await waitFor(async () => (await snapshot()).scheduledRuns.find((entry) => entry.id === run.id && entry.status === 'completed'), 'scheduled run recovers after three active-run rejections')
    assert.deepEqual(await logs(`${scheduledGate}.log`), [false, false, false, true].map((accepted) => ({ method: 'turn/start', accepted })))
    await call('selectConversation', completed.conversationId)
    const chat = (await snapshot()).conversations.find((entry) => entry.id === completed.conversationId)
    assert.equal(chat.messages.filter((message) => message.role === 'user' && message.text === prompt).length, 1)
    assert.equal(chat.messages.filter((message) => message.role === 'assistant' && message.status === 'completed').length, 1)
    await rm(`${scheduledGate}.log`)
    await call('deleteScheduledTask', task.id)
    await call('deleteConversations', [completed.conversationId])
    console.log(JSON.stringify({ scheduledAdmissionAttempts: 4, accepted: 1, recordedPrompts: 1 }))
  }
  if (!checkpointRepairOnly && !scheduledRecoveryOnly) await testSendRouting()
  if (!checkpointRepairOnly && !sendRoutingOnly && !scheduledRecoveryOnly) {
    await call('selectConversation', archived.id)
    await sendSelectedMessage(evaluate, '继续归档会话')
    await idle(archived.id)
    const unarchived = (await snapshot()).conversations.find((item) => item.id === archived.id)
    assert.equal(unarchived.archivedAt, undefined)
    assert.equal(unarchived.messages.at(-1).status, 'completed')

    await call('regenerateMessage', regenerate.id, 'original-answer')
    const branch = (await snapshot()).conversations.find((item) => item.parentId === regenerate.id)
    assert(branch, 'Regenerate branch was not created')
    await idle(branch.id)
    const branchUsers = branch.messages.filter((item) => item.role === 'user')
    assert.equal(branchUsers.length, 1)
    assert.equal(branchUsers[0].text, 'Fix it safely')
    const regeneratedInput = JSON.parse((await readFile(turnLog, 'utf8')).trim().split('\n').at(-1))
    assert.equal(regeneratedInput.input[0].text.split('Fix it safely').length - 1, 1)

    const usage = await call('getUsageSummary', 'all')
    assert.equal(usage.totals.total, 240)
    assert.equal(usage.conversationCount, 2)
    await openAppNavigation(evaluate, waitFor, 'Token 用量')
    await waitFor('document.querySelector(".usage-metrics")?.textContent.includes("240")', 'aggregate usage UI')
    await screenshot('usage-aggregate-1440.png', 1440, 900)
    await screenshot('usage-aggregate-390.png', 390, 844)
    await evaluate('document.querySelector(\'[aria-label="返回聊天"]\').click()')

    const disconnect = await call('newConversation')
    await sendSelectedMessage(evaluate, '[disconnect]')
    await idle(disconnect.id)
    const disconnected = (await snapshot()).conversations.find((item) => item.id === disconnect.id)
    assert.equal(disconnected.messages.find((item) => item.role === 'assistant').status, 'failed')
    assert.equal(disconnected.messages.at(-1).status, 'failed')
    assert((await snapshot()).notifications.items.some((item) => item.kind === 'failed' && item.conversationId === disconnect.id))

    const refused = await call('newConversation')
    await submitDraft('[reject-turn]')
    await waitFor('!document.querySelector(".composer-send").disabled', 'sendable draft')
    await sendDraft()
    await waitFor('document.querySelector(".error-alert")?.textContent.includes("Fixture rejected turn admission")', 'CLI admission error in composer')
    assert.equal(await evaluate('document.querySelector(".composer-input").value'), '')
    const refusedChat = (await snapshot()).conversations.find((item) => item.id === refused.id)
    assert.equal(refusedChat.messages.filter((item) => item.role === 'user' && item.text === '[reject-turn]').length, 1)
    assert.equal(refusedChat.messages.find((item) => item.role === 'assistant').status, 'failed')
    await screenshot('composer-rejected-1440.png', 1440, 900)

    await call('deleteConversations', [disconnect.id, refused.id])
    const emptyWorkspace = await call('createWorkspace', 'offline-draft')
    await call('activateWorkspace', emptyWorkspace.id)
    await rename(executable, `${executable}.disabled`)
    await call('refreshAuth')
    await submitDraft('保留这段发送前草稿')
    await waitFor('!document.querySelector(".composer-send").disabled', 'sendable draft with CLI offline')
    await sendDraft()
    await waitFor('document.querySelector(".error-alert") && !document.querySelector(".error-alert").textContent.includes("Fixture rejected turn admission")', 'early send error in composer')
    assert.equal(await evaluate('document.querySelector(".composer-input").value'), '保留这段发送前草稿')
    assert(!(await snapshot()).conversations.some((item) => item.workspaceId === emptyWorkspace.id))
    await screenshot('composer-draft-restored-390.png', 390, 844)
    await rename(`${executable}.disabled`, executable)
    await call('refreshAuth')
    await call('activateWorkspace', 'workspace')
    const testScheduledCancellation = async (rejectFirst) => {
      const project = await call('createWorkspace', rejectFirst ? 'scheduled-retry' : 'scheduled-delay')
      const prompt = `[scheduled-cancel]${rejectFirst ? ' [interrupt-reject-once]' : ''}`
      const task = await call('createScheduledTask', {
        name: project.name, workspaceId: project.id, prompt, model: 'test-model', permissionMode: 'prompt',
        schedule: { kind: 'daily', time: '12:00' }, enabled: false,
      })
      const previous = (await logs(`${scheduledGate}.log`)).length
      const run = await call('runScheduledTaskNow', task.id)
      const started = await waitFor(async () => (await logs(`${scheduledGate}.log`))[previous], 'scheduled turn waits for its stdio receipt')
      assert.equal(started.method, 'turn/start')
      await evaluate(`(() => {
        window.cancelFinished = false;
        window.cancelResult = Promise.allSettled([
          window.astraDesktop.cancelScheduledRun(${JSON.stringify(run.id)}),
          window.astraDesktop.cancelScheduledRun(${JSON.stringify(run.id)}),
        ]).then((results) => {
          window.cancelFinished = true;
          return results.map((result) => result.status === 'rejected' ? result.reason.message : result.value.status);
        });
        return true;
      })()`)
      assert.equal(await evaluate('window.cancelFinished'), false)
      assert.equal((await snapshot()).scheduledRuns.find((entry) => entry.id === run.id).status, 'running')
      assert.equal((await logs(`${scheduledGate}.log`)).length, previous + 1)
      await writeFile(scheduledGate, 'ack')
      const results = await evaluate('window.cancelResult')
      const interrupts = () => logs(`${scheduledGate}.log`).then((frames) => frames.slice(previous + 1))
      const interruption = { method: 'turn/interrupt', threadId: started.threadId, turnId: started.turnId }
      assert.deepEqual(await interrupts(), [interruption])
      if (rejectFirst) {
        assert(results.every((error) => error.includes('Fixture rejected interrupt')))
        assert.equal((await snapshot()).scheduledRuns.find((entry) => entry.id === run.id).status, 'running')
        await call('cancelScheduledRun', run.id)
        assert.deepEqual(await interrupts(), [interruption, interruption])
      }
      await waitFor(async () => (await snapshot()).scheduledRuns.find((entry) => entry.id === run.id)?.status === 'interrupted', 'CLI terminal result closes the scheduled run')
      await rm(scheduledGate)
    }
    await testScheduledCancellation(false)
    await testScheduledCancellation(true)
    console.log(JSON.stringify({ pendingCancellationDeliveredOnce: true, rejectedInterruptCanBeRetried: true }))

    await call('activateWorkspace', 'workspace')
    const unsaved = await call('newConversation')
    const unsavedPath = path.join(conversationRoot, `${encodeURIComponent(unsaved.id)}.json`)
    const sendCount = (await logs(turnLog)).length
    await rename(unsavedPath, `${unsavedPath}.backup`)
    await mkdir(unsavedPath)
    try {
      await submitDraft('保留写盘失败前的输入')
      await sendDraft()
      await waitFor('document.querySelector(".composer-input").value === "保留写盘失败前的输入"', 'failed snapshot save restores the originating draft')
      const state = await snapshot()
      assert(!state.conversations.find((item) => item.id === unsaved.id).messages.some((item) => item.text === '保留写盘失败前的输入'))
      assert.equal((await logs(turnLog)).length, sendCount, 'Snapshot failure dispatched a CLI request')
    } finally {
      await rm(unsavedPath, { recursive: true, force: true })
      await rename(`${unsavedPath}.backup`, unsavedPath)
    }
    console.log(JSON.stringify({ failedSnapshotRestoresDraftBeforeAdmission: true }))

    const workspaces = (await snapshot()).workspaces
    const lifecycleWorkspace = workspaces.find((item) => item.id === 'workspace')
    const fastWork = await call('startWork', { workspaceId: lifecycleWorkspace.id, goal: '[exit-immediately]', doneWhen: [] })
    await waitFor(async () => (await snapshot()).works.find((item) => item.id === fastWork.id)?.activity === 'idle', 'immediate Work exit settles instead of leaving a running record')
    const work = await call('startWork', { workspaceId: lifecycleWorkspace.id, goal: 'Hold work for removal guard', doneWhen: [] })
    assert.equal(work.activity, 'working')
    const observedWork = await call('refreshWork', work.id)
    assert.equal(observedWork.status, 'blocked')
    assert.equal(observedWork.tasks[0].title, 'Hold for lifecycle checks')
    await openAppNavigation(evaluate, waitFor, '目标与任务')
    await waitFor('document.querySelector(".work-detail")?.textContent.includes("Hold for lifecycle checks")', 'work task graph')
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
    await waitFor(`[...document.querySelectorAll('.ant-message-notice')].every((item) => item.getBoundingClientRect().height === 0 || getComputedStyle(item).opacity === '0')`, 'transient messages to dismiss')
    assert(await evaluate('document.querySelector(".work-continue button")?.disabled'))
    await screenshot('work-running-continue-disabled-1440.png', 1440, 900, '.work-continue')
    await screenshot('work-running-continue-disabled-390.png', 390, 844, '.work-continue')
    const removalError = await evaluate(`window.astraDesktop.removeWorkspace(${JSON.stringify(lifecycleWorkspace.id)}).catch((error) => error.message)`)
    assert.match(removalError, /Stop the tasks/)

    console.log(JSON.stringify({ archivedSend: true, regenerateOnce: true, usageTotal: usage.totals.total, disconnectFailed: true, rejectedDraftNotDuplicated: true, draftRestored: true, workRemovalGuarded: true }))
  }
} finally {
  socket?.close()
  await rename(`${executable}.disabled`, executable).catch(() => undefined)
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3_000))])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
  }
  await rm(root, { recursive: true, force: true })
}
