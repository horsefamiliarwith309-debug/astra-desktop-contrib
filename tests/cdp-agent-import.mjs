import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation } from './cdp-navigation.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const temporary = await mkdtemp(path.join(os.tmpdir(), 'astra-agent-import-ui-'))
const evidence = path.join(root, 'test-evidence')
const state = path.join(temporary, 'state')
const userData = path.join(temporary, 'user-data')
const moiState = path.join(temporary, 'auth.json')
const turnLog = path.join(temporary, 'turns.jsonl')
const deployment = 'https://agent-import.example.test'
const homes = {
  workbuddy: path.join(temporary, 'workbuddy'),
  pi: path.join(temporary, 'pi-agent'),
  qoder: path.join(temporary, 'qoder'),
}
const workspaces = {
  workbuddy: path.join(temporary, 'workspaces', 'workbuddy'),
  pi: path.join(temporary, 'workspaces', 'pi'),
  qoder: path.join(temporary, 'workspaces', 'qoder'),
}
await mkdir(evidence, { recursive: true })
await mkdir(state, { recursive: true })
await mkdir(homes.workbuddy, { recursive: true })

async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(value, null, 2), 'utf8')
}

const signedIn = (subject) => writeJson(moiState, {
  version: 1, state: 'signed_in', environment: 'agent-import-test',
  subject, generation: `test-generation-${subject}`, astra_url: deployment,
})

async function writeSkill(rootPath, name) {
  await mkdir(path.join(rootPath, name), { recursive: true })
  await writeFile(path.join(rootPath, name, 'SKILL.md'), `---\nname: ${name}\ndescription: UI fixture\n---\n${name} body\n`, 'utf8')
}

