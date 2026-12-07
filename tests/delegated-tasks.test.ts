import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, LiveGuidanceStatus } from '../src/shared/types'
import { runCli } from '../src/main/cli'
import { parseDelegatedAgents, readDelegatedAgents, saveDelegatedAgents } from '../src/main/delegated-agents'
import { interjectionIntent, isAdmittedConversationMessage, releaseReturnedGuidance, updateGuidance } from '../src/main/interjection'
import { createTaskWorkspace, releaseTaskWorktree, seatbeltExecutable, taskSandbox } from '../src/main/task-workspace'

const execute = promisify(execFile)
const scratch: string[] = []
async function fixture() {
  const directory = await mkdtemp(path.join(tmpdir(), 'astra-delegated-task-'))
  scratch.push(directory)
  return directory
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(scratch.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('interjection intent', () => {
  const liveMessage = (status: LiveGuidanceStatus): ChatMessage => ({
    id: 'guidance-1',
    role: 'user',
    text: '补充：请保留现有测试',
    createdAt: '2026-12-07T00:00:00.000Z',
    tools: [],
    guidance: { turnId: 'turn-1', status },
  })

  it('guides the active turn for refinements and side questions and honors explicit control commands', () => {
    expect(interjectionIntent('补充：请保留原有测试', 'steer')).toBe('guide')
    expect(interjectionIntent('顺便问一下，改为何种策略比较好？', 'steer')).toBe('guide')
    expect(interjectionIntent('请立即停下！', 'steer')).toBe('stop')
    expect(interjectionIntent('请立即改为处理新方向', 'steer')).toBe('redirect')
    expect(interjectionIntent('新任务：准备下一版', 'steer')).toBe('replace')
    expect(interjectionIntent('停下', 'queue')).toBe('queue')
    expect(interjectionIntent('准备下一版', 'replace')).toBe('replace')
  })

  it('keeps applied guidance on the original turn without queueing a replacement', () => {
    const message = liveMessage('accepted')
    expect(updateGuidance(message, 'applied')).toBe(true)
    expect(message.status).toBe('completed')
    expect(releaseReturnedGuidance({ messages: [message] }, message, 'turn-1', 'completed')).toBe(false)
    expect(isAdmittedConversationMessage(message)).toBe(true)
  })

  it('releases conclusively returned guidance as one admissible follow-up', () => {
    const message = liveMessage('accepted')
    const queued: ChatMessage = { ...message, id: 'earlier-queued', guidance: undefined, status: 'queued' }
    const conversation = { messages: [message, queued] }
    updateGuidance(message, 'returned')
    expect(message.status).toBe('interrupted')
    expect(isAdmittedConversationMessage(message)).toBe(false)

    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'completed')).toBe(true)
    expect(conversation.messages).toEqual([queued, message])
    expect(message).toMatchObject({
      status: 'queued',
      queuedFollowUpToTurnId: 'turn-1',
      guidance: { turnId: 'turn-1', status: 'returned' },
    })
    expect(isAdmittedConversationMessage(message)).toBe(false)
    message.status = 'interrupted'
    expect(isAdmittedConversationMessage(message)).toBe(false)
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'completed')).toBe(false)
    message.status = 'failed'
    expect(isAdmittedConversationMessage(message)).toBe(false)

    message.status = 'completed'
    expect(isAdmittedConversationMessage(message)).toBe(true)
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'completed')).toBe(false)
    expect(message.status).toBe('completed')
  })

  it('allows a failed source turn to release returned guidance exactly once', () => {
    const message = liveMessage('accepted')
    const conversation = { messages: [message] }
    updateGuidance(message, 'returned')
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'failed')).toBe(true)
    expect(message.status).toBe('queued')
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'failed')).toBe(false)
    expect(message.status).toBe('queued')
  })

  it('does not restart returned or uncertain guidance after an explicit stop', () => {
    const returned = liveMessage('accepted')
    updateGuidance(returned, 'returned')
    expect(releaseReturnedGuidance({ messages: [returned] }, returned, 'turn-1', 'interrupted')).toBe(false)
    expect(returned.status).toBe('interrupted')

    const unconfirmed = liveMessage('unconfirmed')
    expect(releaseReturnedGuidance({ messages: [unconfirmed] }, unconfirmed, 'turn-1', 'completed')).toBe(false)
    expect(releaseReturnedGuidance({ messages: [unconfirmed] }, unconfirmed, 'turn-2', 'completed')).toBe(false)
  })
})

