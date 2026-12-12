import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const appRoot = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp('/tmp/astra-task-delivery-')
const userData = path.join(root, 'user-data')
const workspace = path.join(root, 'workspace')
const snapshots = path.join(userData, 'conversations', 'astra')
const evidence = path.join(appRoot, 'test-evidence', 'task-delivery')
const moiState = path.join(root, 'auth.json')
const deployment = 'https://synthetic.example.test'
const owner = JSON.stringify(['test-deployment', 'account-a'])
await Promise.all([mkdir(workspace), mkdir(snapshots, { recursive: true }), mkdir(evidence, { recursive: true })])
await writeFile(moiState, JSON.stringify({ version: 1, state: 'signed_in', environment: 'test-deployment', subject: 'account-a', generation: 'subagent-activity-generation', astra_url: deployment }))


const now = new Date().toISOString()
const git = (...args) => execFileSync('git', ['-C', workspace, ...args], { encoding: 'utf8' }).trim()
git('init', '-b', 'main')
git('config', 'user.email', 'fixture@example.test')
git('config', 'user.name', 'Fixture')
git('commit', '--allow-empty', '-m', 'Base')
const base = git('rev-parse','HEAD')
const childId = 'f68d208d-ab85-4f44-bfd0-794763fea41d'
const branch = 'astra/task-' + childId
const checkout = path.join(root, 'task')
git('worktree','add','-b',branch,checkout,base)
const childGit = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim()
await writeFile(path.join(checkout,'primary.txt'),'accepted content')
childGit('add','primary.txt')
childGit('commit','-m','Accept this part')
await writeFile(path.join(checkout,'other.txt'),'leave this one')
childGit('add','other.txt')
childGit('commit','-m','Keep this part separate')
const executionWorkspace = { mode:'worktree', path:checkout, checkout, repositoryRoot: await realpath(workspace), branch, baseCommit:base }
const chats = [['origin',{}], [childId,{ delegatedByConversationId:'origin', delegatedWorkspace:executionWorkspace }]].map(([id,extras]) => ({
  id, title:id, workspaceId:'workspace', model:'test-model', createdAt:now, updatedAt:now, source:'astra', moiOwner:owner,
  messages:[{id:id+'-result',role:'assistant',text:'Test result',status:'completed',tools:[],createdAt:now}],
  sourcePath:path.join(snapshots,id+'.json'), ...extras,
}))
await Promise.all(chats.map((chat) => writeFile(chat.sourcePath, JSON.stringify({ ...chat, version:1 }))))
const task = { id:'fixture-delivery', originConversationId:'origin', targetConversationId:childId, workspaceId:'workspace', instruction:'Test local worktree delivery', status:'completed', createdAt:now, updatedAt:now, depth:1, executionWorkspace, deliveryBase:base, deliveryHead:childGit('rev-parse','HEAD') }
await writeFile(path.join(userData,'workspace.json'),JSON.stringify({
  workspaces:[{id:'workspace',name:'Delivery QA',path:workspace}], conversations:chats, collaborationTasks:[task],
  fileAccessGuideCompleted:true, settings:{activeWorkspaceId:'workspace',activeConversationId:'origin',model:'test-model',permissionMode:'prompt'},
}))

