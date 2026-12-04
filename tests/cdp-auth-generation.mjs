import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const binary = process.env.QA_ASTRA_BIN
const legacyBinary = process.env.QA_LEGACY_ASTRA_BIN
assert(binary && path.isAbsolute(binary), 'QA_ASTRA_BIN must point to the paired Astra CLI.')
await access(binary)
if (legacyBinary) await access(legacyBinary)
const repo = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-generation-cdp-'))
const userData = path.join(root, 'user')
const workspace = path.join(root, 'project')
const moiDir = path.join(root, 'moi')
const authFile = path.join(moiDir, 'auth.json')
const nextAuthFile = path.join(moiDir, 'next-auth.json')
const launcher = path.join(root, 'cli-probe')
const beforeLaunch = path.join(root, 'before-launch.json')
const argvLog = path.join(root, 'argv.jsonl')
const work = '/v1/works/work-auth-test'
const newWork = '/v1/works/work-desktop-new'
const branchId = 'branch-auth-test'
const branch = `${work}/branches/${branchId}`
const newBranch = `${newWork}/branches/${branchId}`
const conversationId = randomUUID()
const newConversationId = randomUUID()
const checkpointPath = `/sessions/${conversationId}/continuation-checkpoint`
const rootHash = `sha256:${'a'.repeat(64)}`
const writes = []
let newWorkGraphRead = false
const observation = (workPath) => ({
  overview: {
    work_id: path.posix.basename(workPath), delivery_branch: { branch_id: branchId },
    goal: { goal: 'Verify generation fencing' }, delivery: { status: 'subject_unavailable' },
  },
})
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://127.0.0.1')
  const send = (body, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const workPath = [work, newWork].find((candidate) => pathname === candidate || pathname.startsWith(`${candidate}/`))
  const branchPath = workPath && `${workPath}/branches/${branchId}`
  if (request.method === 'GET' && pathname === '/v1/works') return send({ schema_version: 1, entries: [], next_cursor: null })
  if (request.method === 'GET' && pathname === '/models') return send({ items: [{ name: 'probe-model' }] })
  if (request.method === 'GET' && pathname === workPath) return send(observation(workPath))
  if (request.method === 'GET' && pathname === `${branchPath}/task-graph`) {
    if (workPath === newWork) newWorkGraphRead = true
    return send({
      schema_version: 2, scope: 'declared_work',
      basis: {
        work_id: path.posix.basename(workPath), work_revision: 1, goal_revision: 1, goal: 'Verify generation fencing',
        branch_id: branchId, branch_revision: 1, branch_goal_revision: 1, branch_basis_graph_revision: 1,
        graph_revision: 1, graph_item_count: 0, graph_edge_count: 0, graph_manifest_hash: rootHash,
      },
      cursor: { graph_revision: 1, item_offset: 0, dependency_offset: 0 }, next_cursor: null,
      items: { offset: 0, limit: 8, total: 0, entries: [] },
      dependencies: { offset: 0, limit: 128, total: 0, entries: [] },
    })
  }
  const owner = request.headers.authorization === 'Bearer synthetic-account-a' ? 'A'
    : request.headers.authorization === 'Bearer synthetic-account-b' ? 'B' : 'unknown'
  if (request.method === 'POST') {
    let body = ''
    for await (const chunk of request) body += chunk
    const input = body ? JSON.parse(body) : null
    writes.push({ path: pathname, owner, input })
    if (owner !== 'A') return send({ message: 'Loopback writes require the first account' }, 403)
    if (pathname === '/v1/works') return send(observation(newWork), 201)
    if (pathname === '/sessions') return send({ session_id: newConversationId }, 201)
    if (pathname === checkpointPath) {
      return send({
        schema_version: 1, owner_id: 'account-a', session_id: conversationId, branch_id: 'main',
        completed_turn: 1, journal_event_seq: 1, conversation_seq: 1, canonical_root_hash: rootHash,
        projection_schema: 1, compaction_generation: 1,
      })
    }
    if (pathname === `${branchPath}/attachments`) {
      return send({
        attachment_id: input.request_id.includes('release-basis') ? 'observer-auth-test' : 'attach-auth-test',
        branch_revision: 1, control_basis: { writer_epoch: 1, canonical_root_hash: null },
      })
    }
    if (pathname === `${branchPath}/turns`) {
      return response.writeHead(200, { 'content-type': 'text/event-stream' })
        .end('data: {"type":"run_finished","status":"completed"}\n\n')
    }
    if (pathname === `${branchPath}/control-operations`) return send({ state: 'succeeded', outcome: 'released' })
  }
  if (request.method === 'DELETE' && [`${branchPath}/attachments/attach-auth-test`, `${branchPath}/attachments/observer-auth-test`].includes(pathname)) {
    writes.push({ path: pathname, owner, input: null })
    return response.writeHead(204).end()
  }
  return send({ message: `Unexpected loopback request: ${request.method} ${pathname}` }, 404)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const deployment = `http://127.0.0.1:${server.address().port}`
const issuer = `${deployment}/realms/test`
const oidc = `${issuer}/protocol/openid-connect`
const environment = {
  issuer, astra_url: deployment, moi_url: deployment,
  authorization_endpoint: `${oidc}/auth`, token_endpoint: `${oidc}/token`, revocation_endpoint: `${oidc}/revoke`,
  jwks_uri: `${oidc}/certs`,
}
const key = createHash('sha256').update(`${issuer}\0${deployment}\0${deployment}\0`).digest('hex')
const accountA = { subject: 'account-a', generation: randomUUID() }
const accountB = { subject: 'account-b', generation: randomUUID() }
const changed = /MOI account or environment changed|Your sign-in changed/i

async function seedAuth(file, account) {
  const staged = `${file}.tmp`
  await writeFile(staged, JSON.stringify({
    version: 1, active: key, environments: { [key]: environment },
    sessions: { [key]: {
      environment, generation: account.generation, subject: account.subject,
      session_id: `loopback-${account.subject}`, astra_user_id: account.subject,
      moi_principal_id: account.subject, catalog_user_id: account.subject,
      access_token: `synthetic-${account.subject}`, refresh_token: 'synthetic-loopback-refresh',
      expires_at: Math.floor(Date.now() / 1000) + 3600, workspace_id: null, role_id: null,
    } },
  }), { mode: 0o600 })
  await rename(staged, file)
}

let child
let socket
let processOutput = ''
let nextMessage = 1
const pending = new Map()

function send(method, params = {}) {
  const id = nextMessage++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text)
  return reply.result.value
}