async function hashTree(rootPath) {
  const hash = createHash('sha256')
  async function visit(target) {
    for (const entry of await readdir(target, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(target, entry.name)
      if (entry.isDirectory()) await visit(file)
      else if (entry.isFile()) hash.update(entry.name).update(await readFile(file))
    }
  }
  await visit(rootPath)
  return hash.digest('hex')
}

async function createFixtures() {
  await rm(path.join(homes.workbuddy, 'workbuddy.db'), { force: true })
  await mkdir(workspaces.workbuddy, { recursive: true })
  await mkdir(workspaces.pi, { recursive: true })
  await mkdir(workspaces.qoder, { recursive: true })
  const wb = new DatabaseSync(path.join(homes.workbuddy, 'workbuddy.db'))
  wb.exec(`
    CREATE TABLE sessions (id TEXT, cwd TEXT, title TEXT, custom_title TEXT, model TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER, is_playground INTEGER);
    CREATE TABLE workspaces (path TEXT);
    CREATE TABLE automations (id TEXT, name TEXT, prompt TEXT, status TEXT, rrule TEXT, schedule_type TEXT, scheduled_at INTEGER, next_run_at INTEGER, cwds TEXT, deleted_at INTEGER, updated_at INTEGER);
    INSERT INTO sessions VALUES ('wb-one', '${workspaces.workbuddy}', 'WorkBuddy 验收会话 with a long bilingual title', NULL, 'wb-model', 1760000000000, 1760000001000, NULL, 0);
    INSERT INTO sessions VALUES ('wb-metadata', '${workspaces.workbuddy}', 'WorkBuddy 仅元数据会话', NULL, 'wb-model', 1759999999000, 1760000000000, NULL, 0);
    INSERT INTO workspaces VALUES ('${workspaces.workbuddy}');
    INSERT INTO automations VALUES ('wb-auto', 'WB automation', 'run wb', 'ENABLED', 'FREQ=DAILY', NULL, NULL, NULL, '[]', NULL, 0);
  `)
  wb.close()
  await mkdir(path.join(homes.workbuddy, 'projects', 'fixture'), { recursive: true })
  await writeFile(path.join(homes.workbuddy, 'projects', 'fixture', 'wb-one.jsonl'), `${[
    { type: 'session', id: 'event', sessionId: 'wb-one', timestamp: 1760000000000 },
    { id: 'wb-user', sessionId: 'wb-one', timestamp: 1760000000100, role: 'user', content: [{ type: 'text', text: 'WorkBuddy UI question' }] },
    { id: 'wb-assistant', sessionId: 'wb-one', timestamp: 1760000000200, role: 'assistant', content: [{ type: 'text', text: 'WorkBuddy UI answer' }] },
  ].map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8')
  await writeJson(path.join(homes.workbuddy, 'settings.json'), {
    mcpServers: { 'wb-mcp': { command: '/bin/echo', args: ['wb'] } },
    enabledPlugins: { 'wb-plugin': true },
  })
  await writeJson(path.join(homes.workbuddy, 'plugins', 'installed_plugins.json'), { plugins: { 'wb-plugin': [{}] } })
  await writeSkill(path.join(homes.workbuddy, 'skills'), 'wb-skill')
  await mkdir(path.join(homes.workbuddy, 'memory'), { recursive: true })
  await writeFile(path.join(homes.workbuddy, 'memory', 'global.md'), 'WorkBuddy UI memory', 'utf8')

  const piRecords = [
    { type: 'session', version: 1, id: 'pi-one', timestamp: '2026-12-01T00:00:00.000Z', cwd: workspaces.pi },
    { type: 'message', id: 'm1', parentId: null, timestamp: '2026-12-01T00:00:01.000Z', message: { role: 'user', content: 'Pi UI question' } },
    { type: 'message', id: 'm2', parentId: 'm1', timestamp: '2026-12-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Pi UI answer' }] } },
  ]
  await mkdir(path.join(homes.pi, 'sessions', 'fixture'), { recursive: true })
  await writeFile(path.join(homes.pi, 'sessions', 'fixture', 'pi-one.jsonl'), `${piRecords.map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8')
  await writeJson(path.join(homes.pi, 'settings.json'), {
    mcpServers: { 'pi-mcp': { command: '/bin/echo', args: ['pi'] } },
    packages: ['npm:@example/pi-tools'],
  })
  await writeSkill(path.join(homes.pi, 'skills'), 'pi-skill')

  await mkdir(homes.qoder, { recursive: true })
  const qoder = new DatabaseSync(path.join(homes.qoder, 'main.sqlite'))
  qoder.exec(`
    CREATE TABLE workspaces (workspace_id TEXT, name TEXT, root_paths_json TEXT, deleted_at TEXT, archived INTEGER);
    CREATE TABLE chat_sessions (session_id TEXT, title TEXT, cwd TEXT, workspace_id TEXT, model TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, archived INTEGER);
    CREATE TABLE chat_session_messages (session_id TEXT, message_id TEXT, role TEXT, payload_json TEXT, created_at TEXT, sequence INTEGER);
    CREATE TABLE mcp_connection_profiles (server_id TEXT, display_name TEXT, runtime_name TEXT, non_secret_config_json TEXT, enabled INTEGER, source_present INTEGER);
    CREATE TABLE plugin_inventory_installations (plugin_id TEXT, entry_json TEXT, configured_enabled INTEGER);
    CREATE TABLE scheduled_tasks (task_id TEXT, name TEXT, prompt TEXT, schedule_json TEXT, trigger_json TEXT, enabled INTEGER, next_run_at INTEGER, cwd TEXT, workspace_id TEXT, deleted_at TEXT, updated_at TEXT);
    CREATE TABLE chat_session_recaps (session_id TEXT, text TEXT, covered_message_id TEXT, updated_at TEXT);
    INSERT INTO workspaces VALUES ('workspace-one', 'Qoder UI', '["${workspaces.qoder}"]', NULL, 0);
    INSERT INTO chat_sessions VALUES ('qoder-one', 'Qoder 验收会话', '${workspaces.qoder}', 'workspace-one', 'qoder-model', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:02.000Z', NULL, 0);
    INSERT INTO chat_session_messages VALUES ('qoder-one', 'q-user', 'user', '{"parts":[{"type":"text","text":"Qoder UI question"}]}', '2026-12-01T00:00:01.000Z', 1);
    INSERT INTO chat_session_messages VALUES ('qoder-one', 'q-assistant', 'assistant', '{"parts":[{"type":"text","text":"Qoder UI answer"}]}', '2026-12-01T00:00:02.000Z', 2);
    INSERT INTO mcp_connection_profiles VALUES ('qoder-mcp', 'Qoder MCP', 'qoder-mcp', '{"command":"/bin/echo","args":["qoder"]}', 1, 1);
    INSERT INTO plugin_inventory_installations VALUES ('qoder-plugin', '{"name":"Qoder plugin"}', 1);
    INSERT INTO scheduled_tasks VALUES ('qoder-auto', 'Qoder automation', 'run qoder', '{"frequency":"daily"}', NULL, 1, NULL, '${workspaces.qoder}', 'workspace-one', NULL, '0');
    INSERT INTO chat_session_recaps VALUES ('qoder-one', 'Qoder UI memory', 'latest', '0');
  `)
  qoder.close()
  await writeSkill(path.join(homes.qoder, 'skills'), 'qoder-skill')
}

const portServer = createServer()
portServer.listen(0, '127.0.0.1')
await once(portServer, 'listening')
const address = portServer.address()
assert(address && typeof address === 'object')
const port = address.port
await new Promise((resolve) => portServer.close(resolve))
await signedIn('account-a')
const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: root,
  env: {
    ...process.env,
    CODEX_HOME: path.join(temporary, 'codex-home'),
    ASTRA_DESKTOP_BIN: path.join(root, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: state,
    ASTRA_CLI_CREDENTIALS_DIR: path.join(temporary, 'credentials'),
    MOI_AUTH_DIR: path.join(temporary, 'moi'),
    ASTRA_FAKE_MOI_STATE: moiState,
    ASTRA_FAKE_MOI_DEPLOYMENT: deployment,
    ASTRA_WORKBUDDY_HOME: homes.workbuddy,
    ASTRA_PI_HOME: homes.pi,
    ASTRA_QODER_HOME: homes.qoder,
    ASTRA_PI_GLOBAL_SKILLS_HOME: path.join(temporary, 'pi-global-skills'),
    ASTRA_QODER_SKILLS_HOME: path.join(temporary, 'qoder-global-skills'),
    ASTRA_FAKE_TURN_LOG: turnLog,
  },
  stdio: 'ignore',
})

let socket
const errors = []
const screenshots = []
try {
  let targets
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      if (targets.some((target) => target.type === 'page')) break
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const target = targets?.find((candidate) => candidate.type === 'page')
  assert(target, 'Electron page target unavailable')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const handler = pending.get(message.id)
      if (!handler) return
      pending.delete(message.id)
      if (message.error) handler.reject(new Error(JSON.stringify(message.error)))
      else handler.resolve(message.result)
    } else if (message.method === 'Runtime.exceptionThrown') errors.push(message.params)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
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
      if (await evaluate(`Promise.resolve((${expression})).then(Boolean)`)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  const clickText = (selector, text) => evaluate(`(() => {
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.getClientRects().length && item.textContent.replace(/\\s+/g, '').includes(${JSON.stringify(text)}.replace(/\\s+/g, '')));
    if (!element) throw new Error('Element not found: ' + ${JSON.stringify(text)});
    element.click();
    return true;
  })()`)
  const screenshot = async (name, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 250))
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
    screenshots.push(`${name}.png`)
  }
  const key = async (key, code, keyCode) => {
    const text = key === 'Enter' ? '\r' : undefined
    await send('Input.dispatchKeyEvent', {
      type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
      ...(text ? { text, unmodifiedText: text } : {}),
    })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode })
  }
  const assertNoOverflow = async () => {
    const layout = await evaluate('({ viewport: innerWidth, documentWidth: document.documentElement.scrollWidth })')
    assert(layout.documentWidth <= layout.viewport, `Unexpected horizontal overflow: ${JSON.stringify(layout)}`)
    return layout
  }
  const showAgentSection = () => evaluate(`document.querySelector('.agent-import-settings').scrollIntoView({ block: 'start' })`)

  await send('Runtime.enable')
  await send('Page.enable')
  await waitFor('Boolean(document.querySelector(".desktop-shell"))')
  await waitFor('window.astraDesktop.getSnapshot().then((snapshot) => snapshot.auth.signedIn)')
  await evaluate('window.astraDesktop.dismissFileAccessGuide()')
  await openAppNavigation(evaluate, waitFor, '数据导入')
  await waitFor('document.querySelector(".import-scroll .agent-import-settings")')
  assert(await evaluate('Boolean(document.querySelector(".import-scroll .codex-source-card"))'))
  await showAgentSection()
  await waitFor('document.body.innerText.includes("未检测到可用的 WorkBuddy 数据源")')
  await screenshot('agent-import-empty-1440', 1440, 900)
  await writeFile(path.join(homes.workbuddy, 'workbuddy.db'), 'not a sqlite database', 'utf8')
  await clickText('.agent-import-settings button', '重新检测')
  await waitFor('document.body.innerText.includes("导入操作失败")')
  await screenshot('agent-import-error-1440', 1440, 900)

  await createFixtures()
  const beforeHashes = Object.fromEntries(await Promise.all(Object.entries(homes).map(async ([source, home]) => [source, await hashTree(home)])))
  await clickText('.agent-import-settings button', '重新检测')
  await waitFor(`(() => [...document.querySelectorAll('.agent-import-settings button')].some((button) => button.textContent.includes('选择导入内容')))()`)
  await evaluate(`(() => {
    const button = [...document.querySelectorAll('.agent-import-settings button')].find((item) => item.textContent.includes('选择导入内容'));
    button.focus();
    return document.activeElement === button;
  })()`)
  await screenshot('agent-import-keyboard-focus-1440', 1440, 900)
  await evaluate(`(() => {
    const button = [...document.querySelectorAll('.agent-import-settings button')].find((item) => item.textContent.includes('选择导入内容'));
    button.focus();
    return document.activeElement === button;
  })()`)
  await key('Enter', 'Enter', 13)
  await waitFor('document.body.innerText.includes("选择 WorkBuddy 导入内容")', 5_000)
  await key('Escape', 'Escape', 27)
  await waitFor('!document.body.innerText.includes("选择 WorkBuddy 导入内容")')

  const groups = ['工作区', '对话', 'Skill', 'MCP 连接器', '插件', '记忆', '定时任务']
  for (const source of ['workbuddy', 'pi', 'qoder']) {
    const label = source === 'workbuddy' ? 'WorkBuddy' : source === 'pi' ? 'Pi' : 'Qoder'
    const narrow = source === 'qoder'
    const prefix = source === 'workbuddy' ? 'wb' : source
    if (narrow) await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
    else await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    if (narrow) {
      await evaluate(`document.querySelector('.import-scroll .codex-source-card button').scrollIntoView({ block: 'center' })`)
      await screenshot('agent-import-codex-390', 390, 844)
      assert(await evaluate(`(() => {
        const codex = document.querySelector('.import-scroll .codex-source-card');
        const button = codex.querySelector('button');
        const rect = button.getBoundingClientRect();
        return codex.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      })()`), 'Codex import remains reachable in the narrow layout')
    }
    await showAgentSection()
    await clickText('.agent-import-settings .ant-tabs-tab', label)
    await waitFor(`(() => [...document.querySelectorAll('.agent-import-settings button')].some((button) => button.textContent.includes('选择导入内容')))()`)
    await clickText('.agent-import-settings button', '选择导入内容')
    await waitFor(`document.body.innerText.includes("选择 ${label} 导入内容")`)
    for (const group of groups) {
      if (source === 'pi' && ['记忆', '定时任务'].includes(group)) continue
      await clickText('.codex-import-selection-modal .ant-tabs-tab', group)
      await evaluate(`(() => {
        const item = [...document.querySelectorAll('.codex-import-selection-modal .codex-selection-workspace-item')].find((candidate) => candidate.getClientRects().length);
        if (!item) throw new Error('No import item for ' + ${JSON.stringify(group)});
        item.click();
        return true;
      })()`)
    }
    if (narrow) {
      await screenshot('agent-import-qoder-selection-390', 390, 844)
      await assertNoOverflow()
      const modalFits = await evaluate(`(() => {
        const modal = document.querySelector('.codex-import-selection-modal .ant-modal');
        if (!modal) return false;
        const rect = modal.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
      })()`)
      assert(modalFits, 'Qoder selection modal overflows the narrow viewport')
    } else if (source === 'workbuddy') await screenshot('agent-import-workbuddy-selection-1440', 1440, 900)
    await clickText('.codex-import-selection-modal button', '确认选择')
    await clickText('.agent-import-settings button', '导入数据')
    await waitFor(`document.querySelector(".agent-import-settings")?.innerText.includes("导入完成")`)
    const resultText = await evaluate('document.querySelector(".agent-import-settings").innerText')
    assert(!resultText.includes('有失败项'), `${label} import reported failures: ${resultText}`)
    assert(resultText.includes('失败 0'), `${label} result did not report zero failures: ${resultText}`)
    await showAgentSection()
    if (narrow) await screenshot(`agent-import-${source}-result-390`, 390, 844)
    else await screenshot(`agent-import-${source}-result-1440`, 1440, 900)
    await assertNoOverflow()

    const snapshot = await evaluate('window.astraDesktop.getSnapshot()')
    const conversations = snapshot.conversations.filter((conversation) => conversation.source === source)
    assert.equal(conversations.length, 1)
    const importedSnapshot = JSON.parse(await readFile(conversations[0].sourcePath, 'utf8'))
    assert.equal(importedSnapshot.messages.length, 2)
    assert.equal(conversations[0].messageCount, 2)
    await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversations[0].id)})`)
    const activeSnapshot = await evaluate('window.astraDesktop.getSnapshot()')
    const activeConversation = activeSnapshot.conversations.find((conversation) => conversation.id === conversations[0].id)
    assert.equal(activeConversation.messages.length, 2)
    console.log(JSON.stringify({ source, fileMessages: importedSnapshot.messages.length, activeMessages: activeConversation.messages.length }))
    const workspaceId = conversations[0].workspaceId
    assert.equal(snapshot.workspaces.filter((workspace) => workspace.id.startsWith(`${source}:workspace:`)).length, 1)
    assert(await readFile(path.join(state, 'skills', `${prefix}-skill`, 'SKILL.md'), 'utf8').then((text) => text.includes(`${prefix}-skill body`)))
    const mcp = JSON.parse(await readFile(path.join(state, 'mcp.json'), 'utf8'))
    assert(mcp.mcpServers[`${prefix}-mcp`])
    if (source !== 'pi') {
      const memories = await evaluate(`window.astraDesktop.listWorkspaceMemories(${JSON.stringify(workspaceId)})`)
      assert(memories.some((memory) => memory.content.includes('UI memory')))
    }

    if (source === 'workbuddy') {
      const memoryDb = new DatabaseSync(path.join(userData, 'workspace-context.sqlite'))
      try {
        memoryDb.prepare(`
          INSERT INTO workspace_memories (id, workspace_id, kind, content, status, created_at, updated_at)
          VALUES ('unrelated-local-memory', ?, 'decision', 'WorkBuddy UI memory', 'candidate', '0', '0')
        `).run(workspaceId)
      } finally {
        memoryDb.close()
      }
      const reimport = await evaluate(`window.astraDesktop.importAgent('workbuddy', {
        selectedConversationIds: ['wb-metadata'], includeWorkspaces: false,
        resources: { skills: false, mcpServers: false, memories: false, automations: false, plugins: false },
      })`)
      assert.equal(reimport.metadataOnlyConversations, 1)
      const metadata = await evaluate(`window.astraDesktop.getSnapshot().then((snapshot) =>
        snapshot.conversations.find((conversation) => conversation.title === 'WorkBuddy 仅元数据会话'))`)
      assert(metadata)
      await waitFor(`document.querySelector('[data-conversation-id="${metadata.id}"]')`)
      await screenshot('agent-import-metadata-sidebar-1440', 1440, 900)
    }
    if (source === 'pi') {
      const target = { workspaceId, conversationId: conversations[0].id }
      const resumed = await evaluate(`window.astraDesktop.sendMessage('Continue the imported Pi history', [], ${JSON.stringify(target)}, 'queue')`)
      assert.equal(resumed.ok, true)
      await waitFor(`window.astraDesktop.getSnapshot().then((snapshot) => {
        const current = snapshot.conversations.find((conversation) => conversation.id === ${JSON.stringify(target.conversationId)});
        return current?.moiOwner && current.runtimeId && !snapshot.runningConversationIds.includes(current.id);
      })`)
      const turns = (await readFile(turnLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
      const resumedTurn = turns.find((turn) => turn.text.includes('Continue the imported Pi history'))
      assert.match(resumedTurn?.threadId || '', /^fake-thread-/)
      assert.match(resumedTurn?.text || '', /Pi UI question[\s\S]*Pi UI answer/)
      await signedIn('account-b')
      await evaluate('window.astraDesktop.refreshAuth()')
      assert(!(await evaluate('window.astraDesktop.getSnapshot()')).conversations.some((conversation) => conversation.id === target.conversationId))
      await signedIn('account-a')
      await evaluate('window.astraDesktop.refreshAuth()')
      assert((await evaluate('window.astraDesktop.getSnapshot()')).conversations.some((conversation) => conversation.id === target.conversationId))
    }

    await clickText('.agent-import-settings button', `清除已导入的 ${label} 数据`)
    await waitFor(`document.body.innerText.includes("清除已导入的 ${label} 数据？")`)
    if (source === 'workbuddy') await screenshot('agent-import-reset-confirm-1440', 1440, 900)
    await clickText('.ant-modal button', '清除')
    await waitFor(`document.querySelector(".agent-import-settings")?.innerText.includes("已清除")`)
    const resetSnapshot = await evaluate('window.astraDesktop.getSnapshot()')
    assert.equal(resetSnapshot.conversations.filter((conversation) => conversation.source === source).length, 0)
    assert.equal(resetSnapshot.workspaces.filter((workspace) => workspace.id.startsWith(`${source}:workspace:`)).length, source === 'workbuddy' ? 1 : 0)
    const memoryDb = new DatabaseSync(path.join(userData, 'workspace-context.sqlite'), { readOnly: true })
    try {
      const remainingMemories = memoryDb.prepare('SELECT id FROM workspace_memories WHERE workspace_id = ?').all(workspaceId)
      assert.deepEqual(remainingMemories.map((memory) => memory.id), source === 'workbuddy' ? ['unrelated-local-memory'] : [])
    } finally {
      memoryDb.close()
    }
    const resetMcp = JSON.parse(await readFile(path.join(state, 'mcp.json'), 'utf8'))
    assert.equal(resetMcp.mcpServers[`${prefix}-mcp`], undefined)
    assert.equal(await hashTree(homes[source]), beforeHashes[source])
  }
  assert.equal(errors.length, 0, JSON.stringify(errors))
  const result = { result: 'passed', screenshots, errors, sourceHashes: beforeHashes }
  await writeFile(path.join(evidence, 'agent-import-result.json'), `${JSON.stringify(result, null, 2)}\n`)
  console.log(JSON.stringify({ ok: true, screenshots: screenshots.length }))
} finally {
  if (socket) socket.close()
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(5_000) })
    child.kill('SIGTERM')
    await exited.catch(() => child.kill('SIGKILL'))
  }
  await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