describe('scoped delegated Agent definitions', () => {
  const userDefinition = {
    id: 'reviewer', name: 'Reviewer', mode: 'read-only', prompt: 'Review the change.',
    enabled: true, allowDelegation: false, maxMinutes: 5,
  }
  const document = (...agents: object[]) => JSON.stringify({ version: 1, agents })

  it('discovers both scopes and preserves disabled project overrides', async () => {
    const root = await fixture()
    const project = path.join(root, 'project')
    await mkdir(project)
    await saveDelegatedAgents(root, project, 'user', document(userDefinition))
    await saveDelegatedAgents(root, project, 'project', document({ ...userDefinition, enabled: false }))
    const catalog = await readDelegatedAgents(root, project)
    expect(catalog.user[0]).toMatchObject({ enabled: true })
    expect(catalog.effective).toEqual([expect.objectContaining({ scope: 'project', enabled: false, id: 'reviewer' })])
    await saveDelegatedAgents(root, project, 'project', document())
    expect((await readDelegatedAgents(root, project)).effective[0]).toMatchObject({ scope: 'user', enabled: true })
  })

  it('rejects malformed definitions and refuses to overwrite a linked project file', async () => {
    expect(() => parseDelegatedAgents(document(userDefinition, userDefinition))).toThrow()
    expect(() => parseDelegatedAgents(document({ ...userDefinition, maxMinutes: 0 }))).toThrow()
    const root = await fixture()
    const project = path.join(root, 'project')
    const other = path.join(root, 'other')
    await mkdir(path.join(project, '.astra'), { recursive: true })
    await writeFile(other, 'canary')
    await symlink(other, path.join(project, '.astra', 'agents.json'))
    await expect(saveDelegatedAgents(root, project, 'project', document(userDefinition))).rejects.toThrow()
    expect(await readFile(other, 'utf8')).toBe('canary')
  })
})

describe.skipIf(process.platform !== 'darwin')('isolated task workspaces with macOS Seatbelt', () => {
  it('starts parallel worktrees from HEAD, allows updates within each and denies writes outside them', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const taskRoot = path.join(root, 'tasks')
    const outside = path.join(root, 'canary')
    await mkdir(repo)
    await runCli('git', ['init', '-q'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'base')
    await runCli('git', ['add', 'file.txt'], repo)
    await runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'base'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'staged')
    await runCli('git', ['add', 'file.txt'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'working')
    await writeFile(path.join(repo, 'untracked.txt'), 'user data')
    await writeFile(outside, 'canary')
    const first = randomUUID()
    const second = randomUUID()
    const [a, b] = await Promise.all([
      createTaskWorkspace(taskRoot, first, repo, 'worktree'),
      createTaskWorkspace(taskRoot, second, repo, 'worktree'),
    ])
    expect(a.branch).not.toBe(b.branch)
    expect(a.baseCommit).toBe(b.baseCommit)
    expect(await readFile(path.join(a.path, 'file.txt'), 'utf8')).toBe('base')
    expect(await readFile(path.join(b.path, 'file.txt'), 'utf8')).toBe('base')
    const start = async (id: string, workspace: typeof a, command: string, ...args: string[]) => {
      const sandbox = await taskSandbox(taskRoot, id, workspace)
      return execute(seatbeltExecutable, ['-p', sandbox.profile, '/bin/sh', '-c', command, 'task', ...args], {
        cwd: workspace.path, env: { ...process.env, ...sandbox.environment },
      })
    }
    await Promise.all([start(first, a, 'printf A > file.txt'), start(second, b, 'printf B > file.txt')])
    expect(await readFile(path.join(a.path, 'file.txt'), 'utf8')).toBe('A')
    expect(await readFile(path.join(b.path, 'file.txt'), 'utf8')).toBe('B')
    await symlink(outside, path.join(a.path, 'linked'))
    await expect(start(first, a, 'printf bad > linked')).rejects.toThrow(/Operation not permitted|Permission denied/)
    await expect(start(first, a, '/bin/sh -c \'printf bad > "$1"\' child "$1"', outside)).rejects.toThrow(/Operation not permitted|Permission denied/)
    await expect(start(first, a, 'printf bad > "$1"', path.join(b.path, 'file.txt'))).rejects.toThrow(/Operation not permitted|Permission denied/)
    const readerId = randomUUID()
    const shared = await createTaskWorkspace(taskRoot, readerId, repo, 'read-only')
    expect((await start(readerId, shared, 'cat file.txt')).stdout).toBe('working')
    await expect(start(readerId, shared, 'printf bad > file.txt')).rejects.toThrow(/Operation not permitted|Permission denied/)
    expect(await readFile(outside, 'utf8')).toBe('canary')
    expect(await readFile(path.join(repo, 'file.txt'), 'utf8')).toBe('working')
    expect(await readFile(path.join(repo, 'untracked.txt'), 'utf8')).toBe('user data')
    expect((await runCli('git', ['show', ':file.txt'], repo)).stdout).toBe('staged')
  })

  it('releases only the owned clean worktree and preserves its task commits and other checkouts', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const taskRoot = path.join(root, 'tasks')
    await mkdir(repo)
    await runCli('git', ['init', '-q'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'base')
    await writeFile(path.join(repo, '.gitignore'), 'cache/\n')
    await runCli('git', ['add', '.'], repo)
    const commit = (cwd: string) => runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'fixture'], cwd)
    await commit(repo)

    const first = randomUUID()
    const second = randomUUID()
    const [a, b] = await Promise.all([
      createTaskWorkspace(taskRoot, first, repo, 'worktree'),
      createTaskWorkspace(taskRoot, second, repo, 'worktree'),
    ])
    await writeFile(path.join(a.path, 'file.txt'), 'task commit')
    await runCli('git', ['add', 'file.txt'], a.path)
    await commit(a.path)
    await mkdir(path.join(a.path, 'cache'))
    await writeFile(path.join(a.path, 'cache', 'artifact'), 'local result')
    await expect(releaseTaskWorktree(taskRoot, first, a)).rejects.toThrow('未提交或本地文件')
    await expect(releaseTaskWorktree(taskRoot, second, a)).rejects.toThrow('不属于该协作任务')
    expect(await readFile(path.join(a.path, 'cache', 'artifact'), 'utf8')).toBe('local result')
    await rm(path.join(a.path, 'cache'), { recursive: true })

    await releaseTaskWorktree(taskRoot, first, a)
    await releaseTaskWorktree(taskRoot, first, a)
    await expect(readFile(path.join(a.path, 'file.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await runCli('git', ['show', `${a.branch}:file.txt`], repo)).stdout).toBe('task commit')
    expect(await readFile(path.join(b.path, 'file.txt'), 'utf8')).toBe('base')
    expect(await readFile(path.join(repo, 'file.txt'), 'utf8')).toBe('base')
    await releaseTaskWorktree(taskRoot, second, b)
    expect((await runCli('git', ['branch', '--list', b.branch!], repo)).stdout.trim()).toBe('')
  })

  it('keeps the selected source subdirectory even if it exists only in the working copy', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const taskRoot = path.join(root, 'tasks')
    const subdir = path.join(repo, 'untracked', 'module')
    await mkdir(subdir, { recursive: true })
    await runCli('git', ['init', '-q'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'base')
    await runCli('git', ['add', '.'], repo)
    await runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'base'], repo)
    await writeFile(path.join(subdir, 'private.txt'), 'user work')
    const id = randomUUID()
    const isolated = await createTaskWorkspace(taskRoot, id, subdir, 'worktree')
    expect(isolated.path).toBe(path.join(isolated.checkout!, 'untracked', 'module'))
    await expect(readFile(path.join(isolated.path, 'private.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(subdir, 'private.txt'), 'utf8')).toBe('user work')
    await expect(createTaskWorkspace(taskRoot, randomUUID(), root, 'worktree')).rejects.toThrow('需要 Git 工作区')
  })

  it('refuses to release a checkout under the configured Codex worktree directory', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const codex = path.join(root, 'codex')
    const tasks = path.join(codex, 'worktrees', 'active', 'tasks')
    await mkdir(repo)
    await runCli('git', ['init', '-q'], repo)
    await runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '--allow-empty', '-qm', 'base'], repo)
    vi.stubEnv('CODEX_HOME', codex)
    const id = randomUUID()
    const isolated = await createTaskWorkspace(tasks, id, repo, 'worktree')
    await expect(releaseTaskWorktree(tasks, id, isolated)).rejects.toThrow('不属于该协作任务')
    expect((await runCli('git', ['worktree', 'list', '--porcelain'], repo)).stdout).toContain(isolated.checkout)
  })
})