async function waitFor(expression, description) {
  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${description}`)
}

async function arm(command, replacement = true, selectedBinary = binary) {
  if (replacement) await seedAuth(nextAuthFile, accountB)
  await writeFile(beforeLaunch, JSON.stringify({ command, replacement, selectedBinary }))
}

const writeFailure = (expression) => evaluate(`${expression}.then((result) => result?.ok === false ? result.error : "", (error) => error.message)`)
const revision = () => evaluate('window.astraDesktop.getSnapshot().then(({ authRevision }) => authRevision)')
const firstAccountReady = () => waitFor('window.astraDesktop?.getSnapshot().then((state) => state.auth.session?.subject === "account-a")', 'the first account to load')

async function restoreFirstAccount() {
  await seedAuth(authFile, accountA)
  await evaluate('window.astraDesktop.refreshAuth()')
  await firstAccountReady()
}

try {
  await Promise.all([mkdir(userData), mkdir(workspace), mkdir(moiDir, { mode: 0o700 })])
  await seedAuth(authFile, accountA)
  await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
    workspaces: [{ id: 'test-workspace', path: workspace, name: 'Generation test', available: true }],
    works: [{
      id: 'work-auth-test', workspaceId: 'test-workspace', goal: 'Original work', status: 'blocked',
      branchId, tasks: [], artifacts: [], doneWhen: [], moiOwner: JSON.stringify([key, accountA.subject]),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }],
    conversations: [{
      id: conversationId, workspaceId: 'test-workspace', title: 'Owned conversation', model: 'probe-model',
      source: 'astra', moiOwner: JSON.stringify([key, accountA.subject]),
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      messages: [{ id: randomUUID(), role: 'user', text: 'Previous turn', createdAt: new Date().toISOString(), status: 'completed', tools: [] }],
    }],
    fileAccessGuideCompleted: true, restrictWorkspaces: false,
    settings: { model: 'probe-model', permissionMode: 'prompt', activeWorkspaceId: 'test-workspace', activeConversationId: conversationId },
  }))
  // Rotate only as the requested child is about to exec the real binary, after Desktop's status preflight.
  await writeFile(launcher, `#!${process.execPath}
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const offset = args.findIndex((arg) => arg === 'work' || arg === 'serve' || arg === 'session' || arg === 'refresh');
const command = offset < 0 ? '' : args[offset] === 'refresh' ? 'refresh' : args.slice(offset, offset + 2).join(' ');
const loggable = ['work start', 'work continue', 'serve stdio', 'session save-continuation', 'refresh'].includes(command);
let selected = ${JSON.stringify(binary)};
if (loggable) {
  const at = args.indexOf('--expected-auth-generation');
  fs.appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify({
    command, beforeCommand: at >= 0 && at < offset, expected: at >= 0 ? args[at + 1] : null,
  }) + '\\n');
  const marker = ${JSON.stringify(beforeLaunch)};
  if (fs.existsSync(marker)) {
    const probe = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (probe.command === command) {
      fs.unlinkSync(marker);
      if (probe.replacement) fs.renameSync(${JSON.stringify(nextAuthFile)}, ${JSON.stringify(authFile)});
      selected = probe.selectedBinary;
    }
  }
}
const result = spawnSync(selected, args, { stdio: 'inherit' });
if (result.error) throw result.error;
if (result.signal) process.kill(process.pid, result.signal);
process.exit(result.status);
`, { mode: 0o700 })

  const portProbe = createServer()
  portProbe.listen(0, '127.0.0.1')
  await once(portProbe, 'listening')
  const port = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const env = { ...process.env }
  delete env.ASTRA_ACCESS_TOKEN
  delete env.ASTRA_API_KEY
  delete env.ASTRA_TOKEN
  delete env.ASTRA_AUTH_TOKEN
  child = spawn(electron, ['.', `--user-data-dir=${userData}`, `--remote-debugging-port=${port}`], {
    cwd: repo, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...env, ASTRA_DESKTOP_BIN: launcher, ASTRA_API_URL: deployment,
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra'), MOI_AUTH_DIR: moiDir,
    },
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-8_000) })
  }
  let target
  for (let attempt = 0; attempt < 100 && !target; attempt += 1) {
    const pages = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((response) => response.json(), () => [])
    target = pages.find((entry) => entry.type === 'page' && entry.title === 'Astra Desktop')
    if (!target) await delay(150)
  }
  assert(target, `Could not start isolated Electron.\n${processOutput}`)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', ({ data }) => {
    const reply = JSON.parse(data)
    const request = pending.get(reply.id)
    if (!request) return
    pending.delete(reply.id)
    if (reply.error) request.reject(new Error(JSON.stringify(reply.error)))
    else request.resolve(reply.result)
  })
  await firstAccountReady()
  assert.notEqual(accountA.generation, accountB.generation)

  const workStart = async () => `window.astraDesktop.startWork({ goal: "generation test", doneWhen: [] }, ${await revision()})`
  const workContinue = async () => `window.astraDesktop.continueWork({ id: "work-auth-test", message: "pinned message" }, ${await revision()})`
  const compact = () => `window.astraDesktop.compactConversation(${JSON.stringify(conversationId)})`
  const newConversation = () => 'window.astraDesktop.newConversation()'
  const started = await evaluate(await workStart())
  assert.equal(started.id, 'work-desktop-new')
  assert.equal(started.branchId, branchId)
  const startDeadline = Date.now() + 10_000
  while (!newWorkGraphRead && Date.now() < startDeadline) await delay(50)
  assert(newWorkGraphRead, 'The pinned Work start must settle its turn and read the graph.')
  const opened = await evaluate(newConversation())
  assert.equal(opened.id, newConversationId)
  await evaluate(`window.astraDesktop.deleteConversation(${JSON.stringify(opened.id)})`)
  await evaluate(`window.astraDesktop.selectConversation(${JSON.stringify(conversationId)})`)
  await evaluate(compact())
  assert(writes.every(({ owner }) => owner === 'A'))
  assert.equal(writes.find((entry) => entry.path === '/v1/works').input.goal, 'generation test')
  assert.equal(writes.find((entry) => entry.path === `${newBranch}/turns`).input.message, 'generation test')
  assert(writes.some((entry) => entry.path === '/sessions'))
  assert(writes.some((entry) => entry.path === checkpointPath))
  const originalWrites = writes.length

  for (const [command, intent] of [
    ['work start', workStart],
    ['work continue', workContinue],
    ['serve stdio', newConversation],
    ['serve stdio', () => 'window.astraDesktop.sendMessage("stale turn")'],
    ['session save-continuation', compact],
  ]) {
    await arm(command)
    assert.match(await writeFailure(await intent()), changed)
    assert.equal(writes.length, originalWrites, `${command} reached a write endpoint after the account changed`)
    await restoreFirstAccount()
  }

  const task = await evaluate(`window.astraDesktop.createScheduledTask({
    name: 'Generation test', prompt: 'scheduled request', workspaceId: 'test-workspace', model: 'probe-model',
    permissionMode: 'prompt', schedule: { kind: 'daily', time: '12:00' }, enabled: false,
  })`)
  await arm('serve stdio')
  const run = await evaluate(`window.astraDesktop.runScheduledTaskNow(${JSON.stringify(task.id)})`)
  const persistedRun = `window.astraDesktop.getSnapshot().then((state) => state.scheduledRuns.find(({ id }) => id === ${JSON.stringify(run.id)}))`
  await waitFor(`${persistedRun}.then((run) => run?.status === "failed")`, 'the scheduled run to fail')
  assert.match((await evaluate(persistedRun)).error, changed)
  assert.equal(writes.length, originalWrites)
  await restoreFirstAccount()

  if (legacyBinary) {
    for (const [command, intent] of [
      ['work start', workStart],
      ['serve stdio', newConversation],
    ]) {
      await arm(command, false, legacyBinary)
      assert.match(await writeFailure(await intent()), /unexpected argument.*--expected-auth-generation/)
      assert.equal(writes.length, originalWrites)
    }
  }

  const argv = (await readFile(argvLog, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(argv.length, legacyBinary ? 11 : 9)
  assert(argv.every(({ beforeCommand, expected }) => beforeCommand && expected === accountA.generation))
  console.log('Verified real Electron + paired CLI: matching writes reach the harness, stale Work/chat/scheduled/continuation writes are refused, and required argv is present.')
  if (legacyBinary) console.log('Verified older CLI rejects the required argument and Desktop retains stderr for Work and serve stdio.')
} finally {
  socket?.close()
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    process.kill(-child.pid, 'SIGTERM')
    await Promise.race([exited, delay(3_000)])
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(-child.pid, 'SIGKILL')
      await exited
    }
  }
  await new Promise((resolve) => server.close(resolve))
  await rm(root, { recursive: true, force: true })
}