const server = createServer().listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
await new Promise((resolve) => server.close(resolve))
let child, socket, evaluate, send
let output = ''
async function waitFor(test, label, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await test()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timeout: ${label}\n${output}`)
}
async function launch() {
  child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding'], {
    cwd: appRoot, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ASTRA_DESKTOP_BIN: path.join(appRoot, 'tests/fixtures/fake-notifications-astra.mjs'),
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra'), CODEX_HOME: path.join(root, 'codex'),
      ASTRA_QA_TURN_LOG: path.join(root, 'turns.jsonl'), ASTRA_QA_RPC_LOG: path.join(root, 'rpc.jsonl'), MOI_AUTH_DIR: path.join(root, 'moi'),
      ASTRA_FAKE_MOI_STATE: moiState, ASTRA_FAKE_MOI_DEPLOYMENT: deployment },
  })
  child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-5000) })
  const target = await waitFor(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())).find((item) => item.title === 'Astra Desktop') }
    catch { return false }
  }, 'Electron renderer')
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await once(socket, 'open')
  let id = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const result = JSON.parse(String(event.data))
    if (!pending.has(result.id)) return
    const request = pending.get(result.id)
    pending.delete(result.id)
    result.error ? request.reject(new Error(JSON.stringify(result.error))) : request.resolve(result.result)
  })
  send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }))
  })
  evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  await waitFor(() => evaluate('Boolean(document.querySelector(".desktop-shell"))'), 'app shell')
  await waitFor(() => evaluate('window.astraDesktop.getSnapshot().then(value => Boolean(value.astraVersion && value.auth.signedIn))'), 'fixture CLI connected')
}
async function stop() {
  socket?.close()
  if (child && child.exitCode === null && !child.signalCode) {
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000))])
    if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await exited }
  }
}
const call = (method, ...args) => evaluate(`window.astraDesktop.${method}(${args.map((arg) => JSON.stringify(arg)).join(',')})`)

async function capture(name, width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await new Promise((resolve) => setTimeout(resolve, 650))
  assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'))
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, name), Buffer.from(capture.data, 'base64'))
}
try {
  await launch()
  await evaluate(`document.querySelector('button[aria-label="打开命令面板"]').click()`)
  await waitFor(() => evaluate('document.querySelector(".command-palette-list")?.textContent.includes("打开协作中心")'), 'collaboration command')
  await evaluate(`[...document.querySelectorAll(".command-palette-list [role=option]")].find(option => option.textContent.includes("打开协作中心")).click()`)
  await waitFor(() => evaluate('Boolean(document.querySelector(".collaboration-view"))'), 'collaboration center')
  await evaluate(`[...document.querySelectorAll(".collaboration-view button")].find(button => button.getAttribute("aria-label")?.startsWith("查看结果 ")).click()`)
  await waitFor(() => evaluate('Boolean(document.querySelector(".task-delivery-inspect"))'), 'delivery panel')
  await evaluate('document.querySelector(".task-delivery-inspect").click()')
  await waitFor(() => evaluate('document.querySelectorAll(".task-delivery-commits li").length === 2'), 'two commits')
  await evaluate('document.querySelector(".task-delivery-commits li button").click()')
  await waitFor(() => evaluate('document.querySelector(".task-delivery-commits .code-block")?.textContent.includes("accepted content")'), 'commit Diff')
  await capture('desktop.png', 1440, 900)
  await capture('narrow.png', 390, 844)
  await evaluate('document.querySelector(".task-delivery-commits input").click()')
  await evaluate(`[...document.querySelectorAll(".task-delivery button")].find(button => button.textContent.includes("接收所选提交")).click()`)
  await waitFor(() => evaluate(`[...document.querySelectorAll("button")].some(button => button.textContent.includes("确认接收"))`), 'confirm')
  await evaluate(`[...document.querySelectorAll("button")].find(button => button.textContent.includes("确认接收")).click()`)
  await waitFor(() => evaluate('document.querySelector(".task-delivery")?.textContent.includes("已接收 1 个提交")'), 'received one commit')
  assert.equal(git('show','HEAD:primary.txt'),'accepted content')
  assert.throws(() => git('cat-file','-e','HEAD:other.txt'))
  assert.equal(childGit('rev-parse','HEAD'),task.deliveryHead)
  const status = await call('getTaskDelivery', task.id)
  assert(status.commits[0].received)
  const repeat = await call('receiveTaskDelivery', task.id, { ...status, commits:[status.commits[0].id] })
  assert.deepEqual(repeat, {count:0,conflicts:[]})
  await writeFile(path.join(workspace,'other.txt'), 'local competing content')
  const dirty = await call('getTaskDelivery', task.id)
  assert(dirty.dirty.includes('other.txt'))
  await assert.rejects(call('receiveTaskDelivery', task.id, { ...dirty, commits:[dirty.commits[1].id] }), /未提交/)
  git('add','other.txt')
  git('commit','-m','Competing target change')
  await assert.rejects(call('receiveTaskDelivery', task.id, { ...dirty, commits:[dirty.commits[1].id] }), /已变更/)
  const fresh = await call('getTaskDelivery', task.id)
  const conflict = await call('receiveTaskDelivery', task.id, { ...fresh, commits:[fresh.commits[1].id] })
  assert.deepEqual(conflict, {count:0, conflicts:['other.txt']})
  assert.equal(git('rev-parse','HEAD'),fresh.targetHead)
  assert.equal(git('show','HEAD:other.txt'),'local competing content')
  assert.equal(childGit('show','HEAD:other.txt'),'leave this one')
  console.log('PASS:', evidence)
} finally {
  await stop()
  await rm(root, { recursive: true, force: true })
}