const installedCli = process.env.ASTRA_QA_REAL_CLI
it.skipIf(process.platform !== 'darwin' || !installedCli)('initializes the installed Astra CLI under the production task profile', async () => {
  const root = await fixture()
  const credentials = path.join(root, 'credentials')
  await mkdir(credentials)
  await writeFile(path.join(credentials, 'credentials.json'), '{"profiles":{}}')
  await writeFile(path.join(credentials, 'credentials.json.lock'), '')
  vi.stubEnv('ASTRA_CLI_CREDENTIALS_DIR', credentials)
  const id = randomUUID()
  const taskRoot = path.join(root, 'tasks')
  const workspace = await createTaskWorkspace(taskRoot, id, root, 'read-only')
  const sandbox = await taskSandbox(taskRoot, id, workspace, installedCli)
  const { spawn } = await import('node:child_process')
  const child = spawn(seatbeltExecutable, ['-p', sandbox.profile, sandbox.executable!, '--api-url', 'http://127.0.0.1:9', '--model', 'test-model', 'serve', 'stdio'], {
    cwd: workspace.path,
    env: { ...process.env, ...sandbox.environment, ASTRA_ACCESS_TOKEN: 'fixture-only', MOI_AUTH_DIR: credentials },
  })
  const result = new Promise<string>((resolve, reject) => {
    let stdout = ''
    child.on('error', reject)
    child.stdout.on('data', (data) => { stdout += String(data) })
    child.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`Astra exited with code ${code}`)))
  })
  child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n')
  expect(JSON.parse((await result).trim())).toMatchObject({ id: 1, result: { serverInfo: {} } })
})
